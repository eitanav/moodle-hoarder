// Splits a lecture or a document where the topic changes and finds the main
// terms, by counting words only. The study page shows it when there is no
// language model, and the model gets its work in these same portions.
(function (MH) {
  'use strict';
  const { searchWords, wordForms, foldWord, stripBidi } = MH;

  // Words of spoken lectures that say nothing about the topic.
  const FILLER = new Set(`או אן לו לא־ בחזרה תקין אצל קורא נשאר נשארת נשארים עובר עוברת עוברים עולה עולים יורד יורדת מראה מראים הראו הראה המשך מחדש מפורסם מפורסמת תוך ביום דרך כמעט ישר אז בעצם כאילו אוקיי אוקי טוב נכון עכשיו רגע בסדר יופי מצוין סבבה אממ אהה אה כן לא יש אין היה הייתה היו יהיה תהיה יהיו להיות הוא היא הם הן אני אתה את אתם אתן אנחנו אנו זה זאת זו אלה אלו ההוא ההיא כל כלל בכלל משהו מישהו מישהי כלום שום דבר דברים עניין משל שלי שלך שלו שלה שלנו שלכם שלהם לי לך לו לה לנו לכם להם אותי אותך אותו אותה אותנו אתכם אותם אותן איתי איתו איתה איתם בי בו בה בהם ממנו ממנה מהם עליו עליה עליהם אליו אליה אליהם פה כאן שם איפה מתי איך למה מה מי כמה איזה איזו אילו האם אם כי אבל אולי רק גם עוד כבר עדיין שוב תמיד אף פעם פעמים לפעמים היום אתמול מחר שבוע הבא הקודם הבאה הקודמת אחרי לפני בתוך מתוך מעל מתחת ליד בין בלי עם על של מן אל עד לפי לגבי בגלל כדי ככה כזה כזאת כזו כאלה כאלו כמו כלומר דהיינו לכן ולכן למשל לדוגמה דוגמה נגיד אומר אומרת אומרים אמר אמרו אמרנו אמרתי להגיד לומר תגידו קוראים נקרא נקראת נקראים קרא מדבר מדברת מדברים לדבר נדבר דיברנו דיברתי רוצה רוצים צריך צריכה צריכים יכול יכולה יכולים אפשר אי ניתן חייב חייבים הולך הולכת הולכים ללכת עושה עושים לעשות עשה עשו נעשה יודע יודעת יודעים לדעת תדעו רואה רואים לראות ראינו נראה תראו תסתכלו שימו תשימו לב בואו נתחיל התחלנו נעבור סיימנו חושב חושבת חושבים לחשוב מבין מבינים להבין הבנתם נותן נותנת נותנים לתת נתן נתנו לוקח לוקחים לקחת מקבל מקבלים לקבל שם שמים לשים בא באה באים יוצא יוצאת יוצאים נכנס קורה קורית קרה נמצא נמצאת נמצאים מגיע מגיעה מגיעים משתמשים להשתמש שואל שואלת שאל שאלה שאלות תשובה שיעור הרצאה קורס מבחן בחינה סטודנט סטודנטים סטודנטית תרגיל מטלה מצגת שקף עמוד פרק ספר תודה שלום להתראות בוקר ערב אחד אחת שני שתי שניים שתיים שלוש שלושה ארבע ארבעה חמש חמישה שש שישה שבע שבעה שמונה תשע תשעה עשר עשרה עשרים שלושים ארבעים חמישים שישים שבעים שמונים תשעים מאה מאות אלף אלפיים אפס חצי רבע ראשון ראשונה שנייה שלישי שלישית אחר אחרת אחרים אחרות אותו אותה מאוד ממש די יותר פחות הכי הרבה מעט קצת גדול גדולה גדולים גדולות קטן קטנה קטנים קטנות חדש חדשה טובה טובים פשוט פשוטה חשוב חשובה בערך בדיוק בטוח ברור מיד בדרך כך אפילו לגמרי ביחד יחד לבד סתם אגב בנוסף לעומת זמן מקום חלק סוג סוגים מספר מקרה מצב צורה נושא שנה יום שעה דקה דקות סוף התחלה הזה הזאת הזו האלה כולם כולן כולנו אנשים איש ראש יד עצמו עצמה עצמם שאנחנו שאני שאתם שזה שהוא שהיא שהם שיש שאין וזה והוא והיא ואז ואם ואני כשאני כשאתם לזה בזה מזה על־זה לאותו באותו את־זה
    the a an to of on in for with by from at as when while who which why how once than
    okay ok so well now just like really actually basically right yeah yes no not very much many more most some any thing things something going go get got gets let lets us we you they he she it its i me my your our their this that these those there here then than also too only even still again always never one two three first second next last example question exam test course lecture slide page say said says see look know think want need make made take use used using can could will would should may might must have has had do does did done be been being was were are is am if or but because about into over under out up down all each every other another same different`.split(/\s+/).map(foldWord));
  // At most two letters off: "הלולאה" (the loop) would come down to "לא" (no).
  const isFiller = (w) => FILLER.has(w) || wordForms(w).some((f) => f.length >= w.length - 2 && FILLER.has(f)) || /^\d+$/.test(w) || w.length < 2;

  // ----- Pieces: the smallest part that has its own place -----
  // src: { kind: 'rec', id, start, end, untimed? } or { kind: 'doc', id, page }
  function split(text, max) {
    const out = [];
    for (let rest = stripBidi(text).trim(); rest;) {
      let end = rest.length;
      if (end > max) {
        end = Math.max(...['. ', '? ', '! ', '\n'].map((x) => rest.lastIndexOf(x, max) + 1));
        if (end < max / 3) end = rest.lastIndexOf(' ', max);
        if (end < max / 3) end = max;
      }
      out.push(rest.slice(0, end).trim());
      rest = rest.slice(end).trim();
    }
    return out.filter(Boolean);
  }
  function pieces({ rec, doc }) {
    if (doc) return (doc.pages || []).flatMap((p) => split(p.text, 500).map((text) => ({ text, src: { kind: 'doc', id: doc.id, page: p.n } })));
    return MH.toParagraphs(MH.parseTranscript(rec.text), { soft: 10, hard: 22 }).flatMap((p) => {
      if (p.untimed) return split(p.text, 500).map((text) => ({ text, src: { kind: 'rec', id: rec.id, start: 0, end: 0, untimed: true } }));
      return [{ text: p.text, src: { kind: 'rec', id: rec.id, start: p.start, end: p.end } }];
    });
  }

  // ----- Words -----
  // "הזיכרון" and "לזיכרון" count as "זיכרון" when that word is used as well.
  // ה and ו are safe to drop; for the others the short form has to be common,
  // or "מערך" would turn into "ערך".
  function counter(texts) {
    const count = new Map();
    for (const text of texts) for (const w of searchWords(text)) count.set(w, (count.get(w) || 0) + 1);
    const known = new Map();
    return function canon(w) {
      if (known.has(w)) return known.get(w);
      const n = count.get(w) || 0;
      let best = w;
      for (const f of wordForms(w).slice(1)) {
        const c = count.get(f) || 0, bare = /^[הו]/.test(w) && w.slice(1) === f;
        // "לתא" is "תא" and "הדם" is "דם", in a lecture that says so often.
        const sure = f.length > 2 ? c && (bare || c >= n * 0.5) : /^[א-ת]{2}$/.test(f) && !isFiller(f) && c >= (bare ? 2 : Math.max(3, n));
        if (sure && f.length < w.length && (best === w || c > count.get(best))) best = f;
      }
      if (best !== w) best = canon(best); // "מהזיכרון" by way of "הזיכרון"
      known.set(w, best);
      return best;
    };
  }
  const bag = (texts, canon) => {
    const m = new Map();
    for (const text of texts) for (const w of searchWords(text)) if (!isFiller(w)) { const c = canon(w); m.set(c, (m.get(c) || 0) + 1); }
    return m;
  };
  function cosine(a, b) {
    let dot = 0, x = 0, y = 0;
    for (const [k, v] of a) { x += v * v; if (b.has(k)) dot += v * b.get(k); }
    for (const v of b.values()) y += v * v;
    return x && y ? dot / Math.sqrt(x * y) : 0;
  }

  // ----- Segments -----
  const TURN = /^(?:\S+ ){0,4}?(?:עכשיו (?:נעבור|אנחנו|נדבר|בואו)|נעבור ל|הנושא הבא|נושא (?:חדש|נוסף)|בואו (?:נתחיל|נדבר|נעבור)|לסיום|שיטה (?:ראשונה|שנייה|שלישית)|נשאר לנו|now let|let's (?:move|talk|start|look)|moving on|next topic|finally)/i;
  // Cuts where the words before and after have the least in common, with every
  // part between `min` and `max` characters.
  function segments(list, { min = 2200, target = 4500, max = 6500 } = {}) {
    if (!list.length) return [];
    const canon = counter(list.map((p) => p.text)), n = list.length, WINDOW = 6;
    const bags = list.map((p) => bag([p.text], canon));
    const merge = (from, to) => { const m = new Map(); for (let i = Math.max(0, from); i < Math.min(n, to); i++) for (const [k, v] of bags[i]) m.set(k, (m.get(k) || 0) + v); return m; };
    const alike = list.map((_, i) => (i ? cosine(merge(i - WINDOW, i), merge(i, i + WINDOW)) : 1));
    const depth = alike.map((s, i) => {
      let left = s, right = s;
      for (let k = i - 1; k > 0 && alike[k] >= left; k--) left = alike[k];
      for (let k = i + 1; k < n && alike[k] >= right; k++) right = alike[k];
      return (left - s) + (right - s) + (TURN.test(list[i].text) ? 0.35 : 0);
    });
    const size = [0];
    for (const p of list) size.push(size.at(-1) + p.text.length + 1);
    // best[i] = the cheapest way to cut everything before piece i
    const best = [{ cost: 0, from: -1 }];
    for (let i = 1; i <= n; i++) {
      best[i] = { cost: Infinity, from: i - 1 };
      for (let k = i - 1; k >= 0; k--) {
        const len = size[i] - size[k];
        if (len > max && k < i - 1) break;
        const cost = best[k].cost + ((len - target) / target) ** 2 * 0.6 + (len < min ? 2 : 0) - (k ? depth[k] : 0);
        if (cost < best[i].cost) best[i] = { cost, from: k };
      }
    }
    const cuts = [];
    for (let i = n; i > 0; i = best[i].from) cuts.unshift([best[i].from, i]);
    return cuts.map(([a, b]) => ({ pieces: list.slice(a, b), text: list.slice(a, b).map((p) => p.text).join('\n'), src: span(list.slice(a, b)) }));
  }
  function span(part) {
    const a = part[0].src, b = part.at(-1).src;
    return a.kind === 'doc' ? { ...a, to: b.page } : { ...a, end: b.end };
  }

  // ----- Main terms -----
  // sets: the words of every other part and lecture (wordsOf); a word that is
  // everywhere is not what this part is about.
  const digests = new Map(); // reading a course again for every part would take seconds
  function wordsOf(text) {
    let set = digests.get(text);
    if (!set) {
      set = new Set(searchWords(text).flatMap(wordForms));
      if (digests.size > 400) digests.clear();
      digests.set(text, set);
    }
    return set;
  }
  function terms(texts, { sets = [], canon = counter(texts), limit = 6 } = {}) {
    const grams = new Map(), shown = new Map();
    for (const text of texts) {
      let run = [];
      const raw = stripBidi(text).split(/([.,;:!?()\n]|\s+)/u).filter((x) => x.trim());
      for (const token of raw) {
        const w = searchWords(token)[0];
        if (!w || /^[.,;:!?()]$/.test(token) || isFiller(w)) { run = []; continue; }
        const c = canon(w), word = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}'׳]+$/gu, '');
        run.push([c, word]);
        for (let k = 1; k <= Math.min(3, run.length); k++) {
          const part = run.slice(-k), key = part.map((x) => x[0]).join(' ');
          grams.set(key, (grams.get(key) || 0) + 1);
          const names = shown.get(key) || shown.set(key, new Map()).get(key), name = part.map((x) => x[1]).join(' ');
          names.set(name, (names.get(name) || 0) + 1);
        }
      }
    }
    const rare = (key) => { const ws = key.split(' '); return ws.reduce((s, w) => s + Math.log(1 + (sets.length + 1) / (1 + sets.filter((x) => x.has(w)).length)), 0) / ws.length; };
    const list = [...grams].filter(([, c]) => c > 1).map(([key, c]) => {
      const ws = key.split(' ');
      if (ws.length > 1 && c < 0.45 * Math.min(...ws.map((w) => grams.get(w)))) return null; // two words that only met by chance
      return { key, count: c, score: c * rare(key) * (ws.length > 1 ? 2 : 1) };
    }).filter(Boolean).sort((a, b) => b.score - a.score);
    const out = [];
    for (const x of list) {
      const near = out.find((y) => ` ${y.key} `.includes(` ${x.key} `) || ` ${x.key} `.includes(` ${y.key} `));
      if (near) continue;
      // Shown without prefixes when it was said that way at least once.
      const names = [...shown.get(x.key)].sort((a, b) => (foldWord(b[0]) === x.key) - (foldWord(a[0]) === x.key) || b[1] - a[1]);
      out.push({ ...x, name: names[0][0] });
      if (out.length >= limit) break;
    }
    return out;
  }

  // The sentence that says most about the part.
  function lead(part, keys) {
    const want = new Set(keys.flatMap((k) => k.key.split(' ')));
    let best = null, top = 0;
    for (const p of part) {
      for (const s of p.text.split(/(?<=[.!?…])\s+/)) {
        const words = s.split(/\s+/);
        if (words.length < 6 || /\?$/.test(s)) continue;
        const hit = new Set(searchWords(s).flatMap(wordForms).filter((w) => want.has(w))).size;
        const score = hit / Math.sqrt(Math.max(12, words.length));
        if (score > top) { top = score; best = { text: words.length > 34 ? `${words.slice(0, 32).join(' ')}…` : s, src: p.src }; }
      }
    }
    return best;
  }

  // -> [{ title, terms, lead, src, exam }]; others = texts of the same course;
  // options = MH.examOptions()
  function outline(source, others = [], options = {}) {
    const parts = segments(pieces(source), { min: 900, target: 2000, max: 3200 }); // about 4 minutes each
    const canon = counter(parts.map((x) => x.text)), far = others.slice(0, 30).map(wordsOf);
    const exam = source.rec ? moments(source.rec, options) : [];
    return parts.map((part, i) => {
      const keys = terms([part.text], { canon, limit: 8, sets: [...parts.filter((_, k) => k !== i).map((x) => wordsOf(x.text)), ...far] });
      return { title: keys.slice(0, 3).map((k) => k.name).join(', '), terms: keys.slice(3).map((k) => k.name), lead: lead(part.pieces, keys), src: part.src, exam: exam.filter((x) => inside(x, part, i === 0, parts[i + 1])) };
    });
  }

  // What was said about the exam, word for word: the phrase rules quote the
  // lecturer, a model would make something up. "It is important" and "it will
  // be in the exam" in one breath are one quote.
  function moments(rec, options = {}) {
    const cues = MH.parseTranscript(rec.text), out = [];
    for (const x of MH.findHighlights(cues, options || {})) {
      if (x.category === 'task') continue;
      const start = x.contextStart ?? x.start, last = out.at(-1);
      // A question or a "maybe" does not become certain because of what was
      // said for certain next to it.
      const alike = x.category !== last?.category || (x.certainty === 'definite') === (last.certainty === 'definite');
      if (last && !x.untimed && start < last.src.end && (x.category === 'skip') === (last.category === 'skip') && alike) {
        last.src.end = Math.max(last.src.end, x.end);
        if (x.category !== last.category ? x.category === 'exam' : MH.CERTAINTY.indexOf(x.certainty) < MH.CERTAINTY.indexOf(last.certainty)) last.certainty = x.certainty;
        if (x.category === 'exam') last.category = 'exam';
        last.phrases.push(...x.phrases);
        last.text = cues.filter((c) => c.start >= last.src.start && c.end <= last.src.end).map((c) => c.text).join(' ');
      } else out.push({ category: x.category, certainty: x.certainty, text: x.text, phrases: [...x.phrases], src: { kind: 'rec', id: rec.id, start, end: x.end, ...(x.untimed ? { untimed: true } : {}) } });
    }
    for (const x of out) { x.text = whole(x.text, x.phrases); delete x.phrases; }
    return out;
  }
  // Subtitles start and end in the middle of a sentence. The half sentences at
  // the ends go, unless the hint itself is there.
  function whole(text, phrases) {
    const low = text.toLowerCase(), at = phrases.map((p) => low.indexOf(p)).filter((i) => i >= 0);
    if (!at.length) return text;
    const first = Math.min(...at), end = Math.max(...phrases.map((p) => low.lastIndexOf(p) + p.length));
    const from = text.slice(0, first).match(/^[^.?!]{0,60}[.?!]\s+/)?.[0].length || 0;
    const to = Math.max(...['.', '?', '!'].map((c) => text.lastIndexOf(c))) + 1;
    return text.slice(from, to >= end && text.length - to < 80 ? to : text.length);
  }
  const inside = (x, part, first, next) => (x.src.untimed ? part.pieces.some((p) => p.text.includes(x.text.slice(0, 60)) || x.text.includes(p.text.slice(0, 60))) : (first || x.src.start >= part.src.start) && (!next || x.src.start < next.src.start));

  MH.outline = { pieces, segments, terms, outline, moments, inside, cosine, counter, bag, isFiller };
})(self.MH = self.MH || {});
