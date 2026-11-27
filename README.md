# 网迹 WebTrace

**输入一个网址，把文章或论坛帖连同图片、附件一起抓到本地，导出成 TXT / Markdown / JSON。**
所有数据都留在你自己的电脑上，不上传任何服务器。

> **English:** WebTrace is a desktop tool (Electron) that archives articles and forum threads
> (Discuz-style forums included) to your disk: it detects pagination automatically, downloads images
> and attachments, and exports TXT (with LaTeX-style references), Markdown or JSON. It loads pages
> in a real Chromium window, so JavaScript-rendered pages and logged-in sessions work. Everything
> runs locally. The UI is in Chinese.

## 适合做什么

- 把一个很长的论坛帖（几十页）完整存下来，保留楼层、作者、时间
- 把一篇博客或文章的正文、插图、附带文件一次性归档
- 给一个文章列表页，批量进入每篇文章，每篇保存到自己的文件夹
- 把网页内容转成可以放进 LaTeX 文档的文本（图片和附件自动换成引用命令）

## 怎么用

1. 粘贴网址。
2. 选模式：**自动识别**（论坛和文章通用）、**仅当前页**、**指定页范围**。
3. 设置页数上限、请求间隔，选择是否下载图片和附件，选输出格式。
4. 点 **开始采集**。

如果要抓列表页里的每篇文章，勾选 **批量**：程序会逐个打开列表里的文章链接，按“001_文章标题”这样的名字给每篇建一个独立文件夹。
列表页（文章链接比较多的目录、归档页）也会被自动识别并进入批量模式；只想抓列表本身，请选“仅当前页”。

### 遇到登录页或滑块验证怎么办

程序会自动弹出浏览器窗口并暂停等待。你在那个窗口里登录或者滑一下验证，处理完回到主界面点 **我已处理，重试当前页**，它会重新加载这一页并接着跑，不用重新开始。
滑块和验证码不会被自动破解。登录状态会保存在本机，下次不用重新登录。等待人工验证最长 10 分钟，超时会停下，之后可以恢复任务。

### 页面返回异常时

有些页面会返回数据库错误或空内容。程序会把这些页面记为异常，不算“已完成”，缓存里的异常页也会在下次重新抓取。
批量任务完成后，可以点 **检查异常**（也可以在左侧“最近任务”里点 ✓），再点 **重试异常页面**，只重抓出问题的那几页。

### 暂停、继续、停止

- **暂停**：当前这一页或这一篇抓完后停住，进度保存在任务目录里。
- **继续**：从断点接着跑，不会从第一页重来，已经下载过的图片和附件不会重复下载。
- **停止**：结束任务并保留已完成的内容，之后可以在左侧“最近任务”里点 ▶ 继续。
- 鼠标移到“最近任务”上，可以点 ✎ 给任务改名。

### 关闭窗口与托盘

Windows 上点关闭按钮，程序会缩到系统托盘继续在后台运行（任务不会中断），点托盘图标可以重新打开，托盘菜单里的“退出”才会真正退出。
Linux 上很多桌面没有托盘，所以关闭窗口就是直接退出。

### 分页是怎么识别的

| 网址形式 | 处理方式 |
|---|---|
| Discuz 论坛：`thread-<帖子ID>-<页码>-<x>.html` | 自动替换页码 |
| 查询参数：`?page=2` | 换成 `?page={page}` |
| 路径：`/page/2` | 换成 `/page/{page}` |
| 以上都不是 | 跟随页面上的“下一页”链接 |

## 输出长什么样

每个任务一个文件夹，位于数据目录的 `jobs/<任务ID>/` 下：

| 系统 | 数据目录 |
|---|---|
| Windows | `%APPDATA%\webtrace` |
| Linux | `~/.config/webtrace` |

任务文件夹里有导出的文件（TXT、Markdown 或 JSON）、一份完整的 `data.json`，以及 `assets/` 下载的资源：

