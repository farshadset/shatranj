#!/usr/bin/env bash
# Build and (re)start the site on this machine.
#
#   deploy/up.sh                     build, start, wait until healthy (Cloudflare tunnel)
#   deploy/up.sh --no-tunnel         everything except cloudflared (local check)
#   CHESS_STACK=arvan deploy/up.sh   the ArvanCloud stack: nginx on :80 instead of the tunnel
set -euo pipefail
cd "$(dirname "$0")/.."

# On macOS the container runtime's CLI is not on PATH until the app has been opened.
for bin in "/Applications/OrbStack.app/Contents/MacOS/bin" "$HOME/.orbstack/bin"; do
  [ -d "$bin" ] && PATH="$bin:$PATH"
done

fail() { echo "error: $*" >&2; exit 1; }

command -v docker >/dev/null || fail "docker is not installed"
docker info >/dev/null 2>&1 || fail "the docker daemon is not running (start OrbStack / Docker)"
[ -f .env.production ] || fail ".env.production is missing: cp deploy/env.production.example .env.production"

value() { grep -E "^$1=" .env.production | head -1 | cut -d= -f2- || true; }

# The image this deploy replaces is the only rollback that is guaranteed to match what
# was just running. Tag it before compose moves the live tag to the new image.
remember_running_web_image() {
  local current_id previous_id tag
  current_id="$(docker image inspect "$web_image" --format '{{.Id}}' 2>/dev/null || true)"
  previous_id="$(docker inspect -f '{{.Image}}' chillichess-web 2>/dev/null || true)"
  [ -n "$current_id" ] && [ -n "$previous_id" ] || return 0
  [ "$current_id" = "$previous_id" ] && return 0

  tag="chillichess-web:rollback-$(date +%Y%m%d-%H%M%S)"
  docker tag "$previous_id" "$tag"
  echo "saved rollback image: $tag"
}

# Every deploy adds a ~1.1 GB image. Keep the live one and the newest rollback tags, and
# drop the rest; the old tags, not the running site, are what fill the 28 GB disk.
# Cleanup failures are reported but never turn a healthy deploy into a failed one.
prune_web_images() {
  local keep="${WEB_ROLLBACK_KEEP:-2}" tags rollbacks keep_tags tag
  tags="$(docker image ls --format '{{.Repository}}:{{.Tag}}' | grep '^chillichess-web:' || true)"
  rollbacks="$(printf '%s\n' "$tags" | grep ':rollback-' || true)"
  keep_tags="$(printf '%s\n' "$rollbacks" | head -n "$keep")"

  printf '%s\n' "$tags" | while IFS= read -r tag; do
    [ -n "$tag" ] || continue
    [ "$tag" = "$web_image" ] && continue
    printf '%s\n' "$keep_tags" | grep -Fxq "$tag" && continue
    docker image rm "$tag" >/dev/null 2>&1 || true
  done

  docker image prune -f >/dev/null 2>&1 || true
  docker builder prune -f >/dev/null 2>&1 || true
  echo "kept $web_image and the newest $keep rollback image(s)"
}

for key in SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY NEXT_PUBLIC_SUPABASE_URL \
           NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY CRON_SECRET ADMIN_PASSWORD; do
  [ -n "$(value "$key")" ] || fail "$key is empty in .env.production"
done

# A site pointed at the local stack would work on this machine and lose every game the
# moment traffic fails over to a machine that talks to the hosted project.
case "$(value SUPABASE_URL)" in
  *127.0.0.1*|*localhost*|*host.docker.internal*)
    fail "SUPABASE_URL points at a local database. Production must use the hosted project." ;;
esac

# A prebuilt image already carries the weights; only a build from source needs them
# in the checkout.
web_image="${WEB_IMAGE:-$(value WEB_IMAGE)}"
if [ -z "$web_image" ]; then
  [ -f public/models/maia3.onnx ] && [ -f public/ort/ort-wasm-simd-threaded.wasm ] \
    || fail "public/models and public/ort are missing (the bot's weights are not in git)"
fi

