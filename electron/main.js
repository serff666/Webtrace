const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { JobRunner } = require('./job');

let mainWindow = null;
let activeJob = null;

if (process.env.WEBTRACE_DATA_DIR) {
  app.setPath('userData', process.env.WEBTRACE_DATA_DIR);
  app.setPath('sessionData', process.env.WEBTRACE_DATA_DIR);
}

if (process.platform === 'win32') app.setAppUserModelId('com.hkl.webtrace');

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
  mainWindow.once('ready-to-show', () => mainWindow.show());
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
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
