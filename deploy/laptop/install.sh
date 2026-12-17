#!/usr/bin/env bash
# Installs the laptop-side launchd agents for chillichess.
#
#   deploy/laptop/install.sh
#
# launchd jobs cannot read a script under ~/Desktop on current macOS (TCC
# answers "Operation not permitted", exit 126), so the scripts in this repo are
# copied to ~/.local/bin and the agents point there. Re-run this after editing
# either script.
set -euo pipefail
cd "$(dirname "$0")/../.."

bin="$HOME/.local/bin"
agents="$HOME/Library/LaunchAgents"
logs="$HOME/Library/Logs"
mkdir -p "$bin" "$agents" "$logs"

install -m 0755 deploy/laptop/site-probe.sh "$bin/chillichess-site-probe.sh"
install -m 0755 scripts/pull-backups.sh "$bin/chillichess-pull-backups.sh"

install -m 0644 deploy/laptop/ir.chillichess.site-probe.plist \
  "$agents/ir.chillichess.site-probe.plist"
install -m 0644 deploy/laptop/ir.chillichess.backup-pull.plist \
  "$agents/ir.chillichess.backup-pull.plist"

uid=$(id -u)
for label in ir.chillichess.site-probe ir.chillichess.backup-pull; do
  launchctl bootout "gui/$uid/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$uid" "$agents/$label.plist"
  echo "loaded $label"
done

echo "probe log: $logs/chillichess-site-probe.log"
echo "backup log: $logs/chillichess-backup-pull.log"
