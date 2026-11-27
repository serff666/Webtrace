const api = window.webtrace;
const $ = (id) => document.getElementById(id);

let running = false;
let mode = 'auto';
let currentJobDir = '';
let batchMode = false;
let lastJobId = '';
let lastIssues = 0;

function now() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function addLog(message, isError) {
  const el = $('log');
  const line = document.createElement('div');
  if (isError) line.className = 'err';
  line.textContent = `[${now()}] ${message}`;
  el.appendChild(line);
  el.scrollTop = el.scrollHeight;
}

function setStatus(text, state) {
  $('statusText').textContent = text;
  const pulse = $('pulse');
  pulse.className = 'pulse' + (state ? ' ' + state : '');
}

function setRunning(value) {
  running = value;
  $('startBtn').disabled = value;
  $('stopBtn').disabled = !value;
  $('browserBtn').disabled = !value;
  $('pauseBtn').disabled = !value;
  if (!value) {
    $('pulse').classList.remove('running');
    $('pauseBtn').textContent = '暂停';
  }
}

function showResult(evt) {
  $('resultCard').classList.remove('hidden');
  $('resultMeta').textContent = evt.batch
    ? `${evt.articles || 0} 篇文章 · 每篇独立文件夹`
    : `${evt.posts || 0} 个内容块 · ${evt.pages || 0} 页`;
  $('resultPath').textContent = evt.output || evt.jobDir || '';
  currentJobDir = evt.jobDir || '';
}

function resetUi() {
  $('log').innerHTML = '';
  $('resultCard').classList.add('hidden');
  $('humanBanner').classList.add('hidden');
  $('bar').style.width = '0%';
  $('progressText').textContent = '';
}

async function start() {
  if (running) return;
  const url = $('url').value.trim();
  if (!/^https?:\/\//i.test(url)) {
    addLog('请输入 http/https 开头的网址。', true);
    $('url').focus();
    return;
  }
  const cfg = {
    url,
    mode,
    start: Math.max(1, parseInt($('start').value, 10) || 1),
    end: Math.max(0, parseInt($('end').value, 10) || 0),
    minDelay: Math.max(0.3, parseFloat($('minDelay').value) || 3),
    maxDelay: Math.max(0.5, parseFloat($('maxDelay').value) || 6),
    maxPages: Math.max(1, parseInt($('maxPages').value, 10) || 50),
    maxAssets: Math.max(0, parseInt($('maxAssets').value, 10) || 300),
    downloadAssets: $('downloadAssets').checked,
    followLinks: mode === 'auto',
    maxArticles: Math.max(0, parseInt($('maxArticles').value, 10) || 0),
    format: $('format').value
  };
  if (cfg.maxDelay < cfg.minDelay) {
    addLog('最大间隔不能小于最小间隔。', true);
    return;
  }

  batchMode = false;
  resetUi();
  $('issuesBanner').classList.add('hidden');
  setRunning(true);
  $('pauseBtn').textContent = '暂停';
  setStatus('正在启动浏览器…', 'running');
  $('progressText').textContent = '准备中';
  addLog(`开始任务：${url}`);

  try {
    const res = await api.startTask(cfg);
    if (res && res.error) {
      addLog(res.error, true);
      setRunning(false);
      setStatus('启动失败', 'error');
    }
  } catch (err) {
    addLog(`启动失败：${err.message}`, true);
    setRunning(false);
    setStatus('启动失败', 'error');
  }
}

async function stop() {
  if (!running) return;
  addLog('请求停止……');
  await api.stopTask();
}

async function togglePause() {
  if (!running) return;
  const res = await api.togglePause();
  if (res && res.error) { addLog(res.error, true); return; }
  const paused = !!(res && res.paused);
  $('pauseBtn').textContent = paused ? '继续' : '暂停';
  setStatus(paused ? '已暂停' : '采集中…', paused ? '' : 'running');
  $('pulse').classList.toggle('running', !paused);
  addLog(paused ? '已暂停，任务保存；点“继续”从断点接着跑。' : '继续采集…');
}

async function resumeJob(job) {
  const res = await api.resumeJob(job.id);
  if (res && res.error) { addLog(res.error, true); return; }
  batchMode = !!job.batch;
  resetUi();
  $('issuesBanner').classList.add('hidden');
  setRunning(true);
  $('pauseBtn').textContent = '暂停';
  setStatus('恢复任务…', 'running');
  addLog(`继续任务：${job.customName || job.title || job.id}（已完成 ${job.completed || 0}/${job.total || '?'}）`);
}

