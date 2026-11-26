#!/bin/sh
# ?? WebTrace Linux ????
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE" || exit 1
chmod +x ./webtrace ./chrome_crashpad_handler ./chrome-sandbox 2>/dev/null || true
if [ "$(id -u)" -eq 0 ]; then
  chown root:root ./chrome-sandbox 2>/dev/null || true
  chmod 4755 ./chrome-sandbox 2>/dev/null || true
fi
exec ./webtrace "$@"
