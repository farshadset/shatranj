#!/usr/bin/env bash
# Keeps the Arvan stack answering, without a person noticing first.
#
# Runs from a systemd timer every minute on the server (see
# deploy/arvan/watchdog.service and watchdog.timer). Three consecutive bad
# checks are needed before it acts, so a deploy or a slow restart is never
# mistaken for an outage - but once the site has been down for three minutes it
# restarts whatever is broken:
#
#   containers gone or stopped   -> the whole stack comes back up (deploy/up.sh)
#   web unhealthy                -> only the web container is restarted
#   web healthy, gateway silent  -> only the gateway is restarted
#
# Every action is appended to /var/log/chillichess-watchdog.log, so a reboot
# that did not bring the stack back leaves a record instead of silence.
set -u

STATE=/var/tmp/chillichess-watchdog.fails
LOG=/var/log/chillichess-watchdog.log
DIR=/opt/chillichess

fails=0
if [ -f "$STATE" ]; then
  read -r fails < "$STATE" || fails=0
fi
case "$fails" in
  ''|*[!0-9]*) fails=0 ;;
esac

gateway_up=0
if curl -skf --max-time 8 "https://127.0.0.1/api/health" >/dev/null 2>&1; then
  gateway_up=1
fi

web_state=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' chillichess-web 2>/dev/null || echo missing)
gateway_state=$(docker inspect -f '{{.State.Status}}' chillichess-gateway 2>/dev/null || echo missing)

if [ "$gateway_up" = "1" ] && [ "$web_state" = "healthy" ]; then
  echo 0 > "$STATE"
  exit 0
fi

fails=$((fails + 1))
echo "$fails" > "$STATE"
if [ "$fails" -lt 3 ]; then
  exit 0
fi
echo 0 > "$STATE"

stamp=$(date '+%F %T')
if [ "$web_state" = "missing" ] || [ "$gateway_state" = "missing" ] ||
   [ "$web_state" = "exited" ] || [ "$gateway_state" = "exited" ]; then
  echo "$stamp stack down (web=$web_state gateway=$gateway_state) - bringing it up" >> "$LOG"
  cd "$DIR" && CHESS_STACK=arvan deploy/up.sh >> "$LOG" 2>&1
elif [ "$web_state" != "healthy" ]; then
  echo "$stamp web is $web_state - restarting it" >> "$LOG"
  docker restart chillichess-web >> "$LOG" 2>&1
else
  echo "$stamp gateway is silent (web healthy) - restarting it" >> "$LOG"
  docker restart chillichess-gateway >> "$LOG" 2>&1
fi

logger -t chillichess-watchdog "$stamp acted on an unhealthy site (web=$web_state gateway=$gateway_state http=$gateway_up)"