async function showBrowser() {
  const res = await api.showBrowser();
  if (res && res.error) addLog(res.error, true);
}

async function loadHistory() {
  try {
    const jobs = await api.listJobs();
    const box = $('history');
    if (!jobs.length) {
      box.innerHTML = '<div class="empty">还没有任务</div>';
      return;
    }
    box.innerHTML = '';
    for (const job of jobs) {
      const item = document.createElement('div');
      item.className = 'history-item';
      const dot = job.status === 'done' ? '' : (job.status === 'error' ? ' error' : ' stopped');
      const canResume = ['paused', 'stopped', 'error'].includes(job.status) && job.config;
      const label = { done: '完成', paused: '已暂停', stopped: '已停止', error: '失败', running: '进行中' }[job.status] || job.status;
      item.innerHTML = `<div class="h-title"></div><div class="h-meta"><span class="h-dot${dot}"></span><span class="h-status"></span></div>
        <div class="h-actions">${canResume ? '<button class="h-btn play" title="继续">▶</button>' : ''}${job.batch ? '<button class="h-btn ck" title="检查异常">✓</button>' : ''}<button class="h-btn rename" title="重命名">✎</button></div>`;
      item.querySelector('.h-title').textContent = job.customName || job.title || job.url || job.id;
      const time = String(job.createdAt || '').replace('T', ' ').slice(5, 16);
      item.querySelector('.h-status').textContent = `${time} · ${label}`;
      item.title = job.url || '';
      item.addEventListener('click', () => api.openJob(job.id));
      const play = item.querySelector('.h-btn.play');
      if (play) play.addEventListener('click', (e) => { e.stopPropagation(); resumeJob(job); });
      const ck = item.querySelector('.h-btn.ck');
      if (ck) ck.addEventListener('click', async (e) => {
        e.stopPropagation();
        const res = await api.checkJob(job.id);
        if (res && res.error) { addLog(res.error, true); return; }
        lastJobId = job.id;
        lastIssues = res.count || 0;
        if (lastIssues > 0) {
          $('issuesBanner').classList.remove('hidden');
          $('issuesTitle').textContent = `发现 ${lastIssues} 个异常页面`;
          $('issuesText').textContent = '已从“已完成”剔除，点“重试异常页面”只抓这些页。';
          addLog(`检查 ${job.customName || job.title}：发现 ${lastIssues} 个异常页面。`);
        } else {
          $('issuesBanner').classList.add('hidden');
          addLog('检查完成：没有发现异常页面。');
        }
      });
      const ren = item.querySelector('.h-btn.rename');
      ren.addEventListener('click', async (e) => {
        e.stopPropagation();
        const name = prompt('任务名称', job.customName || job.title || '');
        if (name === null) return;
        const r = await api.renameJob(job.id, name);
        if (r && r.error) addLog(r.error, true);
        loadHistory();
      });
      box.appendChild(item);
    }
  } catch (err) {
    addLog(`读取历史任务失败：${err.message}`, true);
  }
}

