#!/usr/bin/env bash
# Installs the host-side backup timer for the Arvan server.
#
#   ssh root@<ip> 'bash /opt/chillichess/deploy/arvan/install-backup.sh'
#
# The script runs every five minutes. Most ticks do nothing; it claims a queued admin
# request, or creates the daily row once a day, or the monthly restore-test row.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }

root="${CHILLICHESS_ROOT:-/opt/chillichess}"
script="$root/deploy/backup-supabase.sh"
env_file="$root/.env.backup"

[ -x "$script" ] || chmod +x "$script"
[ -f "$env_file" ] || {
  echo "missing $env_file" >&2
  echo "copy deploy/arvan/env.backup.example there, fill SUPABASE_DB_URL, then chmod 600 it" >&2
  exit 1
}

# Honour BACKUP_DIR from the same env file the runner uses. The file is written by
# the operator, so its values must be quoted (the example shows the URL quoted).
set -a
# shellcheck disable=SC1090
. "$env_file"
set +a

install -d -m 700 "${BACKUP_DIR:-$root/backups}"
touch /var/log/chillichess-backup.log
chmod 600 /var/log/chillichess-backup.log

cat >/etc/cron.d/chillichess-backup <<EOF
SHELL=/bin/sh
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
*/5 * * * * root $script >> /var/log/chillichess-backup.log 2>&1
EOF
chmod 644 /etc/cron.d/chillichess-backup

cat >/etc/logrotate.d/chillichess-backup <<EOF
/var/log/chillichess-backup.log {
  weekly
  rotate 8
  compress
  missingok
  notifempty
  copytruncate
}
EOF

echo "installed /etc/cron.d/chillichess-backup"
echo "check: tail -f /var/log/chillichess-backup.log"
