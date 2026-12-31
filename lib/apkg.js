// An Anki package (.apkg): a ZIP with an SQLite database in it. Unlike the text
// file it also carries the progress, and it opens with a click. Both the
// database file (sqlite.org/fileformat2.html) and Anki's tables (its version 11,
// which every Anki still reads) are written here, since only a small part is
// needed: tables without indexes, written once from beginning to end.
(function (MH) {
  'use strict';
  const PAGE = 4096, enc = new TextEncoder();

  // ----- SQLite -----
  function varint(n) {
    const out = [n % 128];
    for (n = Math.floor(n / 128); n; n = Math.floor(n / 128)) out.unshift(n % 128 + 128);
    return out;
  }
  // One value: [its type, its bytes].
  function value(v) {
    if (v === null) return [0, []];
    if (typeof v === 'string') { const b = enc.encode(v); return [13 + 2 * b.length, b]; }
    if (v === 0 || v === 1) return [8 + v, []];
    const b = new Uint8Array(8), d = new DataView(b.buffer);
    if (!Number.isSafeInteger(v) || Math.abs(v) >= 2 ** 47) { d.setFloat64(0, v); return [7, b]; }
    d.setInt32(0, Math.floor(v / 2 ** 32)); d.setUint32(4, v >>> 0);
    const [type, size] = [[1, 1], [2, 2], [3, 3], [4, 4], [5, 6]].find(([, n]) => v >= -(2 ** (8 * n - 1)) && v < 2 ** (8 * n - 1));
    return [type, b.slice(8 - size)];
  }
  function join(parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
  function record(values) {
    const cols = values.map(value), types = cols.flatMap(([type]) => varint(type));
    // The header begins with its own length, which counts itself.
    const size = types.length + (types.length + 1 > 127 ? 2 : 1);
    return join([varint(size), types, ...cols.map(([, b]) => b)]);
  }

  // tables: [{ name, sql, rows: [[rowid, ...values]] }], the rows in order of
  // rowid. A column that is the rowid itself holds null.
  function sqlite(tables) {
    const pages = [null]; // the first one, with the list of tables, comes last
    const add = (page) => pages.push(page); // gives its number, which starts at 1
    // What does not fit in a page goes on in a chain of pages of its own.
    function cell([id, ...values]) {
      const data = record(values), head = [...varint(data.length), ...varint(id)], most = PAGE - 35;
      if (data.length <= most) return join([head, data]);
      const least = Math.floor((PAGE - 12) * 32 / 255) - 23, fit = least + (data.length - least) % (PAGE - 4), here = fit <= most ? fit : least;
      const chain = [];
      for (let at = here; at < data.length; at += PAGE - 4) chain.push(data.subarray(at, at + PAGE - 4));
      const first = pages.length + 1;
      chain.forEach((part, i) => { const p = new Uint8Array(PAGE); if (i < chain.length - 1) new DataView(p.buffer).setUint32(0, first + i + 1); p.set(part, 4); add(p); });
      const next = new Uint8Array(4); new DataView(next.buffer).setUint32(0, first);
      return join([head, data.subarray(0, here), next]);
    }
    function fill(kind, cells, { from = 0, right } = {}) {
      const p = new Uint8Array(PAGE), d = new DataView(p.buffer);
      let end = PAGE, at = from + (right ? 12 : 8);
      p[from] = kind; d.setUint16(from + 3, cells.length);
      if (right) d.setUint32(from + 8, right);
      for (const c of cells) { end -= c.length; p.set(c, end); d.setUint16(at, end); at += 2; }
      d.setUint16(from + 5, end);
      return p;
    }
    function table(rows) {
      let level = [], cells = [], room = PAGE - 8, last = 0;
      const flush = () => { level.push({ page: add(fill(13, cells)), last }); cells = []; room = PAGE - 8; };
      for (const row of rows) {
        const c = cell(row);
        if (c.length + 2 > room) flush();
        cells.push(c); room -= c.length + 2; last = row[0];
      }
      flush();
      while (level.length > 1) {
        const up = [];
        for (let at = 0; at < level.length;) {
          const left = level.length - at, n = left === 251 ? 249 : Math.min(250, left), kids = level.slice(at, at + n), right = kids.pop();
          up.push({ last: right.last, page: add(fill(5, kids.map((k) => { const c = new Uint8Array([0, 0, 0, 0, ...varint(k.last)]); new DataView(c.buffer).setUint32(0, k.page); return c; }), { right: right.page })) });
          at += n;
        }
        level = up;
      }
      return level[0].page;
    }
    const list = tables.map((x, i) => cell([i + 1, 'table', x.name, x.name, table(x.rows), x.sql]));
    const first = fill(13, list, { from: 100 }), d = new DataView(first.buffer);
    first.set(enc.encode('SQLite format 3\0'));
    d.setUint16(16, PAGE); first.set([1, 1, 0, 64, 32, 32], 18);
    for (const [at, n] of [[24, 1], [28, pages.length], [40, 1], [44, 4], [56, 1], [92, 1], [96, 3045000]]) d.setUint32(at, n);
    pages[0] = first;
    return new Blob(pages);
  }

  // ----- Anki -----
  const ints = (s) => s.split(' ').map((x) => `${x} integer NOT NULL`).join(', ');
  const SQL = {
    col: `id integer PRIMARY KEY, ${ints('crt mod scm ver dty usn ls')}, conf text NOT NULL, models text NOT NULL, decks text NOT NULL, dconf text NOT NULL, tags text NOT NULL`,
    notes: `id integer PRIMARY KEY, guid text NOT NULL, ${ints('mid mod usn')}, tags text NOT NULL, flds text NOT NULL, ${ints('sfld csum flags')}, data text NOT NULL`,
    cards: `id integer PRIMARY KEY, ${ints('nid did ord mod usn type queue due ivl factor reps lapses left odue odid flags')}, data text NOT NULL`,
    revlog: `id integer PRIMARY KEY, ${ints('cid usn ease ivl lastIvl factor time type')}`,
    graves: ints('usn oid type'),
  };
  // The same number in every file, so that Anki knows the note type again.
  const TYPE = 1767000000000, DAY = 864e5;
  const CSS = '.card { font-family: arial; font-size: 20px; line-height: 1.5; text-align: center; color: black; background-color: white; }\n.mh-source { margin-top: 1em; opacity: 0.7; }';
  const model = () => {
    const side = (name, ord) => ({ name, ord, sticky: false, rtl: false, font: 'Arial', size: 20 });
    return { id: TYPE, name: 'Moodle Hoarder', type: 0, mod: 0, usn: 0, sortf: 0, did: null, css: CSS, latexPre: '', latexPost: '', latexsvg: false, req: [[0, 'any', [0]]], flds: [side('Front', 0), side('Back', 1)],
      tmpls: [{ name: 'Card 1', ord: 0, qfmt: '{{Front}}', afmt: '{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}', bqfmt: '', bafmt: '', did: null, bfont: '', bsize: 0 }] };
  };
  const deck = (id, name, now) => ({ id, name, mod: Math.floor(now / 1000), usn: -1, lrnToday: [0, 0], revToday: [0, 0], newToday: [0, 0], timeToday: [0, 0], collapsed: false, browserCollapsed: false, desc: '', dyn: 0, conf: 1, extendNew: 0, extendRev: 0 });
  // Anki finds doubles by a number made from the text of the first field.
  const sum = async (text) => new DataView(await crypto.subtle.digest('SHA-1', enc.encode(text))).getUint32(0);
  const plain = (s) => MH.stripBidi(s).trim().replace(/\r?\n|\r/g, '');
  // That column takes numbers as numbers.
  const sortable = (s) => (/^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(s) && Number.isFinite(+s) ? +s : s);

  // The answers of a card, each with the days until the next time.
  function answers(c) {
    return (c.log || []).map(([ts, grade], i, all) => {
      const was = MH.srs.replay(all.slice(0, i)), now = MH.srs.replay(all.slice(0, i + 1)), gap = (x) => (!x.last ? 0 : x.state === 2 ? Math.max(1, Math.round((x.due - x.last) / DAY)) : -Math.max(1, Math.round((x.due - x.last) / 1000)));
      return { ts, grade, ivl: gap(now), before: gap(was), type: [0, 0, 1, 2][was.state || 0] };
    });
  }

  // rows: as in lib/anki.js, each with `card` for its progress and dates.
  async function toPackage(rows, now = Date.now()) {
    const S = MH.srs, today = S.dayOf(now), sorted = [...rows].sort((a, b) => (a.card.at || 0) - (b.card.at || 0));
    const from = sorted.reduce((d, r) => (r.card.state === 2 ? Math.min(d, S.dayOf(r.card.due)) : d), today), crt = S.dayStart(from) / 1000;
    const decks = new Map(), notes = [], cards = [], log = [];
    const sums = await Promise.all(sorted.map((r) => sum(plain(r.front))));
    let id = 0;
    for (const [i, r] of sorted.entries()) {
      const c = r.card, n = MH.anki.note(r), mod = Math.floor((c.edited || c.at || now) / 1000), past = answers(c);
      if (!decks.has(n.deck)) decks.set(n.deck, TYPE + 1 + decks.size);
      id = Math.max(id + 1, c.at || 1);
      notes.push([id, null, n.guid, TYPE, mod, -1, ` ${n.tags.join(' ')} `, `${n.front}\x1f${n.back}`, sortable(plain(r.front)), sums[i], 0, '']);
      const state = past.length ? c.state : 0, gap = past.at(-1)?.ivl || 0;
      const [due, ivl] = state === 2 ? [S.dayOf(c.due) - from, gap] : state ? [Math.floor(c.due / 1000), state === 3 ? 1 : 0] : [i + 1, 0];
      cards.push([id, null, id, decks.get(n.deck), 0, Math.max(mod, Math.floor((c.last || 0) / 1000)), -1, state, c.off ? -1 : state === 2 ? 2 : state ? 1 : 0, due, ivl, state > 1 ? 2500 : 0, past.length,
        past.filter((x) => x.type === 1 && x.grade === 1).length, state === 1 || state === 3 ? 1001 : 0, 0, 0, 0, state ? JSON.stringify({ s: +c.s.toFixed(4), d: +c.d.toFixed(3), dr: 0.9, lrt: Math.floor(c.last / 1000) }) : '{}']);
      for (const x of past) log.push([x.ts, null, id, -1, x.grade, x.ivl, x.before, x.type === 1 ? 2500 : 0, 0, x.type]);
    }
    log.sort((a, b) => a[0] - b[0]);
    log.forEach((x, i) => { if (i) x[0] = Math.max(x[0], log[i - 1][0] + 1); });
    const conf = { activeDecks: [1], curDeck: 1, nextPos: sorted.length + 1, schedVer: 2, sched2021: true, rollover: 4, creationOffset: new Date(crt * 1000).getTimezoneOffset(), collapseTime: 1200, curModel: TYPE, sortType: 'noteFld', sortBackwards: false, addToCur: true, newSpread: 0, timeLim: 0, estTimes: true, dueCounts: true, dayLearnFirst: false };
    const dconf = { 1: { id: 1, name: 'Default', mod: 0, usn: 0, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false, new: { bury: false, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 }, rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 }, lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 } } };
    const all = Object.fromEntries([[1, 'Default'], ...[...decks].map(([name, k]) => [k, name])].map(([k, name]) => [k, deck(k, name, now)]));
    const col = [1, null, crt, now, now, 11, 0, 0, 0, ...[conf, { [TYPE]: model() }, all, dconf, {}].map((x) => JSON.stringify(x))];
    const data = { col: [col], notes, cards, revlog: log, graves: [] };
    return MH.buildZip([{ path: 'collection.anki2', blob: sqlite(Object.entries(SQL).map(([name, sql]) => ({ name, sql: `CREATE TABLE ${name} (${sql})`, rows: data[name] }))) }, { path: 'media', blob: new Blob(['{}']) }]);
  }

  Object.assign(MH.anki, { toPackage, sqlite });
})(self.MH = self.MH || {});
