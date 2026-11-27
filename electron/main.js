const { app, BrowserWindow, ipcMain, dialog, shell, Menu, Tray } = require('electron');
const path = require('path');
const fs = require('fs');
const { JobRunner } = require('./job');

let mainWindow = null;
let activeJob = null;
let tray = null;
let isQuitting = false;

if (process.env.WEBTRACE_DATA_DIR) {
  app.setPath('userData', process.env.WEBTRACE_DATA_DIR);
  app.setPath('sessionData', process.env.WEBTRACE_DATA_DIR);
}

if (process.platform === 'win32') app.setAppUserModelId('com.hkl.webtrace');

function showMainWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  mainWindow.setAlwaysOnTop(true);
  setTimeout(() => { if (mainWindow) mainWindow.setAlwaysOnTop(false); }, 800);
}

function createTray() {
  try {
    tray = new Tray(path.join(__dirname, '..', 'build', 'icon.png'));
    tray.setToolTip('网迹 WebTrace');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '显示网迹 WebTrace', click: showMainWindow },
      { type: 'separator' },
      { label: '退出', click: () => { isQuitting = true; app.quit(); } }
    ]));
    tray.on('click', showMainWindow);
  } catch (e) {
    tray = null;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 1080,
    minHeight: 720,
    show: false,
    backgroundColor: '#080e1a',
    title: '网迹 WebTrace',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    showMainWindow();
  });
  mainWindow.on('close', (e) => {
    // 只在 Windows 且托盘可用时“关闭到托盘”；Linux 桌面常没有托盘，关闭窗口就直接退出，避免程序藏起来找不回
    if (!isQuitting && tray && process.platform === 'win32') {
      e.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => {
    if (activeJob) activeJob.stop();
    activeJob = null;
    mainWindow = null;
  });
}

function sendEvent(evt) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('task:event', evt);
  }
}