function bindMode() {
  document.querySelectorAll('.mode').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      mode = btn.dataset.mode;
      const disabled = mode === 'single';
      $('start').disabled = disabled;
      $('end').disabled = disabled;
    });
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  bindMode();
  $('startBtn').addEventListener('click', start);
  $('stopBtn').addEventListener('click', stop);
  $('pauseBtn').addEventListener('click', togglePause);
  $('browserBtn').addEventListener('click', showBrowser);
  $('bannerBrowser').addEventListener('click', showBrowser);
  $('retryIssues').addEventListener('click', async () => {
    if (!lastJobId) return;
    const res = await api.resumeJob(lastJobId);
    if (res && res.error) { addLog(res.error, true); return; }
    $('issuesBanner').classList.add('hidden');
    setRunning(true);
    $('pauseBtn').textContent = '暂停';
    setStatus('重试异常页面…', 'running');
    addLog(`重试 ${lastIssues} 个异常页面…`);
  });

  $('bannerRetry').addEventListener('click', async () => {
    const res = await api.retryPage();
    if (res && res.error) addLog(res.error, true);
    else addLog('已请求重试当前页…');
  });
  $('checkBtn').addEventListener('click', async () => {
    if (!lastJobId) return;
    const res = await api.checkJob(lastJobId);
    if (res && res.error) { addLog(res.error, true); return; }
    lastIssues = res.count || 0;
    if (lastIssues > 0) {
      $('issuesBanner').classList.remove('hidden');
      $('issuesTitle').textContent = `发现 ${lastIssues} 个异常页面`;
      $('issuesText').textContent = '已把这些页面从“已完成”里剔除，点重试只抓这些页。';
      addLog(`检查完成：发现 ${lastIssues} 个异常页面。`);
    } else {
      $('issuesBanner').classList.add('hidden');
      addLog('检查完成：没有发现数据库错误/空页面。');
    }
  });

  $('openFolder').addEventListener('click', () => {
    if (currentJobDir) api.openPath(currentJobDir);
  });
  $('newTask').addEventListener('click', () => {
    resetUi();
    $('url').value = '';
    $('url').focus();
    setStatus('就绪', '');
    $('progressText').textContent = '';
  });
  $('pasteBtn').addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) $('url').value = text.trim();
    } catch (e) {
      addLog('无法读取剪贴板，请手动粘贴。', true);
    }
  });
  $('url').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) start();
  });

  const version = await api.version();
  $('version').textContent = `v${version} · Electron`;

  api.onEvent((evt) => {
    switch (evt.type) {
      case 'started':
        lastJobId = evt.jobId || lastJobId;
        setStatus('采集中…', 'running');
        break;
      case 'log':
        addLog(evt.message);
        if (/验证|登录/.test(evt.message)) {
          $('humanBanner').classList.remove('hidden');
          $('humanText').textContent = evt.message;
        }
        break;
      case 'progress':
        if (evt.total) {
          const pct = Math.min(100, Math.round((evt.done / evt.total) * 100));
          $('bar').style.width = pct + '%';
          $('progressText').textContent = batchMode ? `文章 ${evt.done} / ${evt.total}` : `第 ${evt.done} / ${evt.total} 页`;
        }
        break;
      case 'asset-progress':
        if (evt.total) $('progressText').textContent = `资源 ${evt.done} / ${evt.total}`;
        break;
      case 'batch-auto':
        batchMode = true;
        addLog(`检测到列表页，自动进入批量模式（${evt.count} 个链接）。`);
        break;
      case 'needs-human':
        $('humanBanner').classList.remove('hidden');
        $('humanText').textContent = evt.message || '检测到登录或验证，已打开浏览器。';
        setStatus('等待人工验证', 'running');
        break;
      case 'paused':
        $('pauseBtn').textContent = '继续';
        $('pauseBtn').disabled = false;
        setStatus('已暂停', '');
        $('pulse').classList.remove('running');
        break;
      case 'resumed':
        $('pauseBtn').textContent = '暂停';
        setStatus('采集中…', 'running');
        $('pulse').classList.add('running');
        break;
      case 'stopped':
        setRunning(false);
        setStatus('已停止', '');
        $('pauseBtn').textContent = '暂停';
        loadHistory();
        break;
      case 'done':
        lastJobId = evt.jobId || lastJobId;
        lastIssues = evt.issues || 0;
        setRunning(false);
        $('humanBanner').classList.add('hidden');
        $('bar').style.width = '100%';
        setStatus('采集完成', 'done');
        $('progressText').textContent = evt.batch
          ? `${evt.articles || 0} 篇文章`
          : `${evt.posts || 0} 块 · ${evt.pages || 0} 页`;
        addLog(`完成：${evt.posts || 0} 个内容块，输出 ${evt.output || ''}`);
        showResult(evt);
        if (lastIssues > 0) {
          $('issuesBanner').classList.remove('hidden');
          $('issuesTitle').textContent = `发现 ${lastIssues} 个异常页面`;
          $('issuesText').textContent = '页面返回数据库错误/空内容，可点击重试这些页面。';
        }
        loadHistory();
        break;
      case 'error':
        setRunning(false);
        $('humanBanner').classList.add('hidden');
        setStatus('采集失败', 'error');
        addLog(evt.message, true);
        break;
      default:
        break;
    }
  });

  loadHistory();
});
