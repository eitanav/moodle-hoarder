// Everything the study page knows about, gathered by course: lecture
// transcripts, text of course files, notes and cards. A Moodle course has a
// number; a Zoom recording knows only its topic, so topics are matched to
// courses by name. Two names that may or may not be the same course stay apart,
// and the user can connect them (link).
(function (MH) {
  'use strict';
  const LINKS = 'mhCourseLinks'; // { topic key: course key, or '' = a course of its own }, set by the user

  // ----- What a name says -----
  const Q = `["'׳״’”]*`;
  const END = `(?=[\\s,.:;|/()\\[\\]+&–—-]|$)`, START = `(^|[\\s,.:;|/()\\[\\]+&–—-])`;
  const cutAll = (s, re, keep) => s.replace(new RegExp(re, 'giu'), (...m) => { keep?.(m); return `${m[1] || ''} `; });
  const PART = { א: 1, ב: 2, ג: 3, ד: 4, i: 1, ii: 2, iii: 3, iv: 4 };
  // Words of a general kind: "פסיכולוגיה חברתית" is "מבוא לפסיכולוגיה חברתית".
  const GENERAL = new Set('מבוא יסודות introduction intro fundamentals'.split(' ').map((w) => MH.foldWord(w)));
  const SMALL = new Set('to the of and in for'.split(' '));
  function read(name, names = 2) {
    let s = ` ${MH.squash(name).replace(/ליניארי/g, 'לינארי')} `;
    const out = { words: [], extra: [], part: '', code: '', year: 0, half: 0 };
    s = cutAll(s, `${START}(\\d{1,2}[./-]\\d{1,2}[./-](?:\\d{4}|\\d{2})|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}:\\d{2})${END}`);
    s = cutAll(s, `${START}(2\\d)\\s*[-/–]\\s*(2\\d)${END}`, (m) => { if (m[3] - m[2] === 1) out.year = 2000 + Number(m[3]); });
    // Course number: 7012310-01, 1-7012310-1, 89-195
    s = cutAll(s, `${START}((?:\\d{1,4}-)?\\d{5,}(?:-\\d{1,3})*|\\d{2,3}-\\d{3}(?:-\\d{1,2})?)${END}`, (m) => { out.code = out.code || m[2].match(/\d{5,}/)?.[0] || m[2].slice(0, 6); });
    s = cutAll(s, `${START}(?:ב?ימי|ב?יום|קבוצת(?=\\s+(?:ראשון|שני|שלישי|רביעי|חמישי|שישי)))\\s+(?:[א-ו]${Q}|ראשון|שני|שלישי|רביעי|חמישי|שישי)${END}`);
    // Who teaches it, up to two names: ד"ר דנה כהן-לוי
    s = cutAll(s, `${START}(?:ד["״”]ר|דר['׳]|פרופ['׳]?|פרופסור|מר|גב['׳]|מרצה|מתרגלת?|dr|prof|professor|lecturer|instructor)[.:]?\\s+[\\p{L}'"׳״.-]+(?:\\s+(?!${Q}(?:קבוצה|קב|סמסטר|הרצאה|תרגול|שיעור|group|lecture)|[א-דa-d]${Q}\\s)[\\p{L}'"׳״-]{2,}){0,${names - 1}}${END}`);
    const n = `(?:\\s*(?:מספר|מס['׳]?|no\\.?|#))?\\s*[א-ת\\da-z]{1,3}${Q}`;
    s = cutAll(s, `${START}(?:סמסטר|סמ['׳]?|semester|term)\\s*(א|ב|ג|קיץ|קייץ|חורף|אביב|[abc12]|fall|spring|summer)${Q}${END}`, (m) => { out.half = /^(?:א|a|1|חורף|fall)$/i.test(m[2]) ? 1 : /^(?:ב|b|2|אביב|spring)$/i.test(m[2]) ? 2 : 3; });
    s = cutAll(s, `${START}(?:קבוצת\\s+תרגול|קבוצה|קב['׳]?|group|section)${n}${END}`);
    s = cutAll(s, `${START}(?:הרצאה|הרצאות|תרגול|תרגולים|תירגול|שיעור|מפגש|שבוע|lecture|lesson|tutorial|recitation|week|class|meeting)(?:\\s*(?:מספר|מס['׳]?|no\\.?|#))?(?:\\s*\\d{1,2}|\\s+[א-ת]['׳])?${END}`);
    s = cutAll(s, `${START}(?:הקלטה|הקלטת|הקלטות|זום|בזום|מקוון|recording|zoom|online|של|עם|קורס|course)${END}`);
    s = cutAll(s, `${START}ה?(תש["״”]?[א-ת]["״”]?[א-ת]?|תש[א-ת]{1,2})${END}`, (m) => { out.year = hebrewYear(m[2]) || out.year; });
    s = cutAll(s, `${START}(20\\d\\d)(?:\\s*[-/–]\\s*(?:20)?\\d\\d)?${END}`, (m) => { out.year = out.year || (/[-/–]/.test(m[0].trim().slice(4)) ? Number(m[2]) + 1 : 0); });
    s = cutAll(s, `${START}(?:חלק|part)\\s+(?=(?:[א-ד]|\\d|i{1,3}|iv)${Q}${END})`);
    const parts = [];
    // "תכנות ב-C" and "ב Python": the letter belongs to the next word.
    s = cutAll(s, `${START}([א-ד](?!${Q}\\s?[-־]?\\s?[a-z]|[-־][א-ת]{2})|[1-9]|i{1,3}|iv)${Q}${END}`, (m) => { parts.push(PART[m[2].toLowerCase()] || Number(m[2])); });
    s = cutAll(s, `${START}([א-ד](?!${Q}\\s?[-־]?\\s?[a-z]|[-־][א-ת]{2})|[1-9]|i{1,3}|iv)${Q}${END}`, (m) => { parts.push(PART[m[2].toLowerCase()] || Number(m[2])); }); // "א 2": the first took the space between
    out.part = parts.join('.');
    const list = (x) => MH.searchWords(x).filter((w) => !SMALL.has(w));
    s = s.replace(/[([{](.*?)[)\]}]/g, (_, inside) => { out.extra.push(...list(inside)); return ' '; });
    out.words = list(s);
    if (!out.words.length) { out.words = out.extra; out.extra = []; }
    // "ד"ר כהן סטטיסטיקה": the second name was the course, or it was a name
    // after all. Good enough for a question to the user, not more.
    if (names === 2 && !out.words.some((w) => w.length > 1)) out.perhaps = read(name, 1);
    return out;
  }
  // תשפ"ו -> 2026, the year in which it ends
  function hebrewYear(s) {
    const V = Object.fromEntries([...'אבגדהוזחט'].map((c, i) => [c, i + 1]).concat([...'יכלמנסעפצ'].map((c, i) => [c, (i + 1) * 10]), [['ק', 100], ['ר', 200], ['ש', 300], ['ת', 400]]));
    const n = [...s.replace(/[^א-ת]/g, '')].reduce((a, c) => a + (V[c] || 0), 0);
    return n > 760 && n < 830 ? n + 1240 : 0;
  }
  const names = new Map();
  const info = (name) => { let x = names.get(name); if (!x) names.set(name, x = read(name)); return x; };
  // The same for all names that surely mean one course.
  function courseKey(name) {
    const x = info(String(name || ''));
    return [...x.words, x.part && `~${x.part}`, x.extra.length && `(${x.extra.join(' ')})`, x.year && `y${x.year}`].filter(Boolean).join(' ') || MH.squash(name).toLowerCase();
  }

  // 'ל' of "לפסיכולוגיה" and "הפסיכולוגיה" does not matter.
  const sameWord = (a, b) => a === b || MH.wordForms(a).some((f) => f.length > 2 && (f === b || MH.wordForms(b).includes(f)));
  // Another spelling or a typing mistake, or another word: "מיקרו" and "מקרו".
  const spelling = (w) => w[0] + w.slice(1).replace(/[וי]/g, '');
  const likeWord = (a, b) => sameWord(a, b) || (Math.min(a.length, b.length) > 5 && (spelling(a) === spelling(b) || MH.oneOff(a, b)));
  const without = (a, b, same = sameWord) => a.filter((w) => !b.some((v) => same(w, v)));
  // 2 = the same course, 1 = perhaps, 0 = no. date: when the recording was made.
  function likeness(a, b, date) {
    if (a.perhaps && !(a.code && b.code)) return Math.min(1, likeness(a.perhaps, b, date));
    if (a.year && b.year && a.year !== b.year) return 0;
    if (a.part && b.part && a.part !== b.part) return 0;
    if (a.half && b.half && a.half !== b.half) return 0;
    if (date && b.year && !within(date, b)) return 0;
    if (a.code && b.code) return a.code === b.code ? 2 : 0;
    const more = without(a.words, b.words), less = without(b.words, a.words);
    const general = [...more, ...less].every((w) => GENERAL.has(MH.wordForms(w).find((f) => GENERAL.has(f)) || w));
    if (general && (a.part === b.part) && !(a.extra.length && b.extra.length && (without(a.extra, b.extra).length || without(b.extra, a.extra).length)) && more.length < a.words.length) return 2;
    const both = a.words.length - without(a.words, b.words, likeWord).length;
    return both / Math.max(1, Math.min(a.words.length, b.words.length)) >= 0.6 && a.words.some((w) => w.length > 3 && !GENERAL.has(w)) ? 1 : 0;
  }
  // A year of study runs from October; its second half from March.
  function within(date, x) {
    const d = new Date(date), y = d.getFullYear() + (d.getMonth() >= 9 ? 1 : 0), m = d.getMonth();
    if (y !== x.year) return false;
    return !x.half || x.half === (m >= 9 || m < 2 ? 1 : m < 7 ? 2 : 3) || m === 1 || m === 2 || m === 6;
  }

  // -> [{ key, name, courseId, recs, docs, notes, cards, topics, maybe }]
  // topics: the Zoom topics in it; maybe: key of a Moodle course these
  // recordings may belong to, for asking the user.
  async function courses() {
    const [recs, docs, notes, cards, store] = await Promise.all([MH.idb.all('transcripts'), MH.idb.all('docs'), MH.idb.all('notes'), MH.idb.all('cards'), chrome.storage.local.get(null)]);
    const seen = Object.entries(store).filter(([k, v]) => k.startsWith('seen_') && v?.courseName).map(([k, v]) => ({ id: k.slice(5), name: v.courseName }));
    return arrange({ recs: recs.filter((r) => !r.temp), docs, notes, cards, seen, links: store[LINKS] || {} });
  }
  const when = (r) => MH.parseDate(r.date)?.getTime() || r.at || 0;

  function arrange({ recs = [], docs = [], notes = [], cards = [], seen = [], links = {} }) {
    const list = [], byId = new Map(), byKey = new Map();
    const add = (key, name, courseId) => {
      const c = { key, name, courseId: courseId || '', recs: [], docs: [], notes: [], cards: [], topics: [], maybe: '' };
      list.push(c); byKey.set(key, c);
      return c;
    };
    // Moodle courses. The same name with another number is another course: last
    // year's. The older one keeps the plain key, so that a key does not change.
    const moodle = new Map(seen.map((x) => [String(x.id), x.name]));
    for (const d of docs) if (d.courseId && !moodle.has(String(d.courseId))) moodle.set(String(d.courseId), d.courseName);
    // Ids of another Moodle carry its address (lib/site.js) and come after Ariel's.
    const order = (id) => [id.replace(/[^:]*$/, ''), Number(id.replace(/^.*:/, ''))];
    const byAge = ([a], [b]) => { const [x, m] = order(a), [y, n] = order(b); return x === y ? m - n : x < y ? -1 : 1; };
    for (const [id, name] of [...moodle].sort(byAge)) { const key = courseKey(name); byId.set(id, add(byKey.has(key) ? `${key} #${id}` : key, name, id)); }
    const own = (key, name) => byKey.get(key) || add(key, name);
    for (const d of docs) (byId.get(String(d.courseId)) || own(courseKey(d.courseName), d.courseName)).docs.push(d);

    // Recordings.
    const apart = (key, name) => own(byKey.get(key)?.courseId ? `${key} zoom` : key, name);
    const real = list.filter((c) => c.courseId), moved = new Map(), known = new Map(); // moved: topic key -> its course
    // Connected by hand come last: the course they go to may itself be made of recordings.
    const byHand = (r) => !!links[courseKey(r.topic)];
    for (const r of [...recs.filter((x) => !byHand(x)), ...recs.filter(byHand)]) {
      const key = courseKey(r.topic);
      let c = key in links ? byKey.get(links[key]) : null;
      if (!c && links[key] !== '') {
        const date = MH.parseDate(r.date)?.getTime(), id = `${key}|${date ? new Date(date).toISOString().slice(0, 7) : ''}`;
        const fits = known.get(id) || real.map((x) => [x, likeness(info(r.topic), info(x.name), date)]);
        known.set(id, fits);
        const sure = fits.filter((x) => x[1] === 2), exact = sure.filter(([x]) => courseKey(x.name) === key);
        if (exact.length === 1) c = exact[0][0]; else if (sure.length === 1) c = sure[0][0];
        if (!c) (c = apart(key, r.topic)).maybe = (sure.length ? sure : fits.filter((x) => x[1] === 1)).map(([x]) => x.key)[0] || '';
      }
      c = c || apart(key, r.topic);
      c.recs.push(r);
      if (!c.topics.includes(r.topic)) c.topics.push(r.topic);
      moved.set(key, c);
    }
    // Notes and cards follow their lecture or file when it moved.
    const home = new Map();
    for (const c of list) { for (const r of c.recs) home.set(`rec|${r.id}`, c); for (const d of c.docs) home.set(`doc|${d.id}`, c); }
    const place = (key, name) => byKey.get(key) || moved.get(key) || add(key, name || key);
    for (const n of notes) if (n.course && !/^step/.test(n.kind || '')) (home.get(n.ref) || place(n.course, n.courseName)).notes.push(n);
    for (const x of cards) ((x.src && home.get(`${x.src.kind}|${x.src.id}`)) || place(x.course || '', x.courseName)).cards.push(x);
    for (const c of list) c.recs.sort((a, b) => when(a) - when(b));
    return list.filter((c) => c.recs.length + c.docs.length + c.notes.length + c.cards.length).sort((a, b) => a.name.localeCompare(b.name));
  }
  // Connects all recordings with this topic to a course. key '' = a course of
  // its own, null = back to finding out by name.
  async function link(topic, key) {
    const links = { ...(await chrome.storage.local.get(LINKS))[LINKS] };
    if (key === null) delete links[courseKey(topic)]; else links[courseKey(topic)] = key;
    await chrome.storage.local.set({ [LINKS]: links });
  }

  // Pieces small enough to quote. src says where a piece is from.
  //   { kind: 'rec', id, start, end } | { kind: 'doc', id, page }
  // times: where in the text each caption begins, and when: [0, 12.5, 48, 15.2, ...]
  function passages({ recs = [], docs = [] }) {
    const out = [];
    for (const r of recs) {
      const cues = MH.parseTranscript(r.text), title = [r.topic, r.date].filter(Boolean).join(' ');
      let k = 0;
      MH.toParagraphs(cues, { soft: 40, hard: 75 }).forEach((p, i) => {
        const times = [];
        for (let at = 0; at < p.text.length && k < cues.length; k++) { times.push(at, cues[k].start); at += cues[k].text.length + 1; }
        out.push({ id: `rec|${r.id}|${i}`, title, text: p.text, src: { kind: 'rec', id: r.id, start: p.start, end: p.end, ...(p.untimed ? { untimed: true } : {}) }, times });
      });
    }
    for (const d of docs) for (const page of d.pages || []) {
      let part = 0;
      for (let rest = page.text; rest.trim(); part++) {
        let cut = rest.length <= 1100 ? rest.length : Math.max(rest.lastIndexOf('\n', 1000), rest.lastIndexOf('. ', 1000) + 1);
        if (cut < 400) cut = Math.min(rest.length, 1000);
        out.push({ id: `doc|${d.id}|${page.n}|${part}`, title: d.name, text: rest.slice(0, cut).trim(), src: { kind: 'doc', id: d.id, page: page.n } });
        rest = rest.slice(cut);
      }
    }
    return out;
  }

  // Where the model says a sentence comes from cannot be trusted (it mixes up
  // times), so the place is looked up here: the passage that shares most of its
  // words, or null when none does.
  function locate(text, list, { least = 0.5 } = {}) {
    const want = [...new Set(MH.searchWords(text))].filter((w) => w.length > 2).map(MH.wordForms);
    if (!want.length) return null;
    let best = null, top = 0;
    for (const p of list) {
      const have = p.forms || (p.forms = new Set(MH.searchWords(p.text).flatMap(MH.wordForms)));
      const hit = want.filter((all) => all.some((f) => have.has(f))).length / want.length;
      if (hit > top) { top = hit; best = p; }
    }
    return top >= least ? best : null;
  }

  // ----- Meaning vectors (ai/index.js makes them, the "ask" tab uses them) -----
  // Eight bits a number are enough for ranking and take a quarter of the space.
  function small(vec) {
    let top = 0;
    for (const x of vec) top = Math.max(top, Math.abs(x));
    return Int8Array.from(vec, (x) => Math.round(x / (top || 1) * 127));
  }
  // Tells whether a passage changed since its vector was made.
  function hash(text) {
    let a = 0x811c9dc5, b = 0x1505;
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b, 33) ^ c; }
    return (a >>> 0).toString(36) + (b >>> 0).toString(36);
  }
  const vectors = {
    small,
    // -> [Int8Array or null] in the order of the passages
    async load(list, model) {
      const rows = new Map((await MH.idb.all('vectors')).filter((r) => r.model === model).map((r) => [r.id, r]));
      return list.map((p) => { const r = rows.get(p.id); return r && r.hash === hash(p.text) ? r.vec : null; });
    },
    async missing(list, model) { const have = await vectors.load(list, model); return list.filter((_, i) => !have[i]); },
    async save(list, vecs, model) {
      await Promise.all(list.map((p, i) => MH.idb.put('vectors', { id: p.id, model, vec: small(vecs[i]), hash: hash(p.text), at: Date.now() })));
    },
    // Removes what belongs to a lecture or file that is no longer here. A page
    // may know less than the database, so without `list` it is asked again.
    async prune(list) {
      const ids = list && new Set(list.map((p) => p.id)), there = new Map();
      for (const r of await MH.idb.all('vectors')) {
        const [, kind, id] = r.id.match(/^(rec)\|(.*)\|\d+$/s) || r.id.match(/^(doc)\|(.*)\|\d+\|\d+$/s) || [];
        if (!ids && !there.has(kind + id)) there.set(kind + id, !!kind && !!(await MH.idb.get(kind === 'rec' ? 'transcripts' : 'docs', id)));
        if (!(ids ? ids.has(r.id) : there.get(kind + id))) await MH.idb.del('vectors', r.id);
      }
    },
  };

  Object.assign(MH, { vectors, library: { courses, arrange, link, passages, locate, courseKey } });
})(self.MH = self.MH || {});
