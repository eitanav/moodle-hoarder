// One file with everything the study page holds, and back. A ZIP with
//   backup.json            { app, version, at, counts, links, learned }
//   <store>.jsonl.gz       one row per line: transcripts, docs, notes, cards
// Left out: vectors (made again from the texts), half-finished work of the
// assistant, settings, and the personal area, which has a database of its own.
// Restoring adds to what is here and never empties anything.
(function (MH) {
  'use strict';
  const { MHError } = MH;
  const APP = 'moodle-hoarder-backup', VERSION = 1; // raise it when an older extension could not read the file
  const STORES = ['transcripts', 'docs', 'notes', 'cards'];
  const LINKS = 'mhCourseLinks', LEARNED = 'mhExamLearned'; // lib/library.js, study/exam.js
  const LIMIT = 1.5e9; // characters
  const keep = { transcripts: (r) => !r.temp, docs: () => true, notes: (r) => !/^step/.test(r.kind || ''), cards: () => true };

  // ----- Out -----
  async function create({ version = '' } = {}) {
    const files = [], counts = {};
    for (const store of STORES) {
      const rows = (await MH.idb.all(store)).filter(keep[store]), parts = [];
      counts[store] = rows.length;
      for (let i = 0; i < rows.length; i += 200) parts.push(rows.slice(i, i + 200).map((r) => JSON.stringify(r)).join('\n') + '\n');
      const blob = await new Response(new Blob(parts).stream().pipeThrough(new CompressionStream('gzip'))).blob();
      files.push({ path: `${store}.jsonl.gz`, blob });
    }
    const got = await chrome.storage.local.get([LINKS, LEARNED]);
    const head = { app: APP, version: VERSION, extension: version, at: Date.now(), counts, links: got[LINKS] || {}, learned: got[LEARNED]?.examples || [] };
    return { blob: await MH.buildZip([{ path: 'backup.json', blob: new Blob([JSON.stringify(head, null, 1)]) }, ...files]), counts };
  }

  // ----- In: reading -----
  const text = (x) => typeof x === 'string';
  const object = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const num = (x) => typeof x === 'number' && Number.isFinite(x);
  // An address from a file is only ever opened as a web page.
  const web = (r) => ('url' in r && !/^https?:\/\//.test(r.url || '') ? { ...r, url: '' } : r);
  // -> the row, or null when it cannot be used
  const check = {
    transcripts: (r) => (text(r.text) && text(r.topic) && !r.temp ? web({ ...r, at: num(r.at) ? r.at : 0, stars: object(r.stars) ? r.stars : {}, ...Object.fromEntries(['hidden', 'review'].filter((k) => k in r && !object(r[k])).map((k) => [k, {}])) }) : null),
    docs: (r) => (Array.isArray(r.pages) && r.pages.every((p) => object(p) && text(p.text)) && text(r.name) ? web({ ...r, courseId: String(r.courseId ?? ''), at: num(r.at) ? r.at : 0 }) : null),
    notes: (r) => (text(r.kind) && object(r.data) && keep.notes(r) ? { ...r, at: num(r.at) ? r.at : 0 } : null),
    cards(r) {
      if (!text(r.front) || !text(r.back) || !r.front.trim() || !r.back.trim()) return null;
      const whole = !r.state || ([1, 2, 3].includes(r.state) && [r.s, r.d, r.due, r.last].every(num) && Array.isArray(r.log));
      return { ...(whole ? r : { ...MH.srs.withoutProgress(r), ...MH.srs.replay(r.log) }), course: String(r.course ?? ''), at: num(r.at) ? r.at : 0 };
    },
  };
  async function read(file) {
    let entries, head;
    try { entries = new Map((await MH.unzip(file, { limitFiles: 100 })).map((e) => [e.path.split('/').pop(), e])); } catch { throw new MHError('backup-file'); }
    if (!entries.has('backup.json')) throw new MHError('backup-file');
    try { head = JSON.parse(await (await entries.get('backup.json').blob()).text()); } catch { throw new MHError('backup-damaged'); }
    if (head?.app !== APP || !num(head.version)) throw new MHError('backup-file');
    if (head.version > VERSION) throw new MHError('backup-newer');
    const rows = {};
    let bad = 0, size = 0;
    for (const store of STORES) {
      rows[store] = [];
      const e = entries.get(`${store}.jsonl.gz`);
      if (!e) throw new MHError('backup-damaged');
      const take = (line) => {
        if (!line.trim()) return;
        let r = null;
        try { r = JSON.parse(line); } catch {}
        r = object(r) && text(r.id) && r.id ? check[store](r) : null;
        if (r) rows[store].push(r); else bad++;
      };
      // Line by line: all the texts of a degree do not fit into one string.
      try {
        const reader = (await e.blob()).stream().pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream()).getReader();
        let rest = [];
        for (let r = await reader.read(); !r.done; r = await reader.read()) {
          if ((size += r.value.length) > LIMIT) throw new Error('too large');
          const lines = r.value.split('\n');
          if (lines.length > 1) { take(rest.join('') + lines[0]); lines.slice(1, -1).forEach(take); rest = []; }
          rest.push(lines.at(-1));
        }
        take(rest.join(''));
      } catch { throw new MHError('backup-damaged'); }
    }
    const links = Object.fromEntries(Object.entries(object(head.links) ? head.links : {}).filter(([, v]) => text(v)));
    const learned = (Array.isArray(head.learned) ? head.learned : []).filter((x) => object(x) && text(x.text) && text(x.key) && text(x.label));
    return { at: num(head.at) ? head.at : 0, rows, links, learned, bad };
  }

  // ----- In: two versions of one thing -----
  // Each gets the row that is here and the one from the file, and gives the row
  // to keep; the same object as `old` when there is nothing to change.
  const time = (n) => Math.max(n.at || 0, Number(n.data?.edited) || 0);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const unless = (old, next) => (same(old, next) ? old : next);
  // Ticks on what the model wrote (s1, c2) belong to that text; the others to the assignment itself.
  function joinTasks(old, row) {
    const [a, b] = time(row) > time(old) ? [row, old] : [old, row]; // a = the newer one
    const from = a.data.ai && !(a.data.ai.partial && b.data.ai && !b.data.ai.partial) || !b.data.ai ? a : b;
    const data = { ...old.data, ...b.data, ...a.data };
    if (b.data.text && !a.data.text) data.text = b.data.text;
    if (from.data.ai) data.ai = from.data.ai;
    if (data.ticks) data.ticks = Object.fromEntries(Object.entries({ ...old.data.ticks, ...b.data.ticks, ...a.data.ticks }).flatMap(([id, at]) => (!/^[sc]\d+$/.test(id) ? [[id, at]] : from.data.ticks?.[id] ? [[id, from.data.ticks[id]]] : [])));
    return { ...old, ...b, ...a, ...(from.model ? { model: from.model } : {}), data };
  }
  // The newer plan, with what was done of it by either.
  function joinPlans(old, row) {
    const [a, b] = time(row) > time(old) ? [row, old] : [old, row], ids = new Set((a.data.days || []).flatMap((d) => (d.sessions || []).map((s) => s.id)));
    const more = Object.entries(b.data.ticks || {}).filter(([id]) => ids.has(id) && !a.data.ticks?.[id]);
    return more.length ? { ...a, data: { ...a.data, ticks: { ...a.data.ticks, ...Object.fromEntries(more) } } } : a;
  }
  const merge = {
    // The marks of both; a star is worth more than its absence.
    transcripts(old, row) {
      const base = (row.at || 0) > (old.at || 0) && row.text !== old.text ? { ...old, ...row } : old;
      return unless(old, { ...base, ...(old.stars || Object.keys(row.stars || {}).length ? { stars: { ...row.stars, ...old.stars } } : {}), ...Object.fromEntries(['hidden', 'review'].filter((k) => old[k] || row[k]).map((k) => [k, { ...row[k], ...old[k] }])) });
    },
    docs: (old, row) => ((row.at || 0) > (old.at || 0) ? unless(old, { ...old, ...row }) : old),
    notes(old, row) {
      if (old.kind === 'ask' && row.kind === 'ask') {
        const all = new Map((row.data.threads || []).map((x) => [x.id, x]));
        for (const x of old.data.threads || []) { const y = all.get(x.id); all.set(x.id, y ? { ...x, at: Math.max(x.at, y.at), turns: [...new Map([...y.turns, ...x.turns].map((k) => [k.at, k])).values()].sort((a, b) => a.at - b.at) } : x); }
        return unless(old, { ...old, data: { ...old.data, threads: [...all.values()].sort((a, b) => b.at - a.at) } });
      }
      if (old.kind === 'quizlog' && row.kind === 'quizlog') {
        const runs = [...new Map([...(row.data.runs || []), ...(old.data.runs || [])].map((x) => [x.at, x])).values()].sort((a, b) => a.at - b.at);
        return unless(old, { ...old, data: { ...old.data, runs, open: old.data.open || row.data.open || null } });
      }
      if (old.kind === 'task' && row.kind === 'task') return unless(old, joinTasks(old, row));
      if (old.kind === 'plan' && row.kind === 'plan') return unless(old, joinPlans(old, row));
      // What a person wrote stays before what a model wrote again later.
      const [a, b] = [!!old.data?.edited, !!row.data.edited];
      return (a === b ? time(row) > time(old) : b) ? unless(old, row) : old;
    },
    // The answers of both, and the wording that was changed last.
    cards(old, row) {
      const S = MH.srs, log = S.joinLogs(old.log, row.log), n = (x) => (x.log || []).length;
      const text = (x) => x.edited || 0, words = text(row) > text(old) ? { front: row.front, back: row.back, edited: row.edited } : {};
      const progress = log.length === n(old) ? {} : log.length === n(row) ? S.progressOf(row) : S.replay(log);
      return unless(old, { ...old, ...words, ...progress, ...(row.ok && !old.ok ? { ok: row.ok } : {}) });
    },
  };

  // The same card may have another id on another computer: approved there and
  // here (`made` = the id the model gave it), or taken from the same file.
  function cardFinder(have) {
    const byId = new Map(), byMade = new Map(), byText = new Map(), key = (c) => `${c.course}\n${MH.anki.same(c)}`;
    const add = (c) => { byId.set(c.id, c); if (c.made) byMade.set(c.made, c); byText.set(key(c), c); };
    have.forEach(add);
    return { add, find: (r) => byId.get(r.id) || byMade.get(r.made || r.id) || (r.made && byId.get(r.made)) || byText.get(key(r)) };
  }

  // All or nothing: one transaction. -> { store: { added, changed, had } }
  async function restore({ rows, links, learned }) {
    const out = Object.fromEntries(STORES.map((s) => [s, { added: 0, changed: 0, had: 0 }]));
    await MH.deck.transact(STORES, async (ask) => {
      const put = async (store, old, row) => {
        if (old === row) { out[store].had++; return; }
        out[store][old ? 'changed' : 'added']++;
        await ask(store, 'put', row);
      };
      for (const store of ['transcripts', 'docs', 'notes']) for (const row of rows[store]) {
        const old = await ask(store, 'get', row.id);
        await put(store, old, old ? merge[store](old, row) : row);
      }
      const known = cardFinder(await ask('cards', 'getAll'));
      for (const row of rows.cards) {
        const old = known.find(row);
        let next = old ? merge.cards(old, row) : row;
        // It waited for approval here and was approved there.
        if (old && old.id !== row.id && old.id === row.made) { next = { ...next, id: row.id, made: row.made }; await ask('cards', 'delete', old.id); }
        await put('cards', old, next);
        known.add(next);
      }
    });
    const got = await chrome.storage.local.get([LINKS, LEARNED]), here = got[LEARNED]?.examples || [], id = (x) => `${x.rec}|${x.key}`, mine = new Set(here.map(id));
    const more = learned.filter((x) => !mine.has(id(x)));
    if (Object.keys(links).some((k) => !(k in (got[LINKS] || {})))) await chrome.storage.local.set({ [LINKS]: { ...links, ...got[LINKS] } });
    if (more.length) await chrome.storage.local.set({ [LEARNED]: { v: 1, at: Date.now(), examples: [...more, ...here].sort((a, b) => (a.at || 0) - (b.at || 0)).slice(-200) } });
    return out;
  }

  MH.backup = { VERSION, STORES, create, read, restore, merge, check, cardFinder };
})(self.MH = self.MH || {});
