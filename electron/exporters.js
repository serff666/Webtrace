const fs = require('fs');
const path = require('path');

function localize(text, assets, style) {
  let out = String(text || '');
  out = out.replace(/\[图片\]\s+(\S+)/g, (m, url) => {
    const a = assets[url];
    if (!a || !a.local) return m;
    return style === 'md' ? `![](${a.local})` : `\\includegraphics[width=\\linewidth]{${a.local}}`;
  });
  out = out.replace(/\[附件\]\s+(.*?)\s+\((https?:\/\/[^)]+)\)/g, (m, name, url) => {
    const a = assets[url];
    if (!a || !a.local) return m;
    return style === 'md' ? `[${name}](${a.local})` : `\\attachfile{${a.local}}`;
  });
  return out;
}

function headerLines(doc) {
  const m = doc.meta;
  return [
    m.title || '未命名页面',
    '='.repeat(72),
    `站点　　：${m.site || ''}`,
    `地址　　：${m.url}`,
    `采集页数：${m.pages}`,
    `内容块　：${m.posts}`,
    `采集时间：${m.createdAt}`,
    `生成工具：${m.generator}`,
    '='.repeat(72),
    ''
  ];
}

function buildTxt(doc) {
  const lines = [
    '% 图片：\\includegraphics[width=\\linewidth]{assets/...}',
    '% 附件：\\attachfile{assets/...}',
    '% 编译请加载 graphicx、attachfile；路径相对于本文件。',
    ''
  ];
  lines.push(...headerLines(doc));
  for (const p of doc.posts) {
    const floor = p.floor || 1;
    const who = p.author ? `${p.author}${p.uid ? `（UID ${p.uid}）` : ''}` : '匿名';
    lines.push(`【第 ${floor} 楼】${who}`);
    if (p.time) lines.push(`时间：${p.time}`);
    if (p.pageUrl) lines.push(`页面：${p.pageUrl}`);
    lines.push('-'.repeat(72));
    lines.push(localize(p.contentText || '', doc.assets, 'tex'));
    lines.push('');
  }
  lines.push('='.repeat(72));
  lines.push('（全文完）');
  return lines.join('\n') + '\n';
}

function buildMarkdown(doc) {
  const m = doc.meta;
  const lines = [
    `# ${m.title || '未命名页面'}`,
    '',
    `> 来源：${m.url}`,
    `> 站点：${m.site} · 页数：${m.pages} · 内容块：${m.posts}`,
    `> 采集：${m.createdAt} · 生成：${m.generator}`,
    ''
  ];
  for (const p of doc.posts) {
    const who = p.author ? `${p.author}${p.uid ? `（UID ${p.uid}）` : ''}` : '匿名';
    lines.push(`## 第 ${p.floor || 1} 楼 · ${who}`);
    if (p.time) lines.push(`*${p.time}*`);
    lines.push('');
    lines.push(localize(p.contentText || '', doc.assets, 'md'));
    lines.push('');
  }
  return lines.join('\n') + '\n';
}

function slugify(text) {
  return String(text || 'article')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^[._ ]+|[._ ]+$/g, '')
    .slice(0, 60) || 'article';
}

async function exportArticle(jobDir, page, index, assets, format) {
  const data = page.data || {};
  const title = data.title || `article_${index}`;
  const dirName = `${String(index).padStart(3, '0')}_${slugify(title)}`;
  const dir = path.join(jobDir, 'articles', dirName);
  // 同一编号只保留当前标题一个目录，清掉旧标题/旧错误页目录
  try {
    const articlesDir = path.join(jobDir, 'articles');
    const prefix = `${String(index).padStart(3, '0')}_`;
    for (const name of fs.readdirSync(articlesDir)) {
      const full = path.join(articlesDir, name);
      if (name.startsWith(prefix) && full !== dir) {
        fs.rmSync(full, { recursive: true, force: true });
      }
    }
  } catch (e) { /* ignore */ }
  fs.mkdirSync(dir, { recursive: true });

  const adjusted = {};
  for (const [url, a] of Object.entries(assets || {})) {
    adjusted[url] = Object.assign({}, a, { local: a.local ? '../../' + a.local : '' });
  }
  const posts = (data.posts || []).map(p => Object.assign({}, p, { page: 1, pageUrl: page.url }));
  const doc = {
    meta: {
      title,
      url: page.url,
      site: data.site || '',
      mode: 'article',
      pages: 1,
      posts: posts.length,
      createdAt: new Date().toISOString(),
      generator: '网迹 WebTrace 1.0'
    },
    posts,
    assets: adjusted
  };
  const files = await exportJob(dir, doc, format);
  return { index, title, url: page.url, dir, file: files.txt };
}

async function exportArticles(jobDir, pages, assets, format, sourceUrl) {
  const articlesDir = path.join(jobDir, 'articles');
  fs.mkdirSync(articlesDir, { recursive: true });
  const list = [];
  for (let i = 0; i < pages.length; i++) {
    const a = await exportArticle(jobDir, pages[i], i + 1, assets, format);
    list.push(a);
    console.log(`[batch] ${i + 1}/${pages.length} ${a.title}`);
  }

  const indexLines = [
    `# 批量下载：${pages.length} 篇文章`,
    '',
    `源列表：${sourceUrl || ''}`,
    `生成：${new Date().toISOString()} · 网迹 WebTrace`,
    '',
    '| # | 标题 | 原文 | 本地文件 |',
    '| --- | --- | --- | --- |'
  ];
  for (const a of list) {
    const rel = path.relative(jobDir, a.file).split(path.sep).join('/');
    indexLines.push(`| ${a.index} | ${a.title.replace(/\|/g, '\\|')} | ${a.url} | [result.txt](<${rel}>) |`);
  }
  const index = path.join(jobDir, 'index.md');
  fs.writeFileSync(index, indexLines.join('\n') + '\n', 'utf8');
  return { dir: articlesDir, index, articles: list };
}

async function exportJob(jobDir, doc, format) {
  const files = {};
  const dataPath = path.join(jobDir, 'data.json');
  fs.writeFileSync(dataPath, JSON.stringify(doc, null, 2), 'utf8');
  files.json = dataPath;

  const txtPath = path.join(jobDir, 'result.txt');
  fs.writeFileSync(txtPath, buildTxt(doc), 'utf8');
  files.txt = txtPath;

  const mdPath = path.join(jobDir, 'result.md');
  fs.writeFileSync(mdPath, buildMarkdown(doc), 'utf8');
  files.md = mdPath;

  const primary = format === 'md' ? mdPath : format === 'json' ? dataPath : txtPath;
  files.primary = primary;
  return files;
}

module.exports = { exportJob, exportArticles, exportArticle, localize };
