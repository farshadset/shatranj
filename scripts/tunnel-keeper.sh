#!/bin/bash
# Keeps chillichess.ir online: owns the cloudflared LaunchAgent, checks the
# public site every 20 seconds and, when the edge reports the tunnel gone,
# restarts the tunnel (and revives the origin server on :3010 if IT died).
# Starting it a second time kills the previous keeper so only the newest
# terminal owns the loop.
#
# The health check follows the document's own hashed assets rather than one
# stylesheet. That distinction cost hours on 2026-11-09: the origin Node process
# predated a rebuild, so it served an HTML shell whose first CSS still existed
# while the page chunk and the second CSS answered 400. A single-asset check
# called that "OK" for three hours. `--check` runs the same test once and exits.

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
# Build id + epoch of the last origin restart, so a genuinely broken build
# cannot turn the keeper into a restart loop.
ORIGIN_STATE="/tmp/chillichess-origin-restart.state"

CHECK_ONLY=0
case "${1:-}" in
  --check) CHECK_ONLY=1 ;;
  '') ;;
  -h|--help) echo "usage: chillichess [--check]"; exit 0 ;;
  *) echo "usage: chillichess [--check]" >&2; exit 2 ;;
esac

log() {
  local line
  line="$(date '+%Y-%m-%d %H:%M:%S') $1"
  echo "$line"
  echo "$line" >> "$LOG_FILE"
}

if [ "$CHECK_ONLY" = 0 ] && [ -f "$PID_FILE" ]; then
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
if [ "$CHECK_ONLY" = 0 ]; then
  echo $$ > "$PID_FILE"
  trap 'rm -f "$PID_FILE"; exit' INT TERM
fi

if [ "$CHECK_ONLY" = 0 ] && [ ! -f "$PLIST" ]; then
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

if [ "$CHECK_ONLY" = 0 ] && ! launchctl print "gui/$(id -u)/${AGENT_LABEL}" >/dev/null 2>&1; then
  log "loading LaunchAgent $AGENT_LABEL"
  launchctl load "$PLIST" 2>&1 | while IFS= read -r l; do log "launchctl: $l"; done
fi

# The files a document actually needs to boot: every stylesheet it links, the
# route's page chunk and the app bootstrap. Anything else in the markup is
# either preloaded media or repeated inline flight data.
static_refs() {
  printf '%s' "$1" |
    grep -oE '/_next/static/[A-Za-z0-9._/-]+' |
    grep -v '/$' |
    grep -E '/(css/[^/]+\.css|chunks/app/page-[^/]+\.js|chunks/main-app-[^/]+\.js)$' |
    sort -u
}

# Sets LAST_ASSET_FAILURE to the URL that did not load, so callers can say what
# broke instead of just "down".
assets_ok() {
  local base="$1" html="$2" refs ref
  LAST_ASSET_FAILURE=""
  refs="$(static_refs "$html")"
  if [ -z "$refs" ]; then
    LAST_ASSET_FAILURE="${base} carried no static references"
    return 1
  fi
  while IFS= read -r ref; do
    [ -n "$ref" ] || continue
    if ! curl -fsS -o /dev/null --max-time 8 "${base}${ref}" 2>/dev/null; then
      LAST_ASSET_FAILURE="${base}${ref}"
      return 1
    fi
  done <<< "$refs"
  return 0
}

origin_ok() {
  local html
  html="$(curl -fsS --max-time 8 "$ORIGIN_URL" 2>/dev/null)" || {
    LAST_ASSET_FAILURE="${ORIGIN_URL} did not answer"
    return 1
  }
  [ -n "$html" ] || {
    LAST_ASSET_FAILURE="${ORIGIN_URL} answered empty"
    return 1
  }
  assets_ok "$ORIGIN_URL" "$html"
}

site_ok() {
  local html
  html="$(curl -fsS --connect-timeout 8 --max-time 20 "$SITE_URL" 2>/dev/null)" || {
    LAST_ASSET_FAILURE="${SITE_URL} did not answer"
    return 1
  }
  [ -n "$html" ] || {
    LAST_ASSET_FAILURE="${SITE_URL} answered empty"
    return 1
  }
  assets_ok "$SITE_URL" "$html"
}

# Prints the first static file the origin's document points at that the build on
# disk does not contain. Non-empty means the Node process is older than .next —
# the failure mode where everything looks served but half the page 400s.
origin_stale_ref() {
  local html ref
  html="$(curl -fsS --max-time 8 "$ORIGIN_URL" 2>/dev/null)" || return 0
  for ref in $(printf '%s' "$html" |
    grep -oE '/_next/static/[A-Za-z0-9._/-]+' |
    grep -v '/$' |
    sort -u |
    head -40); do
    if [ ! -f "$ORIGIN_CWD/.next/static/${ref#/_next/static/}" ]; then
      printf '%s\n' "$ref"
      return 0
    fi
  done
}

# Next rewrites its process title to "next-server (v14.2.35)", so the command
# line no longer names server.js. The working directory still identifies it:
# the standalone server chdirs into .next/standalone on start. Matching only on
# the command line made the keeper log "held by an unrelated process" and give
# up, which is why a stale server could survive every "fix" on 2026-11-09.
origin_pid() {
  local pid cwd command
  while IFS= read -r pid; do
    [ -n "$pid" ] || continue
    cwd="$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1)"
    case "$cwd" in
      "$ORIGIN_CWD/.next/standalone"|"$ORIGIN_CWD/.next/standalone/")
        printf '%s\n' "$pid"
        continue
        ;;
    esac
    command="$(ps -p "$pid" -o command= 2>/dev/null || true)"
    case "$command" in
      *"$ORIGIN_SERVER"*) printf '%s\n' "$pid" ;;
    esac
  done < <(lsof -tiTCP:"$ORIGIN_PORT" -sTCP:LISTEN 2>/dev/null || true)
}

