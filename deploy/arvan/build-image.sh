#!/usr/bin/env bash
# Build the two Arvan images for the server's architecture.
#
#   IMAGE=docker.io/<user>/chillichess:latest deploy/arvan/build-image.sh
#   IMAGE=ghcr.io/farshadset/shatranj:latest deploy/arvan/build-image.sh
#
# pushes the web image and a matching `<repo>-gateway:<tag>` image to the registry.
# The server then only pulls:
#
#   WEB_IMAGE=<same tag> GATEWAY_IMAGE=<gateway tag> CHESS_STACK=arvan deploy/up.sh
#
# Without a registry, build both into the local Docker store and ship them over SSH:
#
#   deploy/arvan/build-image.sh --local
#   docker save chillichess-web:amd64 chillichess-gateway:amd64 | gzip | ssh root@<ip> \
#     'gunzip | docker load && docker tag chillichess-web:amd64 chillichess-web:local \
#      && docker tag chillichess-gateway:amd64 chillichess-gateway:local'
#
# The Arvan server is x86_64 and this laptop is arm64, so the platform is explicit;
# Docker Desktop/OrbStack run the amd64 build through Rosetta, which is slower than a
# native build but needs no second machine.
#
# The bot's weights are not in git. Both images use the copies already in public/,
# which is why they must be built from this checkout rather than from a fresh clone.
set -euo pipefail
cd "$(dirname "$0")/../.."

local_build=0
image=""
if [ "${1:-}" = "--local" ]; then
  local_build=1
  image="${LOCAL_WEB_IMAGE:-chillichess-web:amd64}"
else
  image="${1:-${IMAGE:-}}"
  [ -n "$image" ] || {
    echo "usage: IMAGE=<registry>/<repo>:<tag> deploy/arvan/build-image.sh" >&2
    echo "       deploy/arvan/build-image.sh --local" >&2
    exit 1
  }
fi

[ -f .env.production ] || { echo ".env.production is missing" >&2; exit 1; }
[ -f public/models/maia3.onnx ] || {
  echo "public/models/maia3.onnx is missing: the image would ship without the bot" >&2
  exit 1
}
[ -f public/models/maia3-int8.onnx ] || {
  echo "public/models/maia3-int8.onnx is missing: the image would ship without the quantized bot" >&2
  exit 1
}
[ -f public/ort/ort-wasm-simd-threaded.wasm ] || {
  echo "public/ort/ort-wasm-simd-threaded.wasm is missing: the gateway image would ship broken" >&2
  exit 1
}
[ -f public/engine/stockfish-19-lite-single.wasm ] || {
  echo "public/engine/stockfish-19-lite-single.wasm is missing: the gateway image would ship broken" >&2
  exit 1
}

value() { grep -E "^$1=" .env.production | head -1 | cut -d= -f2-; }
supabase_url="$(value NEXT_PUBLIC_SUPABASE_URL)"
supabase_key="$(value NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)"
recaptcha_site_key="$(value NEXT_PUBLIC_RECAPTCHA_SITE_KEY || true)"
[ -n "$supabase_url" ] && [ -n "$supabase_key" ] || {
  echo "NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY are empty in .env.production" >&2
  exit 1
}

if [ "$local_build" = "1" ]; then
  gateway_image="${LOCAL_GATEWAY_IMAGE:-chillichess-gateway:amd64}"
  output_flag="--load"
else
  repo="${image%:*}"
  tag="${image##*:}"
  if [ "$repo" = "$image" ]; then
    repo="$image"
    tag="latest"
  fi
  gateway_image="${GATEWAY_IMAGE:-${repo}-gateway:${tag}}"
  output_flag="--push"
fi

npm_cache="${NPM_CACHE_CONTEXT:-$HOME/.npm}"
if [ ! -d "$npm_cache" ]; then
  npm_cache="$(mktemp -d)"
  trap 'rm -rf "$npm_cache"' EXIT
fi

echo "building web ${image} for linux/amd64; the first one is the slow one"
docker buildx build \
  --platform linux/amd64 \
  --build-context "npmcache=$npm_cache" \
  -f docker/web.Dockerfile \
  --build-arg NEXT_PUBLIC_SUPABASE_URL="$supabase_url" \
  --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$supabase_key" \
  --build-arg NEXT_PUBLIC_RECAPTCHA_SITE_KEY="$recaptcha_site_key" \
  --build-arg NEXT_PUBLIC_CHESS_API_BASE_URL="" \
  -t "$image" \
  "$output_flag" \
  .

echo "building gateway ${gateway_image} for linux/amd64"
docker buildx build \
  --platform linux/amd64 \
  -f deploy/arvan/gateway.Dockerfile \
  -t "$gateway_image" \
  "$output_flag" \
  .

echo
if [ "$local_build" = "1" ]; then
  echo "loaded locally. ship both images with:"
  echo "  docker save $image $gateway_image | gzip | ssh root@<ip> \\"
  echo "    'gunzip | docker load && docker tag $image chillichess-web:local && docker tag $gateway_image chillichess-gateway:local'"
  echo "then on the server: CHESS_STACK=arvan deploy/up.sh"
else
  echo "pushed. on the server, put these in .env.production:"
  echo "  WEB_IMAGE=$image"
  echo "  GATEWAY_IMAGE=$gateway_image"
  echo "then: CHESS_STACK=arvan deploy/up.sh"
fi
