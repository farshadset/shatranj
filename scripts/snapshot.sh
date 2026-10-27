#!/usr/bin/env bash
# Safe point: commits everything on git (including untracked files) without
# discarding anything. The point of this script is that it only ADDS — a file
# can never be lost by running it. Use `npm run snapshot -- "پیام دلخواه"` to
# add a message.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

# Nothing in .gitignore depends on this; the ignore list decides what is safe,
# and it keeps .env*.local and the engine copy out of snapshots.
git add -A

if git diff --cached --quiet; then
  echo "Nothing to snapshot — no changes since the last safe point."
  exit 0
fi

MESSAGE=${1:-}
if [ -z "$MESSAGE" ]; then
  MESSAGE="Safe point: $(date '+%Y-%m-%d %H:%M') snapshot"
fi

git commit -m "$MESSAGE"
echo "Safe point created: $(git log -1 --oneline)"
