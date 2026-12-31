// Shared pure helpers. Loaded by the service worker, the offscreen document,
// every extension page and the Node unit tests, so nothing here may touch the
// DOM or chrome.* APIs.
(function (MH) {
  'use strict';

  const BIDI_RE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
  const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const randomId = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const pad2 = (n) => String(n).padStart(2, '0');
  const stripBidi = (s) => String(s == null ? '' : s).replace(BIDI_RE, '');
  const itemKey = (item) => `${item.type}:${item.id}`; // a Moodle activity
  const squash = (s) => stripBidi(s).replace(/\s+/g, ' ').trim();

  function isoDate(d = new Date()) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Cut to `max` UTF-16 units without leaving half an emoji at the end.
  function cut(s, max) {
    if (s.length <= max) return s;
    let end = max;
    const code = s.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end--;
    return s.slice(0, end);
  }

  function splitExt(name) {
    const m = /^(.+)(\.[a-z0-9]{1,8})$/i.exec(name);
    return m ? [m[1], m[2]] : [name, ''];
  }

  // Safe single path component for Windows / macOS / Linux.
  // The extension survives the length cap: cutting "….pdf" at 120 characters
  // used to leave files Windows could not open.
  function sanitizeFilename(name, max = 120) {
    if (!name) return '';
    let s = stripBidi(name)
      .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_')
      .replace(/\s+/g, ' ')
      .replace(/[_\s]*_[_\s]*/g, '_')
      .replace(/^[_ ]+|[_ ]+$/g, '')
      .replace(/[. ]+$/, '')
      .trim();
    if (s.length > max) {
      const [base, ext] = splitExt(s);
      s = cut(base, max - ext.length).replace(/[. _]+$/, '') + ext;
    }
    const [base] = splitExt(s);
    if (WINDOWS_RESERVED.test(base)) s = '_' + s;
    return s;
  }

  // Windows and macOS compare names case-insensitively, so "A.pdf" next to
  // "a.pdf" would overwrite each other on extraction. `used` is a Set.
  function uniquePath(used, path) {
    const key = (p) => p.toLowerCase();
    if (!used.has(key(path))) { used.add(key(path)); return path; }
    const slash = path.lastIndexOf('/');
    const dir = slash >= 0 ? path.slice(0, slash + 1) : '';
    const [base, ext] = splitExt(path.slice(slash + 1));
    let i = 2;
    while (used.has(key(`${dir}${base} (${i})${ext}`))) i++;
    const p = `${dir}${base} (${i})${ext}`;
    used.add(key(p));
    return p;
  }

  function formatSize(n) {
    n = Number(n) || 0;
    if (n <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return `${n.toFixed(i === 0 || n >= 100 ? 0 : 1)} ${units[i]}`;
  }

  // "Content-Disposition: filename=<raw UTF-8>" arrives through fetch() as one
  // Latin-1 character per byte. Re-encode and decode properly when it fits.
  function fixMojibake(s) {
    if (!s) return s;
    let nonAscii = false;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c > 0xff) return s;
      if (c > 0x7f) nonAscii = true;
    }
    if (!nonAscii) return s;
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(s, (c) => c.charCodeAt(0)));
    } catch { return s; }
  }

  function filenameFromDisposition(cd) {
    if (!cd) return '';
    let m = cd.match(/filename\*\s*=\s*(?:UTF-8|utf8)''([^;]+)/i);
    if (m) { try { return decodeURIComponent(m[1].trim().replace(/^"|"$/g, '')); } catch {} }
    m = cd.match(/filename\s*=\s*"((?:\\.|[^"\\])*)"/i);
    if (m) return maybePercentDecode(fixMojibake(m[1].replace(/\\(.)/g, '$1')));
    m = cd.match(/filename\s*=\s*([^;]+)/i);
    return m ? maybePercentDecode(fixMojibake(m[1].trim())) : '';
  }
  function maybePercentDecode(s) {
    if (!/%[0-9a-f]{2}/i.test(s)) return s;
    try { return decodeURIComponent(s); } catch { return s; }
  }
  function filenameFromUrl(url) {
    try {
      const last = new URL(url).pathname.split('/').pop() || '';
      return /\.[a-z0-9]{1,8}$/i.test(last) && !/\.php$/i.test(last) ? decodeURIComponent(last) : '';
    } catch { return ''; }
  }

  const CT_EXT = [
    [/wordprocessingml/, '.docx'], [/presentationml/, '.pptx'], [/spreadsheetml/, '.xlsx'],
    [/msword/, '.doc'], [/powerpoint/, '.ppt'], [/excel/, '.xls'], [/pdf/, '.pdf'],
    [/x-rar|vnd\.rar/, '.rar'], [/x-7z/, '.7z'], [/zip/, '.zip'], [/epub/, '.epub'],
    [/image\/jpe?g/, '.jpg'], [/image\/png/, '.png'], [/image\/gif/, '.gif'], [/svg/, '.svg'],
    [/video\/mp4/, '.mp4'], [/audio\/mpeg/, '.mp3'], [/text\/plain/, '.txt'], [/text\/html/, '.html'],
  ];
  function extFromContentType(ct) {
    ct = String(ct || '').toLowerCase();
    for (const [re, ext] of CT_EXT) if (re.test(ct)) return ext;
    return '';
  }
  const FILE_EXT_RE = /\.(pdf|docx?|pptx?|ppsx?|xlsx?|csv|txt|zip|rar|7z|epub|jpe?g|png|gif|svg|mp3|wav|m4a|mp4|mkv|mov|m|py|c|cpp|h|java|ipynb|r|tex)(?=[?#]|$)/i;
  function extFromUrl(u) {
    const m = String(u || '').split(/[?#]/)[0].match(/\.([a-z0-9]{1,8})$/i);
    return m && !/^php$/i.test(m[1]) ? '.' + m[1].toLowerCase() : '';
  }
  // Does this response look like a downloadable file rather than a web page?
  function isFileResponse(ct, cd, url) {
    ct = String(ct || '').toLowerCase(); cd = String(cd || '').toLowerCase();
    if (cd.includes('attachment')) return true;
    if (ct.includes('text/html') || ct.includes('application/xhtml')) return false;
    if (/filename/.test(cd)) return true;
    if (/pdf|octet-stream|msword|officedocument|opendocument|excel|powerpoint|zip|x-rar|x-7z|epub|^image\/|^video\/|^audio\//.test(ct)) return true;
    return FILE_EXT_RE.test(url || '');
  }

  // ----- Smart names -----
  // Lecturers upload "1.pdf", "scan0004.pdf", "document (3).pdf"; the title
  // they typed in Moodle is the useful name.
  const GENERIC_NAME_RE = new RegExp('^(?:' + [
    '\\d{1,14}', '[a-f0-9]{16,}', '[a-f0-9]{8}-[a-f0-9-]{27}',
    '(?:new[ _-]*)?(?:document|doc|file|untitled|unnamed|noname|scan(?:ned)?|img|image|page|slides?|presentation|output|print|download|temp|tmp|pdf|camscanner|adobe scan|whatsapp image|screenshot)(?:[ _\\-\\d().:]|at|copy)*',
    '(?:מסמך|קובץ|סריקה|מצגת|תמונה|ללא שם|חדש)(?: ?חדש)?(?:[ _\\-\\d().])*',
  ].join('|') + ')$', 'i');
  function isGenericFilename(filename) {
    const [base] = splitExt(squash(filename).replace(/^microsoft (?:word|powerpoint|excel)\s*-\s*/i, ''));
    return GENERIC_NAME_RE.test(base.trim());
  }
  function smartFilename(filename, title) {
    const clean = sanitizeFilename(filename, 90);
    if (!title || !isGenericFilename(clean || filename)) return clean;
    const [, ext] = splitExt(clean);
    const t = sanitizeFilename(title, 90 - ext.length);
    if (!t || isGenericFilename(t)) return clean;
    return t.toLowerCase().endsWith(ext.toLowerCase()) ? t : t + ext;
  }

  // One cell of a CSV file. Excel runs a cell that begins like a formula, also
  // one that begins like a number; a mark in front of it keeps it a text.
  function csvCell(value) {
    let s = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(s) && !/^[-+]?(?:\d+(?:[.,]\d+)*\s*%?)?$/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  // Runs `fn(item, index)` over items with at most `limit` in flight.
  // fn handles per-item errors itself; if it does throw, no new items start.
  async function pool(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        try { out[i] = await fn(items[i], i); } catch (e) { next = items.length; throw e; }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
    return out;
  }

  // Chrome only accepts a path relative to Downloads.
  function withSubfolder(subfolder, filename) {
    const parts = String(subfolder || '').split(/[\\/]+/)
      .map((p) => sanitizeFilename(p, 60)).filter((p) => p && p !== '.' && p !== '..');
    return [...parts, filename].join('/');
  }

  // Most common non-empty string and its share of the list.
  function dominant(list) {
    const counts = new Map();
    let total = 0;
    for (const raw of list) {
      const s = squash(raw);
      if (!s) continue;
      total++;
      counts.set(s, (counts.get(s) || 0) + 1);
    }
    let value = '', max = 0;
    for (const [k, n] of counts) if (n > max) { value = k; max = n; }
    return { value, share: total ? max / total : 0, total };
  }

  Object.assign(MH, {
    sleep, randomId, itemKey, pad2, stripBidi, squash, isoDate, escapeHtml, splitExt, sanitizeFilename, uniquePath,
    formatSize, fixMojibake, filenameFromDisposition, filenameFromUrl, extFromContentType, extFromUrl,
    isFileResponse, isGenericFilename, smartFilename, csvCell, pool, withSubfolder, dominant,
  });
})(self.MH = self.MH || {});
