// Text of a PDF, in reading order. pdf.js finds the characters and where they
// are; turning that into Hebrew sentences is done here. A PDF holds a line of
// Hebrew the way it looks (left to right, so backwards), in pieces that may
// come in any order. So: pieces are put into lines by their place on the page,
// and each whole line is turned from "as it looks" to "as it is read".
(function (MH) {
  'use strict';
  const HEB = '\u05d0-\u05ea', RTL = /[\u05be\u05c0\u05c3\u05c6\u05d0-\u05f4\u0600-\u0669\u066d-\u06ff\u0700-\u08ff\ufb1d-\ufdfd\ufe70-\ufefc]/, MARK = /[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u064b-\u065f\u0670]/, LETTER = /\p{L}/u, DIGIT = /\d/;
  const MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«', '<': '>', '>': '<' };
  // How many letters are Hebrew or Arabic, and how many Latin.
  const letters = (s) => ({ heb: (s.match(/[\u05d0-\u05ea\u0620-\u064a\u066e-\u08ff\ufb1d-\ufdfd\ufe70-\ufefc]/g) || []).length, latin: (s.match(/[a-z]/gi) || []).length });
  const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1] || 0;

  // ----- Undoing what pdf.js did -----
  // pdf.js reorders every piece on its own, which goes wrong at the seams. This
  // is the same algorithm (its bidi.js, in short); running it again gives back
  // the piece as it was in the file. Only a number between English and Hebrew
  // inside one piece can end up on the other side: pdf.js gives both the same.
  const TYPES = [[0x20, 0x20, 'WS'], [0x23, 0x25, 'ET'], [0x2b, 0x2b, 'ES'], [0x2c, 0x2c, 'CS'], [0x2d, 0x2d, 'ES'], [0x2e, 0x2f, 'CS'], [0x30, 0x39, 'EN'], [0x3a, 0x3a, 'CS'], [0x41, 0x5a, 'L'], [0x61, 0x7a, 'L'], [0xa0, 0xa0, 'CS'], [0xa2, 0xa5, 'ET'], [0xaa, 0xaa, 'L'], [0xb0, 0xb1, 'ET'], [0xb2, 0xb3, 'EN'], [0xb5, 0xb5, 'L'], [0xb9, 0xb9, 'EN'], [0xba, 0xba, 'L'], [0xc0, 0xd6, 'L'], [0xd8, 0xf6, 'L'], [0xf8, 0xff, 'L']];
  function typeOf(c) {
    if (c <= 0xff) return TYPES.find(([from, to]) => c >= from && c <= to)?.[2] || 'ON';
    if (c >= 0x590 && c <= 0x5f4 || c >= 0x700 && c <= 0x8ac || c >= 0xfb50 && c <= 0xfdff || c >= 0xfe70 && c <= 0xfeff) return 'R';
    if (c >= 0x600 && c <= 0x6ff) return c >= 0x660 && c <= 0x669 ? 'AN' : MARK.test(String.fromCharCode(c)) ? 'NSM' : 'R';
    return 'L';
  }
  function reorder(str) {
    const chars = str.split(''), n = chars.length, types = chars.map((c) => typeOf(c.charCodeAt(0)));
    const bidi = types.filter((x) => x === 'R' || x === 'AN').length;
    if (!bidi) return str;
    const base = bidi / n < 0.3 && n > 4 ? 0 : 1, edge = base ? 'R' : 'L';
    let last = edge;
    for (let i = 0; i < n; i++) if (types[i] === 'NSM') types[i] = last; else last = types[i];
    for (let i = 1; i < n - 1; i++) if ((types[i] === 'ES' || types[i] === 'CS') && types[i - 1] === 'EN' && types[i + 1] === 'EN') types[i] = 'EN';
    for (let i = 0; i < n; i++) if (types[i] === 'EN') {
      for (let j = i - 1; types[j] === 'ET'; j--) types[j] = 'EN';
      for (let j = i + 1; types[j] === 'ET'; j++) types[j] = 'EN';
    }
    for (let i = 0; i < n; i++) if (/^(?:WS|ES|ET|CS)$/.test(types[i])) types[i] = 'ON';
    last = edge;
    for (let i = 0; i < n; i++) if (types[i] === 'EN') types[i] = last === 'L' ? 'L' : 'EN'; else if (types[i] === 'R' || types[i] === 'L') last = types[i];
    for (let i = 0; i < n; i++) if (types[i] === 'ON') {
      let end = i;
      while (types[end] === 'ON') end++;
      const side = (t) => (t === 'L' ? 'L' : t ? 'R' : edge), before = side(types[i - 1]), after = side(types[end]);
      types.fill(before === after ? before : edge, i, end);
      i = end - 1;
    }
    const levels = types.map((t) => (base ? (t === 'R' ? 1 : 2) : t === 'R' ? 1 : t === 'L' ? 0 : 2));
    for (let level = 2; level > 0; level--) for (let i = 0; i < n; i++) if (levels[i] >= level) {
      let end = i;
      while (levels[end] >= level) end++;
      chars.splice(i, end - i, ...chars.slice(i, end).reverse());
      i = end;
    }
    return chars.join('');
  }

  // ----- From the look of a line to its text -----
  const isLtr = (c) => LETTER.test(c) && !RTL.test(c);
  // Parts of a right-to-left line that run left to right: words in Latin
  // letters with what stands between them, and single numbers.
  function islands(s) {
    const out = [];
    for (const m of s.matchAll(/[^\u0590-\u08ff\ufb1d-\ufdfd\ufe70-\ufefc]+/g)) {
      const part = m[0], chars = [...part];
      if (chars.some(isLtr)) {
        let from = part.search(/[\p{L}\d]/u), to = part.length - [...part].reverse().join('').search(/[\p{L}\d]/u);
        // "CNN (2015)" has to take its closing bracket along.
        const inside = part.slice(from, to), n = (c) => inside.split(c).length - 1;
        for (const [open, close] of ['()', '[]']) {
          if (n(open) > n(close) && part[to] === close) to++;
          if (n(close) > n(open) && part[from - 1] === open) from--;
        }
        // "x = 5," at the end of a printed line: what sticks to it belongs to it.
        to += part.slice(to).match(/^(?:\s?[=+<>≤≥±×]|[.,;:])(?=[\s()]|$)/)?.[0].length || 0;
        out.push([m.index + from, m.index + to]);
      } else for (const num of part.matchAll(/(?:(?<=\.)\.)?[#$€£₪%°±]*\d+(?:(?:[.,:/+\-\u00a0]|[#$€£₪%°±]+)\d+)*[#$€£₪%°±]*/g)) out.push([m.index + num.index, m.index + num.index + num[0].length]);
    }
    return out;
  }
  // Brackets come by their look: in a right-to-left part each one turns around.
  function readRtl(s) {
    const parts = [];
    let end = s.length;
    const flip = (from, to) => { for (let i = to; i > from;) { let at = i - 1; if (at > from && /[\udc00-\udfff]/.test(s[at])) at--; const c = s.slice(at, i); parts.push(MIRROR[c] || c); i = at; } };
    for (const [from, to] of islands(s).reverse()) { flip(to, end); parts.push(s.slice(from, to)); end = from; }
    flip(0, end);
    // Vowel points: after their letter, whichever way the file had them.
    return parts.join('').replace(/[\p{L}\p{M}]+/gu, (w) => (MARK.test(w[0]) ? w.replace(/(\p{M}+)(\p{L})/gu, '$2$1') : w)).normalize('NFC');
  }
  function toLogical(s, rtl) {
    if (!RTL.test(s)) {
      if (!rtl) return s;
      if (!LETTER.test(s)) return /[=+×*]/.test(s) ? s : readRtl(s);
      // A line of a Hebrew paragraph that happens to be all English.
      s = s.replace(/^(.*\S)\s*•\s*$/, '• $1').replace(/^([.,:;!?])\s*(?=\p{L})(.*[\p{L}\d)])$/u, '$2$1');
      const alone = s.match(/^\(([^()]*)$|^([^()]*)\)$/);
      return !alone || /^\w$/.test(alone[2]) ? s : alone[1] !== undefined ? `${alone[1]})` : `(${alone[2]}`;
    }
    // Slides often have Hebrew in a left-to-right box: "?" lands on the wrong side.
    if (rtl) return readRtl(s).replace(/^([.,:;!?]+)\s*(?=\p{L})(.*[\p{L}\p{N}"')])\s*$/u, '$2$1');
    // Hebrew inside an English line: from its first letter to its last.
    return s.replace(/[\u0590-\u08ff\ufb1d-\ufdfd\ufe70-\ufefc](?:[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufdfd\ufe70-\ufefc])*/gu, readRtl);
  }

  // Some programs name a bracket by what it means, others by its look, and
  // LibreOffice by whichever use of that font came first. The look is certain:
  // "(" has its text on the right and a space on the left.
  const CONTENT = /[\p{L}\p{N}"'׳״”“%]/u;
  function straightenBrackets(lines) {
    const votes = new Map(), segs = lines.flatMap((l) => l.segs).filter((s) => s.brackets.length);
    for (const s of segs) for (const { at, font } of s.brackets) {
      const left = CONTENT.test(s.s[at - 1] || ' '), right = CONTENT.test(s.s[at + 1] || ' ');
      if (left !== right) votes.set(font, (votes.get(font) || 0) + ('([{'.includes(s.s[at]) === right ? 1 : -1));
    }
    const all = [...votes.values()].reduce((a, b) => a + b, 0);
    for (const s of segs) {
      const chars = s.s.split('');
      for (const { at, font } of s.brackets) if ((votes.get(font) || all) < 0) chars[at] = MIRROR[chars[at]];
      s.s = chars.join('');
    }
  }

  // ----- Pieces into lines -----
  // Fonts from before Unicode have the Hebrew letters where Windows had them,
  // which reads as "ùìåí" today.
  const OLD = /[\u00e0-\u00fa]/g, fromOld = (s) => s.replace(OLD, (c) => String.fromCharCode(c.charCodeAt(0) - 0xe0 + 0x5d0));
  const BULLETS = /[\uf0b7\uf0a7\uf0d8\uf0fc\uf076\uf0a8\uf06c\uf06e\uf075\u25aa\u25cf\u25a0\u25e6]/g;
  const clean = (s) => s.replace(BULLETS, '•').replace(/[\ue000-\uf8ff\ufffd\0-\x08\x0b-\x1f\u200b-\u200f\u202a-\u202e\u2066-\u2069\u00ad]/g, '');

  // -> [[piece...], ...] one list per direction of writing: { s, x0, x1, y, h, i, font }
  function pieces(content, viewport, transform) {
    const groups = new Map();
    content.items.forEach((it, i) => {
      if (it.str === undefined) return;
      const m = transform(viewport.transform, it.transform), h = it.height || Math.hypot(m[2], m[3]);
      if (!h || !it.str) return;
      const angle = Math.round(Math.atan2(m[1], m[0]) / (Math.PI / 2) * 20) / 20;
      // Scanned pages with a text layer: Hebrew is written mirrored there, in
      // reading order, and pdf.js has just turned it the way it looks.
      const mirrored = m[0] * m[3] - m[1] * m[2] > 0, turn = mirrored ? (Math.abs(angle) === 2 ? 0 : angle) : angle;
      if (turn % 1) return; // a watermark, or slanted labels of a chart
      const [x, y] = { 0: [m[4], m[5]], 1: [m[5], -m[4]], '-1': [-m[5], m[4]], 2: [-m[4], -m[5]], '-2': [-m[4], -m[5]] }[turn];
      const key = Math.abs(turn) === 2 ? 2 : turn, blank = !it.str.trim();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ s: blank ? ' ' : clean(it.str) && (mirrored ? clean(it.str) : reorder(clean(it.str))), lost: blank ? 0 : it.str.length - clean(it.str).length, x0: mirrored ? x - it.width : x, x1: blank || mirrored ? x : x + it.width, y, h, i, font: it.fontName });
    });
    return [...groups].sort(([ka, a], [kb, b]) => b.length - a.length || Math.abs(ka) - Math.abs(kb)).map((x) => x[1]);
  }

  const MARKER = new RegExp(`^\\s*(?:[•–*-]|[.)]?(?:\\d{1,2}|[${HEB}])[.)]?)\\s*$`), isMarker = (s) => MARKER.test(s) && /[^\d\s\u05d0-\u05ea]/.test(s);
  // A line is { y, h, segs: [{ s, x0, x1, i0 }] }; wide gaps split it.
  function linesOf(list) {
    const lines = [];
    for (const p of [...list].sort((a, b) => a.y - b.y)) {
      let line = null;
      for (let k = lines.length - 1; k >= 0 && k > lines.length - 5; k--) if (Math.abs(p.y - lines[k].y) <= 0.4 * Math.max(p.h, lines[k].h)) { line = lines[k]; break; }
      if (!line) lines.push(line = { y: p.y, h: p.h, ps: [] });
      if (p.s !== ' ' && p.h > line.h) { line.h = p.h; line.y = p.y; }
      line.ps.push(p);
    }
    for (const line of lines) {
      const segs = [];
      let seg = null, space = false, before = null;
      for (const p of line.ps.sort((a, b) => a.x0 - b.x0 || a.i - b.i)) {
        if (p.s === ' ') { space = true; continue; }
        if (!p.s) continue;
        // Bold made by printing the same thing twice, a hair apart.
        if (before && before.s === p.s && Math.abs(p.x0 - before.x0) < 0.2 * p.h) continue;
        const gap = seg ? p.x0 - seg.x1 : 0, em = Math.min(p.h, before?.h || p.h);
        if (!seg || gap > (isMarker(p.s) || isMarker(seg.s) ? 5 : 1.5) * line.h) segs.push(seg = { s: '', x0: p.x0, x1: p.x0, i0: p.i, sizes: [], brackets: [] });
        else if ((space || gap > 0.14 * em) && !/\s$/.test(seg.s) && !/^\s/.test(p.s)) seg.s += ' ';
        if (/[()[\]{}]/.test(p.s)) for (const m of p.s.matchAll(/[()[\]{}]/g)) seg.brackets.push({ at: seg.s.length + m.index, font: p.font });
        seg.s += p.s; seg.x1 = Math.max(seg.x1, p.x1); seg.sizes.push(p.h);
        before = p; space = false;
      }
      line.segs = segs.filter((s) => s.s.trim());
      line.h = median(line.segs.flatMap((s) => s.sizes)) || line.h;
      delete line.ps;
    }
    return lines.filter((l) => l.segs.length).sort((a, b) => a.y - b.y);
  }

  // ----- What is said on every page -----
  const EDGE = 0.13, plain = (l) => l.segs.map((s) => s.s.trim()).join(' ').replace(/\d+/g, '#').replace(/\s+/g, ' ');
  function dropRepeated(pages) {
    const seen = [], size = median(pages.flatMap((p) => p.lines.map((l) => l.h)));
    const edge = (p, l) => (l.y < p.height * EDGE || l.y - l.h * 0.2 > p.height * (1 - EDGE)) && l.h <= size * 1.2;
    for (const p of pages) for (const l of p.lines) if (edge(p, l)) {
      const text = plain(l);
      const same = seen.find((x) => x.text === text && Math.abs(x.y - l.y) < 4);
      if (same) same.n++; else seen.push({ text, y: l.y, n: 1 });
    }
    const often = seen.filter((x) => x.n >= 5 || x.n >= 3 && x.n >= pages.length * 0.4);
    pages.forEach((p) => {
      p.lines = p.lines.filter((l) => {
        if (!edge(p, l)) return true;
        const text = plain(l);
        return !often.some((x) => x.text === text && Math.abs(x.y - l.y) < 4) && !(text === '#' && l === p.lines[p.lines.length - 1]);
      });
    });
  }

  // ----- Lines into columns and paragraphs -----
  // Two blocks side by side are read one after the other, a table row by row.
  // They look the same; but a file has a column in one go, and a table cell
  // after cell, so the order in the file tells them apart.
  function layout(lines, rtl) {
    const out = [];
    for (let i = 0; i < lines.length;) {
      const run = columnsAt(lines, i);
      if (!run) { out.push([lines[i++]]); continue; }
      const side = (right) => run.lines.map((l) => ({ ...l, segs: l.segs.filter((s) => (s.x0 >= run.at) === right) })).filter((l) => l.segs.length);
      const right = side(true), left = side(false);
      if (run.table) out.push(run.lines);
      else out.push(...[rtl ? right : left, rtl ? left : right].flatMap((part) => [null, ...layout(part, rtl)]), null);
      i += run.lines.length;
    }
    // Neighbouring single lines belong together; null ends a column.
    const blocks = [];
    let open = null;
    for (const b of out) {
      if (!b) open = null;
      else if (b.length > 1) { blocks.push(b); open = null; } else if (open) open.push(b[0]); else blocks.push(open = [b[0]]);
    }
    return blocks;
  }
  function columnsAt(lines, from) {
    let best = null;
    const first = lines[from].segs;
    for (let g = 0; g + 1 < first.length; g++) {
      let a = first[g].x1, b = first[g + 1].x0, to = from;
      const least = Math.max(6, lines[from].h * 0.9);
      for (; to < lines.length; to++) {
        let a2 = a, b2 = b;
        for (const s of lines[to].segs) if (s.x0 < b2 && s.x1 > a2) { if ((s.x0 + s.x1) / 2 < (a2 + b2) / 2) a2 = Math.max(a2, s.x1); else b2 = Math.min(b2, s.x0); }
        if (b2 - a2 < least || to > from && lines[to].y - lines[to - 1].y > 8 * lines[to].h) break;
        a = a2; b = b2;
      }
      if (to - from > (best?.lines.length || 1)) best = { at: (a + b) / 2, lines: lines.slice(from, to) };
    }
    if (!best) return null;
    const segs = best.lines.flatMap((l) => l.segs).sort((x, y) => x.i0 - y.i0), right = segs.map((s) => s.x0 >= best.at);
    const both = best.lines.filter((l) => l.segs.some((s) => s.x0 >= best.at) && l.segs.some((s) => s.x0 < best.at)).length;
    const switches = right.filter((r, i) => i && r !== right[i - 1]).length;
    if (both < 2) return null;
    best.table = switches > 1 + best.lines.length / 10;
    return best;
  }

  const LIST = new RegExp(`^(?:[•·▪–—*-]|\\(?(?:\\d{1,2}|[${HEB}]|[a-z])[.)]|\\d+(?:\\.\\d+)+)\\s`, 'i');
  function paragraphs(block, rtl) {
    const text = (s, base) => toLogical(s.s, base).replace(/[\ufb1d-\ufdfd\ufe70-\ufefc]+/g, (m) => m.normalize('NFKC')).replace(/\s+/g, ' ').trim() // letters by shape -> letters
      .replace(/(?<=[([]) (?=[\p{L}\p{N}])|(?<=[\p{L}\p{N}]) (?=[)\]])|(?<=\u05be) /gu, ''); // a gap between two fonts, not a space
    const rows = block.map((l) => {
      const { heb, latin } = letters(l.segs.map((s) => s.s).join(' '));
      const base = heb ? rtl || heb >= latin * 0.4 : rtl && !latin;
      const segs = base ? [...l.segs].reverse() : l.segs;
      return { text: segs.map((s) => text(s, base || rtl && !heb)).filter(Boolean).join(block.length > 1 && l.segs.length > 1 ? ' | ' : ' '), x0: l.segs[0].x0, x1: l.segs[l.segs.length - 1].x1, y: l.y, h: l.h, base, cells: l.segs.length };
    });
    const x0 = Math.min(...rows.map((r) => r.x0)), x1 = Math.max(...rows.map((r) => r.x1)), width = x1 - x0;
    const step = median(rows.slice(1).map((r, i) => r.y - rows[i].y).filter((d) => d > 0)) || Infinity;
    let out = '';
    rows.forEach((r, i) => {
      const a = rows[i - 1];
      if (!a) { out = r.text; return; }
      const slack = a.base ? a.x0 - x0 : x1 - a.x1; // room left at the end of the line before
      const indent = r.base ? x1 - r.x1 : r.x0 - x0, wasIndent = a.base ? x1 - a.x1 : a.x0 - x0;
      const flows = a.cells + r.cells === 2 && Math.abs(a.h - r.h) < 0.15 * a.h && r.y - a.y < Math.min(2.4 * a.h, step * 1.35) && slack < 0.14 * width + a.h
        && !LIST.test(r.text) && !(indent > wasIndent + a.h && indent < 5 * a.h);
      if (!flows) out += `\n${r.text}`;
      else if (/[a-z]-$/.test(out) && /^[a-z]/.test(r.text)) out = out.slice(0, -1) + r.text;
      else out += ` ${r.text}`;
    });
    return { text: out, h: median(rows.map((r) => r.h)), rows };
  }

  // ----- The file -----
  let loading = null;
  function pdfjs() {
    loading = loading || (async () => {
      const at = (f) => chrome.runtime.getURL(`vendor/pdfjs/${f}`);
      const lib = MH.pdfjs || await import(at('pdf.min.mjs'));
      if (!MH.pdfjs) lib.GlobalWorkerOptions.workerSrc = at('pdf.worker.min.mjs');
      return lib;
    })().catch((e) => { loading = null; throw e; });
    return loading;
  }
  // Starting the worker takes longer than reading a short file, so files share
  // one. It goes away when nobody needs it, and at once when a file hangs it;
  // `dead` then tells the others, who start again with a new one.
  let desk = null;
  function hire(lib) {
    if (!desk) {
      desk = { worker: new lib.PDFWorker({ verbosity: 0 }), users: 0, idle: 0 };
      desk.dead = new Promise((resolve) => { desk.die = resolve; });
    }
    clearTimeout(desk.idle);
    desk.users++;
    return desk;
  }
  function release(d, hung) {
    const close = () => { if (desk === d) desk = null; d.worker.destroy(); d.die(); };
    d.users--;
    if (hung) close(); else if (!d.users) { d.idle = setTimeout(close, 5000); d.idle.unref?.(); }
  }
  // Large files are read piece by piece from the disk, as pdf.js asks for them.
  async function open(blob, lib, worker) {
    const options = { worker,  useSystemFonts: false, disableFontFace: true, isOffscreenCanvasSupported: false, stopAtErrors: false, verbosity: 0, useWasm: false };
    if (blob.size < 8 << 20) return lib.getDocument({ ...options, data: new Uint8Array(await blob.arrayBuffer()) });
    const read = (from, to) => blob.slice(from, to).arrayBuffer().then((b) => new Uint8Array(b));
    class FromBlob extends lib.PDFDataRangeTransport {
      requestDataRange(from, to) { read(from, to).then((b) => this.onDataRange(from, b)); }
    }
    return lib.getDocument({ ...options, range: new FromBlob(blob.size, await read(0, 65536)), disableAutoFetch: true, disableStream: true, rangeChunkSize: 1 << 18 });
  }

  const OK = /[\p{L}\p{M}\d\s.,:;!?()[\]"'\-–—+=/%*•|<>&@#]/u;
  // -> { title, pages: [{ n, text }], big } ; `big` = the largest text on page one
  async function pdfText(blob, options = {}) {
    try { return await read(blob, options); } catch (e) { if (e.code !== 'worker') throw e; return read(blob, options); }
  }
  async function read(blob, { signal, limit = Infinity, until = Infinity, first = false, onPage } = {}) {
    const lib = await pdfjs();
    if (signal?.aborted) throw new MH.MHError('cancelled');
    const own = hire(lib), cancelled = () => new MH.MHError('cancelled');
    let task = null, hung = false, quit;
    const gone = new Promise((_, reject) => {
      quit = () => { hung = true; reject(cancelled()); };
      signal?.addEventListener('abort', quit, { once: true });
      own.dead.then(() => reject(signal?.aborted ? cancelled() : new MH.MHError('worker', 'pdf: another file stopped the reader')));
    });
    gone.catch(() => {});
    const work = async () => {
      task = await open(blob, lib, own.worker);
      let doc;
      try { doc = await task.promise; } catch (e) {
        throw new MH.MHError(e?.name === 'PasswordException' ? 'encrypted' : 'broken', `pdf: ${e?.name === 'PasswordException' ? 'encrypted' : 'damaged'}`);
      }
      const title = (await doc.getMetadata().catch(() => null))?.info?.Title || '';
      const pages = [];
      let chars = 0, failed = 0;
      for (let n = 1; n <= doc.numPages && chars < limit && Date.now() < until && !(first && n > 1); n++) {
        if (signal?.aborted) throw new MH.MHError('cancelled');
        try {
          const page = await doc.getPage(n), viewport = page.getViewport({ scale: 1 });
          const groups = pieces(await page.getTextContent(), viewport, lib.Util.transform);
          page.cleanup();
          chars += groups.reduce((sum, g) => sum + g.reduce((k, p) => k + p.s.length, 0), 0);
          pages.push({ n, groups, height: viewport.height });
        } catch (e) { // one damaged page does not take the others along
          if (signal?.aborted) throw new MH.MHError('cancelled');
          failed++;
        }
        onPage?.(n, doc.numPages);
      }
      if (failed && !pages.length) throw new MH.MHError('broken', 'pdf: damaged');
      return { title: typeof title === 'string' ? title : '', ...assemble(pages), count: doc.numPages };
    };
    try { return await Promise.race([work(), gone]); } finally {
      signal?.removeEventListener('abort', quit);
      const closing = task?.destroy().catch(() => {});
      if (!hung) await Promise.race([closing, own.dead]);
      release(own, hung);
    }
  }

  function assemble(pages) {
    const all = pages.flatMap((p) => p.groups.flat());
    // Old Hebrew fonts, told apart by font: French has these letters too.
    const fonts = new Map();
    for (const p of all) {
      const f = fonts.get(p.font) || { old: 0, letters: 0 };
      f.old += (p.s.match(OLD) || []).length; f.letters += (p.s.match(/\p{L}/gu) || []).length;
      fonts.set(p.font, f);
    }
    for (const p of all) { const f = fonts.get(p.font); if (f.old > 8 && f.old > 0.6 * f.letters) p.s = fromOld(p.s); }

    const text = all.map((p) => p.s).join(''), { heb, latin } = letters(text);
    // Letters that lead nowhere: the file says what to draw, not what it means.
    const solid = [...text.replace(/\s/g, '')], lost = all.reduce((n, p) => n + p.lost, 0);
    if (solid.filter((c) => OK.test(c)).length < 0.6 * (solid.length + lost)) return { pages: [], big: [] };
    const docRtl = heb > latin * 0.4;
    for (const p of pages) p.lines = p.groups.flatMap((g, k) => linesOf(g).map((l) => (k ? { ...l, y: l.y + p.height * 10 * k } : l)));
    dropRepeated(pages);
    straightenBrackets(pages.flatMap((p) => p.lines));
    let big = [];
    const out = [];
    for (const p of pages) {
      const own = letters(p.lines.map((l) => l.segs.map((s) => s.s).join('')).join(''));
      const rtl = own.heb + own.latin > 40 ? own.heb > own.latin * 0.4 : docRtl;
      const parts = layout(p.lines, rtl).map((b) => paragraphs(b, rtl));
      if (p.n === 1) big = parts.flatMap((x) => x.rows).map((r) => ({ text: r.text, h: r.h, y: r.y }));
      const s = parts.map((x) => x.text).filter(Boolean).join('\n').trim();
      if (s) out.push({ n: p.n, text: s });
    }
    return { pages: out, big };
  }

  Object.assign(MH, { pdfText, pdfBidi: { reorder, toLogical, straightenBrackets } });
})(self.MH = self.MH || {});
