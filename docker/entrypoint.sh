#!/bin/sh
set -u

cd /app

# Refresh once at startup so a long-running container does not wait for midnight UTC.
if ! /usr/local/bin/node /app/scripts/generate-board-schedules.mjs >> /var/log/word-hunt-schedules.log 2>&1; then
  echo "Initial board schedule refresh failed; serving the bundled schedules." >&2
fi

cron
exec nginx -g 'daemon off;'
