#!/bin/sh
# ??????/????????
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$APPS"
cat > "$APPS/webtrace.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=?? WebTrace
Comment=???????????
Exec=$HERE/start.sh
Icon=$HERE/webtrace.png
Terminal=false
Categories=Utility;Network;
EOF
chmod +x "$APPS/webtrace.desktop"
echo "????$APPS/webtrace.desktop"