revive_tunnel() {
  launchctl kickstart -k "gui/$(id -u)/${AGENT_LABEL}" 2>&1 | while IFS= read -r l; do log "kickstart: $l"; done
}

revive_origin() {
  if [ ! -f "$ORIGIN_SERVER" ]; then
    log "origin down and $ORIGIN_SERVER missing — run 'npm run build' first"
    return 1
  fi

  # One restart per build per five minutes: a build whose assets are genuinely
  # missing must not put the keeper in a kill/start loop. A dead port ignores
  # the cooldown, because then the process is gone rather than merely old.
  local build_id now last_build last_epoch listener
  build_id="$(cat "$ORIGIN_CWD/.next/BUILD_ID" 2>/dev/null || echo unknown)"
  now="$(date +%s)"
  last_build=""
  last_epoch=0
  if [ -f "$ORIGIN_STATE" ]; then
    read -r last_build last_epoch < "$ORIGIN_STATE" 2>/dev/null || true
  fi
  case "${last_epoch:-}" in ''|*[!0-9]*) last_epoch=0 ;; esac
  listener="$(lsof -tiTCP:"$ORIGIN_PORT" -sTCP:LISTEN 2>/dev/null | head -1)"
  if [ -n "$listener" ] && [ "$build_id" = "$last_build" ] && [ "$((now - last_epoch))" -lt 300 ]; then
    log "origin already restarted for build $build_id $((now - last_epoch))s ago — waiting before another attempt"
    return 1
  fi

  local pid
  pid="$(origin_pid | head -1)"
  if [ -z "$pid" ]; then
    if [ -n "$(lsof -tiTCP:"$ORIGIN_PORT" -sTCP:LISTEN 2>/dev/null | head -1)" ]; then
      log "port ${ORIGIN_PORT} is held by a process that is not this build; leaving it untouched"
      return 1
    fi
  else
    log "stopping stale standalone server pid $pid"
    kill "$pid" 2>/dev/null || true
    for _ in $(seq 1 50); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.2
    done
    kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null || true
  fi
  # Next's standalone output omits these two directories by design. Docker copies
  # them in its runner stage; the laptop's direct Node server needs the same files.
  mkdir -p "$ORIGIN_CWD/.next/standalone/.next"
  mkdir -p "$ORIGIN_CWD/.next/standalone/.next/static" "$ORIGIN_CWD/.next/standalone/public"
  cp -R "$ORIGIN_CWD/.next/static/." "$ORIGIN_CWD/.next/standalone/.next/static/"
  cp -R "$ORIGIN_CWD/public/." "$ORIGIN_CWD/.next/standalone/public/"
  log "origin on :${ORIGIN_PORT} down — starting standalone server for build $build_id"
  (cd "$ORIGIN_CWD" && PORT="$ORIGIN_PORT" nohup /Users/farshad/.local/bin/node .next/standalone/server.js >> "$ORIGIN_LOG" 2>&1 &)
  printf '%s %s\n' "$build_id" "$now" > "$ORIGIN_STATE"
}

wait_for_origin() {
  local attempt
  for attempt in 1 2 3 4 5 6; do
    origin_ok && return 0
    sleep 2
  done
  return 1
}

fix() {
  local stale
  stale="$(origin_stale_ref)"
  if [ -n "$stale" ]; then
    log "origin serves $stale but the build on disk does not contain it — the Node process predates the build; restarting it"
    revive_origin
  elif ! origin_ok; then
    log "origin failed its health check (${LAST_ASSET_FAILURE:-unknown}) — restarting it"
    revive_origin
  fi

  # Kicking cloudflared drops every live game, so the tunnel is only touched
  # when the origin is healthy and the public URL still fails.
  if wait_for_origin; then
    if site_ok; then
      log "origin recovered; tunnel left alone"
      return 0
    fi
    log "origin healthy but the public URL fails (${LAST_ASSET_FAILURE:-unknown}) — restarting the tunnel"
  else
    log "origin still unhealthy after restart (${LAST_ASSET_FAILURE:-unknown}) — restarting the tunnel anyway"
  fi

  revive_tunnel
  local attempt
  for attempt in 1 2 3; do
    sleep "$INTERVAL"
    if site_ok; then
      log "recovered after fix (attempt $attempt)"
      return 0
    fi
    log "still down (attempt $attempt, ${LAST_ASSET_FAILURE:-unknown}) — restarting tunnel again"
    revive_tunnel
  done
  log "site still down after 3 fix attempts — network to Cloudflare edge probably blocked; keepalives continue in background"
}

if [ "$CHECK_ONLY" = 1 ]; then
  if site_ok; then
    log "check OK — document and its hashed assets all load"
    exit 0
  fi
  log "check FAILED — ${LAST_ASSET_FAILURE:-document did not load}"
  exit 1
fi

log "keeper started (pid $$)"
while true; do
  if site_ok; then
    log "OK"
  else
    log "site DOWN — fixing (${LAST_ASSET_FAILURE:-unknown})"
    fix
  fi
  sleep "$INTERVAL"
done
