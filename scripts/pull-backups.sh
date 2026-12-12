#!/usr/bin/env bash
# Mirror the encrypted database dumps from the Arvan server to this laptop.
#
#   scripts/pull-backups.sh
#
# This is the laptop copy of the 3-2-1 backup: the live database is on Supabase,
# the offsite copy is the Arvan object-storage bucket, and this is the copy that
# sits on a machine the operator controls. The laptop is also the only machine
# with the age private key (~/.config/chillichess-backup/age.key), so it is the
# copy that can actually be decrypted and restored.
#
# Only the encrypted files are pulled. The plain dump stays on the server's
# root-only disk and never travels to a laptop that might leave the house.
#
# Runs as a launchd job (ir.chillichess.backup-pull, every six hours) and can be
# run by hand. Override the defaults with CHILLICHESS_HOST, CHILLICHESS_BACKUP_DIR,
# CHILLICHESS_BACKUP_MIRROR or CHILLICHESS_BACKUP_KEEP_DAYS.
set -euo pipefail

host="${CHILLICHESS_HOST:-root@193.176.243.70}"
remote_dir="${CHILLICHESS_BACKUP_DIR:-/opt/chillichess/backups}"
dest="${CHILLICHESS_BACKUP_MIRROR:-$HOME/chillichess-backups}"
keep_days="${CHILLICHESS_BACKUP_KEEP_DAYS:-90}"

mkdir -p "$dest"
chmod 700 "$dest"

# The include comes before the exclude: rsync applies the first matching rule, so
# this copies the encrypted archives and nothing else (no plain dumps, no status
# files). Both the database dump and the storage snapshot end in .age.
rsync -az --partial \
  --include '*.age' \
  --exclude '*' \
  "$host:$remote_dir/" "$dest/"

find "$dest" -maxdepth 1 -type f -name '*.age' -mtime +"$keep_days" -delete
