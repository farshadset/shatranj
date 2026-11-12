#!/usr/bin/env bash
# What "the site is up" means on the server, without the CDN in the way.
#
#   deploy/arvan/verify.sh                 checks http://127.0.0.1:80
#   HTTP_PORT=8080 deploy/arvan/verify.sh
set -uo pipefail
port="${HTTP_PORT:-80}"
base="http://127.0.0.1:${port}"
failed=0

live="$(curl -fsS --max-time 10 "${base}/api/live" 2>/dev/null)" || live=""
if [ "$live" = "ok" ]; then
  echo "ok   live"
else
  echo "FAIL live: ${base}/api/live did not answer 'ok'"
  failed=1
fi

# This one reads the database, so it is the check a human wants after a deploy.
health="$(curl -fsS --max-time 20 "${base}/api/health" 2>/dev/null)" || health=""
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
echo "origin is healthy on :${port}; the CDN can point at it."
