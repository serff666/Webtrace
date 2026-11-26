#!/bin/sh
# WebTrace launcher for Linux.
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE" || exit 1
chmod +x ./webtrace ./chrome_crashpad_handler ./chrome-sandbox 2>/dev/null || true

# Chromium refuses to run as root with its sandbox on, so root gets --no-sandbox.
if [ "$(id -u)" -eq 0 ]; then
  echo "[WebTrace] 以 root 运行：自动使用 --no-sandbox（建议改用普通用户运行）" >&2
  exec ./webtrace --no-sandbox "$@"
fi

./webtrace "$@"
code=$?
if [ "$code" -ne 0 ]; then
  echo "[WebTrace] 异常退出（代码 $code）。如果上面提示 sandbox / SUID 错误，可以：" >&2
  echo "  1) 临时：./start.sh --no-sandbox" >&2
  echo "  2) 长期（需要 root）：sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox" >&2
fi
exit "$code"