ipcMain.handle('task:start', async (_event, cfg) => {
  if (activeJob) return { error: '已有任务在运行，请先停止。' };
  if (!cfg || !/^https?:\/\//i.test(cfg.url || '')) return { error: '请输入 http/https 开头的网址。' };
  const runner = new JobRunner(cfg, sendEvent);
  activeJob = runner;
  runner.start().finally(() => {
    if (activeJob === runner) activeJob = null;
  });
  return { jobId: runner.jobId };
});

ipcMain.handle('task:togglePause', async () => {
  if (!activeJob) return { error: '没有正在运行的任务。' };
  if (activeJob.paused) activeJob.unpause(); else activeJob.pause();
  return { paused: activeJob.paused };
});

ipcMain.handle('task:resume', async (_event, jobId) => {
  if (activeJob) return { error: '已有任务在运行，请先暂停或停止当前任务。' };
  const dir = path.join(app.getPath('userData'), 'jobs', jobId);
  const infoFile = path.join(dir, 'job.json');
  if (!fs.existsSync(infoFile)) return { error: '找不到任务记录。' };
  let info;
  try { info = JSON.parse(fs.readFileSync(infoFile, 'utf8')); } catch (e) { return { error: '任务记录损坏。' }; }
  if (!info.config) return { error: '旧版本任务没有保存配置，无法从断点恢复；请重新开始。' };
  const stateFile = path.join(dir, 'state.json');
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : null;
  const runner = new JobRunner(info.config, sendEvent, {
    resume: true,
    jobId: info.id,
    jobDir: dir,
    state,
    customName: info.customName,
    createdAt: info.createdAt
  });
  activeJob = runner;
  runner.start().finally(() => { if (activeJob === runner) activeJob = null; });
  return { jobId: info.id };
});

ipcMain.handle('task:rename', async (_event, jobId, name) => {
  const dir = path.join(app.getPath('userData'), 'jobs', jobId);
  const file = path.join(dir, 'job.json');
  if (!fs.existsSync(file)) return { error: '找不到任务。' };
  try {
    const info = JSON.parse(fs.readFileSync(file, 'utf8'));
    info.customName = String(name || '').slice(0, 120);
    fs.writeFileSync(file, JSON.stringify(info, null, 2), 'utf8');
    return { ok: true, customName: info.customName };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('task:stop', async () => {
  if (activeJob) { activeJob.stop(); return { ok: true }; }
  return { ok: false, error: '没有正在运行的任务。' };
});

ipcMain.handle('task:retryPage', async () => {
  if (!activeJob) return { error: '没有正在运行的任务。' };
  activeJob.retryPage();
  return { ok: true };
});

ipcMain.handle('task:showBrowser', async () => {
  if (activeJob) { activeJob.showBrowser(); return { ok: true }; }
  return { ok: false, error: '任务还没开始。' };
});

ipcMain.handle('dialog:chooseDir', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择输出文件夹',
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths.length) return '';
  return result.filePaths[0];
});

ipcMain.handle('shell:openPath', async (_event, p) => {
  if (!p) return { error: '路径为空' };
  try {
    const err = await shell.openPath(p);
    return err ? { error: err } : { ok: true };
  } catch (e) {
    return { error: e.message };
  }
});

ipcMain.handle('task:check', async (_event, jobId) => {
  const dir = path.join(app.getPath('userData'), 'jobs', jobId);
  const stateFile = path.join(dir, 'state.json');
  const jobFile = path.join(dir, 'job.json');
  if (!fs.existsSync(stateFile) || !fs.existsSync(jobFile)) return { error: '这个任务没有可检查的状态文件。' };
  const BAD = /Error establishing a database connection|Database connection error|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout|Internal Server Error/i;
  const isBad = (data) => {
    const title = String(data.title || '').trim();
    const posts = data.posts || [];
    const text = posts.map(p => p.contentText || '').join('\n').trim();
    if (/^(503|502|504|404|error|not found|just a moment|internal server error)$/i.test(title)) return true;
    if (BAD.test(title + '\n' + text.slice(0, 2000))) return true;
    const images = posts.reduce((n, p) => n + ((p.images || []).length), 0);
    return text.length < 10 && images === 0;
  };
  try {
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
    if (!state.batchState || !state.batchState.links) return { error: '这个任务不是批量任务，暂不支持页面检查。' };
    const links = state.batchState.links;
    const bad = [];
    for (let i = 1; i <= links.length; i++) {
      const f = path.join(dir, 'pages', `page_${String(i).padStart(4, '0')}.json`);
      if (!fs.existsSync(f)) continue;
      try {
        const obj = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (isBad(obj.data || {})) bad.push({ index: i, url: links[i - 1].url, reason: '页面异常（数据库错误/空页面）' });
      } catch (e) { /* ignore */ }
    }
    state.batchState.completed = (state.batchState.completed || []).filter(i => !bad.some(b => b.index === i));
    state.failedItems = bad;
    state.status = 'stopped';
    job.status = 'stopped';
    job.completed = state.batchState.completed.length;
    job.pages = job.completed;
    job.error = '';
    job.output = '';
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), 'utf8');
    fs.writeFileSync(jobFile, JSON.stringify(job, null, 2), 'utf8');
    return { count: bad.length, items: bad };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('task:list', async () => {
  const dir = path.join(app.getPath('userData'), 'jobs');
  if (!fs.existsSync(dir)) return [];
  const items = [];
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name, 'job.json');
    if (!fs.existsSync(file)) continue;
    try {
      const info = JSON.parse(fs.readFileSync(file, 'utf8'));
      info.hasOutput = !!(info.output && fs.existsSync(info.output));
      items.push(info);
    } catch (e) { /* ignore */ }
  }
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return items.slice(0, 50);
});

ipcMain.handle('task:openJob', async (_event, jobId) => {
  const dir = path.join(app.getPath('userData'), 'jobs', jobId);
  if (!fs.existsSync(dir)) return { error: '任务目录不存在' };
  try {
    const infoFile = path.join(dir, 'job.json');
    if (fs.existsSync(infoFile)) {
      const info = JSON.parse(fs.readFileSync(infoFile, 'utf8'));
      if (info.output && fs.existsSync(info.output)) {
        const err = await shell.openPath(path.dirname(info.output));
        return err ? { error: err } : { ok: true };
      }
    }
    const err = await shell.openPath(dir);
    return err ? { error: err } : { ok: true };
  } catch (e) {
    return { error: e.message };
  }
});

ipcMain.handle('app:version', async () => app.getVersion());

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();
  createTray();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => { isQuitting = true; });

app.on('window-all-closed', () => {
  // Windows 有托盘时保持后台运行（退出走托盘菜单）；其它情况直接退出
  if (!(tray && process.platform === 'win32')) app.quit();
});
