// Search over passages of lectures and course files, made for Hebrew: a word is
// also found with its prefixes (ב, ה, ו, כש...), its endings, in full or short
// spelling, and as an acronym. Works without any AI; meaning vectors, when
// there are some, are mixed into the ranking.
(function (MH) {
  'use strict';
  const FINAL = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };

  function fold(word) {
    return MH.stripBidi(word).normalize('NFC').toLowerCase().replace(/[\u0591-\u05c7]/g, '').replace(/['"׳״’”]/g, '').replace(/[ךםןףץ]/g, (c) => FINAL[c]);
  }
  const TOKEN = /[\p{L}\p{N}\u0591-\u05c7'"׳״’”]+/gu;
  const THOUSANDS = /(\d),(?=\d{3}(?!\d))/g; // "1,000" is one number
  const tokens = (text) => String(text || '').replace(THOUSANDS, '$1').match(TOKEN) || [];
  // Whole lectures use the same few thousand words over and over.
  const folded = new Map();
  function foldToken(raw) {
    let w = folded.get(raw);
    if (w === undefined) {
      if (folded.size > 200000) folded.clear();
      w = fold(raw);
      if (w.length < 2 && !/[\da-z]/.test(w)) w = ''; // "p value", "C"
      folded.set(raw, w);
    }
    return w;
  }
  const words = (text) => tokens(text).map(foldToken).filter(Boolean);
  const set = (s) => new Set(s.split(/\s+/).map(fold));

  // Say nothing about the subject: left out of a question.
  const STOP = set(`של את על עם זה זאת זו זהו הוא היא הם הן אני אנחנו אתה אתם יש אין לא כן גם או אם כי מה מי איך למה כל אבל רק עוד כמו אז היה היתה הייתה היו להיות שזה שהוא שהיא
    מהו מהי מהם מהן מדוע מתי היכן איפה כיצד האם כמה איזה איזו אילו אלה אלו ואז בו בה בהם שלו שלה שלהם אותו אותה אותם לו לה להם לי לנו אותי אותנו עליו עליה אפשר בבקשה תסביר תסבירי הסבר הסבירו תגיד תגידי תן תני לגבי בנוגע
    the a an of to in is are was were and or for on with that this these those it its as be by at from what how why does do did when where which who whom can could you please tell me about explain describe there their they we i`);
  // Say a little: count for less.
  const WEAK = set(`הרצאה בהרצאה ההרצאה שיעור בשיעור השיעור מרצה המרצה קורס בקורס הקורס אמר אמרה אמרו נאמר דיבר דיברה דיברו דיברנו למדנו הסביר הסבירה נקרא נקראת קוראים אומר אומרת אומרים קורה עושה עושים בין לפי הבדל ההבדל דוגמה דוגמאות הגדרה משמעות סוגים סוג דבר דברים צריך יכול
    ספר יותר פחות מאוד כאשר תוך לפני אחרי כדי בגלל לכן difference between example lecture lecturer course mean means definition kind types used use called`);

  const isStop = (w) => STOP.has(w) || (w[0] === 'ו' && w.length > 2 && STOP.has(w.slice(1))); // ואיך, ולמה
  const isWeak = (w) => WEAK.has(w) || (/^[הובל]/.test(w) && WEAK.has(w.slice(1)));

  // ----- Forms of a word -----
  const PREFIX = { ה: 0.92, ו: 0.92, ב: 0.85, ל: 0.85, ש: 0.8, כ: 0.75, מ: 0.75 };
  // [ending, how sure, letters that must be left]
  const ENDINGS = [
    [/ויות$/, 0.8, 3], [/יות$/, 0.75, 3], [/א(?:ות|ת|ה)$/, 0.7, 3], [/ות$/, 0.8, 2], [/יימ$/, 0.8, 2], [/ימ$/, 0.8, 2], [/יק[הת]$/, 0.7, 3], [/ית$/, 0.8, 3], [/ה$/, 0.8, 3], [/ת$/, 0.75, 3], [/י$/, 0.8, 3],
  ];
  const OWN = /(?:יהמ|יהנ|יכמ|ינו|יו|יה|תי|נו|תמ|המ|ו)$/; // his, their, we did ...
  const HEBREW = /^[א-ת]+$/;
  const skeleton = (w) => (w.length < 3 ? w : w[0] + w.slice(1, -1).replace(/[וי]/g, '') + w.at(-1));

  // -> Map(form -> how sure it is the same word). Words match when they share a
  // form. "~" marks the spelling without ו and י, which must not look like a word.
  function analyse(w) {
    const out = new Map([[w, 1]]);
    const put = (f, p) => { if (p > (out.get(f) || 0)) out.set(f, p); };
    if (HEBREW.test(w)) {
      const bases = [[w, 1]];
      let rest = w, p = 1;
      for (let i = 0; i < 4 && rest.length > 2; i++) {
        const c = rest[0];
        if (!PREFIX[c]) break;
        // "התא" is "תא", but "שלום" is not "לום" and "מספר" is not "ספר".
        if (rest.length < 5 && !'הובל'.includes(c) && rest[1] !== 'ה') break;
        p *= PREFIX[c] * (rest.length === 3 && c !== 'ה' ? 0.55 : 1);
        rest = rest.slice(1);
        bases.push([rest, p]); put(rest, p);
      }
      for (const [f, q] of bases) if (NUMBER[f]) put(NUMBER[f], q * 0.6); // "לשמונים אחוז" is 80%
      const stems = [];
      const cut = (f, q) => { for (const [re, k, least] of ENDINGS) { const s = f.replace(re, ''); if (s !== f && s.length >= least) stems.push([s, q * k]); } };
      for (const [f, q] of bases) {
        if (f.length < 4) { if (/^[א-ת]{2}[הי]$/.test(f)) stems.push([f.slice(0, 2), q * 0.6]); continue; } // שפה, תאי
        cut(f, q);
        const own = f.length > 4 ? f.replace(OWN, '') : f.replace(/ו$/, '');
        if (own && own !== f && own.length > 2) { stems.push([own, q * 0.75]); if (own.length > 3) cut(own, q * 0.75); }
      }
      for (const [f, q] of stems) put(f.replace(/יי$/, 'י'), q);
      for (const [f, q] of [...bases, ...stems]) {
        const s = skeleton(f.replace(/יי$/, 'י'));
        if (s.length > 2) put('~' + s, q * 0.75); else if (s.length === 2) put('~' + s, q * (f === s ? 0.9 : 0.65)); // כוח, כח
      }
    } else if (/^[a-z]{3,}$/.test(w)) {
      const put3 = (s, q) => { if (s.length >= 3) put(s, q); };
      if (/[^s]s$/.test(w)) put3(w.slice(0, -1), 0.9);
      if (/ies$/.test(w)) put3(w.slice(0, -3) + 'y', 0.9);
      if (/ied$/.test(w)) put3(w.slice(0, -3) + 'y', 0.8);
      const stem = w.replace(/(?:ations?|ing|ings|ed|ers?|es|ly|al|ally|e)$/, '');
      if (stem !== w) { put3(stem, 0.7); put3(stem.replace(/([^aeiouls])\1$/, '$1'), 0.7); }
    } else {
      const m = w.match(/^[והבלכמש]{1,3}([a-z0-9].*)$/); // "הapi", "ב2020"
      if (m) for (const [f, q] of analyse(m[1])) put(f, q * 0.9);
    }
    return out;
  }
  const NUMBER = {};
  '1 אחד אחת|2 שניים שתיים שתים שני שתי|3 שלוש שלושה שלושת|4 ארבע ארבעה ארבעת|5 חמש חמישה חמשת|6 שש שישה ששת|7 שבע שבעה שבעת|8 שמונה שמונת|9 תשע תשעה תשעת|10 עשר עשרה|20 עשרים|30 שלושים|40 ארבעים|50 חמישים|60 שישים|70 שבעים|80 שמונים|90 תשעים|100 מאה|200 מאתיים|1000 אלף|2000 אלפיים'
    .split('|').forEach((x) => { const [n, ...all] = x.split(' '); for (const w of all) NUMBER[fold(w)] = n; });
  const known = new Map();
  function forms(w) {
    let f = known.get(w);
    if (!f) {
      if (known.size > 150000) known.clear();
      known.set(w, f = analyse(w));
    }
    return f;
  }
  const wordForms = (w) => [...forms(w).keys()].filter((f) => f[0] !== '~');

  // ----- When a word of the question is nowhere in the material -----
  // The same term in the other alphabet: "רגרסיה" and "regression" both sound
  // like rgrs. Vowels and doubled sounds are dropped, with and without an ending.
  const SOUND = { ב: 'b', ו: 'b', ג: 'g', ד: 'd', ז: 's', ח: 'k', ט: 't', כ: 'k', ל: 'l', מ: 'm', נ: 'n', ס: 's', פ: 'p', צ: 's', ק: 'k', ר: 'r', ש: 's', ת: 't', b: 'b', v: 'b', w: 'b', g: 'g', j: 'g', d: 'd', z: 's', t: 't', k: 'k', q: 'k', l: 'l', m: 'm', n: 'n', s: 's', p: 'p', f: 'p', r: 'r' };
  function sounds(w) {
    const english = /[a-z]/.test(w);
    if (english) w = w.replace(/tions?$/, 'צ').replace(/ph/g, 'f').replace(/th/g, 't').replace(/sh/g, 's').replace(/ch/g, 'k').replace(/x/g, 'ks').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k');
    else w = w.replace(/(?!^)ו/g, '');
    const short = w.replace(english ? /(?:ions?|ing|iks?|al|s)$/ : /(?:ימ|ת)$/, '');
    return [...new Set([w, short])].map((x) => [...x].map((c) => SOUND[c] || '').join('').replace(/(.)\1+/g, '$1')).filter((x) => x.length > 2);
  }
  // One letter wrong, missing, extra or swapped with its neighbour.
  function oneOff(a, b) {
    if (a === b || Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    const x = a.slice(i), y = b.slice(i);
    return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
  }

  const MEANING = 0.6; // weight of the vectors, tuned on lecture questions

  // ----- The index -----
  // Every different word is analysed once; passages only point to words.
  // passages: [{ id, text, title?, src? }]
  function searchIndex() {
    const list = [], len = [], ids = new Map(), names = [], where = [], byForm = new Map(), acronyms = new Map();
    let total = 0, bySound = null;

    function idOf(w) {
      let id = ids.get(w);
      if (id === undefined) {
        ids.set(w, id = names.length);
        names.push(w); where.push([]); bySound = null;
        for (const [f, p] of forms(w)) { const at = byForm.get(f); if (at) at.push(id, p); else byForm.set(f, [id, p]); }
      }
      return id;
    }
    function add(passages) {
      for (const p of passages) {
        const i = list.push(p) - 1, counts = new Map();
        let n = 0;
        for (const raw of tokens(p.text)) {
          const w = foldToken(raw);
          if (!w) continue;
          const id = idOf(w);
          if (raw.length > 2 && /["״”]/.test(raw[raw.length - 2])) for (const f of w.length > 3 ? [w, w.slice(1)] : [w]) acronyms.set(f, id); // also התב"ע
          counts.set(id, (counts.get(id) || 0) + 1);
          n++;
        }
        // The title says what the lecture is about, not what this minute says.
        if (p.title) for (const w of words(p.title)) { const id = idOf(w); if (!counts.has(id)) counts.set(id, 0.4); }
        for (const [id, tf] of counts) where[id].push(i, tf);
        len.push(n || 1); total += n;
      }
      return api;
    }

    // -> Map(word id -> how well it fits)
    function match(w) {
      const found = new Map();
      for (const [f, p] of forms(w)) {
        const at = byForm.get(f) || [];
        for (let k = 0; k < at.length; k += 2) { const s = p * at[k + 1]; if (s >= 0.3 && s > (found.get(at[k]) || 0)) found.set(at[k], s); }
      }
      return found;
    }
    // Words of the other alphabet that sound the same: [א-ת] or [a-z].
    function heard(w, least) {
      const found = [], letters = /[a-z]/.test(w) ? 'he' : 'en';
      if (/\d/.test(w)) return found;
      bySound = bySound || {};
      if (!bySound[letters]) {
        const table = bySound[letters] = new Map(), mine = letters === 'he' ? /[א-ת]/ : /[a-z]/;
        names.forEach((x, id) => { if (mine.test(x)) for (const s of [...sounds(x), ...(PREFIX[x[0]] ? sounds(x.slice(1)) : [])]) { const at = table.get(s); if (at) at.push(id); else table.set(s, [id]); } });
      }
      for (const base of wordForms(w)) for (const s of sounds(base)) if (s.length >= least) found.push(...(bySound[letters].get(s) || []));
      return found;
    }
    const near1 = (x, w) => x.length > 4 && x[0] === w[0] && oneOff(x, w);
    const typo = (w) => (w.length > 4 ? names.flatMap((x, id) => (near1(x, w) || (PREFIX[x[0]] && near1(x.slice(1), w)) ? [id] : [])) : []);

    // The question as terms: [{ word, weight, ids }]. Asked again for every
    // result on the page, so the last answer is kept.
    let last = {};
    function terms(q) {
      if (last.q !== q || last.size !== names.length) last = { q, size: names.length, out: split(q) };
      return last.out;
    }
    function split(q) {
      const raws = tokens(q).filter(foldToken), all = raws.map(foldToken);
      const useful = all.filter((w) => !isStop(w));
      const out = [...new Set(useful.length ? useful : all)].map((w) => {
        const hits = match(w), none = !hits.size || Math.max(...hits.values()) < 0.45;
        const also = (list, p) => { for (const id of list) if (!(hits.get(id) >= p)) hits.set(id, p); return list.length; };
        if (!also(heard(w, 4), 0.6) && none && !also(heard(w, 3), 0.45)) also(typo(w), 0.5);
        return { word: w, weight: isWeak(w) ? 0.3 : 1, ids: hits };
      });
      // "תוכנית בניין עיר" is also written תב"ע.
      for (let n = 2; n <= 5; n++) for (let i = 0; i + n <= all.length; i++) {
        const short = all.slice(i, i + n).map((w) => w[0]).join('');
        const id = acronyms.get(short);
        if (id !== undefined) for (const x of out) if (all.slice(i, i + n).includes(x.word)) x.ids.set(id, Math.max(x.ids.get(id) || 0, 0.8));
      }
      return out;
    }

    // near: [Float32Array | Int8Array | null] by passage number, queryVector: Float32Array
    // -> [{ passage, score, cover, near }]: cover = how much of the question the
    // words of the passage answer (0-1), near = similarity of meaning.
    // also: words of the question before, for "ולמה זה קורה?". They count for
    // less when the question has a subject of its own.
    function query(q, { limit = 20, vectors, queryVector, only, also = '' } = {}) {
      const own = terms(q), less = own.filter((x) => x.weight === 1 && x.ids.size).length < 2 ? 1 : 0.4;
      const before = also ? split(also).filter((x) => !own.some((y) => y.word === x.word)).map((x) => ({ ...x, weight: x.weight * less })) : [];
      const want = [...own, ...before], avg = total / (list.length || 1) || 1;
      const score = new Float64Array(list.length), cover = new Float64Array(list.length);
      let sum = 0;
      for (const x of want) {
        const tf = new Map();
        for (const [id, s] of x.ids) { const at = where[id]; for (let k = 0; k < at.length; k += 2) tf.set(at[k], (tf.get(at[k]) || 0) + s * at[k + 1]); }
        const idf = Math.log(1 + (list.length - tf.size + 0.5) / (tf.size + 0.5)) * x.weight;
        sum += idf;
        for (const [i, n] of tf) {
          score[i] += idf * (n * 2.2) / (n + 1.2 * (0.4 + 0.6 * len[i] / avg));
          cover[i] += idf * Math.min(1, n);
        }
      }
      // Passages are cut by time, so a thought often goes on in the next one.
      const full = new Float64Array(list.length);
      for (let i = 0; i < list.length; i++) {
        if (!score[i]) continue;
        const beside = Math.max(same(i, i - 1) ? score[i - 1] : 0, same(i, i + 1) ? score[i + 1] : 0);
        full[i] = score[i] * (0.5 + 0.5 * cover[i] / (sum || 1)) + 0.15 * beside;
      }
      const ok = (i) => !only || only(list[i]);
      let rank = [];
      for (let i = 0; i < full.length; i++) if (full[i] > 0 && ok(i)) rank.push(i);
      rank.sort((a, b) => full[b] - full[a]);
      rank = closer(rank, full, want);
      const result = (i, s) => ({ passage: list[i], score: s, cover: sum ? cover[i] / sum : 0, near: near.get(i) || 0 });
      const near = new Map();
      if (!queryVector || !vectors) return rank.slice(0, limit).map((i) => result(i, full[i]));

      // The two scores are on different scales: words against the best passage,
      // meaning between the average passage and the closest one. When no passage
      // has most words of the question, the words count for less.
      let high = -1, mean = 0;
      for (let i = 0; i < list.length; i++) if (vectors[i] && ok(i)) {
        const s = dot(vectors[i], queryVector) / (Math.sqrt(dot(vectors[i], vectors[i])) || 1);
        near.set(i, s); mean += s; high = Math.max(high, s);
      }
      mean = Math.min(mean / (near.size || 1), high - 0.15);
      const best = full[rank[0]] || 1, trust = 0.3 + 0.7 * (sum ? Math.max(0, ...rank.slice(0, 3).map((i) => cover[i] / sum)) : 0);
      const both = new Map(rank.map((i) => [i, trust * full[i] / best]));
      for (const [i, s] of near) if (s > mean) both.set(i, (both.get(i) || 0) + MEANING * (s - mean) / (high - mean));
      return [...both.keys()].sort((a, b) => both.get(b) - both.get(a)).slice(0, limit).map((i) => result(i, both.get(i)));
    }
    const same = (a, b) => list[b]?.src && list[a].src && list[a].src.id === list[b].src.id && list[a].src.kind === list[b].src.kind;

    // Words of the question that also stand together in the passage.
    function closer(rank, full, want) {
      const real = want.filter((x) => x.weight === 1 && x.ids.size);
      if (real.length < 2) return rank;
      const top = rank.slice(0, 40);
      for (const i of top) {
        const seq = words(list[i].text).map((w) => ids.get(w));
        let pairs = 0;
        for (let k = 0; k + 1 < real.length; k++) {
          const a = real[k].ids, b = real[k + 1].ids;
          if (seq.some((id, n) => a.get(id) > 0.4 && (b.get(seq[n + 1]) > 0.4 || b.get(seq[n + 2]) > 0.4))) pairs++;
        }
        full[i] *= 1 + 0.25 * pairs / (real.length - 1);
      }
      return [...top.sort((a, b) => full[b] - full[a]), ...rank.slice(40)];
    }

    // The text cut into [{ text, hit }], for marking what was found.
    function marks(text, q) {
      const wanted = new Set(terms(q).filter((x) => x.weight === 1).flatMap((x) => [...x.ids].filter(([, s]) => s >= 0.45).map(([id]) => id)));
      const out = [];
      let from = 0;
      for (const m of text.matchAll(TOKEN)) {
        if (!wanted.has(ids.get(foldToken(m[0])))) continue;
        if (m.index > from) out.push({ text: text.slice(from, m.index), hit: false });
        out.push({ text: m[0], hit: true });
        from = m.index + m[0].length;
      }
      if (from < text.length) out.push({ text: text.slice(from), hit: false });
      return out;
    }
    const api = { add, query, marks, terms, get size() { return list.length; }, passages: list };
    return api;
  }
  const buildIndex = (passages) => searchIndex().add(passages);
  function dot(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

  const contentWords = (text) => words(text).filter((w) => !isStop(w) && !isWeak(w));
  const looseForms = (w) => [...forms(w).keys()];
  Object.assign(MH, { searchIndex, buildIndex, contentWords, looseForms, searchWords: words, wordForms, foldWord: fold, oneOff, dot });
})(self.MH = self.MH || {});
