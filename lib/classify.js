// The exam model: a small linear classifier over words, word pairs and pieces
// of words. It gives every sentence of a transcript a probability for "exam",
// "key", "task", "skip" or nothing. The weights are in exam-model.js, made by
// scripts/train-exam-model.mjs, which uses the very same feature code.
(function (MH) {
  'use strict';
  const CLASSES = ['none', 'exam', 'key', 'task', 'skip'], K = CLASSES.length;
  const NEAR = 5;                       // words of the sentences around it that count
  const LONG = 22, CHUNK = 14;          // a longer cue (an imported paragraph) is read in parts

  // ----- Text to words -----
  const FINAL = { 'ם': 'מ', 'ן': 'נ', 'ץ': 'צ', 'ף': 'פ', 'ך': 'כ' };
  const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'"’׳`“”״]*/gu;
  const clean = (w) => (/^\d/.test(w) ? '0' : w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/[םןץףך]/g, (c) => FINAL[c]));
  function wordsOf(text) {
    const out = [];
    for (const m of text.matchAll(WORD)) { const w = clean(m[0]); if (w) out.push({ w, from: m.index, to: m.index + m[0].length }); }
    return out;
  }

  // Cues to units of about one sentence. -> [{ cue, words, prev, next }]
  function units(cues) {
    const out = [];
    cues.forEach((c, cue) => {
      const words = wordsOf(c.text);
      if (!words.length) return;
      if (words.length <= LONG) { out.push({ cue, words }); return; }
      let from = 0;
      while (from < words.length) {
        let to = Math.min(words.length, from + CHUNK);
        // Better to stop where a sentence ends, and not to leave a scrap.
        for (let i = from + 4; i < Math.min(words.length, from + LONG); i++) if (/[.?!]/.test(c.text.slice(words[i - 1].to, words[i].from))) { to = i; break; }
        if (words.length - to < 5 && words.length - from <= LONG) to = words.length;
        out.push({ cue, words: words.slice(from, to) });
        from = to;
      }
    });
    const joined = (a, b) => a && b && (cues[a.cue].untimed || cues[b.cue].start - cues[a.cue].end < 8);
    out.forEach((u, i) => {
      u.prev = joined(out[i - 1], u) ? out[i - 1].words.slice(-NEAR) : [];
      u.next = joined(u, out[i + 1]) ? out[i + 1].words.slice(0, NEAR) : [];
    });
    return out;
  }

  // Words that mean about the same, so that what was learned from "I always ask"
  // also holds for "we like to test". Written with ordinary (not final) letters
  // by `clean`; prefixes such as ו, ה, ב, ל, ש are taken off when needed.
  const FAMILIES = {
    exam: 'מבחן מבחנים בחינה בחינות בוחן בחנים מועד מועדים שאלון שאלונים טופס מחברת נבחנים נבחן תיבחנו להיבחן בוחנת שחזורים exam exams final finals midterm quiz test paper',
    question: 'שאלה שאלות שאלת סעיף סעיפים אמריקאיות אמריקאית אמריקאי פתוחה question questions problem essay',
    ask: 'אשאל לשאול שואל שואלת נשאל ישאלו תישאלו שאלתי שאלנו אבקש מבקש מבקשת ביקשתי נבקש לבקש אבחן תתבקשו יבקשו ask asked asking',
    points: 'נקודות נקודה ניקוד ציון ציונים ציונכם אחוז אחוזים שווה שווים points marks grade score percent worth credit',
    lose: 'להפסיד מפסיד מפסידים תפסידו מאבד מאבדים יאבד לאבד יורדות יורד מוריד מורידה מורידים נכשל נכשלים נכשלו ייכשל להיכשל נופלים נופל נפלו נפל יתקשה יסבול יתחרט lose loses lost fail fails failed',
    wrong: 'טעות טעויות טועים טועה טעו מתבלבלים מתבלבל להתבלבל תתבלבלו לבלבל מבלבל מבלבלים תבלבלו שגיאה מלכודת מפספסים לפספס mistake mistakes confuse mix wrong trap',
    material: 'חומר חומרים סילבוס מצגת מצגות שקף שקפים פרק פרקים תרגולים הרצאות material syllabus slide slides chapter chapters notes',
    remember: 'לזכור תזכרו זכרו תשכחו לשכוח שוכחים שוכח לשנן תשננו שננו שינון זיכרון תפנימו להפנים תטמיעו בעלפה remember memorize forget',
    know: 'לדעת תדעו יודע יודעים יודעת להכיר תכירו מכיר מכירים לשלוט שליטה שולט know',
    grasp: 'להבין תבינו מבין מבינים הבנה הבנתם מובן ברור understand clear get',
    weighty: 'חשוב חשובה חשובים קריטי קריטית מהותי מהותית בסיס בסיסי יסוד מפתח עיקר עיקרי מרכזי מרכזית לב עיקרון עקרון כלל כלל important crucial critical key main essential basis',
    must: 'חייבים חייב חייבת צריכים צריך צריכה חובה תצטרכו מוכרחים נדרש נדרשים must need have should',
    not: 'לא אל אין בלי לעולם אסור never not no dont wont isnt without',
    spare: 'לדלג תדלגו נדלג מדלג מדלגת רשות העשרה בונוס להתעלם תתעלמו סקרנים מתעניינים כללי מחוץ מעבר optional extra skip ignore beyond bonus',
    hand: 'להגיש תגישו מגישים מגיש הגשה הגשות הגשת יוגש להעלות תעלו לשלוח תשלחו שלחו תמסרו להארכה הארכה הארכות דחייה איחור submit submitted due deadline upload hand extension',
    chore: 'מטלה מטלות תרגיל תרגילים עבודה עבודות דוח דוחות פרויקט רפרט סמינריון שיעורי טיוטה homework assignment assignments report project draft exercise',
    when: 'ראשון שני שלישי רביעי חמישי שישי מחר מחרתיים חצות שבוע שבועיים חודש לחודש ינואר פברואר מרץ אפריל מאי יוני יולי אוגוסט ספטמבר אוקטובר נובמבר דצמבר monday tuesday wednesday thursday friday sunday tomorrow midnight week',
    you: 'אתם אתן לכם לכן שלכם שלכן אתכם אתכן אצלכם מכם בכם עליכם אליכם you your yours',
    me: 'אני אצלי ממני לי שלי אותי עליי אליי i me my',
    often: 'תמיד שנה שנים סמסטר סמסטרים קבוע חוזר חוזרת שוב כל always every usually again year',
    write: 'תכתבו תרשמו רשמו כתבו תסמנו תמרקרו תקיפו תדגישו מסגרת בצד write underline circle highlight mark',
    give: 'נותן נותנת אתן אשים שם אביא תקבלו מקבלים תקבל יקבל קיבלתם יינתן give given gives get',
    ready: 'תתכוננו להתכונן תתרגלו לתרגל תרגול תחזרו לחזור חזרה הכנה ללמוד תלמדו מוכנים prepare practice study review ready',
    heed: 'שימו תשימו לב תקשיבו הקשיבו תיזהרו זהירות להיזהר תוודאו ודאו תבדקו בדקו attention careful sure listen',
    number: 'אחת שתיים שתי שלוש ארבע חמש שש שבע שמונה תשע עשר עשרה עשרים שלושים ארבעים חמישים שישים שבעים שמונים תשעים מאה one two three four five six ten twenty half',
    solve: 'לפתור להסביר לחשב להוכיח לנתח להשוות לצייר לשרטט לזהות להגדיר לנמק להשלים לכתוב solve explain compute prove compare draw derive define',
  };
  const family = new Map();
  Object.values(FAMILIES).forEach((list, i) => { for (const w of list.split(' ')) if (!family.has(clean(w))) family.set(clean(w), 1000 + i); });
  // "In terms of" is not an exam, and neither is a test tube.
  for (const w of ['מבחינה', 'מבחינת', 'מהבחינה', 'מבחנה', 'מבחנות']) family.set(clean(w), 0);
  function familyOf(w) {
    for (let i = 0; i < 3 && w.length - i > 1; i++) {
      const f = family.get(w.slice(i));
      if (f != null) return f;
      if (!/[והבלכמש]/.test(w[i])) break;
    }
    if (/^ת[א-ת]{3,}ו$/.test(w)) return 1101; // "you will ..."
    if (/^ל[א-ת]{3,}$/.test(w)) return 1102;  // "to ...", mostly
    return 0;
  }

  // ----- Words to features (hashed to a row of the weight table) -----
  const mix = (h, x) => { h = Math.imul(h ^ x, 0x5bd1e995); return h ^ (h >>> 15); };
  const memo = new Map();               // a lecture says the same words again and again
  function lexeme(w) {
    let x = memo.get(w);
    if (x) return x;
    let h = 17;
    for (let i = 0; i < w.length; i++) h = mix(h, w.charCodeAt(i));
    const parts = [], s = `<${w}>`;
    if (w.length > 2) {
      for (let i = 0; i + 3 <= s.length; i++) {
        let g = 91;
        for (let n = 1; n <= 5 && i + n <= s.length; n++) { g = mix(g, s.charCodeAt(i + n - 1)); if (n >= 3 && n < s.length) parts.push(mix(g, n)); }
      }
    }
    if (memo.size > 60000) memo.clear();
    memo.set(w, x = { h, parts, f: familyOf(w) });
    return x;
  }
  // emit(hash, i, j): a feature that comes from the words i..j of the unit
  // (i = -1: from the sentences around it).
  function features(u, emit) {
    const a = u.prev.length, all = [...u.prev, ...u.words, ...u.next].map((x) => lexeme(x.w)), b = a + u.words.length;
    const inside = (i) => i >= a && i < b;
    const at = (i) => Math.min(b - 1, Math.max(a, i)) - a;
    for (let i = 0; i < all.length; i++) {
      const x = all[i];
      if (inside(i)) { emit(mix(x.h, 1), i - a, i - a); for (const p of x.parts) emit(p, i - a, i - a); }
      else emit(mix(x.h, 2), -1, -1);
      // Pairs and triples may cross the cut between two cues.
      const y = all[i + 1], z = all[i + 2];
      if (y && (inside(i) || inside(i + 1))) emit(mix(mix(x.h, 3), y.h), at(i), at(i + 1));
      if (z && (inside(i) || inside(i + 2))) { emit(mix(mix(x.h, 4), z.h), at(i), at(i + 2)); emit(mix(mix(mix(x.h, 5), y.h), z.h), at(i), at(i + 2)); }
    }
    // The same with families instead of words, skipping the words between them.
    const known = [];
    for (let i = a; i < b; i++) if (all[i].f) known.push(i);
    known.forEach((i, n) => {
      const f = all[i].f, j = known[n + 1], k = known[n + 2];
      emit(mix(f, 6), i - a, i - a);
      if (j == null || j - i > 6) return;
      emit(mix(mix(f, 7), all[j].f), i - a, j - a);
      if (k == null || k - i > 9) return;
      emit(mix(mix(f, 8), all[k].f), i - a, k - a);
      emit(mix(mix(mix(f, 9), all[j].f), all[k].f), i - a, k - a);
    });
  }

  // ----- The model -----
  let ready = null;
  function unpack() {
    if (!MH.examModel || ready?.from === MH.examModel) return ready;
    const { size, scale, bias, data, at } = MH.examModel, raw = atob(data), w = new Int8Array(raw.length);
    for (let i = 0; i < raw.length; i++) w[i] = raw.charCodeAt(i);
    return ready = { from: MH.examModel, mask: size - 1, w, scale, bias, at };
  }
  const softmax = (z) => { const top = Math.max(...z); let sum = 0; for (let k = 0; k < K; k++) sum += z[k] = Math.exp(z[k] - top); for (let k = 0; k < K; k++) z[k] /= sum; return z; };

  // Probabilities of one unit, in the order of CLASSES.
  function probabilities(u, m, extra) {
    const z = new Float64Array(K);
    let n = 0;
    features(u, (h) => { n++; const i = (h & m.mask) * K; for (let k = 0; k < K; k++) z[k] += m.w[i + k] * m.scale[k]; const d = extra?.get(h); if (d) for (let k = 0; k < K; k++) z[k] += d[k]; });
    const norm = 1 / Math.sqrt(n || 1);
    for (let k = 0; k < K; k++) z[k] = z[k] * norm + m.bias[k];
    return softmax(z);
  }

  // The words that spoke most for class k, as they appear in the text.
  function reason(u, m, k, text, extra) {
    const gain = new Float64Array(u.words.length);
    features(u, (h, i, j) => {
      if (i < 0) return;
      const r = (h & m.mask) * K, d = extra?.get(h);
      const v = (m.w[r + k] * m.scale[k] - m.w[r] * m.scale[0] + (d ? d[k] - d[0] : 0)) / (j - i + 1);
      for (let x = i; x <= j; x++) gain[x] += v;
    });
    let best = [0, 0], top = -Infinity;
    const mean = gain.reduce((a, b) => a + b, 0) / gain.length;
    for (let i = 0; i < gain.length; i++) for (let j = i, sum = 0; j < Math.min(gain.length, i + 5); j++) { sum += gain[j] - Math.max(0, mean) / 2; if (sum > top) { top = sum; best = [i, j]; } }
    return text.slice(u.words[best[0]].from, u.words[best[1]].to);
  }

  // ----- Learning from the user -----
  // Not a new model: a short list of corrected sentences, from which a few
  // extra weights are worked out each time. So "undo" is exact, and a bad
  // correction cannot spoil the model for good.
  // learned: { examples: [{ text: one sentence per line, label }] }
  const taught = new WeakMap();
  function lessons(learned, m) {
    const examples = learned?.examples || [];
    if (!examples.length) return null;
    if (taught.has(learned)) return taught.get(learned);
    const extra = new Map();
    const list = examples.flatMap((x) => x.text.split('\n').map((text) => {
      const u = { words: wordsOf(text), prev: [], next: [] }, hashes = [];
      features(u, (h) => hashes.push(h));
      return { u, hashes, k: CLASSES.indexOf(x.label) };
    })).filter((x) => x.hashes.length && x.k >= 0);
    for (let round = 0; round < 12; round++) {
      let calm = true;
      for (const x of list) {
        const p = probabilities(x.u, m, extra);
        if (p[x.k] >= 0.9) continue;
        calm = false;
        const step = 3 / Math.sqrt(x.hashes.length);
        for (const h of x.hashes) {
          let d = extra.get(h);
          if (!d) extra.set(h, d = new Float64Array(K));
          for (let k = 0; k < K; k++) d[k] = Math.max(-2, Math.min(2, d[k] + step * ((k === x.k ? 1 : 0) - p[k])));
        }
      }
      if (calm) break;
    }
    taught.set(learned, extra);
    return extra;
  }

  // -> [{ cue, from, to: its place in the cue's text, p: [none, exam, key, task,
  // skip], why(k) }], or null without a model
  function classify(cues, learned) {
    const m = unpack();
    if (!m) return null;
    const extra = lessons(learned, m);
    return units(cues).map((u) => ({ cue: u.cue, from: u.words[0].from, to: u.words.at(-1).to, p: probabilities(u, m, extra), why: (k) => reason(u, m, k, cues[u.cue].text, extra) }));
  }

  Object.assign(MH, { classify, examFeatures: { units, features, wordsOf, CLASSES } });
})(self.MH = self.MH || {});
