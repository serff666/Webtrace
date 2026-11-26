网迹 WebTrace · Linux x64
==========================

【运行】
  tar -xzf WebTrace-1.0.0-linux-x64.tar.gz
  cd WebTrace-1.0.0-linux-x64
  chmod +x start.sh
  ./start.sh

如果提示 sandbox / SUID 错误，可以临时用：
  ./webtrace --no-sandbox
或给 chrome-sandbox 设置 SUID（需要 root）：
  sudo chown root:root chrome-sandbox
  sudo chmod 4755 chrome-sandbox

【安装菜单项（可选）】
  chmod +x install-desktop.sh
  ./install-desktop.sh

【依赖】
  Electron 需要常见桌面库：libgtk-3-0、libnss3、libasound2、libx11-xcb1、
  libxcomposite1、libxdamage1、libxrandr2、libgbm1 等。
  Debian/Ubuntu 可参考：
  sudo apt install libgtk-3-0 libnss3 libasound2 libgbm1 libxss1 libxtst6

【数据目录】
  ~/.config/webtrace/jobs/<任务ID>/

【说明】
  本包在 Windows 上交叉构建。已在无桌面的 Linux 环境（虚拟显示）实际启动，
  并完整跑通一次多页采集与导出；普通用户可带沙箱启动，root 运行时 start.sh 会自动加 --no-sandbox。
  遇到问题请把终端报错发到 Issues。
