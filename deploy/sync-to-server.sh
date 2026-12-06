#!/usr/bin/env bash
# Ship this checkout to a server and (re)start it there. Run from the laptop.
#
#   deploy/sync-to-server.sh user@host [remote-dir]
#
# Builds never happen on the Arvan server: it is small, and a Next build there starves
# the live site. Build and ship the images from the laptop first (AGENTS.md); this
# script only keeps the checkout aligned and calls deploy/up.sh. `.env.production` is
# deliberately never copied; create it once on the server (see
# deploy/arvan/env.production.example).
set -euo pipefail
cd "$(dirname "$0")/.."

target="${1:?usage: deploy/sync-to-server.sh user@host [remote-dir]}"
dir="${2:-/opt/chillichess}"

rsync -az --delete \
  --exclude '.git' --exclude 'node_modules' --exclude '.next' --exclude '.vercel' \
  --exclude '.env*' --exclude 'test-results' --exclude 'playwright-report' \
  --exclude 'android-apk' \
  --exclude 'chess-standalone' --exclude '.news-data' --exclude '.profile-data' \
  --exclude 'supabase' --exclude 'tests' --exclude 'scripts/data' \
  ./ "$target:$dir/"

ssh "$target" "cd '$dir' && CHESS_STACK='${CHESS_STACK:-arvan}' deploy/up.sh"
