#!/bin/bash
# Keeps chillichess.ir online: owns the cloudflared LaunchAgent, checks the
# public site every 20 seconds and, when the edge reports the tunnel gone,
# restarts the tunnel (and revives the origin server on :3005 if IT died).
# Starting it a second time kills the previous keeper so only the newest
# terminal owns the loop.

set -u

SITE_URL="https://chillichess.ir"
ORIGIN_URL="http://localhost:3010"
ORIGIN_PORT="3010"
INTERVAL=20
AGENT_LABEL="ir.chilligame.tunnel"
PLIST="$HOME/Library/LaunchAgents/${AGENT_LABEL}.plist"
LOG_FILE="$HOME/Library/Logs/chillichess-keeper.log"
PID_FILE="/tmp/chillichess-tunnel-keeper.pid"
# Origin is this repo's standalone Next build. Port 3005 belongs to a
# different project (کافینت) that must stay untouched; chillichess lives
# on 3010 and the tunnel ingress points there.
ORIGIN_CWD="$HOME/Desktop/chillichess"
ORIGIN_SERVER="$ORIGIN_CWD/.next/standalone/server.js"
ORIGIN_LOG="$HOME/Library/Logs/chillichess-web.log"

log() {
  local line
  line="$(date '+%Y-%m-%d %H:%M:%S') $1"
  echo "$line"
  echo "$line" >> "$LOG_FILE"
}

if [ -f "$PID_FILE" ]; then
  OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "${OLD_PID:-}" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    OLD_CMD="$(ps -p "$OLD_PID" -o command= 2>/dev/null || true)"
    case "$OLD_CMD" in
      *tunnel-keeper*|*chillichess*keeper*)
        log "keeper pid $OLD_PID is running elsewhere — stopping it"
        kill "$OLD_PID" 2>/dev/null || true
        for _ in $(seq 1 50); do
          kill -0 "$OLD_PID" 2>/dev/null || break
          sleep 0.2
        done
        kill -0 "$OLD_PID" 2>/dev/null && kill -9 "$OLD_PID" 2>/dev/null
        ;;
      *)
        log "pid file held stale pid $OLD_PID (that pid is not a keeper) — replacing"
        ;;
    esac
  fi
fi
echo $$ > "$PID_FILE"
trap 'rm -f "$PID_FILE"; exit' INT TERM

if [ ! -f "$PLIST" ]; then
  log "LaunchAgent missing — creating $PLIST"
  mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs/chilligame"
  cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/cloudflared</string>
    <string>tunnel</string><string>--protocol</string><string>http2</string>
    <string>run</string><string>chilligame</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/chilligame/tunnel.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/chilligame/tunnel.err.log</string>
</dict>
</plist>
PLIST
  plutil -lint "$PLIST" >/dev/null || { log "generated plist is invalid"; exit 1; }
fi

if ! launchctl print "gui/$(id -u)/${AGENT_LABEL}" >/dev/null 2>&1; then
  log "loading LaunchAgent $AGENT_LABEL"
  launchctl load "$PLIST" 2>&1 | while IFS= read -r l; do log "launchctl: $l"; done
fi

origin_ok() {
  local html css
  html="$(curl -fsS --max-time 5 "$ORIGIN_URL" 2>/dev/null)" || return 1
  css="$(printf '%s' "$html" | grep -oE '/_next/static/css/[^" ]+\.css' | head -1)"
  [ -n "$css" ] || return 1
  curl -fsS -o /dev/null --max-time 5 "${ORIGIN_URL}${css}" 2>/dev/null
}

site_ok() {
  local html css
  html="$(curl -fsS --connect-timeout 8 --max-time 15 "$SITE_URL" 2>/dev/null)" || return 1
  css="$(printf '%s' "$html" | grep -oE '/_next/static/css/[^" ]+\.css' | head -1)"
  [ -n "$css" ] || return 1
  curl -fsS -o /dev/null --connect-timeout 8 --max-time 15 "${SITE_URL}${css}" 2>/dev/null
}

revive_tunnel() {
  launchctl kickstart -k "gui/$(id -u)/${AGENT_LABEL}" 2>&1 | while IFS= read -r l; do log "kickstart: $l"; done
}

revive_origin() {
  if [ ! -f "$ORIGIN_SERVER" ]; then
    log "origin down and $ORIGIN_SERVER missing — run 'npm run build' first"
    return 1
  fi
  local pid command
  while IFS= read -r pid; do
    [ -n "$pid" ] || continue
    command="$(ps -p "$pid" -o command= 2>/dev/null || true)"
    case "$command" in
      *"$ORIGIN_SERVER"*)
        log "stopping stale standalone server pid $pid"
        kill "$pid" 2>/dev/null || true
        for _ in $(seq 1 50); do
          kill -0 "$pid" 2>/dev/null || break
          sleep 0.2
        done
        kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null || true
        ;;
      *)
        log "port ${ORIGIN_PORT} is held by an unrelated process (pid $pid); leaving it untouched"
        return 1
        ;;
    esac
  done < <(lsof -tiTCP:"$ORIGIN_PORT" -sTCP:LISTEN 2>/dev/null || true)
  # Next's standalone output omits these two directories by design. Docker copies
  # them in its runner stage; the laptop's direct Node server needs the same files.
  mkdir -p "$ORIGIN_CWD/.next/standalone/.next"
  mkdir -p "$ORIGIN_CWD/.next/standalone/.next/static" "$ORIGIN_CWD/.next/standalone/public"
  cp -R "$ORIGIN_CWD/.next/static/." "$ORIGIN_CWD/.next/standalone/.next/static/"
  cp -R "$ORIGIN_CWD/public/." "$ORIGIN_CWD/.next/standalone/public/"
  log "origin on :${ORIGIN_PORT} down — starting standalone server"
  (cd "$ORIGIN_CWD" && PORT="$ORIGIN_PORT" nohup /Users/farshad/.local/bin/node .next/standalone/server.js >> "$ORIGIN_LOG" 2>&1 &)
}

fix() {
  origin_ok || revive_origin
  revive_tunnel
  local attempt
  for attempt in 1 2 3; do
    sleep "$INTERVAL"
    if site_ok; then
      log "recovered after fix (attempt $attempt)"
      return 0
    fi
    log "still down (attempt $attempt) — restarting tunnel again"
    revive_tunnel
  done
  log "site still down after 3 fix attempts — network to Cloudflare edge probably blocked; keepalives continue in background"
}

log "keeper started (pid $$)"
while true; do
  if site_ok; then
    log "OK"
  else
    log "site DOWN — fixing"
    fix
  fi
  sleep "$INTERVAL"
done