stack="${CHESS_STACK:-tunnel}"
compose=(--project-directory . -f docker-compose.yml)
services=(web cron cloudflared)
gateway_image=""
if [ "$stack" = "arvan" ]; then
  # Arvan terminates the visitor's TLS, so there is no tunnel here; the gateway still
  # serves 443 to it and needs the certificate mounted from the host below.
  compose=(--project-directory . -f deploy/arvan/docker-compose.yml)
  services=(web cron gateway)
  gateway_image="${GATEWAY_IMAGE:-$(value GATEWAY_IMAGE)}"
  gateway_image="${gateway_image:-chillichess-gateway:local}"
  export GATEWAY_IMAGE="$gateway_image"
elif [ "${1:-}" = "--no-tunnel" ]; then
  services=(web cron)
else
  masked="$(value TUNNEL_TOKEN)"
  has_token=$([ -n "$masked" ] && [ "$masked" != "REPLACE_ME" ] && echo 1 || echo 0)
  has_creds=$([ -f deploy/cloudflared/config.yml ] && ls deploy/cloudflared/*-credentials.json >/dev/null 2>&1 && echo 1 || echo 0)
  [ "$has_token$has_creds" != "00" ] || fail "neither TUNNEL_TOKEN nor deploy/cloudflared/{config.yml,*-credentials.json} is set"
fi

# nginx in the Arvan stack mounts the host's certificate directory, and compose would
# happily start a gateway that cannot read it: nginx exits at once and `unless-stopped`
# restarts it forever. Found doing exactly that on a laptop for nine days. Fail before
# anything starts; a local check is the tunnel-less stack.
if [ "$stack" = "arvan" ]; then
  if [ -z "$web_image" ]; then
    fail "CHESS_STACK=arvan requires WEB_IMAGE in .env.production. The Arvan server must never build: build on the laptop with deploy/arvan/build-image.sh --local, ship both images, and set WEB_IMAGE=chillichess-web:local."
  fi
  if [ ! -f /etc/chillichess/certs/origin.crt ] || [ ! -f /etc/chillichess/certs/origin.key ]; then
    fail "CHESS_STACK=arvan needs /etc/chillichess/certs/origin.{crt,key}. That is the Arvan server's stack; for a local check run: deploy/up.sh --no-tunnel"
  fi
  # The gateway image carries the precompressed bot/runtime/engine files. It is
  # built on the laptop and pushed or loaded; this server must never build it.
  if ! docker image inspect "$gateway_image" >/dev/null 2>&1; then
    docker compose --env-file .env.production "${compose[@]}" pull gateway \
      || fail "gateway image '$gateway_image' is not present. Build and ship it from the laptop: deploy/arvan/build-image.sh --local (then docker save/load), or set GATEWAY_IMAGE to a registry tag"
  fi
fi

export DOCKER_BUILDKIT=1
if [ -n "$web_image" ] && [ "$stack" = "arvan" ]; then
  # A prebuilt image is the point of a small machine. It can arrive two ways: pulled
  # from a registry, or loaded over SSH by an operator. Only reach for the registry
  # when the image is not already in the local store — `pull` on a locally loaded
  # tag would ask Docker Hub for a name that was never published.
  if ! docker image inspect "$web_image" >/dev/null 2>&1; then
    docker compose --env-file .env.production "${compose[@]}" pull web
  fi
  remember_running_web_image || echo "warning: could not tag a rollback image" >&2
  docker compose --env-file .env.production "${compose[@]}" up -d "${services[@]}"
else
  # Interpolation needs TUNNEL_TOKEN to exist even when cloudflared is not started.
  docker compose --env-file .env.production "${compose[@]}" up -d --build "${services[@]}"
fi

echo "waiting for the web container to report healthy..."
for _ in $(seq 1 60); do
  state="$(docker inspect -f '{{.State.Health.Status}}' chillichess-web 2>/dev/null || echo starting)"
  [ "$state" = "healthy" ] && break
  sleep 2
done
[ "$state" = "healthy" ] || { docker compose --env-file .env.production "${compose[@]}" logs --tail 60 web; fail "web did not become healthy"; }

if [ "$stack" = "arvan" ] && [ -n "$web_image" ]; then
  prune_web_images || echo "warning: old image cleanup failed; disk still has the old tags" >&2
fi

docker compose --env-file .env.production "${compose[@]}" ps
if [ "$stack" = "arvan" ]; then
  echo "up. local check: curl -k -s https://127.0.0.1:${HTTPS_PORT:-443}/api/health"
else
  echo "up. local check: curl -s http://127.0.0.1:${WEB_PORT:-3000}/api/health"
fi
