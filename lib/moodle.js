// Reading Moodle: course structure, default selection, and one fetcher per
// activity type. Needs DOMParser, so it runs in pages and in the offscreen
// document, not in the service worker.
(function (MH) {
  'use strict';
  const { MHError, itemKey, squash, sanitizeFilename, looksLikeLogin, isFileResponse } = MH;

  const ACTIVITY_RE = /\/mod\/([a-z0-9]+)\/view\.php\?(?:[^#]*&)?id=(\d+)/;
  const FILE_LINK_RE = /\/pluginfile\.php\/([^?#]+\/[^/?#]+)/;
  const KNOWN_TYPES = new Set(['resource', 'folder', 'assign', 'url', 'page', 'book', 'forum', 'quiz', 'lesson', 'choice', 'feedback', 'workshop', 'wiki', 'chat', 'glossary', 'scorm', 'h5pactivity', 'data']);
  // Not listed at all: they have no page of their own, or (lti) are the Zoom list.
  const HIDDEN_TYPES = new Set(['label', 'subsection', 'lti']);
  const ALWAYS_OFF_TYPES = new Set(['chat', 'feedback', 'choice', 'lesson', 'workshop', 'h5pactivity', 'data', 'other']);
  const INTRO_OFF_TYPES = new Set(['url']);
  const STREAM_HOSTS = [
    'zoom.us', 'panopto', 'kaltura', 'mediasite', 'youtube.com', 'youtu.be', 'vimeo.com', 'dailymotion', 'twitch.tv',
    'teams.microsoft.com', 'meet.google.com', 'meet.goto.com', 'gotomeeting.com', 'goto.com', 'webex.com', 'meet.jit.si', 'whereby.com', 'bigbluebutton',
    'sharepoint.com', 'onedrive', 'drive.google.com', 'docs.google.com', 'dropbox.com', 'box.com',
    'facebook.com', 'instagram.com', 'tiktok.com',
  ];
  const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
  const isStreamingUrl = (u) => { const h = hostOf(u); return !!h && STREAM_HOSTS.some((s) => (s.includes('.') ? h === s || h.endsWith('.' + s) : h.includes(s))); };
  // Only hosts in the manifest can be fetched; anything else is kept as a link.
  // What a page may make this code fetch by itself. A post can hold any address
  // as a picture, also one that starts an attempt when it is opened.
  const isFileAddress = (u) => {
    try {
      const path = decodeURIComponent(new URL(u).pathname);
      return isAllowedHost(u) && (!/\.php/i.test(path) || /^(?:(?!\.php).)*\/(?:\w*pluginfile|draftfile|file|image|pix)\.php(?:\/|$)/i.test(path));
    } catch { return false; }
  };
  const isAllowedHost = (u) => MH.site.mayRead(u);

  // Never more than five requests at once, however many items, sections and
  // attachments are being read side by side. A slot covers the body too.
  const PARALLEL = 5;
  let busy = 0;
  const waiting = [];
  async function slot(fn) {
    if (busy >= PARALLEL) await new Promise((r) => waiting.push(r)); else busy++;
    try { return await fn(); } finally { if (waiting.length) waiting.shift()(); else busy--; }
  }
  const getHtml = (url, opts) => slot(() => MH.fetchHtml(url, opts));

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

  // ----- Course structure -----
  const SECTION = 'li.section.main, li[id^="section-"], section.section.main, [data-region="course-section"]';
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
  const courseIdOf = (doc) => doc.body?.className.match(/\bcourse-(\d+)\b/)?.[1] || doc.querySelector('[data-courseid]')?.getAttribute('data-courseid') || '';
  const mainOf = (doc) => doc.querySelector('#region-main, [role="main"]') || doc.body;

  // The sections of a page, each with the element that holds it. A section
  // inside a section is a subsection (Moodle 4.5) or only a second wrapper.
  function sectionRoots(doc) {
    const roots = new Map();
    for (const el of doc.querySelectorAll(SECTION)) {
      const up = el.parentElement?.closest(SECTION);
      const sub = el.matches('.delegated-section') || !!el.parentElement?.closest(`.modtype_subsection, ${SECTION}`)?.matches('.modtype_subsection');
      if (up && !sub) continue;
      // The general section on top is number 0, also when others are empty.
      const number = el.dataset.number ?? el.id.match(/^section-(\d+)$/)?.[1] ?? roots.size;
      const title = squash(el.dataset.sectionname) || firstText(el, SECTION_TITLE_SELECTORS, 200);
      const parent = up && roots.get(up);
      roots.set(el, { id: el.dataset.id || '', number: +number, title, name: (parent ? `${parent.name} / ` : '') + (title || `קטע ${roots.size + 1}`), parent: parent?.id || '', items: [] });
    }
    const rootOf = (el) => { let r = el; while ((r = r.parentElement?.closest(SECTION)) && !roots.has(r)); return r; };
    return { roots, rootOf };
  }

  function itemOf(a) {
    const m = a.href.match(ACTIVITY_RE);
    if (m) {
      if (HIDDEN_TYPES.has(m[1])) return null;
      const name = firstText(a, ['.instancename', '.activityname', '.activitytitle', '.aalink']) || cleanText(a)
        || firstText(a.closest('.activity, li') || a, ['.instancename', '.activityname']) || `${m[1]}_${m[2]}`;
      return { type: KNOWN_TYPES.has(m[1]) ? m[1] : 'other', id: m[2], name, url: a.href };
    }
    if (!FILE_LINK_RE.test(a.href) || !isAllowedHost(a.href) || a.closest('.modtype_folder, .modtype_assign')) return null;
    // A file linked from text on the course page. (Folders and assignments
    // bring their own files.)
    return { type: 'file', id: a.href.match(FILE_LINK_RE)[1], name: cleanText(a) || MH.filenameFromUrl(a.href), url: a.href };
  }
  // A folder that is shown open on the course page has no link of its own.
  function openFolder(li) {
    const id = li.dataset.id || li.id.match(/^module-(\d+)$/)?.[1];
    if (!id || !li.querySelector('a[href*="/mod_folder/content/"]')) return null;
    const name = squash(li.querySelector('[data-activityname]')?.dataset.activityname) || firstText(li, ['.instancename', '.activityname', '.fp-filename']) || `folder_${id}`;
    return { type: 'folder', id, name, url: `${MH.site.baseOf(li.baseURI)}/mod/folder/view.php?id=${id}` };
  }

  function readSections(doc, seen) {
    const { roots, rootOf } = sectionRoots(doc);
    const loose = { id: '', number: 1, title: '', name: 'כללי', parent: '', items: [] };
    const scope = roots.size ? doc : mainOf(doc);
    for (const el of scope.querySelectorAll('a[href], li.modtype_folder')) {
      const item = el.localName === 'li' ? openFolder(el) : itemOf(el);
      const at = roots.size ? roots.get(rootOf(el)) : loose;
      if (!item || !at || seen.has(itemKey(item))) continue;
      seen.add(itemKey(item));
      at.items.push(at.number === 0 && !at.parent ? { ...item, intro: true } : item);
    }
    return roots.size ? [...roots.values()] : [loose];
  }

  // Final numbering, once everything is known.
  function numbered(sections) {
    const list = sections.filter((s) => s.items.length);
    let idx = 0;
    list.forEach((s, i) => {
      const names = new Map();
      s.items = s.items.map((it) => {
        // Two activities with one name need two folders, or the second one's
        // files would sit between those of the first.
        const key = `${it.type}|${sanitizeFilename(it.name).toLowerCase()}`, n = (names.get(key) || 0) + 1;
        names.set(key, n);
        return { idx: idx++, ...it, section: s.name, sectionIdx: i, ...(n > 1 ? { dup: n } : {}) };
      });
    });
    return list.map((s) => ({ id: s.id, name: s.name, items: s.items }));
  }

  function readCourse(doc, courseUrl, seen = new Set()) {
    const courseName = cleanText(doc.querySelector('.page-header-headings h1, header h1, h1')) || squash(doc.title) || 'course';
    let courseId = '';
    try { courseId = new URL(courseUrl).searchParams.get('id') || ''; } catch {}
    return { courseName, courseId: courseId || courseIdOf(doc), courseUrl, sections: readSections(doc, seen) };
  }
  function extractCourse(doc, courseUrl) {
    const course = readCourse(doc, courseUrl);
    return { ...course, sections: numbered(course.sections) };
  }

  // Pages of sections that this page only names. Since Moodle 4.4 every section
  // title is a link, so a link proves nothing: what counts is whether the
  // section's own list of activities is here.
  function sectionLinks(doc, pageUrl, courseId) {
    const links = new Map(), here = new Set();
    for (const el of doc.querySelectorAll(SECTION)) if (!el.matches('.section-summary') && el.dataset.id && el.querySelector('[data-for="cmlist"], ul.section')) here.add(el.dataset.id);
    for (const a of doc.querySelectorAll('#region-main a[href], [role="main"] a[href]')) {
      const to = a.href.split('#')[0];
      const byId = to.match(/\/course\/section\.php\?(?:[^#]*&)?id=(\d+)/), byNumber = !byId && /\/course\/view\.php\?(?=[^#]*\bsection=[1-9])/.test(to);
      if (!byId && !byNumber) continue;
      const u = new URL(to), li = a.closest(SECTION);
      if (u.origin !== new URL(pageUrl).origin || (byNumber && u.searchParams.get('id') !== courseId)) continue;
      if (byId ? here.has(byId[1]) : li && !li.matches('.section-summary') && li.querySelector('.activity')) continue;
      if (!links.get(to)?.name) links.set(to, { href: to, id: byId?.[1] || li?.dataset.id || '', name: cleanText(a) });
    }
    return [...links.values()];
  }

  // Every page of a course: the front page, and for "one section per page" the
  // pages of the sections, whose subsections may be a page further.
  const SECTION_LIMIT = 100;
  async function readPages(courseUrl, opts = {}) {
    const { html, url } = await getHtml(courseUrl, opts);
    if (/\/enrol\//.test(new URL(url).pathname)) throw new MHError('http', 'HTTP 403');
    const front = parseHtml(html, url), seen = new Set(), missing = [];
    const course = readCourse(front, courseUrl, seen);
    const { sections } = course, docs = [front], read = new Set();
    let links = sectionLinks(front, url, course.courseId);
    while (links.length) {
      for (const l of links) read.add(l.href);
      const pages = await MH.pool(links, PARALLEL, async (l, i) => {
        try {
          if (read.size > SECTION_LIMIT && i >= SECTION_LIMIT) throw new Error('too many sections');
          const p = await getHtml(l.href, opts);
          return { doc: parseHtml(p.html, p.url), url: p.url };
        } catch (e) {
          if (e.code === 'cancelled' || e.code === 'auth') throw e;
          missing.push({ name: l.name || l.href, message: e.message });
          return null;
        }
      });
      const further = new Map();
      pages.forEach((p, i) => {
        if (!p) return;
        docs.push(p.doc);
        for (const l of sectionLinks(p.doc, p.url, course.courseId)) if (!read.has(l.href)) further.set(l.href, l);
        const own = readSections(p.doc, seen);
        // Older pages of a single section do not name it; the link did.
        const named = own.filter((s) => s.items.length && s.number !== 0);
        if (named.length === 1 && !named[0].title && links[i].name) named[0].name = links[i].name;
        let after = sections.findIndex((s) => s.id && s.id === links[i].id);
        for (const s of own) {
          const old = sections.find((x) => (s.id && x.id ? x.id === s.id : x.name === s.name));
          if (old) { old.items.push(...s.items); after = sections.indexOf(old); } else sections.splice(after < 0 ? sections.length : ++after, 0, s);
        }
      });
      links = [...further.values()].slice(0, SECTION_LIMIT);
    }
    return { course, docs, missing };
  }

  async function scanCourse(courseUrl, opts = {}) {
    const { course, docs, missing } = await readPages(courseUrl, opts);
    // What the lecturer wrote on the course page itself, as an item of its own.
    if (course.courseId && docs.some((d) => sectionTexts(d).length)) course.sections[0].items.unshift({ type: 'coursepage', id: course.courseId, name: t('act.coursepage'), url: courseUrl, print: printOf({ type: 'coursepage' }, docs[0]) });
    return { ...course, sections: numbered(course.sections), missing }; // missing: sections that could not be read; must be said, not skipped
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
  // [{ path, blob, text?, linked? } | { kind: 'link'|'recording'|'event'|'problem'|'print', ... }].
  // `text` is on pages made here; see the top of lib/activities.js.
  const withRedirect = (url) => url + (url.includes('?') ? '&' : '?') + 'redirect=1';

  // Names stay short enough for the ZIP never to shorten them again, because
  // pages point at the files next to them by name.
  const LINKED_NAME = 55;
  const folderOf = (item) => (sanitizeFilename(item.name, item.dup ? 40 : 60) || `${item.type}_${item.id}`) + (item.dup ? ` (${item.dup})` : '');

  const fetchFile = (url, ctx, title, limit) => slot(() => openFile(url, ctx, title, limit));
  async function openFile(url, ctx, title, limit = Infinity) {
    const res = await MH.fetchRetry(url, {}, { signal: ctx.signal });
    // Other university sites have logins of their own.
    if (looksLikeLogin(res.url)) throw MH.site.isMoodle(url) ? new MHError('auth', 'login required') : new Error('login on another site');
    if (!res.ok) throw new MHError('http', `HTTP ${res.status}`);
    // A web page in place of the file: no access to an old course, for one.
    if (isWebPage(res)) { res.body?.cancel().catch(() => {}); throw new MHError('no-file', 'no file on the page'); }
    if (+res.headers.get('Content-Length') > limit) { res.body?.cancel().catch(() => {}); throw Object.assign(new Error('too big'), { code: 'too-big' }); }
    return { ...(await readFile(res, title, ctx)), res };
  }
  const isWebPage = (res) => /text\/html/i.test(res.headers.get('Content-Type') || '') && !/pluginfile\.php/.test(res.url) && !/attachment/i.test(res.headers.get('Content-Disposition') || '');
  async function readFile(res, title, ctx) {
    let blob;
    try { blob = await MH.bodyBlob(res); } catch (e) {
      if (ctx.signal?.aborted) throw new MHError('cancelled');
      if (e.code === 'disk') throw e;
      throw new MHError('network', 'connection dropped');
    }
    const ct = res.headers.get('Content-Type') || '';
    let name = MH.filenameFromDisposition(res.headers.get('Content-Disposition')) || MH.filenameFromUrl(res.url)
      || (sanitizeFilename(title) || 'file') + (MH.extFromContentType(ct) || MH.extFromUrl(res.url));
    name = ctx.settings?.smartNames === false ? sanitizeFilename(name) : MH.smartFilename(name, title);
    return { path: name || 'file', blob };
  }

  async function fetchResource(item, ctx) {
    const got = await slot(async () => {
      const res = await MH.fetchRetry(withRedirect(item.url), {}, { signal: ctx.signal });
      if (!res.ok) throw new MHError('http', `HTTP ${res.status}`);
      return isWebPage(res) ? { html: await MH.bodyText(res), url: res.url } : { file: await readFile(res, item.name, ctx), url: res.url };
    });
    let { file, url } = got;
    if (!file) {
      if (looksLikeLogin(got.url, got.html)) throw new MHError('auth', 'login required');
      const el = mainOf(parseHtml(got.html, got.url)).querySelector('.resourceworkaround a[href*="pluginfile.php"], object[data*="pluginfile.php"], iframe[src*="pluginfile.php"], embed[src*="pluginfile.php"], video source[src*="pluginfile.php"], audio source[src*="pluginfile.php"], a[href*="pluginfile.php"], img[src*="pluginfile.php"]');
      url = el && (el.href || el.data || el.src);
      if (!url) throw new MHError('no-file', 'no file on the page');
      file = await fetchFile(url, ctx, item.name);
    }
    const one = { path: file.path, blob: file.blob };
    return /\.html?$/i.test(new URL(url).pathname) && /pluginfile\.php/.test(url) ? fetchSite(item, url, one, ctx) : [one];
  }

  // A small website uploaded as one resource: the pages, pictures and files it
  // refers to live next to it, and without them it is a page of broken images.
  const SITE_FILES = 200;
  async function fetchSite(item, startUrl, first, ctx) {
    const clean = (u) => u.split(/[?#]/)[0], base = clean(startUrl).replace(/[^/]*$/, ''), folder = folderOf(item);
    const files = new Map([[clean(startUrl), first.blob]]), problems = [];
    let todo = [...files];
    while (todo.length) {
      const found = new Set();
      for (const [url, blob] of todo) {
        if (!/\.(html?|css)$/i.test(url)) continue;
        const text = await blob.text();
        const refs = /\.css$/i.test(url) ? [...text.matchAll(/url\(\s*['"]?([^'")]+)/g)].map((m) => m[1])
          : [...new DOMParser().parseFromString(text, 'text/html').querySelectorAll('[src], [href], [data]')].map((e) => e.getAttribute('src') || e.getAttribute('href') || e.getAttribute('data'));
        for (const r of refs) { try { const u = clean(new URL(r, url).href); if (u.startsWith(base) && u !== base && !files.has(u)) found.add(u); } catch {} }
      }
      const next = [...found].slice(0, Math.max(0, SITE_FILES - files.size));
      todo = [];
      await MH.pool(next, PARALLEL, async (u) => {
        try { const { blob } = await fetchFile(u, ctx); files.set(u, blob); todo.push([u, blob]); } catch (e) {
          if (e.code === 'cancelled' || e.code === 'auth') throw e;
          problems.push({ kind: 'problem', name: MH.filenameFromUrl(u) || u, message: e.message });
        }
      });
    }
    if (files.size === 1) return [first, ...problems];
    return [...[...files].map(([u, blob]) => ({ path: `${folder}/${decode(u.slice(base.length)).split('/').map((p) => sanitizeFilename(p)).join('/')}`, blob, linked: true })), ...problems];
  }
  const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

  // Downloads a list of attachments; a file that fails is reported, not lost.
  // `names` is filled with url -> file name for pages that link to them.
  async function fetchAttachments(urls, folder, ctx, { names, used = new Set(), limit, subfolders } = {}) {
    const results = await MH.pool([...new Set(urls)].filter(isFileAddress), PARALLEL, async (url) => {
      try {
        const f = await fetchFile(url, ctx, '', limit);
        const inside = subfolders && url.split(/[?#]/)[0].match(/\/content\/\d+\/(.+)\/[^/]+$/)?.[1];
        return { url, path: (inside ? `${decode(inside).split('/').map((p) => sanitizeFilename(p, 45)).join('/')}/` : '') + f.path, blob: f.blob };
      } catch (e) {
        if (e.code === 'cancelled' || e.code === 'auth') throw e;
        if (e.code === 'too-big') return { kind: 'link', type: 'file', name: MH.filenameFromUrl(url) || url, url };
        return { kind: 'problem', name: MH.filenameFromUrl(url) || url, message: e.message };
      }
    });
    return results.map((r) => {
      if (r.kind) return r;
      const path = MH.uniquePath(used, `${folder}/${names ? sanitizeFilename(r.path, LINKED_NAME) : r.path}`);
      names?.set(r.url, path.split('/').pop());
      return { path, blob: r.blob };
    });
  }
  // `linked`: a page points at this file by its name, so it must keep it.
  const linked = (r) => (r.blob ? { ...r, linked: true } : r);
  const hrefs = (root, sel) => [...root.querySelectorAll(sel)].map((a) => a.href).filter(Boolean);

  // A short fingerprint of what a folder, an assignment or a page holds. A
  // different one next time means the lecturer added or replaced something.
  const PAGE_CONTENT = '[role="main"] .box.generalbox, #region-main .no-overflow, #region-main';
  const printText = {
    page: (doc) => cleanText(doc.querySelector(PAGE_CONTENT)),
    // Due date, instructions, grade and feedback; not "time remaining".
    assign: (doc) => { const a = readAssign(doc); return [a.due, a.grade, cleanText(a.introEl), cleanText(doc.querySelector('.feedback'))].join('|'); },
    // New attempts, discussions, replies and entries.
    quiz: (doc) => [...new Set(hrefs(doc, 'a[href*="/mod/quiz/review.php"]'))].join('|'),
    forum: (doc) => [...mainOf(doc).querySelectorAll('[data-region="discussion-list-item"], tr.discussion, .forumpost')].map((r) => [r.dataset.postId || r.id, ...hrefs(r, 'a[href*="/discuss.php"]').map((h) => h.replace(/^.*\?/, ''))].join()).join('|'),
    glossary: (doc) => [...doc.querySelectorAll('.glossarypost .concept')].map(cleanText).join('|'),
    folder: () => '',
    coursepage: (doc) => sectionTexts(doc).flatMap((s) => s.parts.map((p) => cleanText(p.el))).join('|'),
  };
  const hasPrint = (item) => item.type in printText;
  // An open folder's own address leads back to the course page.
  const folderRoot = (doc, id) => doc.querySelector(`#module-${CSS.escape(id)}`) || mainOf(doc);
  function printOf(item, doc) {
    const { type } = item;
    const root = type === 'folder' ? folderRoot(doc, item.id) : (type === 'page' && doc.querySelector(PAGE_CONTENT)) || mainOf(doc);
    const all = /^(?:forum|glossary|coursepage)$/.test(type) ? [] : [...new Set(hrefs(root, 'a[href*="pluginfile.php"]').map((u) => u.split('?')[0]))].sort();
    let n = 5381;
    for (const c of all.join('\n') + printText[type](doc)) n = (Math.imul(n, 33) ^ c.codePointAt(0)) >>> 0;
    return `${all.length}.${n.toString(36)}${type === 'assign' ? '.2' : ''}`;
  }
  // Up to 3.0 only the files of an assignment counted, and after the update
  // every one of them looked changed. Of an old print, the number of files says
  // something.
  const samePrint = (before, now) => before === now || (/\.2$/.test(now) && !/\.2$/.test(before) && String(before).split('.')[0] === now.split('.')[0]);
  const pageUrl = (item) => (item.type === 'glossary' ? `${item.url}&mode=letter&hook=ALL&page=-1` : item.url);
  async function contentPrint(item, opts) {
    if (item.print) return item.print; // the scan has just read it
    const { html, url } = await getHtml(pageUrl(item), opts);
    return printOf(item, parseHtml(html, url));
  }

  async function fetchFolder(item, ctx) {
    const origin = MH.site.baseOf(item.url);
    const zip = await slot(async () => {
      const res = await MH.fetchRetry(`${origin}/mod/folder/download_folder.php?id=${item.id}`, {}, { signal: ctx.signal });
      if (!res.ok || /text\/html/i.test(res.headers.get('Content-Type') || '')) { res.body?.cancel().catch(() => {}); return null; }
      const blob = await MH.bodyBlob(res), head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
      return head[0] === 0x50 && head[1] === 0x4b ? { path: sanitizeFilename(MH.filenameFromDisposition(res.headers.get('Content-Disposition'))) || `${folderOf(item)}.zip`, blob } : null;
    }).catch((e) => { if (e.code === 'cancelled') throw e; return null; });
    if (zip) {
      const print = await contentPrint(item, { signal: ctx.signal }).catch((e) => { if (e.code === 'cancelled') throw e; return ''; });
      return [zip, { kind: 'print', print }];
    }
    // The teacher disabled "download folder", so collect the files one by one.
    const { html, url } = await getHtml(item.url, { signal: ctx.signal });
    const doc = named(item, parseHtml(html, url)), root = folderRoot(doc, item.id);
    const out = await fetchAttachments(hrefs(root, 'a[href*="pluginfile.php"]'), folderOf(item), ctx, { subfolders: true });
    // Nothing in it yet is not a failure; a page that says no is.
    if (!out.length && !root.querySelector('.foldertree, .filemanager')) throw new MHError('empty', 'empty or blocked folder');
    out.push({ kind: 'print', print: printOf(item, doc) });
    return out;
  }

  // ----- Assignments -----
  const SUBMISSION_DIR = '_הגשות שלי', FEEDBACK_DIR = '_משוב';
  const INTRO_FILE = /\/introattachment\/|\/mod_assign\/intro/, OWN_FILE = /\/assignsubmission_file\/|\/submission_files\//, FEEDBACK_FILE = /\/assignfeedback_\w+\//;

  // `share`: without the extension this student was given.
  function readAssign(doc, share) {
    const introEl = doc.querySelector('#intro, .activity-description, [data-region="activity-description"]');
    const state = (name) => !!doc.querySelector(`.submissionstatustable .${name}, td.${name}`);
    const files = [...new Map([...doc.querySelectorAll('a[href*="pluginfile.php"]')].filter((a) => INTRO_FILE.test(a.href)).map((a) => [a.href, { name: cleanText(a) || MH.filenameFromUrl(a.href), url: a.href }])).values()];
    const row = (re) => [...doc.querySelectorAll('.submissionstatustable th, .feedback th')].find((th) => re.test(th.textContent))?.nextElementSibling;
    const extension = !share && MH.parseDate(cleanText(row(/extension|הארכה|מועד מוארך/i)));
    return {
      introEl, attachments: files,
      due: +(extension || extractAssignDue(doc) || 0) || null,
      cutoff: +(MH.parseDate(cleanText(row(/cut-?off|תאריך סופי|מועד סופי/i))) || 0) || null,
      status: state('submissionstatussubmitted') ? 'submitted' : state('submissionstatusdraft') ? 'draft' : doc.querySelector('.submissionstatustable') ? 'none' : '',
      grade: cleanText(row(/^\s*(?:grade|ציון)\s*$/i)),
    };
  }
  const nameOf = (doc) => squash(doc.querySelector('.activity-information[data-activityname], #region-main [data-activityname]')?.dataset.activityname)
    || cleanText(doc.querySelector('#region-main h2, [role="main"] h2')) || cleanText(doc.querySelector('.page-header-headings h1, h1')) || squash(doc.title).split(/: | \| /)[0];

  // A link that was right-clicked comes without a name; its page has one.
  const named = (item, doc) => { item.name = item.name || nameOf(doc); return doc; };

  // One assignment for the study page. Times are milliseconds or null, `intro`
  // is plain text, `status` is 'submitted' | 'draft' | 'none' | '' (a lecturer).
  async function fetchAssignment(assignUrl, { signal } = {}) {
    const { html, url } = await getHtml(assignUrl, { signal });
    const doc = parseHtml(html, url), a = readAssign(doc);
    const crumb = [...doc.querySelectorAll('.breadcrumb a[href*="/course/view.php"], #page-navbar a[href*="/course/view.php"]')].pop();
    return {
      id: url.match(ACTIVITY_RE)?.[2] || doc.body.className.match(/\bcmid-(\d+)/)?.[1] || '', name: nameOf(doc),
      courseId: courseIdOf(doc), courseName: squash(crumb?.title) || cleanText(crumb),
      intro: a.introEl ? plainText(a.introEl, '[id^="assign_files_tree"]') : '', due: a.due, cutoff: a.cutoff, status: a.status, grade: a.grade, attachments: a.attachments, url: assignUrl,
    };
  }

  async function fetchAssign(item, ctx) {
    const { html, url } = await getHtml(item.url, { signal: ctx.signal });
    const doc = named(item, parseHtml(html, url)), folder = folderOf(item), a = readAssign(doc, ctx.shareMode), out = [];
    const linked = hrefs(doc, 'a[href*="pluginfile.php"]');
    const el = (tag, ...kids) => { const e = doc.createElement(tag); e.append(...kids); return e; };
    const say = (key, vars) => el('p', act(key, vars));

    const root = el('div');
    if (a.due) root.append(say('act.due', { date: when(a.due) }));
    if (a.cutoff) root.append(say('act.cutoff', { date: when(a.cutoff) }));
    if (a.introEl) root.append(snapshot(a.introEl, '[id^="assign_files_tree"]'));
    const wrote = a.introEl && (squash(root.lastChild.textContent) || root.lastChild.querySelector('img'));
    const beside = a.attachments.filter((f) => !wrote || /\/introattachment\//.test(f.url));
    if (beside.length) root.append(el('h2', act('act.files')), el('ul', ...beside.map((f) => { const link = el('a', f.name); link.href = f.url; return el('li', link); })));
    if (wrote || a.attachments.length) out.push(...await offlinePage(item, root, ctx, { path: `${folder}/${act('act.file.intro')}.html`, text: [{ n: 1, text: plainText(root) }] }));
    if (!ctx.shareMode) {
      // What was handed in, with the text typed into Moodle, and what came back.
      const own = doc.querySelector('.submissionstatustable'), back = doc.querySelector('.feedback'), JUNK = '[class*="summary_assign"]:has(~ [class*="full_assign"]), .commentscontainer, .submissionstatustable h3';
      const table = (box) => { const c = snapshot(box, JUNK); c.querySelectorAll('tr').forEach((tr) => { const td = tr.querySelector('td'); if (td && isBlank(td)) tr.remove(); }); return c; };
      const handedIn = own && (a.status === 'submitted' || a.status === 'draft');
      out.push(...handedIn ? await offlinePage(item, table(own), ctx, { path: `${folder}/${SUBMISSION_DIR}/${act('act.file.own')}.html`, title: act('act.submission', { name: item.name }) })
        : await fetchAttachments(linked.filter((h) => OWN_FILE.test(h)), `${folder}/${SUBMISSION_DIR}`, ctx));
      out.push(...back && back.querySelector('td') ? await offlinePage(item, table(back), ctx, { path: `${folder}/${FEEDBACK_DIR}/${act('act.file.feedback')}.html`, title: act('act.feedback', { name: item.name }) })
        : await fetchAttachments(linked.filter((h) => FEEDBACK_FILE.test(h)), `${folder}/${FEEDBACK_DIR}`, ctx));
    }
    out.push({ kind: 'print', print: printOf(item, doc) });
    if (a.due) out.push({ kind: 'event', event: { uid: `assign-${item.id}@moodle-hoarder`, summary: item.name, start: new Date(a.due), url: item.url, description: item.name } });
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

  // ----- Pages that work offline -----
  const act = (key, vars) => MH.stripBidi(self.t(key, vars));
  const when = (d) => new Date(d).toLocaleString(MH_LANG === 'en' ? 'en-GB' : 'he-IL', { dateStyle: 'full', timeStyle: 'short' });

  // A clean copy of part of a page: absolute addresses, no scripts, no buttons,
  // none of Moodle's own icons and menus. `first(copy)` runs before the cleaning.
  const PAGE_NOISE = 'script, noscript, form, button, link, meta, .activity-navigation, .modified, .mh-row-controls, i.icon, img.icon, .userpicture, .userinitials, .accesshide, .sr-only, .visually-hidden, .activity-information, .tertiary-navigation, #user-notifications';
  function snapshot(content, junk = '', first) {
    const copy = content.cloneNode(true);
    const live = [content, ...content.querySelectorAll('*')], mine = [copy, ...copy.querySelectorAll('*')];
    mine.forEach((el, i) => {
      for (const name of ['href', 'src', 'poster', 'data']) {
        const raw = el.getAttribute(name);
        if (!raw || raw.startsWith('#')) continue;
        const full = live[i][name];
        if (/^\s*javascript:/i.test(raw)) el.removeAttribute(name); else if (typeof full === 'string' && full) el.setAttribute(name, full);
      }
      el.removeAttribute('srcset');
    });
    first?.(copy);
    copy.querySelectorAll(junk ? `${PAGE_NOISE}, ${junk}` : PAGE_NOISE).forEach((n) => n.remove());
    for (const el of [copy, ...copy.querySelectorAll('*')]) for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
    return copy;
  }

  // Text the way it reads on the page, one line per paragraph, item or row.
  const BLOCK = /^(?:address|article|aside|blockquote|dd|details|div|dl|dt|fieldset|figure|figcaption|h[1-6]|header|hr|li|ol|p|pre|section|summary|table|tr|ul)$/;
  function plainText(root, junk) {
    if (junk && root.querySelector(junk)) { root = root.cloneNode(true); root.querySelectorAll(junk).forEach((n) => n.remove()); }
    let out = '';
    const walk = (node) => {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) { out += c.data.replace(/\s+/g, ' '); continue; }
        if (c.nodeType !== 1 || c.matches('script, style, noscript, .mh-src, .accesshide, .sr-only, .visually-hidden')) continue;
        const tag = c.localName, block = BLOCK.test(tag) && c.style.display !== 'inline';
        // A table row is one line, whatever is inside its cells.
        if (tag === 'td' || tag === 'th') { out += `${plainText(c).replace(/\n/g, ' ')} | `; continue; }
        if (tag === 'br') { out += '\n'; continue; }
        if (tag === 'img') { out += c.alt ? ` [${c.alt}] ` : ''; continue; }
        if (block) out += tag === 'li' ? '\n- ' : '\n';
        walk(c);
        if (block) out += '\n';
      }
    };
    walk(root);
    return MH.stripBidi(out).split('\n').map((l) => l.replace(/[ \t]+/g, ' ').replace(/(?: \|)+ ?$/, '').trim()).filter((l) => l && l !== '-').join('\n');
  }

  // Images go into the page. `budget` keeps a page of photographs openable.
  const EMBED_LIMIT = 25 * 1024 * 1024;
  async function embedImages(root, ctx) {
    const bySrc = new Map();
    for (const img of root.querySelectorAll('img[src]')) if (/^https?:/.test(img.getAttribute('src'))) bySrc.set(img.getAttribute('src'), [...(bySrc.get(img.getAttribute('src')) || []), img]);
    let budget = EMBED_LIMIT;
    await MH.pool([...bySrc], PARALLEL, async ([src, imgs]) => {
      if (!isFileAddress(src) || budget <= 0) return;
      try {
        const { blob } = await fetchFile(src, ctx, '', EMBED_LIMIT);
        if (!/^image\//.test(blob.type) || blob.size * imgs.length > budget) return;
        budget -= blob.size * imgs.length;
        const data = await blobToDataUrl(blob);
        for (const img of imgs) img.setAttribute('src', data);
      } catch (e) { if (e.code === 'cancelled') throw e; }
    });
  }
  async function blobToDataUrl(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return `data:${blob.type};base64,${btoa(bin)}`;
  }

  // Files the page links to or plays are saved next to it, and the page points
  // at them. The address in Moodle stays beside the link, in case a file was
  // moved after unpacking.
  const MEDIA_LIMIT = 300 * 1024 * 1024;
  const LINKED = ['a[href*="pluginfile.php"]', 'video[src*="pluginfile.php"]', 'audio[src*="pluginfile.php"]', 'source[src*="pluginfile.php"]', 'iframe[src*="pluginfile.php"]', 'embed[src*="pluginfile.php"]', 'object[data*="pluginfile.php"]'].join();
  const LINK_ATTR = { a: 'href', object: 'data' };
  async function saveLinked(root, folder, ctx, used, mediaOnly) {
    const els = [...root.querySelectorAll(LINKED)].filter((el) => !(mediaOnly && el.localName === 'a') && isFileAddress(el.getAttribute(LINK_ATTR[el.localName] || 'src')));
    const names = new Map(), at = (el) => el.getAttribute(LINK_ATTR[el.localName] || 'src');
    const out = await fetchAttachments(els.map(at), folder, ctx, { names, used, limit: MEDIA_LIMIT });
    for (const el of els) {
      const from = at(el), name = names.get(from);
      if (!name) continue;
      el.setAttribute(LINK_ATTR[el.localName] || 'src', encodeURIComponent(name));
      if (el.localName !== 'a') continue;
      el.removeAttribute('target');
      const back = el.ownerDocument.createElement('a');
      back.className = 'mh-src'; back.href = from; back.textContent = act('act.inMoodle');
      el.after(' ', back);
    }
    return out.map(linked);
  }

  // Links to something that is on the page itself stay on the page.
  function localAnchors(root) {
    const ids = new Set([...root.querySelectorAll('[id], a[name]')].flatMap((e) => [e.id, e.getAttribute('name')]).filter(Boolean));
    for (const a of root.querySelectorAll('a[href*="#"]')) { const id = decode(a.getAttribute('href').split('#')[1]); if (ids.has(id)) a.setAttribute('href', `#${id}`); }
  }

  // root: a snapshot, or something built from snapshots. -> the page and the
  // files it needs. Without `path` it is <name>.html, in a folder of its own
  // when there are files.
  async function offlinePage(item, root, ctx, { path, title = item.name, text, used = new Set(), mediaOnly } = {}) {
    const name = folderOf(item), folder = path?.includes('/') ? path.replace(/\/[^/]*$/, '') : name;
    const out = await saveLinked(root, folder, ctx, used, mediaOnly);
    await embedImages(root, ctx);
    localAnchors(root);
    for (const e of root.querySelectorAll(LINES)) if (!e.dir && !e.querySelector(LINES) && startsLatin(e.textContent)) e.dir = 'rtl';
    out.push({ path: (path?.includes('/') && path) || (out.some((r) => r.blob) ? `${name}/${name}.html` : `${name}.html`), blob: new Blob([htmlShell(title, root.innerHTML, item.url)], { type: 'text/html;charset=utf-8' }), ...(text ? { text } : {}) });
    return out;
  }
  // "PDF של ההרצאה": Hebrew that opens with a Latin word. A browser would lay
  // the whole line out from left to right.
  const LINES = 'p, li, td, th, h1, h2, h3, h4, h5, div, dd, dt, blockquote';
  const startsLatin = (s) => { const he = (s.match(/[א-ת]/g) || []).length; return he > 0 && /[a-z]/i.test(s.match(/[a-zא-ת]/i)[0]) && he >= (s.match(/[a-z]/gi) || []).length; };
  function htmlShell(title, body, url) {
    const rtl = /[א-ת]/.test(title + body.replace(/<[^>]*>/g, '').slice(0, 2000));
    return `<!doctype html><html lang="${rtl ? 'he' : 'en'}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'self' file: data:"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${MH.escapeHtml(title)}</title><style>${PAGE_CSS}</style></head><body><h1 dir="${startsLatin(title) ? 'rtl' : 'auto'}">${MH.escapeHtml(title)}</h1>${/^https?:/.test(url || '') ? `<p class="mh-top"><a href="${MH.escapeHtml(url)}">${MH.escapeHtml(act('act.original'))}</a></p>` : ''}${body}</body></html>`;
  }
  const PAGE_CSS = `body{font:16px/1.65 "Segoe UI",Arial,sans-serif;max-width:800px;margin:24px auto;padding:0 16px;color:#1d1b22}img,video,iframe{max-width:100%;height:auto}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px;text-align:inherit;vertical-align:top}pre{overflow:auto;background:#f5f5f7;padding:12px}fieldset{border:0;margin:0;padding:0;min-width:0}
/* An English line on a Hebrew page keeps its full stop at its own end. */
html[dir=rtl] body{text-align:right}:is(p,li,td,th,h1,h2,h3,h4,h5,div,dd,dt,blockquote):not([dir]){unicode-bidi:plaintext}
.mh-top,.mh-src,.mh-meta{color:#6d6678;font-size:14px}.mh-top a,.mh-src{color:inherit}.mh-src{margin-inline-start:6px}
.mh-item{border:1px solid #ddd;border-radius:8px;padding:12px 16px;margin:16px 0;overflow-wrap:anywhere}.mh-item>h2,.mh-item>h3{margin:0 0 4px;font-size:18px}.mh-reply{margin:12px 0 0;padding:8px 0 0;border-top:1px solid #eee;margin-inline-start:calc(min(var(--d,0),6)*18px)}
.mh-in{border-bottom:1px solid #888;padding:0 6px;background:#f5f5f7}.mh-ok{color:#1b7f3b}.mh-no{color:#b3261e}.mh-half{color:#8a5a00}.mh-right{background:#eef7f0;border-radius:6px;padding:6px 10px;margin:8px 0}.mh-fb{color:#6d6678}
@media print{body{margin:0}.mh-top,.mh-src{display:none}.mh-item{break-inside:avoid}}`;

  const isBlank = (root) => !squash(root.textContent) && !root.querySelector('img, video, audio, iframe, object');

  async function fetchPage(item, ctx) {
    const { html, url } = await getHtml(item.url, { signal: ctx.signal });
    const doc = named(item, parseHtml(html, url)), root = snapshot(doc.querySelector(PAGE_CONTENT) || doc.body);
    const print = { kind: 'print', print: printOf(item, doc) };
    // Nothing in it yet is not a failure.
    return isBlank(root) ? [print] : [...await offlinePage(item, root, ctx, { text: [{ n: 1, text: plainText(root) }] }), print];
  }

  // The print view holds every chapter. Saving view.php kept only the first.
  async function fetchBook(item, ctx) {
    const origin = MH.site.baseOf(item.url);
    try {
      const { html, url } = await getHtml(`${origin}/mod/book/tool/print/index.php?id=${item.id}`, { signal: ctx.signal });
      const doc = parseHtml(html, url);
      const start = doc.querySelector('.book_chapter, [class*="book_chapter"], .book_toc_none, [class*="book_toc"]');
      if (start) {
        item.name = item.name || cleanText(doc.querySelector('.book_title')) || nameOf(doc);
        // It opens with a table that says who printed it, and with a button.
        for (const table of doc.querySelectorAll('table')) if (table.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING && !table.contains(start)) table.remove();
        const root = snapshot(mainOf(doc), 'a[onclick], .book_info, .book_title, .breadcrumb, .d-print-none, .hidden-print, .book_description:not(:has(.text_to_html, .no-overflow, p:not(:empty)))');
        return offlinePage(item, root, ctx, { text: chapters(root.querySelectorAll('.book_chapter'), root) });
      }
    } catch (e) { if (e.code === 'cancelled' || e.code === 'auth') throw e; }
    const first = await getHtml(item.url, { signal: ctx.signal });
    const doc = named(item, parseHtml(first.html, first.url)), root = doc.createElement('div');
    const urls = [...new Set(hrefs(doc, 'a[href*="/mod/book/view.php"][href*="chapterid="]').map((h) => h.split('#')[0]))];
    const docs = urls.length ? await MH.pool(urls, PARALLEL, async (u) => { const p = await getHtml(u, { signal: ctx.signal }); return parseHtml(p.html, p.url); }) : [doc];
    for (const d of docs) { const c = d.querySelector('.book_content, [role="main"] .generalbox, #region-main'); if (c) { const part = doc.createElement('section'); part.append(snapshot(c)); root.append(part, doc.createElement('hr')); } }
    return offlinePage(item, root, ctx, { text: chapters(root.querySelectorAll('section'), root) });
  }
  const chapters = (parts, root) => (parts.length ? [...parts] : [root]).map((c, i) => ({ n: i + 1, text: plainText(c) })).filter((x) => x.text);

  // ----- The course page itself -----
  // Many lecturers write the important things between the activities: in the
  // summary of a section and in "text and media" labels.
  const LABEL = '.modtype_label .activity-altcontent, .modtype_label .contentwithoutlink, .modtype_label .contentafterlink';
  const ABOUT = '.activity-altcontent, .contentafterlink, .activity-description';
  function sectionTexts(doc) {
    const { roots, rootOf } = sectionRoots(doc);
    return [...roots].map(([el, s]) => {
      const own = (n) => rootOf(n) === el;
      const parts = [];
      const summary = [...el.querySelectorAll('.summarytext, .summary')].find((n) => own(n) && squash(n.textContent) + (n.querySelector('img') ? 'x' : ''));
      if (summary) parts.push({ el: summary });
      for (const li of el.querySelectorAll('li.activity, [data-for="cmitem"]')) {
        if (!own(li) || li.matches('.modtype_subsection, .modtype_folder')) continue;
        const label = li.matches('.modtype_label'), body = label ? li.querySelector(LABEL) || li : li.querySelector(ABOUT);
        if (body && (cleanText(body) || body.querySelector('img'))) parts.push({ el: body, ...(label ? {} : { name: firstText(li, ['.instancename', '.activityname']), href: li.querySelector('a[href*="/mod/"]')?.href }) });
      }
      return { id: s.id, name: s.name, parts };
    }).filter((s) => s.parts.length);
  }
  async function fetchCoursePage(item, ctx) {
    const { docs } = await readPages(item.url, { signal: ctx.signal });
    const sections = new Map();
    for (const s of docs.flatMap(sectionTexts)) { const key = s.id || s.name, had = sections.get(key); if (!had || s.parts.length > had.parts.length) sections.set(key, { ...s, name: had?.name || s.name }); }
    const doc = docs[0], root = doc.createElement('div'), text = [];
    for (const s of sections.values()) {
      const box = doc.createElement('section'), h = doc.createElement('h2');
      h.textContent = s.name; box.append(h);
      for (const p of s.parts) {
        if (p.name) { const t = doc.createElement('h3'), a = doc.createElement('a'); a.textContent = p.name; if (p.href) a.href = p.href; t.append(a); box.append(t); }
        box.append(snapshot(p.el));
      }
      root.append(box);
      text.push({ n: text.length + 1, text: plainText(box) });
    }
    // Files linked here are items of the course by themselves.
    return text.length ? [...await offlinePage(item, root, ctx, { text, mediaOnly: true }), { kind: 'print', print: printOf(item, doc) }] : [];
  }

  // ----- URL activities -----
  // A link may hide a file (syllabus viewers, shared PDFs). Follow it one step;
  // when it cannot be turned into a file, keep the link and a trace for debugging.
  // What the page offers, without its text: that may name the student.
  const outline = (html, url) => {
    const bare = (u) => { try { const x = new URL(u, url); return x.origin + x.pathname + (x.search ? '?' + [...x.searchParams.keys()].join('&') : ''); } catch { return ''; } };
    const doc = parseHtml(html, url);
    return { length: html.length, links: [...new Set([...doc.querySelectorAll('a[href], iframe[src], embed[src], object[data]')].map((e) => bare(e.href || e.src || e.data)))].filter((u) => /^http/.test(u) && !MH.site.isMoodle(u)).slice(0, 40) };
  };
  function externalFromPage(doc, html, finalUrl) {
    const a = doc.querySelector('a.urlworkaround, .urlworkaround a');
    if (a?.href) return a.href;
    const frame = doc.querySelector('#region-main iframe[src^="http"], #resourceobject[src], #resourceobject[data], .resourceimg img[src^="http"]');
    if (frame) return frame.src || frame.data;
    const pane = [...doc.querySelectorAll('frame[src]')].find((f) => /^http/.test(f.src) && hostOf(f.src) !== hostOf(finalUrl)); // "display in a frame"
    if (pane) return pane.src;
    const m = html.match(/window\.location(?:\.href)?\s*=\s*['"](https?:[^'"]+)['"]/i) || html.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=([^"';]+)/i);
    if (m) return m[1].trim().replace(/&amp;/g, '&');
    const link = [...doc.querySelectorAll('#region-main a[href^="http"], [role="main"] a[href^="http"]')].find((x) => hostOf(x.href) !== hostOf(finalUrl));
    return link?.href || '';
  }
  const SITE_LINK = /נגישות|פרטיות|תקנון|accessib|privacy|terms/i;
  const DOWNLOAD_LINK = 'a[download], a[href*=".pdf" i], a[href*=".docx" i], a[href*=".pptx" i], a[href*="forcedownload" i], a[href*="getfile" i], a[href*="syllabus" i], a[href*="download" i], a[href*="export" i]';

  // Moodle can add to a link who is asking: an e-mail, a name, a number, under
  // any name the lecturer chose (p, id, title). So a version to share keeps only
  // an address with nothing but what names a video, a place in it or a document;
  // any other leads to the activity.
  const CONTENT_PARAM = /^(?:v|list|t|start|end|index|feature|si|usp|gid|hl|pwd|doi|isbn)$/;
  function forAnyone(url, item) {
    try {
      const u = new URL(url);
      return !u.username && [...u.searchParams].every(([k, v]) => CONTENT_PARAM.test(k) && !/[@\u0590-\u05ff]|^\d{7,}$|^[\da-f]{32}$/i.test(v)) ? url : item.url;
    } catch { return item.url; }
  }

  async function fetchUrlActivity(item, ctx) {
    const trace = { item: { id: item.id, name: item.name, url: item.url }, stages: [], result: '' };
    const address = (url) => (ctx.shareMode ? forAnyone(url, item) : url);
    const link = (url, result) => {
      if (result) { trace.result = result; ctx.urlTraces?.push(trace); }
      return [{ kind: 'link', type: 'url', name: item.name, url: address(url) }];
    };
    // Returns {file} or {html, url}; login pages and errors end up as html ''.
    const open = (stage, url, retries = 1) => slot(async () => {
      const res = await MH.fetchRetry(url, {}, { signal: ctx.signal, retries, timeoutMs: 30000 });
      const ct = res.headers.get('Content-Type') || '', cd = res.headers.get('Content-Disposition') || '';
      const rec = { stage, requested: url, finalUrl: res.url, status: res.status, contentType: ct, contentDisposition: cd };
      trace.stages.push(rec);
      if (res.ok && isFileResponse(ct, cd, res.url)) return { file: await readFile(res, item.name, ctx) };
      const html = /text|json|xml|^$/i.test(ct) ? await MH.bodyText(res) : '';
      if (html) rec.page = outline(html, res.url || url);
      return { html, url: res.url || url, ok: res.ok };
    });

    // Moodle's own page names the address without going there. Following it
    // blindly may open a lesson, and opening a lesson starts it.
    let page = await open('moodle', `${item.url}&forceview=1`);
    if (page.file) return [page.file];
    let moved = hostOf(page.url) !== hostOf(item.url);
    if (!moved && looksLikeLogin(page.url, page.html)) throw new MHError('auth', 'login required');
    // It led to another page of the same Moodle, such as a quiz.
    if (!moved && !/\/mod\/url\/view\.php/.test(page.url)) return link(page.url);
    let external = moved ? page.url : externalFromPage(parseHtml(page.html, page.url), page.html, page.url);
    if (!external && !ctx.shareMode && !page.html.match(/\/mod\/(?:lesson|scorm)\/view\.php/)) {
      // A theme that shows the link in some other way: go where a click goes.
      // The other site may see from it who is asking, as with any click.
      try { page = await open('moodle-redirect', withRedirect(item.url), 0); } catch (e) { if (e.code === 'cancelled') throw e; }
      if (page.file) return [page.file];
      moved = hostOf(page.url) !== hostOf(item.url);
      external = moved ? page.url : '';
    }
    if (!external) return link(item.url, 'no-external');
    // Pages of a Moodle are activities, not files.
    if (/\/(?:mod\/\w+|course|user|grade)\/[^?#]*\.php/.test(external)) return link(external);
    if (isStreamingUrl(external)) return [{ kind: 'recording', type: 'recording', name: item.name, url: address(external) }];
    if (!isAllowedHost(external)) return link(external);

    try {
      const ext = moved ? page : await open('external', external);
      if (ext.file) return [ext.file];
      if (ext.ok && ext.html && !looksLikeLogin(ext.url, ext.html)) {
        const cand = [...parseHtml(ext.html, ext.url).querySelectorAll(DOWNLOAD_LINK)].find((a) => a.href && isAllowedHost(a.href) && (hostOf(a.href) !== hostOf(item.url) || isFileAddress(a.href)) && !SITE_LINK.test(a.href + a.textContent));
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

  async function fetchItem(what, ctx) {
    const item = { ...what };
    switch (item.type) {
      case 'resource': return fetchResource(item, ctx);
      case 'file': { const f = await fetchFile(item.url, ctx, item.name); return [{ path: f.path, blob: f.blob }]; }
      case 'folder': return fetchFolder(item, ctx);
      case 'assign': return fetchAssign(item, ctx);
      case 'url': return fetchUrlActivity(item, ctx);
      case 'page': return fetchPage(item, ctx);
      case 'book': return fetchBook(item, ctx);
      case 'coursepage': return fetchCoursePage(item, ctx);
      default: return MH.activities?.[item.type] ? MH.activities[item.type](item, ctx) : [{ kind: 'link', type: item.type, name: item.name, url: item.url }];
    }
  }

  // ----- Size pre-check -----
  function sizeProbeUrl(item) {
    if (item.type === 'resource') return withRedirect(item.url);
    if (item.type === 'file') return item.url;
    if (item.type === 'folder') return `${MH.site.baseOf(item.url)}/mod/folder/download_folder.php?id=${item.id}`;
    return null;
  }
  const probeItemSize = (item) => slot(() => probe(item));
  async function probe(item) {
    const url = sizeProbeUrl(item);
    if (!url) return null;
    const isPage = (r) => /text\/html/i.test(r.headers.get('Content-Type') || '');
    try {
      let res = await MH.fetchRetry(url, { method: 'HEAD' }, { retries: 0, timeoutMs: 15000 });
      if (res.ok && !isPage(res) && +res.headers.get('Content-Length') > 0) return +res.headers.get('Content-Length');
      if (res.ok && isPage(res)) return null;
      // Some servers reject HEAD but answer a one-byte range with the total.
      res = await MH.fetchRetry(url, { headers: { Range: 'bytes=0-0' } }, { retries: 0, timeoutMs: 15000 });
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
    const origin = MH.site.baseOf(courseUrl);
    try {
      const { html, url } = await getHtml(`${origin}/grade/report/user/index.php?id=${courseId}`, { signal: ctx.signal, retries: 1 });
      const rows = parseGradesTable(parseHtml(html, url));
      if (rows.length) return rowsToCsv(rows);
    } catch (e) { if (e.code === 'cancelled') throw e; }
    return null;
  }
  function parseGradesTable(doc) {
    const specific = doc.querySelectorAll('table.user-grade, table.gradereport-user, #user-grade');
    for (const table of specific.length ? specific : doc.querySelectorAll('table')) {
      const rows = [...table.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th, td')].map((c) => cleanText(c.querySelector('.gradeitemheader, .rowtitle') || c))).filter((r) => r.some(Boolean));
      if (rows.length >= 2 && rows[0].length >= 2 && /ציון|grade|item/i.test(rows[0].join(' '))) return rows;
    }
    return [];
  }
  const rowsToCsv = (rows) => rows.map((r) => r.map(MH.csvCell).join(',')).join('\r\n');

  Object.assign(MH, {
    ACTIVITY_RE, SUBMISSION_DIR, isStreamingUrl, isAllowedHost, parseHtml, cleanText, extractCourse, scanCourse,
    defaultChecked, isSeen, diffStatus, extractAssignDue, hasPrint, contentPrint, samePrint, fetchFile, fetchItem, fetchAssignment, probeItemSize, sizeProbeUrl, fetchGrades, parseGradesTable, rowsToCsv, hostOf,
    // For lib/activities.js
    moodlePage: { startsLatin, PARALLEL, getHtml, isFileAddress, mainOf, nameOf, named, folderOf, printOf, pageUrl, snapshot, plainText, offlinePage, isBlank, act, hrefs },
  });
})(self.MH = self.MH || {});
