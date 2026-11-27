const { BrowserWindow, app } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { EXTRACT_SCRIPT } = require('./extractor');
const { exportJob, exportArticles, exportArticle } = require('./exporters');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const BAD_PAGE_RE = /Error establishing a database connection|Database connection error|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout|Internal Server Error/i;
const CHALLENGE_RE = /滑动验证|验证您是真人|请完成安全验证|Just a moment|Checking your browser|cf-challenge|Attention Required|Enable JavaScript and cookies/i;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function safeName(name, fallback = 'file') {
  const s = String(name || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\\/:*?"<>|%#{}&]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^[._ ]+|[._ ]+$/g, '')
    .slice(0, 90);
  return s || fallback;
}

function magicExt(buf) {
  if (buf.length >= 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.slice(0, 6).toString('ascii') === 'GIF87a' || buf.slice(0, 6).toString('ascii') === 'GIF89a') return 'gif';
  if (buf.slice(0, 4).toString('ascii') === '%PDF') return 'pdf';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'zip';
  if (buf.slice(0, 4).toString('ascii') === 'Rar!') return 'rar';
  if (buf.length >= 6 && buf.slice(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))) return '7z';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return '';
}

function extFromCt(ct) {
  const c = String(ct || '').toLowerCase().split(';')[0].trim();
  return {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
    'image/bmp': 'bmp', 'image/svg+xml': 'svg', 'application/pdf': 'pdf',
    'application/zip': 'zip', 'application/x-7z-compressed': '7z',
    'application/x-rar-compressed': 'rar', 'text/plain': 'txt'
  }[c] || '';
}

