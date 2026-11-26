// 注入到页面里执行的提取脚本。返回纯对象，由主进程接收。
// 兼容 Discuz 论坛（帖子楼层）与通用文章页（正文启发式）。

const EXTRACT_SCRIPT = String.raw`
(() => {
  const abs = (u) => {
    try { return new URL(u, document.baseURI).href; } catch (e) { return ''; }
  };
  const cleanText = (s) => (s || '')
    .replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

  const SKIP_TAGS = new Set(['script','style','noscript','iframe','svg','form','button','input','select','textarea']);

  const imageUrl = (img) => {
    let src = img.getAttribute('file') || img.getAttribute('zoomfile') || img.getAttribute('data-src') || img.getAttribute('src') || '';
    if (!src) return '';
    src = src.replace(/&amp;/g, '&').replace(/¬humb=/g, '&nothumb=');
    if (/^data:|^\/\/data:|base64,/i.test(src)) return '';
    if (/smiley|\/smiley\//i.test(src)) return '';
    if (!img.getAttribute('file') && /static\/image\/(filetype|common|editor|attach)/i.test(src)) return '';
    return abs(src);
  };

  const nodeText = (node) => {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue || '';
    if (node.nodeType !== 1) return '';
    const tag = (node.tagName || '').toLowerCase();
    if (SKIP_TAGS.has(tag)) return '';
    if (tag === 'br') return '\n';
    if (tag === 'img') {
      const u = imageUrl(node);
      return u ? '[图片] ' + u : '';
    }
    if (tag === 'a') {
      const href = node.getAttribute('href') || '';
      const text = (node.innerText || '').trim();
      if (!href || href.startsWith('javascript:') || href === '#') return text;
      if (/mod=attachment|action=download/i.test(href) || /\.(pdf|zip|rar|7z|docx?|xlsx?|pptx?|txt|gjf|log|out|inp|com|tar|gz)([?#]|$)/i.test(href)) {
        if (/^(下载附件|Download|下载)$/i.test(text)) return '';
        if (!text && node.querySelector('img')) return nodeText(node.querySelector('img'));
        return '[附件] ' + (text || '附件') + ' (' + abs(href) + ')';
      }
      const url = abs(href);
      if (!text) return url;
      if (text === url || url.indexOf(text) >= 0) return text;
      return text + ' (' + url + ')';
    }

    let inner = '';
    for (const ch of node.childNodes) inner += nodeText(ch);

    if (tag === 'blockquote') {
      const lines = inner.trim().split('\n').map(l => l ? '> ' + l : '>');
      return '\n' + lines.join('\n') + '\n';
    }
    if (tag === 'pre' || tag === 'code') return '\n[code]\n' + inner.trim() + '\n[/code]\n';
    if (tag === 'li') return '\n- ' + inner.trim() + '\n';
    if (['div','p','table','tr','ul','ol','section','article','header','footer','h1','h2','h3','h4','h5','h6','center'].includes(tag)) {
      return '\n' + inner + '\n';
    }
    return inner;
  };

  const collectAssets = (root) => {
    const images = [], attachments = [], seen = new Set();
    root.querySelectorAll('img').forEach(img => {
      const u = imageUrl(img);
      if (u && !seen.has(u)) { seen.add(u); images.push(u); }
    });
    root.querySelectorAll('a[href]').forEach(a => {
      const href = a.getAttribute('href') || '';
      if (!/mod=attachment|action=download/i.test(href) && !/\.(pdf|zip|rar|7z|docx?|xlsx?|pptx?|txt|gjf|log|out|inp|com|tar|gz)([?#]|$)/i.test(href)) return;
      const text = (a.innerText || '').trim();
      if (/^(下载附件|Download|下载)$/i.test(text)) return;
      const u = abs(href);
      if (!u || seen.has(u)) return;
      seen.add(u);
      attachments.push({ url: u, name: text || '附件' });
    });
    return { images, attachments };
  };

  const cleanClone = (el) => {
    const c = el.cloneNode(true);
    c.querySelectorAll('script,style,noscript,iframe,svg,form,button,input,select,textarea,nav,aside,footer,.ad,.ads,.advert,.share,.related,.comment-respond,.sidebar').forEach(n => n.remove());
    return c;
  };

  const isDiscuz = !!document.querySelector('#postlist') && document.querySelectorAll('div[id^="post_"]').length > 0;
  const site = location.hostname;
  let result = {
    ok: true,
    url: location.href,
    site,
    title: '',
    author: '',
    date: '',
    isDiscuz,
    posts: [],
    pageLinks: [],
    articleLinks: [],
    nextUrl: '',
    totalPages: 0
  };

  if (isDiscuz) {
    const t = document.querySelector('#thread_subject');
    result.title = (t ? t.innerText : document.title.split(' - ')[0] || '').trim();
    const bread = [...document.querySelectorAll('#pt a')].map(a => a.innerText.trim()).filter(Boolean);
    if (bread.length >= 2) result.author = bread[bread.length - 2];

    document.querySelectorAll('div[id^="post_"]').forEach((div, idx) => {
      if (!/^post_\d+$/.test(div.id || '')) return;
      const content = div.querySelector('td.t_f[id^="postmessage_"]');
      if (!content) return;
      const clone = cleanClone(content);
      const assets = collectAssets(clone);
      const authorEl = div.querySelector('td.pls .authi a.xw1') || div.querySelector('.authi a.xw1');
      const href = authorEl ? (authorEl.getAttribute('href') || '') : '';
      const uidMatch = href.match(/uid=(\d+)/);
      const timeEl = div.querySelector('em[id^="authorposton"]');
      let time = timeEl ? timeEl.innerText.trim() : '';
      time = time.replace(/^(发表于|Post on)\s*/i, '');
      result.posts.push({
        pid: div.id.slice(5),
        author: authorEl ? authorEl.innerText.trim() : '匿名',
        uid: uidMatch ? uidMatch[1] : '',
        time,
        floor: idx + 1,
        contentText: cleanText(nodeText(clone)),
        contentHtml: clone.innerHTML,
        images: assets.images,
        attachments: assets.attachments
      });
    });

    const bodyText = document.body ? document.body.innerText : '';
    const m = bodyText.match(/共\s*(\d+)\s*(?:pages|页)/i) || bodyText.match(/\/\s*(\d+)\s*pages/i);
    if (m) result.totalPages = parseInt(m[1], 10) || 0;
    result.pageLinks = [...document.querySelectorAll('div.pg a[href]')]
      .map(a => abs(a.getAttribute('href'))).filter(Boolean);
    const next = document.querySelector('a.nxt, a[rel="next"]');
    if (next) result.nextUrl = abs(next.getAttribute('href'));
  } else {
    const og = document.querySelector('meta[property="og:title"]');
    const h1 = document.querySelector('h1');
    result.title = (og ? og.content : '') || (h1 ? h1.innerText.trim() : '') || document.title || '';
    const authorMeta = document.querySelector('meta[name="author"], meta[property="article:author"]');
    result.author = authorMeta ? (authorMeta.content || '') : '';
    const dateMeta = document.querySelector('meta[property="article:published_time"], time[datetime]');
    result.date = dateMeta ? (dateMeta.content || dateMeta.getAttribute('datetime') || '') : '';

    const candidates = [...document.querySelectorAll('article,main,[role="main"],.article-content,.entry-content,.post-content,.markdown-body,#content,.content,.article,.post,section')];
    let best = null, bestScore = -1;
    for (const el of candidates) {
      if (!el || !el.innerText || el.innerText.trim().length < 180) continue;
      const textLen = el.innerText.trim().length;
      const linkLen = [...el.querySelectorAll('a')].reduce((s, a) => s + (a.innerText || '').length, 0);
      const navPenalty = el.querySelectorAll('nav,aside,footer').length * 400;
      const score = textLen - linkLen * 2.2 - navPenalty;
      if (score > bestScore) { bestScore = score; best = el; }
    }
    if (!best) best = document.querySelector('article') || document.body;
    const clone = cleanClone(best);
    const assets = collectAssets(clone);
    result.posts.push({
      pid: 'page',
      author: result.author,
      uid: '',
      time: result.date,
      floor: 1,
      contentText: cleanText(nodeText(clone)),
      contentHtml: clone.innerHTML,
      images: assets.images,
      attachments: assets.attachments
    });

    const links = [...document.querySelectorAll('a[href]')];
    const nums = [];
    for (const a of links) {
      const txt = (a.innerText || '').trim();
      if (/^\d{1,4}$/.test(txt)) {
        const u = abs(a.getAttribute('href'));
        if (u && u !== location.href) {
          nums.push({ n: parseInt(txt, 10), url: u });
        }
      }
    }
    if (nums.length) {
      result.totalPages = Math.max(...nums.map(x => x.n));
      result.pageLinks = [...new Set(nums.sort((a, b) => a.n - b.n).map(x => x.url))];
    }
    const next = document.querySelector('a[rel="next"], a.next, a.pagination-next, .next a, a[aria-label*="Next" i], a[aria-label*="下一页"]');
    if (next) result.nextUrl = abs(next.getAttribute('href'));
    if (!result.nextUrl) {
      const n = links.find(a => /下一页|next\s*page|next ›|›/i.test((a.innerText || '').trim()));
      if (n) result.nextUrl = abs(n.getAttribute('href'));
    }

    // 列表页：收集同站文章链接，供“批量进入每篇”使用
    const linkRoot = best || document.body;
    const seen = new Set();
    for (const a of linkRoot.querySelectorAll('a[href]')) {
      if (a.closest('nav,header,footer,aside,.sidebar,.menu,.pagination,.pager,.breadcrumb')) continue;
      const href = a.getAttribute('href') || '';
      if (!href || href.startsWith('javascript:') || href === '#') continue;
      const u = abs(href);
      if (!/^https?:/i.test(u)) continue;
      try { if (new URL(u).hostname !== location.hostname) continue; } catch (e) { continue; }
      if (u.split('#')[0] === location.href.split('#')[0]) continue;
      if (/\.(jpe?g|png|gif|webp|svg|pdf|zip|rar|7z|docx?|xlsx?|pptx?|css|js|xml|ico)([?#]|$)/i.test(u)) continue;
      const text = (a.innerText || '').trim();
      if (text.length < 5) continue;
      if (/^(首页|上一页|下一页|上一篇|下一篇|更多|分类|归档|关于|登录|注册|RSS|评论|标签)/.test(text)) continue;
      if (seen.has(u)) continue;
      seen.add(u);
      result.articleLinks.push({ url: u, text: text.slice(0, 120) });
    }
    result.articleLinks = result.articleLinks.slice(0, 2000);
  }

  result.pageLinks = [...new Set(result.pageLinks)].slice(0, 300);
  return result;
})()
`;

module.exports = { EXTRACT_SCRIPT };
