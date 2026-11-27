const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('webtrace', {
  startTask: (cfg) => ipcRenderer.invoke('task:start', cfg),
  stopTask: () => ipcRenderer.invoke('task:stop'),
  togglePause: () => ipcRenderer.invoke('task:togglePause'),
  resumeJob: (id) => ipcRenderer.invoke('task:resume', id),
  renameJob: (id, name) => ipcRenderer.invoke('task:rename', id, name),
  checkJob: (id) => ipcRenderer.invoke('task:check', id),
  showBrowser: () => ipcRenderer.invoke('task:showBrowser'),
  retryPage: () => ipcRenderer.invoke('task:retryPage'),
  chooseDir: () => ipcRenderer.invoke('dialog:chooseDir'),
  openPath: (p) => ipcRenderer.invoke('shell:openPath', p),
  listJobs: () => ipcRenderer.invoke('task:list'),
  openJob: (id) => ipcRenderer.invoke('task:openJob', id),
  version: () => ipcRenderer.invoke('app:version'),
  onEvent: (cb) => {
    const handler = (_e, evt) => cb(evt);
    ipcRenderer.on('task:event', handler);
    return () => ipcRenderer.removeListener('task:event', handler);
  }
});
