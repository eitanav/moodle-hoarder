// Text out of the files of a course: PDF, Word, PowerPoint, web pages, text.
// Everything stays on this computer.
(function (MH) {
  'use strict';
  const { MHError, squash, splitExt } = MH;
  const TYPES = [[/^\.pdf$/, 'pdf'], [/^\.do[ct][xm]$/, 'docx'], [/^\.p(?:pt|ps|ot)[xm]$/, 'pptx'], [/^\.x?html?$/, 'html'], [/^\.(?:txt|md|csv|tsv|tex|srt|vtt|py|ipynb|m|r|java|c|cpp|h|cs|js|sql)$/, 'text']];
  const textType = (name) => TYPES.find(([re]) => re.test(splitExt(name)[1].toLowerCase()))?.[1] || '';
  const CHARS = 3e6, DATA_CHARS = 2e5; // per file: a very thick book; a table of raw data

  // -> { type, title, pages: [{ n, text }] }. `n` is the page, slide or chapter.
  // A file with nothing to read (a scan) gives no pages; after `until` a PDF
  // gives what was read so far. Errors have a code:
  // unsupported, encrypted, broken, cancelled.
  async function extractText(blob, name, { signal, until } = {}) {
    const type = textType(name);
    if (!type) throw new MHError('unsupported', `no text in ${splitExt(name)[1] || 'this'} files`);
    if (signal?.aborted) throw new MHError('cancelled');
    let got;
    try { got = await READ[type](blob, name, { signal, until }); } catch (e) { throw e.code ? e : new MHError('broken', e.message || String(e)); }
    let left = /\.(?:csv|tsv)$/i.test(name) ? DATA_CHARS : CHARS;
    const pages = [];
    for (const p of got.pages) {
      const text = p.text.replace(/\u0000/g, '').trim().slice(0, left);
      left -= text.length;
      if (text) pages.push({ n: p.n, text });
    }
    return { type, title: bestTitle(got, pages), pages };
  }

  const READ = {
    pdf: async (blob, name, { signal, until }) => MH.pdfText(blob, { signal, until, limit: CHARS }),
    docx: async (blob, name, { signal }) => readDocx(await openOffice(blob, signal)),
    pptx: async (blob, name, { signal }) => readPptx(await openOffice(blob, signal)),
    html: async (blob) => readHtml(decodeText(new Uint8Array(await blob.arrayBuffer()), { html: true })),
    text: async (blob, name) => readText(decodeText(new Uint8Array(await blob.slice(0, CHARS * 2).arrayBuffer())), name),
  };

  // Runs fn(signal) for so long and no longer, whether or not it listens to its
  // signal; null when the time is up. One strange file must not hold up a course.
  async function withTime(ms, signal, fn) {
    if (signal?.aborted) throw new MHError('cancelled');
    const ctl = new AbortController(), stop = () => ctl.abort();
    signal?.addEventListener('abort', stop, { once: true });
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(() => { resolve(null); stop(); }, ms); });
    try { return await Promise.race([fn(ctl.signal), late]); } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
  }

  // ----- Titles -----
  // Titles that programs fill in by themselves, or that a template left behind.
  const EMPTY_TITLE = /^(?:(?:microsoft )?(?:word|powerpoint|excel)(?: presentation| document)?|powerpoint[- ]?presentation|מצגת של ?powerpoint|slide \d+|שקופית(?: מספר)? ?\d+|title|כותרת|untitled.*|no title|מצגת\d*|מסמך\d*|(?:document|presentation)\d*)$/i;
  const LETTERHEAD = /^(?:אוניברסיט|המכללה|מכללת|הפקולטה|המחלקה|בית[ -]הספר ל|החוג ל|תאריך|מרצה|מגיש|שם(?: |:)|סמסטר|university|department|faculty|school of|name:|date)/i;
  function sensibleTitle(raw) {
    let s = squash(raw).replace(/^microsoft (?:word|powerpoint|excel)\s*-\s*/i, '').replace(/\.(?:docx?|pptx?|xlsx?|pdf|indd|tex|dvi|rtf|odt)$/i, '').replace(/[\s:.\-–,]+$/, '');
    // Hebrew in a field that is not Unicode: "îáåà", "????".
    if ((s.match(/[\u00c0-\u00ff]/g) || []).length > s.length * 0.3 || /\?{3}|\ufffd/.test(s)) return '';
    if (s.length > 90) s = '';
    return s.length < 4 || (s.match(/\p{L}/gu) || []).length < 3 || EMPTY_TITLE.test(s) || LETTERHEAD.test(s) || MH.isGenericFilename(s) || /^[\w-]*\d[\w-]*$/.test(s) ? '' : s;
  }
  // The title field is often that of another file this one was made from, so it
  // counts only when its words are really on page one. Then the largest text.
  function bestTitle({ title, big = [] }, pages) {
    const meta = sensibleTitle(title || ''), first = pages[0]?.n === 1 ? pages[0].text : '';
    const words = meta.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
    if (meta && (!first ? words.length > 1 : words.length && words.filter((w) => first.includes(w)).length >= words.length * 0.6)) return meta;
    // The size most of the page is in; on a title slide, the smallest one.
    const sizes = new Map();
    for (const r of big) sizes.set(Math.round(r.h), (sizes.get(Math.round(r.h)) || 0) + r.text.length);
    const body = big.length < 7 ? Math.min(...sizes.keys()) : [...sizes].sort((a, b) => b[1] - a[1])[0][0];
    for (const size of [...new Set(big.map((r) => r.h).filter((h) => h > body * 1.15))].sort((a, b) => b - a).slice(0, 4)) {
      // A title may take two or three lines.
      const at = big.findIndex((r) => r.h === size), lines = [];
      for (let i = at; i < big.length && lines.length < 3 && Math.abs(big[i].h - size) < size * 0.05 && (i === at || big[i].y === undefined || big[i].y - big[i - 1].y < size * 2); i++) lines.push(big[i].text);
      for (const s of [lines.join(' '), lines[0]]) if (sensibleTitle(s)) return sensibleTitle(s);
    }
    return '';
  }

  // "1.pdf", "scan0004.pdf" and the like, when Moodle has no better name: the
  // title inside the file. Any doubt leaves the name as it is.
  async function nameFromInside(blob, path, { signal } = {}) {
    const dir = path.slice(0, path.lastIndexOf('/') + 1), base = path.slice(dir.length), ext = splitExt(base)[1], type = textType(base);
    if (!/^(?:pdf|docx|pptx)$/.test(type) || !MH.isGenericFilename(base)) return path;
    try {
      const got = await withTime(20000, signal, (s) => (type === 'pdf' ? MH.pdfText(blob, { signal: s, first: true }) : READ[type](blob, base, { signal: s })));
      const title = got && MH.sanitizeFilename(bestTitle(got, got.pages), 90 - ext.length);
      return title ? dir + title + ext : path;
    } catch (e) { if (e.code === 'cancelled') throw e; return path; }
  }

  // ----- Word and PowerPoint: ZIP files with XML inside -----
  async function openOffice(blob, signal) {
    let entries;
    try { entries = await MH.unzip(blob, { limitFiles: 20000, limitBytes: 2 ** 31, signal }); } catch (e) {
      // With a password it is not a ZIP but an old-style container.
      const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      throw head[0] === 0xd0 && head[1] === 0xcf ? new MHError('encrypted', 'encrypted or old format') : e;
    }
    const files = new Map(entries.map((e) => [e.path.toLowerCase(), e]));
    const xml = async (path) => {
      const e = files.get(path.toLowerCase());
      if (!e || e.size > 200e6) return null;
      const doc = new DOMParser().parseFromString(await (await e.blob()).text(), 'application/xml');
      if (doc.querySelector('parsererror')) throw new MHError('broken', `damaged: ${path}`);
      return doc;
    };
    // The files a part refers to: Map(id -> { type, path })
    const rels = async (path) => {
      const slash = path.lastIndexOf('/'), dir = path.slice(0, slash + 1), doc = await xml(`${dir}_rels/${path.slice(slash + 1)}.rels`);
      return new Map([...(doc?.getElementsByTagName('Relationship') || [])].filter((r) => r.getAttribute('TargetMode') !== 'External').map((r) => {
        const target = r.getAttribute('Target') || '';
        return [r.getAttribute('Id'), { type: (r.getAttribute('Type') || '').split('/').pop(), path: new URL(target, `file:///${dir}`).pathname.slice(1).split('/').map(decodeURIComponent).join('/') }];
      }));
    };
    const core = await xml('docProps/core.xml').catch(() => null);
    return { xml, rels, title: core?.getElementsByTagNameNS('*', 'title')[0]?.textContent || '' };
  }
  const kids = (el, name) => [...(el?.children || [])].filter((c) => c.localName === name);
  const kid = (el, ...path) => path.reduce((e, name) => e && kids(e, name)[0], el);
  const attr = (el, name) => el?.getAttributeNS(el.namespaceURI, name) ?? el?.getAttribute(name) ?? null;

  // Numbers of a Word list, the way they show on the page.
  const HEB = [[400, 'ת'], [300, 'ש'], [200, 'ר'], [100, 'ק'], [90, 'צ'], [80, 'פ'], [70, 'ע'], [60, 'ס'], [50, 'נ'], [40, 'מ'], [30, 'ל'], [20, 'כ'], [10, 'י'], [9, 'ט'], [8, 'ח'], [7, 'ז'], [6, 'ו'], [5, 'ה'], [4, 'ד'], [3, 'ג'], [2, 'ב'], [1, 'א']];
  const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  const spell = (n, table) => { let s = ''; for (const [v, c] of table) while (n >= v) { s += c; n -= v; } return s; };
  function numeral(n, format) {
    if (n < 1 || n > 3000) return String(n);
    if (/^hebrew/.test(format)) return spell(n, HEB).replace('יה', 'טו').replace('יו', 'טז');
    if (/Letter$/.test(format)) { const s = String.fromCharCode(97 + (n - 1) % 26).repeat(Math.ceil(n / 26)); return /^upper/.test(format) ? s.toUpperCase() : s; }
    if (/Roman$/.test(format)) { const s = spell(n, ROMAN); return /^upper/.test(format) ? s.toUpperCase() : s; }
    return String(n);
  }
  function numbering(doc) {
    const abstract = new Map(), nums = new Map(), counts = new Map();
    for (const a of doc?.getElementsByTagNameNS('*', 'abstractNum') || []) abstract.set(attr(a, 'abstractNumId'), new Map(kids(a, 'lvl').map((l) => [Number(attr(l, 'ilvl')), { format: attr(kid(l, 'numFmt'), 'val') || 'decimal', text: attr(kid(l, 'lvlText'), 'val') ?? '', start: Number(attr(kid(l, 'start'), 'val') ?? 1) }])));
    for (const n of doc?.getElementsByTagNameNS('*', 'num') || []) nums.set(attr(n, 'numId'), attr(kid(n, 'abstractNumId'), 'val'));
    return (numId, level) => {
      const levels = abstract.get(nums.get(numId)), l = levels?.get(level);
      if (!l || l.format === 'none') return '';
      if (l.format === 'bullet') return '• ';
      const at = counts.get(nums.get(numId)) || [];
      counts.set(nums.get(numId), at);
      at[level] = (at[level] ?? l.start - 1) + 1;
      at.length = level + 1;
      const s = l.text.replace(/%(\d)/g, (m, d) => numeral(at[d - 1] ?? levels.get(d - 1)?.start ?? 1, levels.get(d - 1)?.format || 'decimal')).trim();
      return s ? `${s} ` : '';
    };
  }

  async function readDocx(zip) {
    const main = [...(await zip.rels('')).values()].find((r) => r.type === 'officeDocument')?.path || 'word/document.xml';
    const doc = await zip.xml(main), body = kid(doc?.documentElement, 'body');
    if (!body) throw new MHError('broken', 'no document inside');
    const parts = [...(await zip.rels(main)).values()], part = (type) => { const p = parts.find((r) => r.type === type); return p ? zip.xml(p.path).catch(() => null) : null; };
    const [numbers, styles, notes] = [await part('numbering'), await part('styles'), await part('footnotes')];
    const number = numbering(numbers), look = new Map(), pages = [{ n: 1, text: '' }], big = [];
    for (const s of styles?.getElementsByTagNameNS('*', 'style') || []) look.set(attr(s, 'styleId'), { name: attr(kid(s, 'name'), 'val') || '', num: kid(s, 'pPr', 'numPr') });
    const put = (s) => { pages[pages.length - 1].text += s; };

    function runs(el) {
      let s = '';
      for (const c of el.children) switch (c.localName) {
        case 't': s += c.textContent; break;
        case 'tab': case 'ptab': s += '\t'; break;
        case 'cr': s += '\n'; break;
        case 'br': s += attr(c, 'type') === 'page' ? '\f' : attr(c, 'type') === 'column' ? '\n' : '\n'; break;
        case 'lastRenderedPageBreak': s += '\f'; break;
        case 'noBreakHyphen': s += '-'; break;
        case 'footnoteReference': s += `[${attr(c, 'id')}]`; break;
        // The same thing twice, for old and new versions of Word; one is enough.
        case 'AlternateContent': s += runs(kid(c, 'Choice') || c); break;
        case 'txbxContent': s += `\n${kids(c, 'p').map(runs).join('\n')}\n`; break;
        case 'pPr': case 'rPr': case 'del': case 'moveFrom': case 'instrText': case 'delText': case 'Fallback': break;
        case 'oMath': s += ` ${math(c)} `; break;
        default: s += runs(c);
      }
      return s;
    }
    function block(el) {
      for (const c of el.children) {
        if (c.localName === 'p') {
          const pPr = kid(c, 'pPr'), style = look.get(attr(kid(pPr, 'pStyle'), 'val')), num = kid(pPr, 'numPr') || style?.num;
          const text = runs(c), id = attr(kid(num, 'numId'), 'val');
          if (text.trim()) {
            const heading = /^(?:title|heading \d|כותרת)/i.exec(style?.name || '')?.[0].toLowerCase();
            if (big.length < 60) big.push({ text: text.trim(), h: heading === 'title' ? 30 : heading === 'heading 1' ? 24 : heading ? 18 : (Number(attr(kid(c, 'r', 'rPr', 'szCs') || kid(c, 'r', 'rPr', 'sz'), 'val')) || 24) / 2 });
          }
          const before = pages.length;
          text.split('\f').forEach((s, i) => { if (i) pages.push({ n: pages.length + 1, text: '' }); put(s); });
          if (id && id !== '0' && text.trim()) { const p = pages[before - 1], at = p.text.length - text.split('\f')[0].length; p.text = p.text.slice(0, at) + number(id, Number(attr(kid(num, 'ilvl'), 'val') || 0)) + p.text.slice(at); }
          put('\n');
        } else if (c.localName === 'tbl') {
          for (const row of c.getElementsByTagNameNS(c.namespaceURI, 'tr')) if (nearest(row, 'tbl') === c) put(`${[...row.children].filter((x) => x.localName === 'tc' || x.localName === 'sdt').map((cell) => squash(cellText(cell))).join(' | ')}\n`);
        } else if (/^(?:sdt|sdtContent|customXml|ins|moveTo|smartTag)$/.test(c.localName)) block(c);
      }
    }
    const nearest = (el, name) => { let p = el.parentElement; while (p && p.localName !== name) p = p.parentElement; return p; };
    const cellText = (cell) => [...cell.children].map((c) => (c.localName === 'p' ? runs(c) : c.localName === 'tcPr' ? '' : cellText(c))).join(' ').replace(/\f/g, ' ');
    block(body);
    const foot = [...(notes?.getElementsByTagNameNS('*', 'footnote') || [])].filter((f) => !attr(f, 'type')).map((f) => `[${attr(f, 'id')}] ${squash(kids(f, 'p').map(runs).join(' '))}`);
    if (foot.length) put(`\n${foot.join('\n')}`);
    for (const p of pages) p.text = tidy(p.text);
    return { title: zip.title, pages, big };
  }
  const tidy = (s) => s.replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n').trim();

  // Formulas in one line: fractions, powers and roots stay recognizable.
  function math(el) {
    const all = (e) => [...(e?.children || [])].map(math).join(''), p = (s) => (/^[\p{L}\p{N}.]*$/u.test(s) ? s : `(${s})`);
    switch (el.localName) {
      case 't': return el.textContent;
      case 'f': return `${p(all(kid(el, 'num')))}/${p(all(kid(el, 'den')))}`;
      case 'sSup': return `${all(kid(el, 'e'))}^${p(all(kid(el, 'sup')))}`;
      case 'sSub': return `${all(kid(el, 'e'))}_${p(all(kid(el, 'sub')))}`;
      case 'sSubSup': return `${all(kid(el, 'e'))}_${p(all(kid(el, 'sub')))}^${p(all(kid(el, 'sup')))}`;
      case 'rad': return `√${p(all(kid(el, 'e')))}`;
      case 'd': return `(${kids(el, 'e').map(all).join(', ')})`;
      default: return all(el);
    }
  }

  async function readPptx(zip) {
    const main = [...(await zip.rels('')).values()].find((r) => r.type === 'officeDocument')?.path || 'ppt/presentation.xml';
    const deck = await zip.xml(main), rels = await zip.rels(main);
    if (!deck) throw new MHError('broken', 'no presentation inside');
    const ids = [...deck.getElementsByTagNameNS('*', 'sldId')].map((s) => s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || [...s.attributes].find((a) => a.localName === 'id' && a.prefix)?.value);
    const pages = [], big = [];
    let n = 0;
    for (const id of ids) {
      n++;
      const path = rels.get(id)?.path;
      let slide = null, own = new Map();
      try { slide = path && await zip.xml(path); own = path ? await zip.rels(path) : own; } catch (e) { if (e.code === 'cancelled') throw e; }
      if (!slide) continue; // one damaged slide does not take the others along
      const shapes = [];
      const role = (sp) => { const ph = sp.getElementsByTagNameNS('*', 'ph')[0]; return ph ? ph.getAttribute('type') || 'body' : ''; };
      const walk = async (el) => {
        for (const c of el.children) {
          if (c.localName === 'sp') { if (!/^(?:sldNum|dt|ftr|hdr)$/.test(role(c))) shapes.push({ title: /itle$/.test(role(c)) && role(c) !== 'subTitle', text: textBody(kid(c, 'txBody')) }); }
          else if (c.localName === 'graphicFrame') {
            for (const t of c.getElementsByTagNameNS('*', 'tbl')) shapes.push({ text: kids(t, 'tr').map((r) => kids(r, 'tc').map((x) => squash(textBody(kid(x, 'txBody')))).join(' | ')).join('\n') });
            // SmartArt keeps its words in a file of its own.
            const data = c.getElementsByTagNameNS('*', 'relIds')[0], dm = data && [...data.attributes].find((a) => a.localName === 'dm')?.value;
            const art = dm && own.get(dm) && await zip.xml(own.get(dm).path).catch(() => null);
            if (art) shapes.push({ text: [...art.getElementsByTagNameNS('*', 'pt')].map((p) => textBody(kid(p, 't'))).filter(Boolean).join('\n') });
          } else if (c.localName === 'AlternateContent') await walk(kid(c, 'Choice') || c);
          else if (c.localName === 'grpSp') await walk(c);
        }
      };
      await walk(kid(slide.documentElement, 'cSld', 'spTree') || slide.documentElement);
      shapes.sort((a, b) => (b.title ? 1 : 0) - (a.title ? 1 : 0));
      if (n === 1) shapes.filter((s) => s.text).forEach((s) => big.push({ text: s.text.replace(/\n/g, ' '), h: s.title ? 40 : 20 }));
      let text = shapes.map((s) => s.text).filter(Boolean).join('\n');
      const notes = [...own.values()].find((r) => r.type === 'notesSlide'), page = notes && await zip.xml(notes.path).catch(() => null);
      const said = page ? [...page.getElementsByTagNameNS('*', 'sp')].filter((sp) => role(sp) === 'body').map((sp) => textBody(kid(sp, 'txBody'))).filter(Boolean).join('\n') : '';
      if (said) text += `\n${/[א-ת]/.test(said + text) ? 'הערות למצגת' : 'Notes'}: ${said}`;
      pages.push({ n, text: tidy(text) });
    }
    return { title: zip.title, pages, big };
  }
  function textBody(body) {
    return kids(body, 'p').map((p) => {
      const run = (el) => [...el.children].map((c) => (c.localName === 'r' || c.localName === 'fld' ? kid(c, 't')?.textContent || '' : c.localName === 'br' ? '\n' : c.localName === 'AlternateContent' ? run(kid(c, 'Choice') || c) : c.localName === 'm' ? math(c) : '')).join('');
      return run(p).trim();
    }).filter(Boolean).join('\n');
  }

  // ----- Web pages -----
  function readHtml(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const root = doc.querySelector('main, [role="main"]') || doc.body;
    // A book of Moodle: a chapter is what a page is elsewhere.
    const chapters = [...root.querySelectorAll('.book_chapter')].filter((c) => !c.parentElement.closest('.book_chapter'));
    const pages = (chapters.length > 1 ? chapters : [root]).map((el, i) => ({ n: i + 1, text: tidy(MH.htmlToText(el)) }));
    const heading = doc.querySelector('h1');
    return { title: doc.title, pages, big: heading ? [{ text: squash(heading.textContent), h: 30 }] : [] };
  }

  // ----- Plain text -----
  const score = (s, re) => (s.match(re) || []).length;
  function decodeText(bytes, { html = false } = {}) {
    const as = (label, fatal = false) => new TextDecoder(label, { fatal }).decode(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return as('utf-16le');
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return as('utf-16be');
    // UTF-16 without a mark: every other byte is 0 (Latin) or 5 (Hebrew).
    const head = bytes.subarray(0, 4096), high = [0, 0];
    head.forEach((b, i) => { if (b === 0 || b === 5) high[i % 2]++; });
    if (high[1] > head.length * 0.4 && high[0] < head.length * 0.05) return as('utf-16le');
    if (high[0] > head.length * 0.4 && high[1] < head.length * 0.05) return as('utf-16be');
    try { return as('utf-8', true); } catch {} // hardly anything else passes for it
    if (html) { const m = new TextDecoder('latin1').decode(head).match(/<meta[^>]+charset=["']?([\w-]+)/i); if (m && !/^utf-?8$/i.test(m[1])) try { return as(m[1]); } catch {} }
    // Cut in the middle of a letter, or one bad byte in a UTF-8 file.
    const utf = as('utf-8');
    if (score(utf, /[^\x00-\x7f\ufffd]/g) > 5 * score(utf, /\ufffd/g)) return utf;
    const windows = as('windows-1255'), dos = Array.from(bytes, (b) => (b < 0x80 ? String.fromCharCode(b) : MH.CP862[b - 0x80])).join('');
    const heb = /[א-ת]{2,}/g;
    if (score(dos, heb) > score(windows, heb)) return dos;
    return score(windows, heb) ? windows : as('windows-1252');
  }
  function readText(text, name) {
    if (/\.ipynb$/i.test(name)) try {
      text = JSON.parse(text).cells.map((c) => [].concat(c.source).join('')).join('\n\n');
    } catch {}
    if (score(text.slice(0, 4096), /[\0-\x08\x0e-\x1f]/g) > 20) throw new MHError('broken', 'not a text file');
    return { title: '', pages: [{ n: 1, text: text.replace(/\r\n?/g, '\n') }] };
  }

  Object.assign(MH, { withTime, extractText, textType, nameFromInside, decodeText, sensibleTitle });
})(self.MH = self.MH || {});
