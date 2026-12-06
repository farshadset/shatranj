#!/usr/bin/env bash
# Report the local dev server's age, CPU and memory and the size of .next.
#
# This exists because the failure is silent: the site "feels slow" while the dev
# server is a multi-day-old process saturating its watcher. It never fails; it
# prints one warning and the command that fixes it.
set -euo pipefail

cd "$(dirname "$0")/.."
port="${PORT:-3001}"
warn=0

pids="$(lsof -ti tcp:"$port" -sTCP:LISTEN 2>/dev/null || true)"
if [ -z "$pids" ]; then
  echo "dev server: not listening on :$port"
else
  for pid in $pids; do
    line="$(ps -p "$pid" -o pid=,etime=,%cpu=,rss= | sed 's/^ *//')"
    [ -n "$line" ] || continue
    read -r pid_v etime cpu rss <<<"$line"
    echo "dev server: pid $pid_v, up $etime, cpu $cpu%, rss $((rss / 1024))MB"
    if [ "$rss" -gt 1572864 ]; then warn=1; fi
  done
fi

if [ -d .next ]; then
  size_kb="$(du -sk .next | cut -f1)"
  echo ".next: $((size_kb / 1024))MB"
  if [ "$size_kb" -gt 716800 ]; then warn=1; fi
else
  echo ".next: absent"
fi

if [ "$warn" = 1 ]; then
  echo "warning: the dev server or its cache is larger than it should be; run: npm run dev:fresh"
fi