```
assets/images/p0001_i01.png            第 1 页第 1 张图片
assets/attachments/p0002_a228740_2.gjf  第 2 页、帖子 228740 的附件，保留原文件名
```

### TXT 里的 LaTeX 引用

选择 TXT 输出时，图片和附件会写成 LaTeX 命令，路径相对于这个 TXT 文件：

```latex
\includegraphics[width=\linewidth]{assets/images/p0001_i01.png}
\attachfile{assets/attachments/p0002_a228740_2.gjf}
```

编译时需要加载 `graphicx` 和 `attachfile` 宏包；文件名里有中文的话建议用 XeLaTeX。
选择 Markdown 输出时，同样的位置会写成标准的 `![](...)` 图片和 `[文件名](...)` 链接。

## Linux 使用说明

在 Linux 上直接从源码运行（见下一节）即可。如果自己打了 Linux 包（`npm run pack:linux:tar`），解压后用包里的脚本启动：

```bash
tar -xzf WebTrace-1.0.0-linux-x64.tar.gz
cd WebTrace-1.0.0-linux-x64
./start.sh
```

`start.sh` 以 root 运行时会自动加上 `--no-sandbox`。如果系统禁用了普通用户的 user namespace，启动会报沙箱错误，可以用下面任意一种办法：

```bash
./webtrace --no-sandbox
# 或者给 chrome-sandbox 设置 SUID（需要 root）
sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox
```

想在应用菜单里显示图标，运行包里的 `install-desktop.sh`。
运行 Electron 需要常见的桌面库（`libgtk-3-0`、`libnss3`、`libasound2`、`libgbm1` 等），
Debian / Ubuntu 可以先执行 `sudo apt install libgtk-3-0 libnss3 libasound2 libgbm1 libxss1 libxtst6`。

> 已在无桌面的 Linux 环境（虚拟显示）里实际启动，并跑通一次完整采集：三页分页、图片和附件下载、
> TXT / Markdown / JSON 导出都正常，普通用户在沙箱开启的情况下也能启动。
> 还没有在各种真实桌面发行版上逐个测试，如果启动失败，欢迎提 Issue 并附上终端里的报错。

## 从源码运行

需要 Node.js 18 或更高版本。

```bash
git clone https://github.com/serff666/Webtrace.git
cd Webtrace
npm install
npm start
```

### 自己打包

```bash
npm run pack              # Windows 免安装单文件
npm run pack:installer    # Windows 安装包
npm run pack:dir          # Windows 免安装文件夹
npm run pack:linux        # Linux AppImage + deb（需要在 Linux 上构建）
npm run pack:linux:tar    # Linux 通用 tar.gz
```

AppImage 在 Windows 上构建会因为符号链接权限失败，所以 Windows 上只能产出 tar.gz。
`make_linux_tar.py` 用来把 `pack:linux:dir` 的产物整理成带启动脚本的 tar.gz。

## 项目结构

```
electron/        主进程
  main.js        窗口、任务调度、与界面的通信
  job.js         采集任务：翻页、下载资源、暂停和恢复
  extractor.js   注入页面的提取脚本（论坛楼层、文章正文）
  exporters.js   TXT / Markdown / JSON 导出
  preload.js     连接界面和主进程的桥
src/             界面（index.html、styles.css、app.js）
build/           应用图标
packaging/linux/ Linux 包里附带的启动和安装脚本
```

## 已知限制

- 没有哪个工具能一键通吃所有网站。强 JavaScript 渲染、需要登录、复杂懒加载、反爬验证的页面可能需要你手动配合。
- 验证码和滑块不会自动破解，只会暂停并提示你处理。
- 附件能不能下载成功，取决于你的账号在目标网站上的权限。

## 请合理使用

请遵守目标网站的服务条款和 robots 规则，把请求间隔设得合理一些，不要给对方服务器造成压力。
只抓取你有权访问的内容，仅用于个人学习、科研和归档，并尊重原作者的版权。
抓取的内容归原作者所有，使用本工具产生的后果由使用者自己负责。

## 许可证

[MIT](LICENSE)
