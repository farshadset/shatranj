#!/usr/bin/env bash
# What "the site is up" means on the server, with the real certificate.
#
#   deploy/arvan/verify.sh                  checks https://chillichess.ir:443 on loopback
#   HTTPS_PORT=8443 deploy/arvan/verify.sh
#   VERIFY_HOST=www.chillichess.ir deploy/arvan/verify.sh
#
# The hostname is resolved to 127.0.0.1 so the check uses the certificate nginx serves,
# not a bypass: an expired or wrong certificate fails this, as it should.
set -uo pipefail
port="${HTTPS_PORT:-443}"
host="${VERIFY_HOST:-chillichess.ir}"
base="https://${host}:${port}"
curl=(curl -fsS --max-time 20 --resolve "${host}:${port}:127.0.0.1")
failed=0

live="$("${curl[@]}" --max-time 10 "${base}/api/live" 2>/dev/null)" || live=""
if [ "$live" = "ok" ]; then
  echo "ok   live"
else
  echo "FAIL live: ${base}/api/live did not answer 'ok'"
  failed=1
fi

# This one reads the database, so it is the check a human wants after a deploy.
health="$("${curl[@]}" --max-time 20 "${base}/api/health" 2>/dev/null)" || health=""
if printf '%s' "$health" | grep -q '"ok":true'; then
  echo "ok   health (database reachable)"
else
  echo "FAIL health: $(printf '%s' "$health" | head -c 300)"
  failed=1
fi

if [ "$failed" -ne 0 ]; then
  echo
  echo "see what the process says: docker compose -f deploy/arvan/docker-compose.yml logs --tail 80 web"
  exit 1
fi
echo
echo "nginx is healthy on :${port} with a valid certificate for ${host}."
