#!/usr/bin/env bash
# Restart the dev server from a clean .next.
#
# A dev server left running for days can wedge its webpack watcher: on 2026-12-05
# the process was burning 120-180% CPU in fs.readdir with no request in flight,
# and a warm `/` still took 2.9s (10.9s on `/bot`). The same server after a clean
# restart answered in 111ms and 28ms. This is the standard remedy, in one command.
set -euo pipefail

cd "$(dirname "$0")/.."
port="${PORT:-3001}"

listener_pids() {
  lsof -ti tcp:"$port" -sTCP:LISTEN 2>/dev/null || true
}

if [ -n "$(listener_pids)" ]; then
  echo "stopping the dev server on :$port"
  pids="$(listener_pids)"
  printf '%s\n' "$pids" | xargs kill 2>/dev/null || true
  # Next closes the listening socket on SIGTERM but can keep the process alive for a
  # while after it stops serving; that leftover still holds memory (seen at 136MB).
  # Wait for the process, not just for the port, and force it after five seconds.
  for _ in $(seq 1 20); do
    alive=0
    for pid in $pids; do kill -0 "$pid" 2>/dev/null && alive=1; done
    [ "$alive" = 0 ] && break
    sleep 0.25
  done
  for pid in $pids; do
    kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null || true
  done
  [ -z "$(listener_pids)" ] || {
    echo "warning: :$port is still in use; killing"
    listener_pids | xargs kill -9 2>/dev/null || true
  }
fi

echo "removing .next"
rm -rf .next

exec npx next dev -p "$port"