class JobRunner {
  constructor(config, emit, options) {
    const opts = options || {};
    this.cfg = Object.assign({
      mode: 'auto',
      start: 1,
      end: 0,
      minDelay: 3,
      maxDelay: 6,
      maxPages: 500,
      maxAssets: 1000,
      downloadAssets: true,
      followLinks: false,
      maxArticles: 0,
      format: 'txt',
      outputDir: ''
    }, config || {});
    this.emit = emit || (() => {});
    this.stopped = false;
    this.paused = false;
    this.retryRequested = false;
    this.resume = !!opts.resume;
    this.win = null;
    this.jobId = opts.jobId || (new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14) + '-' + crypto.randomBytes(2).toString('hex'));
    this.jobDir = opts.jobDir || path.join(app.getPath('userData'), 'jobs', this.jobId);
    this.pages = [];
    this.assetMap = (opts.state && opts.state.assetMap) || {};
    this.pageUrlMap = {};
    this.status = 'pending';
    this.createdAt = opts.createdAt || new Date().toISOString();
    this.title = (opts.state && opts.state.title) || '';
    this.customName = opts.customName || (opts.state && opts.state.customName) || '';
    this.imgSeq = {};
    this.batchState = (opts.state && opts.state.batchState) || null;
    this.failedItems = (opts.state && opts.state.failedItems) || [];
    this.statePath = path.join(this.jobDir, 'state.json');
  }

  saveState(status) {
    try {
      const state = {
        jobId: this.jobId,
        title: this.title,
        customName: this.customName,
        status: status || this.status,
        cfg: this.cfg,
        batchState: this.batchState,
        failedItems: this.failedItems,
        assetMap: this.assetMap,
        updatedAt: new Date().toISOString()
      };
      fs.writeFileSync(this.statePath, JSON.stringify(state, null, 2), 'utf8');
    } catch (e) { /* ignore */ }
  }

  async checkpoint() {
    if (this.paused) {
      this.status = 'paused';
      this.saveState('paused');
    }
    while (this.paused && !this.stopped) await sleep(400);
    if (this.stopped) throw new Error('已停止');
    if (this.status === 'paused') {
      this.status = 'running';
      this.saveState('running');
      this.emit({ type: 'resumed' });
      this.log('继续采集…');
    }
  }

  pause() {
    if (this.stopped) return;
    this.paused = true;
    this.status = 'paused';
    this.saveState('paused');
    this.emit({ type: 'paused' });
    this.log('已暂停：当前这一页抓完后会停住，再点“继续”从断点接着跑。');
  }

  unpause() {
    this.paused = false;
    this.status = 'running';
    this.saveState('running');
    this.emit({ type: 'resumed' });
    this.log('继续采集…');
  }

  log(message) {
    this.emit({ type: 'log', message });
  }

  async start() {
    fs.mkdirSync(this.jobDir, { recursive: true });
    fs.mkdirSync(path.join(this.jobDir, 'pages'), { recursive: true });
    fs.mkdirSync(path.join(this.jobDir, 'assets', 'images'), { recursive: true });
    fs.mkdirSync(path.join(this.jobDir, 'assets', 'attachments'), { recursive: true });
    this.status = 'running';
    await this.writeJob();
    this.emit({ type: 'started', jobId: this.jobId });
    this.log(`任务 ${this.jobId} 已创建`);
    this.log(`目标：${this.cfg.url}`);

    try {
      this.win = new BrowserWindow({
        width: 1280,
        height: 900,
        show: false,
        title: '网迹 WebTrace · 浏览器',
        backgroundColor: '#0b1220',
        webPreferences: {
          partition: 'persist:webtrace',
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          images: true,
          webSecurity: true
        }
      });
      this.win.webContents.setUserAgent(UA);
      this.win.webContents.session.setUserAgent(UA);
      this.win.on('closed', () => { this.win = null; });
      this.win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
        if (isMain) this.log(`页面加载失败 ${code} ${desc}：${url}`);
      });

      if (this.resume && this.batchState) {
        return await this.resumeArticleBatch();
      }

      const firstUrl = this.cfg.url;
      const first = await this.loadAndExtract(firstUrl, 1);
      if (!first) throw new Error('没有提取到页面内容');
      this.title = first.title || firstUrl;
      this.log(`识别页面：${this.title}`);
      if (first.isDiscuz) this.log(`检测到 Discuz 论坛，共 ${first.totalPages || '?'} 页`);
      else this.log(`通用模式：${first.posts.length} 个内容块`);

      if (this.cfg.followLinks && this.looksLikeList(first)) {
        this.emit({ type: 'batch-auto', count: first.articleLinks.length });
        this.log(`检测到列表页（${first.articleLinks.length} 个文章链接），自动进入批量模式。`);
        return await this.runArticleBatch(first);
      }

      const plan = this.buildPlan(firstUrl, first);
      this.log(`采集范围：第 ${plan.start} ~ ${plan.end} 页（${plan.reason}）`);
      this.emit({ type: 'progress', done: 0, total: plan.end - plan.start + 1 });

      if (plan.start === 1) {
        this.pages.push({ page: 1, url: firstUrl, data: first });
        this.pageUrlMap[1] = firstUrl;
        this.savePage(1, firstUrl, first);
        this.emit({ type: 'progress', done: 1, total: plan.end });
      }

      for (let page = Math.max(2, plan.start); page <= plan.end; page++) {
        await this.checkpoint();
        await this.delay();
        const url = this.urlForPage(page, plan, first);
        if (!url) { this.log(`第 ${page} 页：无法推导 URL，停止`); break; }
        this.log(`第 ${page}/${plan.end} 页：${url}`);
        const data = await this.loadAndExtract(url, page);
        if (!data) { this.log(`第 ${page} 页：没有内容，跳过`); continue; }
        this.pages.push({ page, url, data });
        this.pageUrlMap[page] = url;
        this.savePage(page, url, data);
        this.emit({ type: 'progress', done: page, total: plan.end });
      }

      if (!this.pages.length) throw new Error('没有采集到任何页面');
      await this.downloadAssets();
      const doc = this.buildDoc();
      const files = await exportJob(this.jobDir, doc, this.cfg.format);
      this.status = 'done';
      await this.writeJob(files);
      this.emit({ type: 'done', jobId: this.jobId, title: this.title, pages: doc.meta.pages, posts: doc.posts.length, output: files.txt || files.md || files.json, jobDir: this.jobDir });
      this.log('采集完成');
      return { jobId: this.jobId, jobDir: this.jobDir, files };
    } catch (err) {
      this.status = this.stopped ? 'stopped' : 'error';
      await this.writeJob(null, err.message);
      this.emit({ type: 'error', message: err.message || String(err) });
      return { jobId: this.jobId, error: err.message };
    }
  }

  async runArticleBatch(first) {
    const maxArticles = Math.max(0, Number(this.cfg.maxArticles) || 0);
    const links = maxArticles > 0 ? (first.articleLinks || []).slice(0, maxArticles) : (first.articleLinks || []);
    this.title = first.title || this.title;
    this.batchState = { links, completed: [] };
    this.saveState('running');
    this.log(`批量模式：列表页发现 ${links.length} 篇文章，逐篇打开`);
    return await this.runBatchLoop();
  }

  async exportArticlePreview(page, index) {
    try {
      await exportArticle(this.jobDir, page, index, this.assetMap, this.cfg.format);
    } catch (e) {
      this.log(`文章 ${index} 预览导出失败：${e.message}`);
    }
  }

  async resumeArticleBatch() {
    if (!this.batchState) throw new Error('没有可恢复的批量任务');
    const done = (this.batchState.completed || []).length;
    this.log(`恢复批量任务：已完成 ${done}/${this.batchState.links.length} 篇`);
    return await this.runBatchLoop();
  }

  async runBatchLoop() {
    const links = this.batchState.links || [];
    const completed = new Set(this.batchState.completed || []);
    this.pages = [];

    // 已完成的文章从 pages/page_XXXX.json 恢复，保证最后能统一导出
    for (const idx of [...completed].sort((a, b) => a - b)) {
      const cache = path.join(this.jobDir, 'pages', `page_${String(idx).padStart(4, '0')}.json`);
      if (!fs.existsSync(cache)) { completed.delete(idx); continue; }
      try {
        const obj = JSON.parse(fs.readFileSync(cache, 'utf8'));
        if (this.isBadPage(obj.data)) {
          this.log(`缓存第 ${idx} 篇是异常页，重新抓取`);
          completed.delete(idx);
          continue;
        }
        this.pages.push({ page: idx, url: obj.url, data: obj.data });
        await this.exportArticlePreview({ page: idx, url: obj.url, data: obj.data }, idx);
      } catch (e) { completed.delete(idx); }
    }

    this.batchState.completed = [...completed];
    this.emit({ type: 'progress', done: completed.size, total: links.length });
    if (completed.size) this.log(`已恢复 ${completed.size} 篇，继续抓剩余文章`);

    for (let i = 0; i < links.length; i++) {
      const idx = i + 1;
      if (completed.has(idx)) continue;
      await this.checkpoint();
      const link = links[i];
      await this.delay();
      this.log(`文章 ${idx}/${links.length}：${link.text || link.url}`);
      let data;
      try {
        data = await this.loadAndExtract(link.url, idx);
      } catch (e) {
        this.log(`文章 ${idx} 加载失败（跳过，稍后可重试）：${e.message}`);
        continue;
      }
      if (!data || this.isBadPage(data)) {
        const reason = data ? '页面异常（数据库错误/空页面）' : '没有提取到内容';
        this.log(`文章 ${idx} ${reason}，稍后可重试`);
        this.failedItems = this.failedItems.filter(x => x.index !== idx);
        this.failedItems.push({ index: idx, url: link.url, reason });
        this.saveState('running');
        continue;
      }
      this.failedItems = this.failedItems.filter(x => x.index !== idx);
      this.pages.push({ page: idx, url: link.url, data });
      this.savePage(idx, link.url, data);
      await this.exportArticlePreview({ page: idx, url: link.url, data }, idx);
      completed.add(idx);
      this.batchState.completed = [...completed];
      this.saveState('running');
      this.emit({ type: 'progress', done: completed.size, total: links.length });
      this.log(`文章 ${idx}/${links.length}：${data.title || ''}（${(data.posts || []).length} 块）`);
    }

    if (!this.pages.length) throw new Error('列表页里的文章都没有提取到内容');
    await this.downloadAssets();
    const files = await exportArticles(this.jobDir, this.pages, this.assetMap, this.cfg.format, this.cfg.url);
    this.status = 'done';
    this.paused = false;
    this.saveState('done');
    await this.writeJob(files);
    this.emit({
      type: 'done',
      jobId: this.jobId,
      title: this.title,
      pages: this.pages.length,
      posts: this.pages.length,
      articles: this.pages.length,
      batch: true,
      issues: this.failedItems.length,
      output: files.index || files.dir,
      jobDir: this.jobDir
    });
    this.log(`批量采集完成：${this.pages.length} 篇文章` + (this.failedItems.length ? `，${this.failedItems.length} 篇异常待重试` : ''));
    return { jobId: this.jobId, jobDir: this.jobDir, files };
  }

  buildPlan(url, first) {
    const maxPages = Math.max(1, Number(this.cfg.maxPages) || 50);
    let start = Math.max(1, Number(this.cfg.start) || 1);
    let end = Math.max(0, Number(this.cfg.end) || 0);
    const total = Number(first.totalPages) || 0;
    const pattern = this.detectPattern(url, first);
    if (this.cfg.mode === 'single') return { start: 1, end: 1, pattern: null, reason: '单页模式' };
    if (this.cfg.mode === 'pages') {
      if (!end) end = total || maxPages;
      end = Math.min(end, maxPages);
      return { start, end, pattern, reason: `手动范围 ${start}-${end}` };
    }
    if (total > 1 || pattern || first.nextUrl) {
      if (!end) end = total || maxPages;
      end = Math.min(end, maxPages);
      if (start > end) start = 1;
      return { start, end, pattern, reason: total ? `自动识别 ${total} 页` : '按分页链接' };
    }
    return { start: 1, end: 1, pattern: null, reason: '未发现分页' };
  }

  detectPattern(url, first) {
    const discuz = url.match(/thread-(\d+)-(\d+)-(\d+)\.html/);
    if (discuz) {
      return { type: 'discuz', template: url.replace(/thread-(\d+)-\d+-(\d+)\.html/, 'thread-$1-{page}-$2') };
    }
    for (const link of (first.pageLinks || [])) {
      try {
        const u = new URL(link);
        if (u.searchParams.has('page')) {
          const t = new URL(url);
          t.searchParams.set('page', '{page}');
          return { type: 'query', template: t.href };
        }
        if (/\/page\/\d+/.test(u.pathname)) {
          const t = new URL(url);
          t.pathname = t.pathname.replace(/\/page\/\d+/, '/page/{page}');
          return { type: 'path', template: t.href };
        }
      } catch (e) { /* ignore */ }
    }
    return null;
  }

  urlForPage(page, plan, first) {
    if (page === 1) return this.cfg.url;
    if (plan.pattern) return plan.pattern.template.replace('{page}', String(page));
    if (page === 2 && first.nextUrl) return first.nextUrl;
    const prev = this.pages[this.pages.length - 1];
    if (prev && prev.data && prev.data.nextUrl) return prev.data.nextUrl;
    return '';
  }

  async loadAndExtract(url, page) {
    const cached = path.join(this.jobDir, 'pages', `page_${String(page).padStart(4, '0')}.json`);
    if (fs.existsSync(cached)) {
      try {
        const obj = JSON.parse(fs.readFileSync(cached, 'utf8'));
        if (!this.isBadPage(obj.data)) {
          this.log(`第 ${page} 页：使用缓存`);
          return obj;
        }
        this.log(`第 ${page} 页：缓存是异常页，删除后重新抓取`);
        fs.unlinkSync(cached);
      } catch (e) { /* ignore */ }
    }
    await this.ensureReady(url);
    await this.waitForLoginIfNeeded();
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const data = await this.win.webContents.executeJavaScript(EXTRACT_SCRIPT, true);
        if (data && data.posts && data.posts.length) return data;
        await sleep(1500);
      } catch (err) {
        this.log(`提取失败（重试 ${attempt + 1}/3）：${err.message}`);
        await sleep(1500);
      }
    }
    return null;
  }

  async waitForLoginIfNeeded() {
    let shown = false;
    for (let i = 0; i < 600; i++) {
      if (this.stopped) throw new Error('已停止');
      let st;
      try {
        st = await this.win.webContents.executeJavaScript(
          `({ pwd: !!document.querySelector('input[type="password"]'), text: (document.body ? document.body.innerText : '').slice(0, 1200) })`,
          true
        );
      } catch (e) { return; }
      if (!st.pwd) return;
      if (!shown) {
        this.win.show();
        this.win.focus();
        shown = true;
        this.emit({ type: 'needs-human', message: '页面需要登录，已打开浏览器，请在窗口里登录，程序会自动继续。' });
        this.log('检测到登录表单，请在弹出的浏览器里登录；程序会等待。');
      }
      if (i % 10 === 0) this.log('等待登录…');
      await sleep(3000);
    }
    throw new Error('等待登录超时');
  }

  isBadPage(data) {
    const title = String(data.title || '').trim();
    const posts = data.posts || [];
    const text = posts.map(p => p.contentText || '').join('\n').trim();
    if (/^(503|502|504|404|error|not found|just a moment|internal server error)$/i.test(title)) return true;
    if (BAD_PAGE_RE.test(title + '\n' + text.slice(0, 2000))) return true;
    const images = posts.reduce((n, p) => n + ((p.images || []).length), 0);
    if (text.length < 10 && images === 0) return true;
    return false;
  }

  looksLikeList(first) {
    const links = first.articleLinks || [];
    if (links.length < 8) return false;
    const u = String(this.cfg.url || '').toLowerCase();
    const title = String(first.title || '');
    return /(list|index|category|tag|archive|blog)/.test(u) ||
      /目录|列表|归档|文章列表|全部博文/.test(title) ||
      false;
  }

  retryPage() {
    this.retryRequested = true;
    this.log('收到“已处理验证，重试当前页”请求，正在重新加载…');
  }

  async ensureReady(url) {
    this.log(`打开：${url}`);
    await this.load(url);
    let shown = false;
    for (let i = 0; i < 200; i++) {
      if (this.stopped) throw new Error('已停止');
      if (this.retryRequested) {
        this.retryRequested = false;
        shown = false;
        this.log('重新加载当前页，检查验证是否通过…');
        try { await this.load(url); } catch (e) { /* ignore */ }
        continue;
      }
      let state;
      try {
        state = await this.win.webContents.executeJavaScript(
          `({ title: document.title || '', text: (document.body ? document.body.innerText : '').slice(0, 3000), hasContent: !!(document.querySelector('#postlist, article, main, .entry-content, .post-content, .article-content')) && document.body.innerText.trim().length > 300 })`,
          true
        );
      } catch (e) {
        await sleep(1000);
        continue;
      }
      const hay = `${state.title}\n${state.text}`;
      const challengeWord = /滑动验证|验证您是真人|请完成安全验证/.test(hay);
      // 有些文章正文本身带“验证”字样；只要已经有正文主体，就不要误判成验证页
      if (!CHALLENGE_RE.test(hay) || (state.hasContent && !challengeWord)) {
        if (shown) this.log('验证已通过，继续。');
        return;
      }
      if (!shown) {
        this.win.show();
        this.win.focus();
        shown = true;
        this.emit({ type: 'needs-human', message: '检测到登录/验证页面。请在弹出的“网迹 WebTrace · 浏览器”窗口里完成（不是 Edge），完成后点“重试当前页”。' });
        this.log('检测到登录/验证页面，请在弹出的浏览器里处理（滑块/登录），程序会等待。');
      }
      if (i % 10 === 0) this.log('等待人工处理验证…');
      await sleep(3000);
    }
    throw new Error('等待人工验证超时（10 分钟）；可点“重试当前页”或稍后恢复任务。');
  }

  load(url) {
    return new Promise((resolve, reject) => {
      const wc = this.win.webContents;
      let done = false;
      const finish = (err) => {
        if (done) return;
        done = true;
        this._loadAbort = null;
        clearTimeout(timer);
        wc.removeListener('did-finish-load', ok);
        wc.removeListener('did-fail-load', bad);
        if (err) reject(err); else resolve();
      };
      this._loadAbort = () => finish(new Error('已停止'));
      const ok = () => setTimeout(() => finish(), 900);
      const bad = (_e, code, desc, _u, isMain) => { if (isMain) finish(new Error(`加载失败 (${code}) ${desc}`)); };
      wc.once('did-finish-load', ok);
      wc.once('did-fail-load', bad);
      const timer = setTimeout(() => finish(new Error('页面加载超时')), 45000);
      wc.loadURL(url, { userAgent: UA }).catch(err => finish(err));
    });
  }

  async delay() {
    const min = Math.max(0.3, Number(this.cfg.minDelay) || 3);
    const max = Math.max(min, Number(this.cfg.maxDelay) || 6);
    await sleep((min + Math.random() * (max - min)) * 1000);
  }

  savePage(page, url, data) {
    const p = path.join(this.jobDir, 'pages', `page_${String(page).padStart(4, '0')}.json`);
    try { fs.writeFileSync(p, JSON.stringify({ page, url, data }, null, 2), 'utf8'); } catch (e) { /* ignore */ }
  }

  async downloadAssets() {
    if (!this.cfg.downloadAssets) return;
    const jobs = [];
    for (const pg of this.pages) {
      for (const post of (pg.data.posts || [])) {
        for (const url of (post.images || [])) jobs.push({ url, kind: 'image', page: pg.page, pid: post.pid });
        for (const att of (post.attachments || [])) jobs.push({ url: att.url, kind: 'attachment', page: pg.page, pid: post.pid, name: att.name });
      }
    }
    const unique = [];
    const seen = new Set();
    for (const j of jobs) {
      if (seen.has(j.url)) continue;
      seen.add(j.url);
      unique.push(j);
    }
    const limit = Math.max(0, Number(this.cfg.maxAssets) || 300);
    const list = unique.slice(0, limit).filter(item => {
      const a = this.assetMap[item.url];
      return !(a && a.status === 'ok' && a.local && fs.existsSync(path.join(this.jobDir, a.local)));
    });
    this.log(`资源：共 ${unique.length} 个唯一链接，本次需下载 ${list.length} 个`);
    this.emit({ type: 'asset-progress', done: 0, total: list.length });
    let ok = 0, fail = 0;
    for (let i = 0; i < list.length; i++) {
      await this.checkpoint();
      if (this.stopped) break;
      const item = list[i];
      try {
        const saved = await this.fetchAsset(item);
        this.assetMap[item.url] = { local: saved.local, kind: item.kind, status: 'ok', bytes: saved.bytes };
        ok++;
      } catch (err) {
        this.assetMap[item.url] = { local: '', kind: item.kind, status: 'failed', reason: err.message };
        fail++;
      }
      this.emit({ type: 'asset-progress', done: i + 1, total: list.length });
      if ((i + 1) % 10 === 0) this.log(`资源 ${i + 1}/${list.length}：成功 ${ok}，失败 ${fail}`);
      await sleep(500 + Math.random() * 500);
    }
    this.log(`资源下载完成：成功 ${ok}，失败 ${fail}`);
  }

  async fetchAsset(item) {
    const ses = this.win.webContents.session;
    const res = await ses.fetch(item.url, {
      headers: { Referer: this.pageUrlMap[item.page] || this.cfg.url, 'User-Agent': UA }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = res.headers.get('content-type') || '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 60 * 1024 * 1024) throw new Error('文件超过 60MB');
    if (/text\/html/i.test(ct)) {
      const preview = buf.slice(0, 3000).toString('utf8');
      if (/没有权限|请注册并登录|Access Denied/i.test(preview)) throw new Error('需要登录/权限');
      throw new Error('返回 HTML 而不是文件');
    }
    let ext = magicExt(buf) || extFromCt(ct);
    let name = '';
    if (item.kind === 'attachment') {
      const cd = res.headers.get('content-disposition') || '';
      const m = cd.match(/filename="?([^";]+)/i);
      if (m) name = decodeURIComponent(m[1]);
      if (!name) name = item.name || 'attachment';
      ext = ext || (name.includes('.') ? name.split('.').pop().toLowerCase() : 'bin');
    } else {
      ext = ext || 'bin';
    }
    const prefix = `p${String(item.page).padStart(4, '0')}`;
    let target;
    if (item.kind === 'image') {
      const n = (this.imgSeq[item.page] || 0) + 1;
      this.imgSeq[item.page] = n;
      target = path.join(this.jobDir, 'assets', 'images', `${prefix}_i${String(n).padStart(2, '0')}.${ext}`);
    } else {
      target = path.join(this.jobDir, 'assets', 'attachments', `${prefix}_a${item.pid}_${safeName(name.replace(/\.[^.]+$/, ''))}.${ext}`);
    }
    await fsp.writeFile(target, buf);
    return { local: path.relative(this.jobDir, target).split(path.sep).join('/'), bytes: buf.length };
  }

  buildDoc() {
    const posts = [];
    for (const pg of this.pages) {
      for (const p of (pg.data.posts || [])) {
        posts.push(Object.assign({}, p, { page: pg.page, pageUrl: pg.url }));
      }
    }
    return {
      meta: {
        title: this.title,
        url: this.cfg.url,
        site: this.pages[0] ? this.pages[0].data.site : '',
        mode: this.cfg.mode,
        pages: this.pages.length,
        posts: posts.length,
        createdAt: new Date().toISOString(),
        generator: '网迹 WebTrace 1.0'
      },
      posts,
      assets: this.assetMap
    };
  }

  async writeJob(files, error) {
    const info = {
      id: this.jobId,
      title: this.title,
      url: this.cfg.url,
      status: this.status,
      createdAt: this.createdAt,
      updatedAt: new Date().toISOString(),
      pages: this.pages.length,
      posts: this.pages.reduce((s, p) => s + ((p.data.posts || []).length), 0),
      total: this.batchState ? (this.batchState.links || []).length : 0,
      completed: this.batchState ? (this.batchState.completed || []).length : 0,
      batch: !!this.batchState,
      customName: this.customName,
      config: this.cfg,
      output: files ? (files.primary || files.index || files.dir || files.txt || files.md || files.json || '') : '',
      jobDir: this.jobDir,
      error: error || ''
    };
    try { fs.writeFileSync(path.join(this.jobDir, 'job.json'), JSON.stringify(info, null, 2), 'utf8'); } catch (e) { /* ignore */ }
  }

  showBrowser() {
    if (this.win) { this.win.show(); this.win.focus(); }
  }

  stop() {
    this.stopped = true;
    this.paused = false;
    this.status = 'stopped';
    this.saveState('stopped');
    if (this._loadAbort) { try { this._loadAbort(); } catch (e) { /* ignore */ } }
    if (this.win) { try { this.win.webContents.stop(); this.win.close(); } catch (e) { /* ignore */ } }
    this.emit({ type: 'stopped' });
    this.log('已停止。任务已保存，可在最近任务里点“继续”从断点接着跑。');
  }
}

module.exports = { JobRunner };
