#!/usr/bin/env bash
# Build the web image for the server's architecture and push it to a registry.
#
#   IMAGE=docker.io/<user>/chillichess:latest deploy/arvan/build-image.sh
#   IMAGE=ghcr.io/farshadset/shatranj:latest deploy/arvan/build-image.sh
#
# Run it once per release, from the laptop. The server then only pulls:
#
#   WEB_IMAGE=<same tag> CHESS_STACK=arvan deploy/up.sh
#
# The Arvan server is x86_64 and this laptop is arm64, so the platform is explicit;
# Docker Desktop/OrbStack run the amd64 build through Rosetta, which is slower than a
# native build but needs no second machine.
#
# The bot's weights are not in git. This uses the copies already in public/, which is
# why the image must be built from this checkout rather than from a fresh clone.
set -euo pipefail
cd "$(dirname "$0")/../.."

image="${1:-${IMAGE:-}}"
[ -n "$image" ] || {
  echo "usage: IMAGE=<registry>/<repo>:<tag> deploy/arvan/build-image.sh" >&2
  exit 1
}
[ -f .env.production ] || { echo ".env.production is missing" >&2; exit 1; }
[ -f public/models/maia3.onnx ] || {
  echo "public/models/maia3.onnx is missing: the image would ship without the bot" >&2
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

# The registry has to be reachable for the push: `docker login ghcr.io` or
# `docker login docker.io` once, before this runs.
echo "building ${image} for linux/amd64; the first one is the slow one"
docker buildx build \
  --platform linux/amd64 \
  -f docker/web.Dockerfile \
  --build-arg NEXT_PUBLIC_SUPABASE_URL="$supabase_url" \
  --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$supabase_key" \
  --build-arg NEXT_PUBLIC_RECAPTCHA_SITE_KEY="$recaptcha_site_key" \
  --build-arg NEXT_PUBLIC_CHESS_API_BASE_URL="" \
  -t "$image" \
  --push \
  .

echo
echo "pushed. on the server, put this in .env.production:"
echo "  WEB_IMAGE=$image"
echo "then: CHESS_STACK=arvan deploy/up.sh"
