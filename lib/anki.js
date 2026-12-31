// Flashcards as text files: for Anki (docs.ankiweb.net/importing/text-files.html)
// and as CSV, and back from both and from Quizlet's export.
//   rows: [{ id, front, back, deck, tags: [], source?, url? }]
(function (MH) {
  'use strict';
  const flat = (s) => MH.stripBidi(s).replace(/\r\n?/g, '\n');
  // "tombstone" at the start of a Hebrew sentence does not make it English.
  const isRtl = (s) => (s.match(/[\u0590-\u08ff]/g) || []).length * 2 >= (s.match(/[a-z]/gi) || []).length && /[\u0590-\u08ff]/.test(s);

  // ----- To Anki -----
  // Fields are HTML. With no tab, line break or quote mark left in them, there
  // is nothing that needs quoting.
  const html = (s) => MH.escapeHtml(flat(s).trim()).replace(/\t/g, ' ').replace(/\n/g, '<br>');
  const field = (s) => (isRtl(s) ? `<div dir="rtl">${html(s)}</div>` : html(s));
  const web = (url) => /^https:\/\//.test(url || '');
  // Tags are separated by spaces, and :: makes a tree of tags or decks.
  const tag = (s) => MH.squash(s).replace(/"/g, '').replace(/::+/g, ':').replace(/ /g, '_');
  const deckName = (s) => MH.squash(s).replace(/::+/g, ':').replace(/"/g, '״'); // names and tags are not HTML
  const guid = (s) => (/["\s]/.test(s) ? encodeURIComponent(s) : s);
  function note(r) {
    const from = r.source && (web(r.url) ? `<a href="${MH.escapeHtml(r.url)}">${html(r.source)}</a>` : html(r.source));
    return { guid: guid(r.id), deck: deckName(r.deck || 'Moodle Hoarder'), front: field(r.front), tags: ['moodle-hoarder', ...(r.tags || []).map(tag)].filter(Boolean),
      back: field(r.back) + (from ? `<div class="mh-source"${isRtl(r.source) ? ' dir="rtl"' : ''}><small>${from}</small></div>` : '') };
  }
  function toAnki(rows) {
    const lines = ['#separator:tab', '#html:true', '#notetype:Basic', '#guid column:1', '#deck column:2', '#tags column:5'];
    for (const n of rows.map(note)) lines.push([n.guid, n.deck, n.front, n.back, n.tags.join(' ')].join('\t'));
    return lines.join('\n') + '\n';
  }

  // ----- CSV -----
  // The mark in front of a formula goes away again in parse().
  const cell = (s) => MH.csvCell(flat(s ?? '').trim());
  const csv = (rows) => '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  const COLUMNS = ['front', 'back', 'deck', 'source', 'url'];
  const toCsv = (rows) => csv([COLUMNS, ...rows.map((r) => COLUMNS.map((k) => r[k]))]);

  // ----- From a file -----
  // Excel saves Hebrew in windows-1255 or as "Unicode text", which is UTF-16.
  function decode(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1255').decode(bytes); }
  }
  const SEPARATORS = { tab: '\t', comma: ',', semicolon: ';', pipe: '|', space: ' ', colon: ':' };
  const NAMES = {
    front: /^(?:front|question|term|word|שאלה|מושג|מונח|צד א'?|קדימה)$/i, back: /^(?:back|answer|definition|meaning|תשובה|הגדרה|הסבר|פירוש|צד ב'?)$/i,
    deck: /^(?:deck|course|חפיסה|קורס)$/i, tags: /^(?:tags?|תגיות|תגים)$/i, source: /^(?:source|מקור)$/i, url: /^(?:url|link|קישור)$/i,
  };

  // Cells may be in quotes, and then hold separators and line breaks. A quote
  // mark in the middle of a cell (מ"ל) is only a quote mark.
  function table(text, sep) {
    const out = [], plainCell = new RegExp(`[^\\n${sep.replace(/[\]\\^-]/, '\\$&')}]*`, 'y');
    let row = [], at = 0;
    while (at < text.length) {
      let value;
      if (text[at] === '"') {
        let end = at + 1;
        while ((end = text.indexOf('"', end)) >= 0 && text[end + 1] === '"') end += 2;
        const after = end < 0 ? '' : text[end + 1];
        if (end >= 0 && (after === undefined || after === sep || after === '\n')) { value = text.slice(at + 1, end).replace(/""/g, '"'); at = end + 1; }
      }
      if (value === undefined) { plainCell.lastIndex = at; value = plainCell.exec(text)[0]; at += value.length; }
      row.push(value);
      if (text[at] === sep) { at++; if (at === text.length || text[at] === '\n') row.push(''); }
      if (at >= text.length || text[at] === '\n') { out.push(row); row = []; at++; }
    }
    return out.filter((r) => r.some((c) => c.trim()));
  }
  // The separator that gives most lines the same number of cells, two or more.
  function guess(text) {
    const head = text.slice(0, 40000);
    let best = null, top = 0;
    for (const sep of ['\t', ',', ';', '|']) {
      const rows = table(head, sep).slice(0, 60), counts = new Map();
      for (const r of rows) counts.set(r.length, (counts.get(r.length) || 0) + 1);
      const [n, times] = [...counts].sort((a, b) => b[1] - a[1])[0] || [1, 0];
      const score = n < 2 ? 0 : times / rows.length + (sep === '\t' ? 0.5 : 0); // a tab is never there by accident
      if (score > top) { top = score; best = sep; }
    }
    return top >= 0.5 ? best : null;
  }

  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', times: '×', middot: '·', bull: '•', deg: '°', rarr: '→', larr: '←', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', mu: 'μ', pi: 'π', sigma: 'σ' };
  function plain(s) {
    return s.replace(/<(style|script|head)\b[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi, '').replace(/<div class="?mh-source"?[\s\S]*?<\/div>/gi, '')
      .replace(/\[sound:[^\]]*\]/g, '').replace(/<li\b[^>]*>/gi, '\n• ').replace(/<hr\b[^>]*>/gi, '\n').replace(/<br\s*\/?>\n?|<\/(?:p|div|ul|ol|tr|h\d)\s*>(?=\s*\S)/gi, '\n').replace(/<div\b[^>]*>(?=[^\n])/gi, '\n')
      .replace(/<[a-z/][^>]*>/gi, '')
      .replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+\d?));/gi, (all, dec, hex, name) => { if (name) return ENTITIES[name] ?? all; const c = dec ? Number(dec) : parseInt(hex, 16); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; });
  }
  const neat = (s) => s.replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const CLOZE = /\{\{c\d+::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;

  // -> { rows: [{ id, front, back, deck, tags }], empty } where empty counts
  // lines that have no text on one side, such as cards made of pictures
  const MOST = 20000, LONG = 8000;
  function parse(text) {
    text = String(text || '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\0/g, '');
    const given = {};
    for (let m; (m = text.match(/^#(separator|html|tags|deck|notetype|columns|(?:guid|deck|tags|notetype) column):([^\n]*)(?:\n|$)/i));) { given[m[1].toLowerCase()] = m[2].trim(); text = text.slice(m[0].length); }
    const sep = given.separator ? SEPARATORS[given.separator.toLowerCase()] || given.separator[0] : guess(text);
    if (!sep) return { rows: [], empty: 0 };
    let lines = table(text, sep);
    const at = {};
    for (const k of ['guid', 'deck', 'tags', 'notetype']) if (Number(given[`${k} column`]) > 0) at[k] = given[`${k} column`] - 1;
    const names = (lines[0] || []).map((c) => Object.keys(NAMES).find((k) => NAMES[k].test(MH.squash(c))));
    if (!given.separator && names.includes('front') && names.includes('back')) { names.forEach((k, i) => { if (k && !(k in at)) at[k] = i; }); lines = lines.slice(1); }
    const html = given.html ? /^true$/i.test(given.html) : lines.slice(0, 200).some((r) => /<\/?(?:br|div|b|i|p|span|img|ul|ol)(?:\s+[\w-]+=[^>]*|\s*\/?)>/i.test(r.join(' ')));
    const text1 = (s) => neat(flat(html ? plain(s || '') : s || '').replace(/^'(?=[=+\-@])/, '')).slice(0, LONG);
    const rows = [];
    let empty = 0;
    for (const r of lines.slice(0, MOST)) {
      const rest = r.map((c, i) => [c, i]).filter(([, i]) => !Object.values(at).includes(i)).map(([c]) => text1(c));
      let front = 'front' in at ? text1(r[at.front]) : rest.shift() || '';
      let back = 'back' in at ? text1(r[at.back]) : rest.filter(Boolean).join('\n');
      if (/\{\{c\d+::/.test(front)) { back = [front.replace(CLOZE, '$1'), back].filter(Boolean).join('\n'); front = front.replace(CLOZE, (_, x, hint) => `[${hint || '...'}]`); }
      if (!front || !back) { empty++; continue; }
      rows.push({ id: (r[at.guid] || '').trim(), front, back, deck: MH.squash(r[at.deck] ?? given.deck ?? '').split('::').pop(), tags: [given.tags, r[at.tags]].join(' ').split(/\s+/).filter((x) => x && x !== 'moodle-hoarder') });
    }
    return { rows, empty: empty + Math.max(0, lines.length - MOST) };
  }
  // Two cards that say the same, whatever the spaces and marks.
  const same = (c) => `${c.front}\n${c.back}`.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}+\-=<>*/^]+/gu, ' ').trim() || `${c.front}\n${c.back}`;
  // The rows that are not among `have` and not twice in the file.
  function fresh(rows, have) {
    const ids = new Set(have.map((c) => c.id)), texts = new Set(have.map(same));
    return rows.filter((r) => { const k = same(r); if ((r.id && ids.has(r.id)) || texts.has(k)) return false; texts.add(k); return true; });
  }

  MH.anki = { note, toAnki, toCsv, csv, decode, parse, fresh, same, isRtl };
})(self.MH = self.MH || {});
