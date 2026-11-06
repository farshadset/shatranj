#!/usr/bin/env bash
# Keeps this Mac awake so it can serve as the tunnel's primary origin.
#
#   deploy/laptop-keepawake.sh on|off|status
#
# A launchd agent runs `caffeinate -i -s`: no idle sleep, and no system sleep while on
# power. It does NOT stop a MacBook sleeping when the lid is closed without an external
# display; leave the lid open or use a display. Once the laptop does sleep the tunnel
# drops, and the load balancer sends traffic to the other origin, which is the design.
set -euo pipefail

label="com.chillichess.keepawake"
plist="$HOME/Library/LaunchAgents/$label.plist"

case "${1:-status}" in
  on)
    mkdir -p "$HOME/Library/LaunchAgents"
    cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array><string>/usr/bin/caffeinate</string><string>-i</string><string>-s</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
PLIST
    launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$plist"
    echo "keep-awake on" ;;
  off)
    launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
    rm -f "$plist"
    echo "keep-awake off" ;;
  status)
    if launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1; then echo "keep-awake: on"; else echo "keep-awake: off"; fi ;;
  *) echo "usage: $0 on|off|status" >&2; exit 1 ;;
esac
