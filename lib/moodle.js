// Reading Moodle: course structure, default selection, and one fetcher per
// activity type. Needs DOMParser, so it runs in pages and in the offscreen
// document, not in the service worker.
(function (MH) {
  'use strict';
  const { MHError, itemKey, squash, sanitizeFilename, fetchRetry, fetchHtml, looksLikeLogin, isFileResponse } = MH;

  const ACTIVITY_RE = /\/mod\/([a-z0-9]+)\/view\.php\?(?:[^#]*&)?id=(\d+)/;
  const FILE_LINK_RE = /\/pluginfile\.php\/([^?#]+\/[^/?#]+)/;
  const KNOWN_TYPES = new Set(['resource', 'folder', 'assign', 'url', 'page', 'book', 'forum', 'quiz', 'lesson', 'choice', 'feedback', 'workshop', 'wiki', 'chat', 'glossary', 'scorm', 'h5pactivity']);
  const ALWAYS_OFF_TYPES = new Set(['forum', 'chat', 'feedback', 'choice', 'wiki', 'glossary']);
  const INTRO_OFF_TYPES = new Set(['url']);
  const STREAM_HOSTS = [
    'zoom.us', 'panopto', 'kaltura', 'mediasite', 'youtube.com', 'youtu.be', 'vimeo.com', 'dailymotion', 'twitch.tv',
    'teams.microsoft.com', 'meet.google.com', 'meet.goto.com', 'gotomeeting.com', 'goto.com', 'webex.com', 'meet.jit.si', 'whereby.com', 'bigbluebutton',
    'sharepoint.com', 'onedrive', 'drive.google.com', 'docs.google.com', 'dropbox.com', 'box.com',
    'facebook.com', 'instagram.com', 'tiktok.com',
  ];
  const MOODLE_HOST = 'moodlearn.ariel.ac.il';
  const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
  const isStreamingUrl = (u) => { const h = hostOf(u); return !!h && STREAM_HOSTS.some((s) => (s.includes('.') ? h === s || h.endsWith('.' + s) : h.includes(s))); };
  // Only hosts in the manifest can be fetched; anything else is kept as a link.
  const isAllowedHost = (u) => { const h = hostOf(u); return h === 'ariel.ac.il' || h.endsWith('.ariel.ac.il'); };

  function parseHtml(html, url) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    // Without this, relative links resolve against the extension's own address.
    if (url && !doc.querySelector('base[href]')) {
      const base = doc.createElement('base');
      base.href = url;
      doc.head.prepend(base);
    }
    return doc;
  }

  // Visible text without Moodle's buttons, menus and screen-reader extras.
  const UI_NOISE = 'button, select, input, script, style, [role="button"], [role="menu"], [role="menuitem"], .accesshide, .visually-hidden, .sr-only, [aria-hidden="true"], .dropdown, .dropdown-menu, .actions, .editing_section, .section-actions, .activity-actions, .activity-action-menu, .menu-action, .icon, .mh-row-controls';
  function cleanText(el) {
    if (!el) return '';
    const clone = el.cloneNode(true);
    clone.querySelectorAll(UI_NOISE).forEach((n) => n.remove());
    return squash(clone.textContent);
  }

  const SECTION_TITLE_SELECTORS = [
    '[data-region="section-title"] [data-action="edit"]', '[data-region="section-title"] a', '[data-region="section-title"]',
    '.section-title-content .inplaceeditable', '.section-title-content', '.section-title', '.sectiontitle',
    'h3.sectionname > a', 'h3.sectionname', '.sectionname', 'h3',
  ];
  function firstText(root, selectors, max = Infinity) {
    for (const sel of selectors) {
      const text = cleanText(root.querySelector(sel));
      if (text && text.length < max) return text;
    }
    return '';
  }

  function extractCourse(doc, courseUrl) {
    const courseName = cleanText(doc.querySelector('.page-header-headings h1, header h1, h1')) || squash(doc.title) || 'course';
    let courseId = '';
    try { courseId = new URL(courseUrl).searchParams.get('id') || ''; } catch {}
    courseId = courseId || doc.body?.className.match(/\bcourse-(\d+)\b/)?.[1] || doc.querySelector('[data-courseid]')?.getAttribute('data-courseid') || '';

    const sections = [];
    const seen = new Set();
    let idx = 0;
    const collect = (root, sectionName, intro) => {
      const items = [];
      for (const a of root.querySelectorAll('a[href]')) {
        const m = a.href.match(ACTIVITY_RE);
        let item;
        if (m && KNOWN_TYPES.has(m[1])) {
          item = { type: m[1], id: m[2], name: firstText(a, ['.instancename', '.activityname', '.activitytitle', '.aalink']) || cleanText(a)
            || firstText(a.closest('.activity, li') || a, ['.instancename', '.activityname']) || `${m[1]}_${m[2]}` };
        } else if (FILE_LINK_RE.test(a.href) && isAllowedHost(a.href) && !a.closest('.modtype_folder, .modtype_assign')) {
          // A file linked from text on the course page. (Folders and
          // assignments bring their own files.)
          item = { type: 'file', id: a.href.match(FILE_LINK_RE)[1], name: cleanText(a) || MH.filenameFromUrl(a.href) };
        } else continue;
        if (seen.has(itemKey(item))) continue;
        seen.add(itemKey(item));
        items.push({ idx: idx++, ...item, url: a.href, section: sectionName, sectionIdx: sections.length, ...(intro ? { intro } : {}) });
      }
      return items;
    };
    for (const sec of doc.querySelectorAll('li.section.main, li[id^="section-"], section.section.main, [data-region="course-section"]')) {
      const name = firstText(sec, SECTION_TITLE_SELECTORS, 200) || `קטע ${sections.length + 1}`;
      // The general section on top is number 0, also when others are empty.
      const number = sec.dataset.number ?? sec.id.match(/^section-(\d+)$/)?.[1] ?? sections.length;
      const items = collect(sec, name, +number === 0);
      if (items.length) sections.push({ name, items });
    }
    if (!sections.length) {
      const items = collect(doc.querySelector('#region-main, [role="main"]') || doc.body, 'כללי');
      if (items.length) sections.push({ name: 'כללי', items });
    }
    return { courseName, courseId, courseUrl, sections };
  }

  const SECTION_LIMIT = 100;
  async function scanCourse(courseUrl, opts = {}) {
    const { html, url } = await fetchHtml(courseUrl, opts);
    const doc = parseHtml(html, url);
    const course = extractCourse(doc, courseUrl);
    // Some courses show one section per page, and the front page only links
    // to them. Read those pages too, and keep what the front page did not have.
    const links = new Map();
    for (const a of doc.querySelectorAll('#region-main a[href], [role="main"] a[href]')) {
      const m = a.href.match(/\/course\/section\.php\?(?:[^#]*&)?id=\d+/) || a.href.match(/\/course\/view\.php\?(?=[^#]*\bsection=[1-9])[^#]*/);
      const to = a.href.split('#')[0];
      if (m && !links.get(to) && new URL(to).origin === new URL(url).origin && (!/view\.php/.test(m[0]) || new URL(to).searchParams.get('id') === course.courseId)) links.set(to, cleanText(a));
    }
    const seen = new Set(course.sections.flatMap((s) => s.items.map(itemKey)));
    course.missing = []; // sections that could not be read: must be said, not skipped
    const pages = await MH.pool([...links], 4, async ([href, name], i) => {
      try {
        if (i >= SECTION_LIMIT) throw new Error('too many sections');
        const p = await fetchHtml(href, opts);
        return extractCourse(parseHtml(p.html, p.url), courseUrl);
      } catch (e) {
        if (e.code === 'cancelled' || e.code === 'auth') throw e;
        course.missing.push({ name: name || href, message: e.message });
        return null;
      }
    });
    for (const s of pages.flatMap((p) => p?.sections || [])) {
      const items = s.items.filter((it) => !seen.has(itemKey(it)) && seen.add(itemKey(it)));
      if (!items.length) continue;
      const at = course.sections.find((x) => x.name === s.name);
      if (at) at.items.push(...items); else course.sections.push({ name: s.name, items });
    }
    course.sections.forEach((s, i) => s.items.forEach((it) => { it.sectionIdx = i; it.section = s.name; }));
    course.sections.flatMap((s) => s.items).forEach((it, i) => { it.idx = i; });
    return course;
  }

  // ----- Selection rules -----
  function defaultChecked(item, settings) {
    const wanted = settings?.fileTypes?.[item.type === 'file' ? 'resource' : item.type];
    if (wanted === false) return false;
    if (ALWAYS_OFF_TYPES.has(item.type)) return wanted === true;
    return !(item.intro && INTRO_OFF_TYPES.has(item.type));
  }
  function isSeen(prev, item) {
    return !!prev?.known?.includes(itemKey(item)) || !!prev?.items?.some((p) => p.type === item.type && p.id === item.id);
  }
  // 'new' = wasn't downloaded last time; 'optional' = a type that is skipped
  // by default, so calling it "new" would be misleading.
  function diffStatus(prev, item, checkedByDefault) {
    if (!prev?.items?.length || isSeen(prev, item)) return '';
    return checkedByDefault ? 'new' : 'optional';
  }

  // ----- Fetching files -----
  // ctx: { signal, settings, shareMode, urlTraces }. Every fetcher returns
  // [{ path, blob } | { kind: 'link'|'recording'|'event'|'problem'|'print', ... }].
  const withRedirect = (url) => url + (url.includes('?') ? '&' : '?') + 'redirect=1';

  async function fetchFile(url, ctx, title) {
    const res = await fetchRetry(url, {}, { signal: ctx.signal });
    // Other university sites have logins of their own.
    if (looksLikeLogin(res.url)) throw hostOf(url) === MOODLE_HOST ? new MHError('auth', 'login required') : new Error('login on another site');
    if (!res.ok) throw new MHError('http', `HTTP ${res.status}`);
    // A web page in place of the file: no access to an old course, for one.
    if (isWebPage(res)) { res.body?.cancel().catch(() => {}); throw new MHError('no-file', 'no file on the page'); }
    return { ...(await readFile(res, title, ctx)), res };
  }
  const isWebPage = (res) => /text\/html/i.test(res.headers.get('Content-Type') || '') && !/pluginfile\.php/.test(res.url) && !/attachment/i.test(res.headers.get('Content-Disposition') || '');
  async function readFile(res, title, ctx) {
    let blob;
    try { blob = await MH.bodyBlob(res); } catch (e) {
      if (ctx.signal?.aborted) throw new MHError('cancelled');
      throw new MHError('network', 'connection dropped');
    }
    const ct = res.headers.get('Content-Type') || '';
    let name = MH.filenameFromDisposition(res.headers.get('Content-Disposition')) || MH.filenameFromUrl(res.url)
      || (sanitizeFilename(title) || 'file') + (MH.extFromContentType(ct) || MH.extFromUrl(res.url));
    name = ctx.settings?.smartNames === false ? sanitizeFilename(name) : MH.smartFilename(name, title);
    return { path: name || 'file', blob };
  }

  async function fetchResource(item, ctx) {
    let res = await fetchRetry(withRedirect(item.url), {}, { signal: ctx.signal });
    if (!res.ok) throw new MHError('http', `HTTP ${res.status}`);
    if (isWebPage(res)) {
      const html = await MH.bodyText(res);
      if (looksLikeLogin(res.url, html)) throw new MHError('auth', 'login required');
      const doc = parseHtml(html, res.url);
      const main = doc.querySelector('#region-main, [role="main"]') || doc.body;
      const el = main.querySelector('.resourceworkaround a[href*="pluginfile.php"], object[data*="pluginfile.php"], iframe[src*="pluginfile.php"], embed[src*="pluginfile.php"], video source[src*="pluginfile.php"], audio source[src*="pluginfile.php"], a[href*="pluginfile.php"], img[src*="pluginfile.php"]');
      const fileUrl = el && (el.href || el.data || el.src);
      if (!fileUrl) throw new MHError('no-file', 'no file on the page');
      const f = await fetchFile(fileUrl, ctx, item.name);
      return [{ path: f.path, blob: f.blob }];
    }
    return [await readFile(res, item.name, ctx)];
  }

  // Downloads a list of attachments; a file that fails is reported, not lost.
  async function fetchAttachments(urls, folder, ctx) {
    const out = [];
    const used = new Set();
    const results = await MH.pool([...new Set(urls)], 3, async (url) => {
      try {
        const f = await fetchFile(url, ctx);
        return { path: f.path, blob: f.blob };
      } catch (e) {
        if (e.code === 'cancelled' || e.code === 'auth') throw e;
        return { kind: 'problem', name: MH.filenameFromUrl(url) || url, message: e.message };
      }
    });
    for (const r of results) out.push(r.kind ? r : { ...r, path: MH.uniquePath(used, `${folder}/${r.path}`) });
    return out;
  }
  const hrefs = (root, sel) => [...root.querySelectorAll(sel)].map((a) => a.href).filter(Boolean);

  // A short fingerprint of what a folder, an assignment or a page holds. A
  // different one next time means the lecturer added or replaced something.
  const PAGE_CONTENT = '[role="main"] .box.generalbox, #region-main .no-overflow, #region-main';
  const hasPrint = (item) => item.type === 'folder' || item.type === 'assign' || item.type === 'page';
  function printOf(type, doc) {
    const root = (type === 'page' && doc.querySelector(PAGE_CONTENT)) || doc.querySelector('#region-main, [role="main"]') || doc.body;
    const all = [...new Set(hrefs(root, 'a[href*="pluginfile.php"]').map((u) => u.split('?')[0]))].sort();
    let n = 5381;
    for (const c of all.join('\n') + (type === 'page' ? cleanText(root) : '')) n = (Math.imul(n, 33) ^ c.codePointAt(0)) >>> 0;
    return `${all.length}.${n.toString(36)}`;
  }
  async function contentPrint(item, opts) {
    const { html, url } = await fetchHtml(item.url, opts);
    return printOf(item.type, parseHtml(html, url));
  }

  async function fetchFolder(item, ctx) {
    const origin = new URL(item.url).origin;
    try {
      const res = await fetchRetry(`${origin}/mod/folder/download_folder.php?id=${item.id}`, {}, { signal: ctx.signal });
      const ct = (res.headers.get('Content-Type') || '').toLowerCase();
      if (res.ok && !ct.includes('text/html')) {
        const blob = await MH.bodyBlob(res);
        const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
        if (head[0] === 0x50 && head[1] === 0x4b) {
          const name = sanitizeFilename(MH.filenameFromDisposition(res.headers.get('Content-Disposition'))) || `${sanitizeFilename(item.name) || 'folder'}.zip`;
          const print = await contentPrint(item, { signal: ctx.signal }).catch((e) => { if (e.code === 'cancelled') throw e; return ''; });
          return [{ path: name, blob }, { kind: 'print', print }];
        }
      } else { try { await res.body?.cancel(); } catch {} }
    } catch (e) { if (e.code === 'cancelled') throw e; }
    // The teacher disabled "download folder", so collect the files one by one.
    const { html, url } = await fetchHtml(item.url, { signal: ctx.signal });
    const doc = parseHtml(html, url);
    const out = await fetchAttachments(hrefs(doc.querySelector('#region-main, [role="main"]') || doc, 'a[href*="pluginfile.php"]'), sanitizeFilename(item.name) || `folder_${item.id}`, ctx);
    if (!out.length) throw new MHError('empty', 'empty or blocked folder');
    out.push({ kind: 'print', print: printOf('folder', doc) });
    return out;
  }

  const SUBMISSION_DIR = '_הגשות שלי';
  async function fetchAssign(item, ctx) {
    const { html, url } = await fetchHtml(item.url, { signal: ctx.signal });
    const doc = parseHtml(html, url);
    const folder = sanitizeFilename(item.name) || `assign_${item.id}`;
    const all = hrefs(doc, 'a[href*="pluginfile.php"]');
    const out = await fetchAttachments(all.filter((h) => /\/introattachment\/|\/mod_assign\/intro/.test(h)), folder, ctx);
    if (!ctx.shareMode) {
      out.push(...await fetchAttachments(all.filter((h) => /\/assignsubmission_file\/|\/submission_files\//.test(h)), `${folder}/${SUBMISSION_DIR}`, ctx));
      out.push(...await fetchAttachments(all.filter((h) => /\/assignfeedback_\w+\//.test(h)), `${folder}/_משוב`, ctx));
    }
    const intro = doc.querySelector('.activity-description, #intro, [data-region="activity-description"], .box.generalbox');
    if (cleanText(intro).length > 2 || intro?.querySelector('img')) out.push(await pageFile(`${folder}/הנחיות.html`, item.name, intro, ctx));
    out.push({ kind: 'print', print: printOf('assign', doc) });
    const due = extractAssignDue(doc);
    if (due) {
      out.push({ kind: 'event', event: { uid: `assign-${item.id}@moodle-hoarder`, summary: item.name, start: due, url: item.url, description: item.name } });
    }
    return out;
  }

  const DUE_RE = /מועד\s+אחרון|תאריך\s+אחרון|תאריך\s+(?:ה)?הגשה|מועד\s+(?:ה)?הגשה|יש\s+להגיש|\bdue\b|\bcloses?\b|cut[-\s]?off|deadline/i;
  const OPEN_RE = /נפתח|פתיחה|זמין\s+מ|\bopen(?:s|ed)?\b|available\s+from/i;
  function extractAssignDue(doc) {
    const scopeText = (el) => el.closest('[data-region="activity-date"], .activity-date, .activity-dates > div, tr, li')?.textContent || el.parentElement?.textContent || '';
    const labelled = (el) => { const s = scopeText(el); return DUE_RE.test(s) && !(OPEN_RE.test(s) && !/\bdue\b|אחרון|הגשה/i.test(s)); };
    for (const el of doc.querySelectorAll('[data-timestamp]')) {
      const v = +el.dataset.timestamp;
      if (v > 0 && labelled(el)) return new Date(v < 1e12 ? v * 1000 : v);
    }
    for (const el of doc.querySelectorAll('time[datetime]')) {
      const d = new Date(el.getAttribute('datetime'));
      if (!isNaN(d) && labelled(el)) return d;
    }
    for (const el of doc.querySelectorAll('.activity-dates div, [data-region="activity-date"], .activity-date')) {
      const text = squash(el.textContent);
      const at = text.search(DUE_RE);
      const d = at >= 0 && MH.parseDate(text.slice(at));
      if (d) return d;
    }
    for (const el of doc.querySelectorAll('td, th, dt')) {
      if (!DUE_RE.test(el.textContent || '') || el.textContent.length > 80) continue;
      const d = MH.parseDate(el.nextElementSibling?.textContent) || MH.parseDate(el.textContent);
      if (d) return d;
    }
    return null;
  }

  // ----- Pages and books -----
  // One self-contained HTML file: images are embedded, scripts are dropped.
  const EMBED_LIMIT = 25 * 1024 * 1024;
  async function pageFile(path, title, content, ctx) {
    const root = content.cloneNode(true);
    // Paired before anything is removed, so each picture stays in its place.
    const live = [...content.querySelectorAll('img')], copy = [...root.querySelectorAll('img')];
    const liveA = [...content.querySelectorAll('a[href]')], copyA = [...root.querySelectorAll('a[href]')];
    copyA.forEach((a, i) => a.setAttribute('href', liveA[i].href));
    root.querySelectorAll('script, noscript, form, button, .activity-navigation, .modified, .mh-row-controls').forEach((n) => n.remove());
    for (const el of root.querySelectorAll('*')) for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
    let budget = EMBED_LIMIT;
    await MH.pool(live, 3, async (img, i) => {
      const src = img.src;
      if (!src || !/^https?:/.test(src) || !root.contains(copy[i])) return;
      copy[i].removeAttribute('srcset');
      copy[i].setAttribute('src', src);
      if (!isAllowedHost(src) || budget <= 0) return;
      try {
        const f = await fetchFile(src, ctx);
        if (!/^image\//.test(f.blob.type) || f.blob.size > budget) return;
        budget -= f.blob.size;
        copy[i].setAttribute('src', await blobToDataUrl(f.blob));
      } catch (e) { if (e.code === 'cancelled') throw e; }
    });
    return { path, blob: new Blob([htmlShell(title, root.innerHTML)], { type: 'text/html;charset=utf-8' }) };
  }
  async function blobToDataUrl(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return `data:${blob.type};base64,${btoa(bin)}`;
  }
  function htmlShell(title, body) {
    const rtl = /[א-ת]/.test(title + body.replace(/<[^>]*>/g, '').slice(0, 2000));
    return `<!doctype html><html lang="${rtl ? 'he' : 'en'}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${MH.escapeHtml(title)}</title><style>body{font:16px/1.65 "Segoe UI",Arial,sans-serif;max-width:800px;margin:24px auto;padding:0 16px;color:#1d1b22}img,video,iframe{max-width:100%;height:auto}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}pre{overflow:auto;background:#f5f5f7;padding:12px}@media print{body{margin:0}}</style></head><body><h1>${MH.escapeHtml(title)}</h1>${body}</body></html>`;
  }

  async function fetchPage(item, ctx) {
    const { html, url } = await fetchHtml(item.url, { signal: ctx.signal });
    const doc = parseHtml(html, url);
    const content = doc.querySelector(PAGE_CONTENT) || doc.body;
    const folder = sanitizeFilename(item.name) || `page_${item.id}`;
    const out = await fetchAttachments(hrefs(content, 'a[href*="pluginfile.php"]'), folder, ctx);
    if (squash(content.textContent) || content.querySelector('img')) {
      out.push(await pageFile(out.length ? `${folder}/${folder}.html` : `${folder}.html`, item.name, content, ctx));
    }
    if (!out.length) throw new MHError('empty', 'empty page');
    out.push({ kind: 'print', print: printOf('page', doc) });
    return out;
  }

  // The print view holds every chapter. Saving view.php kept only the first.
  async function fetchBook(item, ctx) {
    const origin = new URL(item.url).origin, name = `${sanitizeFilename(item.name) || `book_${item.id}`}.html`;
    try {
      const { html, url } = await fetchHtml(`${origin}/mod/book/tool/print/index.php?id=${item.id}`, { signal: ctx.signal });
      const doc = parseHtml(html, url);
      const start = doc.querySelector('.book_chapter, [class*="book_chapter"], .book_toc_none, [class*="book_toc"]');
      if (start) {
        // It opens with a table that says who printed it.
        for (const table of doc.querySelectorAll('table')) if (table.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING && !table.contains(start)) table.remove();
        return [await pageFile(name, item.name, doc.querySelector('#region-main, [role="main"]') || doc.body, ctx)];
      }
    } catch (e) { if (e.code === 'cancelled' || e.code === 'auth') throw e; }
    const first = await fetchHtml(item.url, { signal: ctx.signal });
    const doc = parseHtml(first.html, first.url);
    const chapterUrls = [...new Set(hrefs(doc, 'a[href*="/mod/book/view.php"][href*="chapterid="]').map((h) => h.split('#')[0]))];
    const holder = doc.createElement('div');
    const add = (d) => { const c = d.querySelector('.book_content, [role="main"] .generalbox, #region-main'); if (c) { const s = doc.createElement('section'); s.append(...doc.importNode(c, true).childNodes); holder.append(s, doc.createElement('hr')); } };
    if (!chapterUrls.length) add(doc);
    for (const u of chapterUrls) {
      const ch = await fetchHtml(u, { signal: ctx.signal });
      add(parseHtml(ch.html, ch.url));
    }
    return [await pageFile(name, item.name, holder, ctx)];
  }

  // ----- URL activities -----
  // A link may hide a file (syllabus viewers, shared PDFs). Follow it one step;
  // when it cannot be turned into a file, keep the link and a trace for debugging.
  // What the page offers, without its text: that may name the student.
  const outline = (html, url) => {
    const bare = (u) => { try { const x = new URL(u, url); return x.origin + x.pathname + (x.search ? '?' + [...x.searchParams.keys()].join('&') : ''); } catch { return ''; } };
    const doc = parseHtml(html, url);
    return { length: html.length, links: [...new Set([...doc.querySelectorAll('a[href], iframe[src], embed[src], object[data]')].map((e) => bare(e.href || e.src || e.data)))].filter((u) => /^http/.test(u) && hostOf(u) !== MOODLE_HOST).slice(0, 40) };
  };
  function externalFromPage(doc, html, finalUrl) {
    const a = doc.querySelector('a.urlworkaround, .urlworkaround a');
    if (a?.href) return a.href;
    const frame = doc.querySelector('#region-main iframe[src^="http"], #resourceobject[src], #resourceobject[data]');
    if (frame) return frame.src || frame.data;
    const m = html.match(/window\.location(?:\.href)?\s*=\s*['"](https?:[^'"]+)['"]/i) || html.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=([^"';]+)/i);
    if (m) return m[1].trim().replace(/&amp;/g, '&');
    const link = [...doc.querySelectorAll('#region-main a[href^="http"], [role="main"] a[href^="http"]')].find((x) => hostOf(x.href) !== hostOf(finalUrl));
    return link?.href || '';
  }
  const SITE_LINK = /נגישות|פרטיות|תקנון|accessib|privacy|terms/i;
  const DOWNLOAD_LINK = 'a[download], a[href*=".pdf" i], a[href*=".docx" i], a[href*=".pptx" i], a[href*="forcedownload" i], a[href*="getfile" i], a[href*="syllabus" i], a[href*="download" i], a[href*="export" i]';

  async function fetchUrlActivity(item, ctx) {
    const trace = { item: { id: item.id, name: item.name, url: item.url }, stages: [], result: '' };
    const link = (url, result) => {
      if (result) { trace.result = result; ctx.urlTraces?.push(trace); }
      return [{ kind: 'link', type: 'url', name: item.name, url }];
    };
    // Returns {file} or {html, url}; login pages and errors end up as html ''.
    const open = async (stage, url, retries = 1) => {
      const res = await fetchRetry(url, {}, { signal: ctx.signal, retries, timeoutMs: 30000 });
      const ct = res.headers.get('Content-Type') || '', cd = res.headers.get('Content-Disposition') || '';
      const rec = { stage, requested: url, finalUrl: res.url, status: res.status, contentType: ct, contentDisposition: cd };
      trace.stages.push(rec);
      if (res.ok && isFileResponse(ct, cd, res.url)) return { file: await readFile(res, item.name, ctx) };
      const html = /text|json|xml|^$/i.test(ct) ? await MH.bodyText(res) : '';
      if (html) rec.page = outline(html, res.url || url);
      return { html, url: res.url || url, ok: res.ok };
    };

    let page;
    try { page = await open('moodle', withRedirect(item.url), 0); } catch (e) {
      if (e.code === 'cancelled') throw e;
      // A redirect to a host we may not fetch (YouTube, Drive) surfaces as a
      // network error. "forceview" makes Moodle show the page that names it.
      trace.stages.push({ stage: 'moodle', error: e.message });
      page = await open('moodle-forceview', `${item.url}&forceview=1`);
    }
    if (page.file) return [page.file];
    const moved = hostOf(page.url) !== hostOf(item.url);
    if (!moved && looksLikeLogin(page.url, page.html)) throw new MHError('auth', 'login required');
    // It led to another page of the same Moodle, such as a quiz.
    if (!moved && !/\/mod\/url\/view\.php/.test(page.url)) return link(page.url);

    // Moodle may already have sent us on, and that site may have sent us further
    // (Zoom: to its sign-in page). Moodle's own page names the real address,
    // and never leaves Moodle unless the session ended.
    const named = async () => {
      let p;
      try { p = await open('moodle-forceview', `${item.url}&forceview=1`, 0); } catch (e) { if (e.code === 'cancelled') throw e; return ''; }
      if (looksLikeLogin(p.url, p.html)) throw new MHError('auth', 'login required');
      return hostOf(p.url) === hostOf(item.url) ? externalFromPage(parseHtml(p.html, p.url), p.html, p.url) : '';
    };
    const external = moved ? (await named()) || page.url : externalFromPage(parseHtml(page.html, page.url), page.html, page.url);
    if (!external) return link(item.url, 'no-external');
    if (isStreamingUrl(external)) return [{ kind: 'recording', type: 'recording', name: item.name, url: external }];
    if (!isAllowedHost(external)) return link(external);

    try {
      const ext = moved ? page : await open('external', external);
      if (ext.file) return [ext.file];
      if (ext.ok && ext.html && !looksLikeLogin(ext.url, ext.html)) {
        const cand = [...parseHtml(ext.html, ext.url).querySelectorAll(DOWNLOAD_LINK)].find((a) => a.href && isAllowedHost(a.href) && !SITE_LINK.test(a.href + a.textContent));
        if (cand) {
          const got = await open('download-link', cand.href);
          if (got.file) return [got.file, ...link(external)]; // a guess, so the address goes along
        }
      }
    } catch (e) {
      if (e.code === 'cancelled') throw e;
      trace.stages.push({ stage: 'external', requested: external, error: e.message });
    }
    return link(external, 'no-file-behind-link');
  }

  async function fetchItem(item, ctx) {
    switch (item.type) {
      case 'resource': return fetchResource(item, ctx);
      case 'file': { const f = await fetchFile(item.url, ctx, item.name); return [{ path: f.path, blob: f.blob }]; }
      case 'folder': return fetchFolder(item, ctx);
      case 'assign': return fetchAssign(item, ctx);
      case 'url': return fetchUrlActivity(item, ctx);
      case 'page': return fetchPage(item, ctx);
      case 'book': return fetchBook(item, ctx);
      default: return [{ kind: 'link', type: item.type, name: item.name, url: item.url }];
    }
  }

  // ----- Size pre-check -----
  function sizeProbeUrl(item) {
    if (item.type === 'resource') return withRedirect(item.url);
    if (item.type === 'file') return item.url;
    if (item.type === 'folder') return `${new URL(item.url).origin}/mod/folder/download_folder.php?id=${item.id}`;
    return null;
  }
  async function probeItemSize(item) {
    const url = sizeProbeUrl(item);
    if (!url) return null;
    const isPage = (r) => /text\/html/i.test(r.headers.get('Content-Type') || '');
    try {
      let res = await fetchRetry(url, { method: 'HEAD' }, { retries: 0, timeoutMs: 15000 });
      if (res.ok && !isPage(res) && +res.headers.get('Content-Length') > 0) return +res.headers.get('Content-Length');
      if (res.ok && isPage(res)) return null;
      // Some servers reject HEAD but answer a one-byte range with the total.
      res = await fetchRetry(url, { headers: { Range: 'bytes=0-0' } }, { retries: 0, timeoutMs: 15000 });
      const m = (res.headers.get('Content-Range') || '').match(/\/(\d+)/);
      const len = +res.headers.get('Content-Length');
      try { await res.body?.cancel(); } catch {}
      if (m) return +m[1];
      if (res.status === 200 && !isPage(res) && len > 0) return len;
    } catch {}
    return null;
  }

  // ----- Grades -----
  async function fetchGrades(courseUrl, courseId, ctx) {
    const origin = new URL(courseUrl).origin;
    try {
      const { html, url } = await fetchHtml(`${origin}/grade/report/user/index.php?id=${courseId}`, { signal: ctx.signal, retries: 1 });
      const rows = parseGradesTable(parseHtml(html, url));
      if (rows.length) return rowsToCsv(rows);
    } catch (e) { if (e.code === 'cancelled') throw e; }
    return null;
  }
  function parseGradesTable(doc) {
    const specific = doc.querySelectorAll('table.user-grade, table.gradereport-user, #user-grade');
    for (const table of specific.length ? specific : doc.querySelectorAll('table')) {
      const rows = [...table.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th, td')].map((c) => cleanText(c))).filter((r) => r.some(Boolean));
      if (rows.length >= 2 && rows[0].length >= 2 && /ציון|grade|item/i.test(rows[0].join(' '))) return rows;
    }
    return [];
  }
  // A cell that starts with = + - @ would run as a formula in Excel.
  function rowsToCsv(rows) {
    const esc = (s) => {
      s = String(s ?? '');
      if (/^[=+@\t]|^-(?![\d.\s]|$)/.test(s)) s = "'" + s;
      return /[,"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return rows.map((r) => r.map(esc).join(',')).join('\r\n');
  }

  Object.assign(MH, {
    ACTIVITY_RE, SUBMISSION_DIR, isStreamingUrl, isAllowedHost, parseHtml, cleanText, extractCourse, scanCourse,
    defaultChecked, isSeen, diffStatus, extractAssignDue, hasPrint, contentPrint, fetchFile, fetchItem, probeItemSize, sizeProbeUrl, fetchGrades, parseGradesTable, rowsToCsv, hostOf,
  });
})(self.MH = self.MH || {});
