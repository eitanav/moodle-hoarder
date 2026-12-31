// "Important for the exam": finds what the lecturer flagged out loud. Phrase
// rules first; with `smart` also the small model of lib/classify.js, which
// adds what the rules have no words for and throws out what they got wrong.
// All on this computer; nothing is sent anywhere.
(function (MH) {
  'use strict';

  // JavaScript's \b does not know Hebrew letters, so words are bounded by hand.
  const L = '(?<![א-תa-z])', R = '(?![א-תa-z])';
  const he = (s) => new RegExp(L + '(?:' + s + ')' + R, 'gi');
  const W = "[^\\s,.;:?!]+"; // a word; phrases do not run over punctuation
  const IN = '(?:ב|ל)(?:מבחן|בחינה|בוחן)';
  // Without the prefix מ for בחינה: "מבחינה" is "in terms of".
  const EXAM = '(?:ה|ב|ל|מה|שב|של ה)?(?:מבחן|מבחנים)|(?:ה|ב|ל|שב|של ה)?(?:בחינה|בחינות)|(?:ה|ב|ל)בוחן|מועד [אב]\'?';
  const WILL_BE = 'יהיה|תהיה|יהיו|יופיע|תופיע|יופיעו|ייכלל|תיכלל|ייכללו|נכלל|נכללת|יבוא|יבואו|ייכנס|תיכנס|ייכנסו|נכנס|נכנסת|נכנסים|נמצא|נמצאת|מופיע|מופיעה|מופיעים';

  // Order matters: "won't be on the exam" has to win over "on the exam". The
  // words between the negation and the exam are listed one by one, because
  // "don't forget, it's on the exam" says the opposite.
  const RULES = [
    { cat: 'skip', w: 7, re: he(`ש?(?:לא|אין)(?: (?:${WILL_BE}|צריך|צריכים|חייבים|רלוונטי|רלוונטית|חשוב|חלק|חומר|בחומר|מהחומר|שאלות|שאלה|זה|את|על|הזה|הזאת|הזו|כאלה|כאלו|כזאת|כזו|לכם|אתכם|אשאל|נשאל|ישאלו|שואל|שואלת|בכלל))*(?: ה[א-ת]+){0,2} ${IN}`) },
    { cat: 'skip', w: 7, re: he(`לא (?:צריך|צריכים|חייב|חייבים|תצטרכו|נדרש|נדרשים)(?: ${W}){0,2} (?:לדעת|לזכור|ללמוד|לשנן|בעל פה)|לא (?:אשאל|נשאל|שואל|שואלת|ישאלו)(?: אתכם)? (?:על|את) (?:זה|ה[א-ת]+)`) },
    { cat: 'skip', w: 7, re: he(`לא (?:אבקש|נבקש|אכניס|נכניס|אשים|נשים)(?: ${W}){0,3} ${IN}|not (?:(?:in|part of) )?(?:the |your )?exam material`) },
    { cat: 'skip', w: 7, re: he(`(?:לא (?:תראו|תמצאו|תפגשו)|אין סיכוי|אל (?:תלמדו|תשננו|תתכוננו|תתאמנו))(?: (?!אבל|כי)${W}){0,4} ${IN}|(?:הורדתי|הורדנו|הוצאתי|הוצאנו|ירד|ירדה|ירדו|יורד|יורדת|הוסר)(?: ${W}){0,4} מה(?:מבחן|בחינה|חומר)`) },
    { cat: 'skip', w: 7, re: he('(?:won\'?t|will not|do not|don\'?t) (?:see|find|meet|study|learn|memorize|need)(?: [a-z\']+){0,3} (?:on|in|for) (?:the |your |this )?(?:exam|test|quiz|midterm|final)|no way(?: [a-z\']+){0,5} (?:on|in) (?:the |your |this )?(?:exam|test|quiz|midterm|final)') },
    { cat: 'skip', w: 7, re: he('(?:won\'?t|will not|is not|isn\'?t|are not|aren\'?t|not going to|not)(?: (?:be|appear|going|to|really|actually|included|covered|part|of|ask|asked|about|this|that|it|you|a|question)){0,5} (?:on|in|for) (?:the |your |this )?(?:exam|test|quiz|midterm|final)') },
    { cat: 'skip', w: 7, re: he('(?:מחוץ ל|לא ב)חומר(?: (?:למבחן|לבחינה|של המבחן))?') },
    // "In the exam this will not be", "the exam does not cover it"
    { cat: 'skip', w: 7, re: he(`ב(?:מבחן|בחינה|בוחן)(?: (?!אבל|כי|אם|לא|אין)${W}){0,2} (?:לא (?:${WILL_BE}|יהיו|תצטרכו|תתבקשו|תידרשו|נשאל|אשאל|תישאלו|ישאלו|צריך|צריכים|חייבים)(?! (?:קל|קלה|קשה|פשוט|אותו|ככה|כזה))|אין (?:שאלה|שאלות|הוכחה|הוכחות))|(?:ה?מבחן|ה?בחינה)(?: ה[א-ת]+)? לא (?:יכלול|תכלול|כולל|כוללת|מכסה|יכסה|תכסה)`) },
    { cat: 'skip', w: 7, re: he('(?:on|in) (?:the |your |this )?(?:exam|test|quiz|midterm|final),? (?:you|we|i|it|this|that|there) (?:(?:will|do|does|are|is) (?:not|never)|won\'?t|don\'?t|doesn\'?t|aren\'?t|isn\'?t|never)|(?:exam|test|quiz|midterm|final) (?:will not|won\'?t|does not|doesn\'?t|is not going to|isn\'?t going to) (?:include|cover|contain|have|ask)|(?:excluded|left out|removed|dropped) (?:from|of) (?:the |your |this )?(?:exam|test|quiz|midterm|final)|(?:will be|are|is) no (?!doubt|way|need|question (?:that|this|it))(?:[a-z\']+ ){1,6}(?:on|in) (?:the |your |this )?(?:exam|test|quiz|midterm|final)') },
    { cat: 'skip', w: 7, re: he('you (?:don\'?t|do not) (?:need|have) (?:(?:to (?:know|remember|memorize))|(?:this|that|it) for the exam)') },

    { cat: 'exam', w: 6, re: he(`(?:${WILL_BE})(?: ${W}){0,3} ב(?:מבחן|בחינה|בוחן|מועד)`) },
    { cat: 'exam', w: 6, re: he(`ב(?:מבחן|בחינה)(?: ${W}){0,3} (?:יהיה|תהיה|יהיו|תצטרכו|תתבקשו|תקבלו|אבקש|נבקש|אני מצפה|צריך|צריכים|אשאל|נשאל)`) },
    { cat: 'exam', w: 6, re: he(`ש?(?:זה|הוא|היא|הם)(?: (?:כן|גם|בטוח|בוודאות|תמיד))? ב(?:מבחן|בחינה)|ש?(?:זה|זאת|זו)(?: (?:כן|גם|הכול))? ל(?:מבחן|בחינה|בוחן)`) },
    { cat: 'exam', w: 6, re: he(`ל(?:הופיע|היות|היכלל|היכנס|בוא)(?: ${W}){0,2} (?:ב|ל)(?:מבחן|בחינה|בוחן)|(?:${WILL_BE})(?: (?:זה|גם|כן))? ל(?:מבחן|בחינה|בוחן)|(?:ה?מבחן|ה?בחינה) (?:יכלול|תכלול|כולל|כוללת|מכסה)|יש ב(?:מבחן|בחינה)|ש?(?:חוזרת?|חוזרים|מופיעה?|מופיעים) (?:${W} )?ב(?:מבחנים|בחינות)|של ה(?:מבחן|בחינה) (?:תהיה|יהיו|תקבלו|תצטרכו|תתבקשו)`) },
    { cat: 'exam', w: 6, re: he('(?:exam|midterm|final|quiz) (?:will |is going to |also )?(?:include|includes|cover|covers|contain|contains|have|be about)|(?:is|are|be|part of) (?:the |your )?exam material|put (?:this |that |it )?(?:on|in) (?:an?|the|your) (?:exam|test|midterm|final)') },
    { cat: 'exam', w: 6, re: he('ה?חומר (?:ל|של ה|ב)(?:מבחן|בחינה|בוחן)|(?:נכלל|נכללת|נכללים|נכנס|נכנסת|נכנסים|חלק) (?:ב|מה)חומר(?: (?:ל|של ה)(?:מבחן|בחינה|בוחן))?') },
    { cat: 'exam', w: 6, re: he(`(?:שאלה|שאלות)(?: ${W}){0,3} (?:ב|ל|מה)(?:מבחן|בחינה)|(?:שאלת|שאלות) (?:מבחן|בחינה)`) },
    { cat: 'exam', w: 6, re: he(`(?:אשאל|נשאל|אני שואלת?|ישאלו|אפשר לשאול|יכולה? לשאול|אוהבת? לשאול)(?: ${W}){0,4} (?:במבחן|בבחינה|בבוחן)`) },
    { cat: 'exam', w: 6, re: he('(?:אשאל|נשאל|ישאלו|אוהבת? לשאול)(?: אתכם)? (?:על זה|כזה דבר|שאלה כזאת|שאלה כזו|שאלות כאלה)|בטוח (?:אשאל|נשאל)|תישאלו|תצפו ל(?:שאלה|שאלות|זה)') },
    { cat: 'exam', w: 5, re: he(`(?:סיכום|דף נוסחאות|נוסחאון|הכנה|טיפ|תתכוננו|להתכונן|ללמוד)(?: ${W}){0,2} ל(?:מבחן|בחינה|בוחן)`) },
    { cat: 'exam', w: 5, re: he('(?:on|in|for) (?:the |your |this )?(?:exam|midterm|quiz|finals|final exam)|on (?:the|your|this) (?:test|final)|exam question|(?:might|i\'ll|i will|could) ask (?:you )?(?:about )?(?:this|that|it)|expect a question') },
    { cat: 'exam', w: 3, re: he(EXAM) },

    { cat: 'key', w: 4, re: he('(?<!לא )(?:(?:מאוד |הכי |ממש |סופר )חשוב|חשוב (?:מאוד|לזכור|לדעת|להבין|לשים לב|להדגיש|שתזכרו|שתדעו|שתבינו)|(?:נקודה|הערה|דבר) (?:מאוד )?חשוב(?:ה)?)') },
    { cat: 'key', w: 4, re: he('(?:חייבים|צריכים|צריך|חובה) (?:לזכור|לדעת|לשנן|להכיר)|בעל[ -]פה|לשנן') },
    { cat: 'key', w: 3, re: he('שימו לב|תשימו לב|תזכרו(?: את זה| טוב)?|זכרו|תרשמו(?: את זה)?|תכתבו את זה|תסמנו|תדגישו|אני (?:רוצה )?להדגיש|אני מדגיש(?:ה)?|אני חוזר(?:ת)? (?:על זה|שוב)') },
    { cat: 'key', w: 3, re: he('טעות (?:נפוצה|קלאסית)|כולם (?:טועים|נופלים)|הרבה סטודנטים (?:טועים|נופלים)|אל תתבלבלו|נקודות יורדות|מורידים נקודות') },
    { cat: 'key', w: 4, re: he('(?:very|really|super|most) important|important to (?:remember|know|note)|make sure you (?:know|understand|remember)|(?:must|need to) (?:know|remember|memorize)|by heart|common mistake|pay attention|key point|remember this|write this down') },

    { cat: 'task', w: 4, re: he('(?:מועד|תאריך) (?:ה)?הגשה|להגיש (?:עד|את)|תגישו|ההגשה (?:עד|היא|ב)|עד ל?(?:יום|תאריך) \\S+(?: \\S+){0,3} (?:להגיש|הגשה)') },
    { cat: 'task', w: 3, re: he('(?:ה)?(?:מטלה|מטלות|עבודת בית|עבודת הבית|שיעורי בית|שיעורי הבית|תרגיל בית|תרגיל להגשה|פרויקט גמר|ממ"ן)') },
    { cat: 'task', w: 4, re: he('(?:due (?:on|by|date)|submit (?:it|the|your|by)|homework|assignment|deadline)') },
  ];

  const FIGURE = /^ (?:המציאות|הזמן|התוצאה|הטעם|הבד)(?![א-ת])/; // "it stood the test of time"
  const CATEGORIES = ['exam', 'key', 'task', 'skip'];
  const PRIORITY = { skip: 0, exam: 1, key: 2, task: 3 };

  // Niqqud and the Hebrew quote marks would break the phrases; keep the string
  // length the same so match positions still map to cues.
  const normalise = (s) => s.toLowerCase().replace(/[’׳`]/g, "'").replace(/[“”״]/g, '"').replace(/[\u05be\u2013\u2014]/g, '-');

  // smart: use the model as well. learned: what the user corrected, see
  // study/exam.js: { examples: [{ text, label }] }.
  // -> [{ category: what was said, certainty: how sure it was (see below), ... }]
  function findHighlights(cues, { gap = 25, context = 1, smart = false, learned = null } = {}) {
    if (!cues || !cues.length) return [];
    cues = inPieces(cues);
    const said = reader(cues);
    let hits = ruleHits(said);
    if (smart && MH.classify) hits = withModel(hits, said, learned);
    for (const h of hits) judge(h, said, gap >= 0);
    hits.sort((a, b) => a.first - b.first || PRIORITY[a.cat] - PRIORITY[b.cat]);

    // A lecturer says it three times in a row; that is one highlight. Two
    // subjects that are both on the exam are two, and more than a minute and a
    // half is a list of hints.
    const groups = [];
    for (const h of hits) {
      const strong = !weak(h.cat, h.w, h.w);
      let g = groups.findLast((x) => x.cat === h.cat);
      const pause = g && (cues[h.first].untimed ? (h.first - g.last <= 2 ? 0 : Infinity) : cues[h.first].start - spoken(cues[g.last]));
      const other = strong && h.by === 'rule' && (h.cat === 'exam' || h.cat === 'skip') && pause > 5;
      const apart = g && strong && [...g.sure, h].some(open) && [...g.sure, h].some((x) => x.certainty === 'definite') && differ(h, g);
      const near = g && !apart && ((pause <= gap && !other) || (gap > 0 && pause <= 60 && strong && again(h, g))) && (cues[h.first].untimed || cues[h.last].end - cues[g.first].start <= 90);
      if (near) {
        g.last = Math.max(g.last, h.last); g.score += h.w; g.top = Math.max(g.top, h.w); g.phrases.add(h.phrase);
        if (h.by === 'rule' && strong) g.by = 'rule';
      } else {
        groups.push(g = { cat: h.cat, first: h.first, last: h.last, from: h.first, score: h.w, top: h.w, by: strong ? h.by : 'model', phrases: new Set([h.phrase]), said: new Set(), sure: [], hints: [], apart });
      }
      (strong ? g.sure : g.hints).push(h);
      if (strong) g.said.add(quote(cues.slice(h.first, h.last + 1).map((c) => c.text).join(' '), [h.phrase], { most: 240, around: 60 }));
    }

    const good = groups.filter((g) => !weak(g.cat, g.top, g.score));
    return (gap > 0 ? inOneBreath(good, cues) : good)
      .map((g) => {
        // The quote reaches to the answer, if that is what decided.
        const from = [...g.sure, ...g.hints], voice = (g.sure.length ? g.sure : g.hints), end = Math.max(g.last, ...from.map((h) => h.until ?? 0));
        const a = Math.max(0, g.from - (g.apart ? 0 : context)), b = Math.min(cues.length - 1, Math.max(g.last + context, end));
        const certainty = CERTAINTY.find((c) => voice.some((h) => h.certainty === c));
        return {
          category: g.cat,
          certainty,
          start: cues[g.first].start,
          contextStart: cues[a].start,
          end: cues[b].end,
          score: g.score,
          by: g.by,
          phrases: [...g.phrases],
          said: [...g.said], // the subtitles it was in, without what is around them
          sentences: [...new Set(voice.map((h) => h.spoken).filter(Boolean))], // as spoken, from beginning to end
          text: quote(cues.slice(a, b + 1).map((c) => c.text).join(' '), g.phrases),
          untimed: !!cues[g.first].untimed,
          ...(voice.every((h) => h.guest) && { guest: true }), // not the voice that gives the lecture
        };
      });
  }

  // "This is important, it will be on the exam" is one hint, not two. The exam
  // is what it is remembered by.
  function inOneBreath(groups, cues) {
    const exams = groups.filter((g) => g.cat === 'exam');
    return groups.filter((g) => {
      if (g.cat !== 'key') return true;
      const e = exams.find((x) => (g.first <= x.last + 1 && x.first <= g.last + 1) && (cues[g.first].untimed || (cues[Math.max(g.first, x.first)].start - cues[Math.min(g.last, x.last)].end <= 6 && cues[Math.max(g.last, x.last)].end - cues[Math.min(g.first, x.first)].start <= 90)));
      if (!e) return true;
      e.from = Math.min(e.from, g.first); e.last = Math.max(e.last, g.last); e.score += g.score;
      for (const x of g.phrases) e.phrases.add(x);
      for (const x of g.said) e.said.add(x);
      return false;
    });
  }

  // Said again within a minute: with words of the first time, or with nothing
  // of its own ("so, as I said, this is on the exam").
  const EMPTY = new Set('זה זאת זו הזה הזאת הזו אלה אני אתם אנחנו הוא היא הם יש אין לא כן גם רק עוד אז אבל כי אם של על את עם מה מי כל כמו שאמרתי אמרתי אומר אומרת חוזר חוזרת שוב שזה טוב אוקיי בסדר נכון תזכרו זכרו חשוב מאוד ממש שימו לב תדעו לדעת לזכור צריך צריכים חייבים יהיה תהיה יהיו יופיע תופיע נמצא נכלל בטוח שאלה שאלות תשובה האם הייתה מבחן בחינה במבחן למבחן בבחינה לבחינה המבחן הבחינה this that is it will be on the in for exam test final midterm a an and so as i said again you we to of yes no not very important remember know question'.split(' '));
  const own = (h) => new Set(h.sentence.replace(/[^\p{L}\p{N}\s'"-]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 && !EMPTY.has(w)).map((w) => (w.length > 4 ? w.replace(/^[והבלכמש]/, '') : w)).filter((w) => !EMPTY.has(w)));
  // "Is chapter 5 on the exam?" "We will see, but chapter 3 will be."
  const open = (h) => h.certainty === 'question' || !!h.asked && h.certainty === 'reserved';
  const digits = (h) => new Set(h.sentence.match(/\d+/g));
  function differ(h, g) {
    const now = digits(h);
    if (now.size && g.sure.some((x) => digits(x).size)) return !g.sure.some((x) => [...digits(x)].some((n) => now.has(n)));
    return own(h).size > 0 && g.sure.some((x) => own(x).size) && !again(h, g);
  }
  function again(h, g) {
    const now = own(h);
    if (!now.size) return true;
    return !g.sure.length || g.sure.some((x) => { const old = own(x); return [...now].some((w) => old.has(w)); });
  }

  // An imported file can have paragraphs of a minute each. Then only the
  // sentences around what was found are shown.
  function quote(text, phrases, { most = 420, around = 150 } = {}) {
    if (text.length <= most) return text;
    const low = normalise(text), at = [...phrases].map((p) => [low.indexOf(normalise(p)), p.length]).filter(([i]) => i >= 0);
    if (!at.length) return text.slice(0, most);
    const first = Math.min(...at.map(([i]) => i)), last = Math.min(first + 900, Math.max(...at.map(([i, n]) => i + n)));
    const before = text.slice(Math.max(0, first - around), first), after = text.slice(last, last + around);
    const start = before.search(/(?<=[.?!]\s)\S/), stop = after.search(/[.?!](?=\s|$)/);
    const from = first <= around ? 0 : start >= 0 ? first - before.length + start : first - before.length + before.indexOf(' ') + 1;
    const to = stop >= 0 ? last + stop + 1 : last + (last + around >= text.length ? after.length : Math.max(0, after.lastIndexOf(' ')));
    return text.slice(from, to);
  }

  // The options for findHighlights as the user has set them.
  const LEARNED = 'mhExamLearned';
  async function examOptions() {
    const [settings, store] = await Promise.all([getSettings(), chrome.storage.local.get(LEARNED)]);
    return { smart: settings.examSmart, learned: store[LEARNED] || null };
  }

  // "Test" by itself is noise, however often it is said: think of a statistics
  // course. It only adds to a phrase that says more.
  const weak = (cat, top, score) => (cat === 'exam' && top < 4) || (cat === 'task' && score < 4);

  // When the words of a cue were over. An imported text file has only the time a
  // line begins, so there a line seems to last until the next one.
  const spoken = (c) => Math.min(c.end, c.start + 2 + c.text.length / 9);

  // An imported file can be one line of an hour. In pieces of a paragraph the
  // work grows with the length of the text and not with its square.
  function inPieces(cues, most = 1000) {
    if (cues.every((c) => c.text.length <= most)) return cues;
    return cues.flatMap((c) => {
      const out = [];
      for (let rest = c.text; rest;) {
        const head = rest.slice(0, most), stop = Math.max(...['. ', '? ', '! '].map((x) => head.lastIndexOf(x))) + 1;
        const at = rest.length <= most ? rest.length : stop > most / 3 ? stop : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : most;
        out.push({ ...c, text: rest.slice(0, at).trim() });
        rest = rest.slice(at).trimStart();
      }
      return out;
    });
  }

  // The cues as one long string, so a phrase cut between two of them is found.
  // A pause or another voice breaks it: phrases are written with plain spaces.
  function reader(cues) {
    let text = '', raw = '';
    const starts = [];
    cues.forEach((c, i) => {
      const next = cues[i + 1];
      starts.push(text.length);
      const cut = next && !c.untimed && (next.start - spoken(c) > 5 || next.speaker !== c.speaker) ? '\n' : ' ';
      text += normalise(c.text) + cut; raw += c.text + cut;
    });
    const cueAt = (pos) => {
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; }
      return lo;
    };
    return { cues, text, raw, starts, cueAt };
  }

  function ruleHits({ text, cueAt }) {
    const taken = [];
    const hits = [];
    for (const rule of RULES) {
      for (const m of text.matchAll(rule.re)) {
        const from = m.index, to = from + m[0].length;
        if (FIGURE.test(text.slice(to, to + 14))) continue;
        if (taken.some((x) => from < x.to && to > x.from && x.cat !== rule.cat && x.w >= rule.w)) continue;
        taken.push({ from, to, cat: rule.cat, w: rule.w });
        hits.push({ cat: rule.cat, w: rule.w, by: 'rule', first: cueAt(from), last: cueAt(to - 1), from, to, phrase: m[0].trim() });
      }
    }
    return hits;
  }

  // The rules know exact phrases and are usually right; the model knows what
  // such sentences sound like. So the model may add, and has to be very sure
  // before it overrules.
  function withModel(hits, { cues, starts }, learned) {
    const guesses = MH.classify(cues, learned);
    if (!guesses) return hits;
    const { add, veto, turn } = MH.examModel.at, EXAM_AT = CATEGORIES.indexOf('exam') + 1, SKIP_AT = CATEGORIES.indexOf('skip') + 1;
    const byCue = new Map();
    for (const g of guesses) { if (!byCue.has(g.cue)) byCue.set(g.cue, []); byCue.get(g.cue).push(g); }
    const kept = [], covered = new Set();
    for (const h of hits) {
      const seen = [];
      for (let i = h.first; i <= h.last; i++) seen.push(...(byCue.get(i) || []));
      // The bare word "exam" or "assignment" counts only if the model hears
      // something in the sentence too.
      const slight = weak(h.cat, h.w, h.w);
      if (seen.length && Math.min(...seen.map((g) => g.p[0])) > (slight ? 0.5 : veto)) continue;
      const says = (k) => Math.max(0, ...seen.map((g) => g.p[k])) > turn;
      if (h.cat !== 'skip' && says(SKIP_AT)) { h.cat = 'skip'; h.turned = true; } // the model heard it, no rule did
      else if (h.cat === 'key' && says(EXAM_AT)) h.cat = 'exam'; // "who does not know this by heart will fail"
      kept.push(h);
      if (!slight) for (let i = h.first; i <= h.last; i++) covered.add(i);
    }
    for (const g of guesses) {
      if (covered.has(g.cue)) continue;
      let k = 1;
      for (let i = 2; i < g.p.length; i++) if (g.p[i] > g.p[k]) k = i;
      const cat = CATEGORIES[k - 1];
      // 4-7, like the weights of the rules.
      if (g.p[k] < add[cat]) continue;
      const phrase = g.why(k), from = starts[g.cue] + Math.max(g.from, cues[g.cue].text.indexOf(phrase, g.from));
      kept.push({ cat, w: 4 + 3 * g.p[k], by: 'model', first: g.cue, last: g.cue, from, to: from + phrase.length, phrase });
    }
    return kept;
  }

  // ----- How sure -----
  // The category says what a moment is about; `certainty` says how it was said:
  //   definite  "this will be on the exam"
  //   reserved  "maybe", "usually", "no promises", or only a hint
  //   question  somebody asked and nobody gave a clear answer
  //   negative  "this will not be on the exam"
  // Decided by the words of the sentence and of the few after it. Who speaks is
  // used only where the transcript has names; it is never guessed.
  const CERTAINTY = ['definite', 'negative', 'reserved', 'question']; // of several in one highlight, the first one counts

  const EXAM_WORD = `(?:ב|ל|ה|מה|של ה)?(?:מבחן|בחינה|בוחן|מועד [אב]'?)`;
  const EXAM_SAID = /מבחן|בחינה|בוחן|מועד [אב]|exam|test|quiz|midterm|final|חומר/i;
  const has = (list) => new RegExp(L + '(?:' + list + ')' + R, 'i');
  // Counts when it is said in the same breath.
  const HEDGE = has(['אולי', 'כמעט', 'ב?עי?קרון', 'עקרונית', 'באופן עקרוני', 'תלוי(?:ה|ים)?', 'או ש[א-ת]+', 'ב(?:מסלול|קיץ|חורף|סמסטר (?:קיץ|הקיץ|חורף|החורף|אביב|האביב)|שנים (?:קודמות|עברו))', 'almost', 'in (?:principle|theory)', 'depend(?:s|ing)', 'either', 'כנראה', 'ככל הנראה', 'מן הסתם', 'י?ייתכן', 'יתכן', 'ש?(?:יכול|יכולה|יכולים|עשוי|עשויה|עשויים|עלול|עלולה|אמור|אמורה|אמורים) (?:מאוד )?(?:להיות|להופיע|לבוא|להיכלל|להיכנס|לשאול)', 'יש מצב', 'יש סיכוי', 'סיכוי (?:טוב|סביר|גבוה)', 'רוב הסיכויים', 'סביר(?: מאוד)?(?: להניח)?', 'קרוב לוודאי', 'ש?בדרך כלל', 'לרוב', 'לפעמים', 'לעיתים', 'נראה(?: לי)? ש[א-ת]+', 'נראה לי', '(?:אני )?(?:חושב|חושבת|מאמין|מאמינה|מניח|מניחה|מעריך|מעריכה|מנחש|מנחשת) ש[א-ת]+', 'לדעתי', 'פוטנציאלי(?:ת)?', 'אוהבת? לשאול', 'אפשר לשאול', 'תמיד (?:אני )?(?:שואלת?|שואלים|מופיעה?|חוזרת?|נמצאת?)', 'always (?:ask|on|in|appears?|comes? up)', 'ה?(?:קלאסי|קלאסית) ל(?:מבחן|בחינה)', 'הייתי', 'הלוואי', 'מקוו(?:ה|ים)', 'נגיד', 'לא אמרתי', '(?:לא|אף פעם לא) (?:אומר|אומרת|אגיד|מגלה|אגלה)', '(?<!אין )סיכוי',
    '(?:ב|מ)(?:שנה|שנים|סמסטר|מועד) (?:שעבר|שעברה|שעברו|קודמות|הקודמת|הקודמות|עברו)', '(?:היה|הייתה|היו)(?: \\S+){0,3} ב(?:מבחן|מבחנים|בחינה)', 'שאלתי', 'ש?(?:חוזרת?|חוזרים) ב(?:מבחנים|בחינות)', 'שמעתי|שמעתם|שמועה|שמועות|מי אמר|תניחו|נניח', '(?:אמרו|אומרים|כתבו|פרסמו|פרסמה?|הפיצ[הו]|הפיץ|סיפרו|טענו)(?: [^\\s,.;:?!]+){0,2} ש[א-ת]+', '(?:חושבים|חשבו|בטוחים|טוענים|טוען|טוענת|חוששים|מפחדים) ש[א-ת]+', 'ב(?:קורס|קבוצה|מבחן) (?:ה?אחר|ה?אחרת|המקביל|המקבילה|השני|השנייה)',
    'maybe', 'perhaps', 'might', 'may', 'could', 'can', 'would', 'probably', 'possibl[ey]', 'potentially', 'likely', 'chance', 'usually', 'normally', 'often', 'sometimes', 'typically', 'tends? to', '(?:i|we) (?:think|guess|believe|suppose|like to)', 'supposed to', 'i\'?m pretty sure', 'surprised', '(?:i|we)(?: ?\'?ve| have)? heard', 'rumou?rs?', '(?:think|thinks|believe|believes|assume|assumes|assuming|worry|worried|afraid)', 'nobody|no one', '(?:told|tell) (?:me|us)', '(?:they|people|someone|somebody) (?:say|said)', '(?:last|previous|past|earlier) (?:year|years|semester)', '(?:was|were|have been|has been) (?:on|in) the', 'let\'s say', 'hopefully', 'i (?:hope|wish)', 'let\'s hope'].join('|'));
  // Counts in the sentence after as well: nobody says these about anything else.
  const NO_PROMISE = has(['לא (?:מבטיח|מבטיחה|מתחייב|מתחייבת)', 'בלי (?:להבטיח|להתחייב|התחייבות|הבטחות)', '(?:עוד |עדיין )?לא (?:החלטתי|החלטנו|סגרתי|סגרנו|סגור|סופי)', '(?:עוד|עדיין) לא (?:יודע|יודעת|יודעים|ברור|כתבתי|כתבנו|בטוח|בטוחה)', 'לא (?:בטוח|בטוחה|יודע|יודעת|יודעים|ברור)', 'תלוי', 'אל תתפסו אותי', 'נראה (?:מה|איך|כמה|אם)', 'יכול להיות', 'תבדקו (?:מול|עם|ב)[א-ת ]*',
    'no promises?', '(?:not|can\'?t|cannot|won\'?t) promis(?:e|ing)', 'don\'?t (?:hold|quote) me', 'not (?:sure|certain|decided|final)', '(?:don\'?t|do not) know', 'haven\'?t decided', '(?:it )?depends', 'we\'ll see', 'check with'].join('|'));
  const ALONE = has('(?:אני )?(?:מניח|מניחה|חושב|חושבת|מקווה|מנחש|מנחשת)|i (?:think|guess|hope|suppose)|אולי|כנראה|לא נראה לי|נראה לי|סביר להניח|ייתכן|maybe|perhaps|probably|possibly|likely|might'); // a whole sentence of its own, or an answer
  const DOUBT_IT = has('(?:אני )?לא (?:חושב|חושבת|מאמין|מאמינה|נראה לי|צופה|מתכנן|מתכננת)|(?:don\'?t|do not) (?:think|believe|expect|plan)|(?<!no |without |without a )doubt'); // "I do not think it will"
  const UNLESS = has('אלא אם(?: כן)?|unless');
  const NOT_ONLY = has('לא רק|not (?:only|just)');
  const IF = has('(?:גם |רק |אפילו )?(?:אם|במידה ו[א-ת]+)|(?:even |only )?if|in case');
  // "It will be on the exam if we get to it." Not "even if", and not "if you
  // did not understand so far, this will be on the exam".
  const ONLY_IF = has('(?<!גם )(?<!אפילו )(?<!בין )(?:אם|במידה ו[א-ת]+)|בתנאי|בהנחה|כל עוד|(?<!even )if|provided|assuming|as long as|in case');
  const ON_TERMS = /^(?:רק אם|בתנאי|בהנחה|כל עוד|only if|provided|assuming|as long as)(?![א-תa-z])/i;
  const TIME_FOR_IT = has('נספיק|נגיע|נסיים|נעבור|יישאר|ישאר|יהיה (?:לנו |לי )?זמן|we (?:get|have|finish|reach|manage|cover|make)|(?:there\'?s|there is|is|have) (?:\\w+ )?time');
  // "Nobody said it will be on the exam", "do not think it is". Some words with
  // a "not" in them take nothing back: "don't forget", "no doubt".
  const NOT = has('(?:ו|ש)?(?:לא|אל|אין|איננ?[והם]|אינה|אף אחד|אף פעם)|not|never|nobody|none|no|(?:do|does|did|is|are|was|were|wo|would|ca|could|should|has|have)n\'?t|cannot');
  const NOT_BUT = new RegExp(`${L}(?:לא (?:משנה|סתם|לשכוח|רק|אכפת)|אל (?:תשכחו|תגידו|תפספסו|תוותרו|תדלגו|תופתעו|תתפלאו)|אין (?:ספק|ויכוח|שאלה|על מה|מה)|(?:do not|don'?t) (?:forget|miss|skip|say|be surprised|ignore)|no (?:doubt|question|surprise|matter|way around)|not (?:only|just)|(?:can'?t|cannot) (?:avoid|escape|skip))${R}`, 'gi');
  const denied = (text) => NOT.test(text.replace(NOT_BUT, ' '));
  // "X that this will be on the exam" is certain only when X is the lecturer
  // telling it: there is no end to "I read that", "imagine that", "we hoped that".
  const BY_ME = has('ש?(?:אמרתי|אומרת?|אגיד|להגיד|נגיד לכם|אמרנו|סיפרתי|תדעו|דעו|לדעת|יודעים|יודעות|תזכרו|זכרו|לזכור|תשכחו|לשכוח|רק|תבינו|להבין|תרשמו|רשמו|לרשום|תסמנו|תכתבו|לב|מודיעה?|להודיע|מודיעים|מזכירה?|להזכיר|מדגישה?|להדגיש|מבטיחה?|מגלה|מוסיפה?|חוזרת?|בטוחה?|בטוח|ברור|ודאי|בוודאות|ספק|החלטתי|החלטנו|קבענו|סיכמנו|בגלל|כיוון|מכיוון|מאחר|משום|היות|מפני|כך|ככה|עד|כדי|מה|מי|כל|חומר|נושא|משהו)|(?:i|we)(?: ?\'?(?:m|ve|re)| am| are| have| will)?(?: \\w+)? (?:say|said|saying|tell|told|telling|promise|promised|decided|know|mentioned|repeat|announce|announced)|remember|forget|only|just|note|know|sure|certain|clear|fact|reason|given|because|since|so|now|keep in mind|mind|stress|emphasize|remind|guarantee|guaranteed|mean|means|everything|anything|something|all');
  const REPORTED = has('ש(?:זה|זאת|זו|הוא|היא|הם|הן)|that (?:this|it|these|they|we|you|there)|(?<!\\b(?:i|we) (?:\\w+ )?)(?:says?|said|claims?|claimed|insists?|insisted|posted|wrote|hopes?|hoped|bets?|guess|wish|suppose|supposed|imagine|heard|read) (?:this|it|these|they|we|you|there)');
  const secondHand = (text) => { const before = text.slice(0, REPORTED.exec(text)?.index ?? 0).trim().split(/\s+/).slice(-5).join(' '); return before !== '' && !BY_ME.test(before); };

  // Says outright that it is part of the exam. "Study for the exam" does not.
  const OUTRIGHT = new RegExp([`${L}(?:ש|ו)?(?:${WILL_BE})${R}`, `${L}(?:אשאל|נשאל|תישאלו|ישאלו|(?:אני )?שואלת?(?: אתכם)?)${R}`, `תצפו ל`, `${L}ש?(?:ו)?(?:זה|זאת|זו|הוא|היא|הם|הן|הכול|הכל)(?: [א-ת]+)?(?: [א-ת]+)? (?:ב|ל)(?:מבחן|בחינה|בוחן)`, `${L}ב?ה?חומר (?:ל|של ה|ב)(?:מבחן|בחינה|בוחן)`, `(?:מבחן|בחינה) (?:יכלול|תכלול|כולל|כוללת|מכסה)`, 'נכנס[א-ת]* לחומר', `(?:תקבלו|תצטרכו|תתבקשו) (?:\\S+ ){0,3}ב(?:מבחן|בחינה)`, 'של ה(?:מבחן|בחינה) (?:תהיה|יהיו|תקבלו|תצטרכו|תתבקשו)', `(?:יש|שאלות?|שאלה) (?:\\S+ ){0,2}ב(?:מבחן|בחינה)`, `ב(?:מבחן|בחינה)(?: \\S+){0,2} (?:יש|שאלה|שאלות)`, `[א-ת] ב(?:מבחן|בחינה|בוחן)$`,
    "\\b(?:is|are|be|it's|that's|this is|will|includes?|contains?|appears?|covers?)\\b.{0,60}\\b(?:exam|test|quiz|midterm|finals?)\\b", '\\b(?:exam|test|quiz|midterm|final)\\b.{0,30}\\b(?:will|is|includes?|contains?|covers?|has)\\b', "\\bi(?:'ll| will| am going to|'m going to) ask\\b", 'expect a question'].join('|'), 'i');

  const ASKS = new RegExp([`^(?:(?:אז|רגע|סליחה|תגידו|תגיד|תגידי|אוקיי|טוב|ו)[ ,]+)*(?:האם|מה|כמה|איך|מתי|איזה|אילו) (?!ש)`, `^(?:(?:so|sorry|okay|ok|and|wait)[ ,]+)*(?:is|are|will|do|does|did|can|could|should|would|what|what's|how|when|which) (?:this|that|it|the|these|those|there|we|i|you|to|many|much|will|is|does|on)\\b`].join('|'), 'i');
  // "They ask me whether this is on the exam." Not "I will ask you if".
  const TOLD = /(?:(?<![א-ת])(?:ה?שואלים|ה?שואלת?|שאלו|שאלה|שאל|לשאול|השאלה|תשאלו|תשאלי|תשאל)(?![א-ת])(?: [^\s,.;:?!]+){0,4} (?:אם|האם|מה|כמה|איך)(?![א-ת]))|\b(?:asks?|asked|asking|wondering|question is)\b(?: \w+){0,3} (?:if|whether|what)\b/i;
  const SHORT_ASK = /^(?:\S+ ){1,6}[בל](?:מבחן|בחינה|בוחן)\?$/;
  const I_ASK = /(?<![א-ת])(?:אני שואלת?|(?:תמיד|תמיד אני) שואלת?|אשאל|נשאל|אוהבת? לשאול)(?![א-ת])|\b(?:i|we)(?:'ll| will| always| usually| like to|) ask\b/i;
  const OR_NOT = /[^.,!?\s]\s+(?:נכון|או לא|or not|right)$|^(?:אז |רגע,? |סליחה,? )*(?:תגידי|תגיד|תגידו)[ ,]/i; // captions often have no question marks
  const TAG = /[,\s]+(?:בסדר|אוקיי|אוקי|טוב|הבנתם|מובן|ברור|יופי|כן|ok|okay|alright|got it)\?$/i; // the lecturer making sure, not a question

  const FILLER = /^(?:(?:אז|טוב|אוקיי|אוקי|אה+|אממ*|אם+|ו|תראו|שאלה (?:טובה|מצוינת)|(?:ה)?תשובה(?: היא| שלי)?|אבל|בעצם|הבנתי|רגע של אמת|so|well|okay|ok|um+|uh+|and|but|good question|great question|the answer is|oh)(?:[\s,.:!-]+|$))+/i;
  const LATER = has('שנייה|שניה|רגע|נדבר(?: על)?|אענה|אני אגיד|תשאלו? אותי|תשאלי|אחר כך|בהמשך|אחרי ה[א-ת]+|בסוף|hold on|one second|a second|let me|later|we\'ll (?:talk|have|get)|at the end|give me');
  const YES = /^(?:(?:ש)?כן|בטח|בהחלט|ברור|בוודאי|ודאי|כמובן|נכון|חיובי(?:ת)?|לגמרי|מאה אחוז|חד משמעית(?: כן)?|yes|yeah|yep|yup|of course|absolutely|definitely|certainly|sure|correct|right|exactly|it is|it will|they are)(?![א-תa-z])/i;
  const NO = /^(?:(?:ממש |בטח ש|ברור ש|כמובן ש|בכלל |אה )?לא|בכלל לא|אין סיכוי|בחיים לא|לא ולא|שלילי(?:ת)?|(?:of course|definitely|absolutely|certainly) not|no|nope|not (?:really|at all|on))(?![א-תa-z])/i;
  const NOT_NO = /^לא (?:משנה|שמעתי|שמענו|הבנתי|עונה|אענה|עכשיו|לדאוג|רואה|רואים|נורא|חשוב|יודע|יודעת|זוכר|זוכרת|בטוח|בטוחה)|^no (?:problem|idea|worries|matter)/i;

  // Sentences of the transcript. Captions without punctuation: every subtitle
  // is one, and joins its neighbour when it plainly goes on.
  function sentences(said) {
    if (said.sentences) return said.sentences;
    const { cues, text, starts } = said, list = [];
    const ends = cues.reduce((n, c) => n + /[.?!…]["')\]]*(?:\s|$)/.test(c.text), 0), written = ends > cues.length * 0.3;
    let open = null;
    cues.forEach((c, i) => {
      const last = cues[i - 1];
      if (open && (c.untimed || c.speaker !== last.speaker || c.start - last.end > 2 || (!written && !goesOn(text.slice(open.from, starts[i]), text.slice(starts[i], starts[i] + 30))) || starts[i] - open.from > 400)) { list.push(open); open = null; }
      const body = text.slice(starts[i], starts[i] + c.text.length), cut = /[.?!…]+["')\]]*(?=\s|$)/g;
      let from = 0;
      for (let m; from < body.length;) {
        m = cut.exec(body);
        const to = m ? m.index + m[0].length : body.length;
        open = open || { from: starts[i] + from };
        open.to = starts[i] + to;
        from = to;
        if (m) { list.push(open); open = null; }
      }
    });
    if (open) list.push(open);
    for (const x of list) { x.text = text.slice(x.from, x.to).replace(/[\s\u200e\u200f\u202a-\u202e]+/g, ' ').trim(); x.first = said.cueAt(x.from); x.last = said.cueAt(Math.max(x.from, x.to - 1)); x.speaker = cues[x.first].speaker || ''; }
    return said.sentences = list.filter((x) => /[\p{L}\p{N}]/u.test(x.text));
  }
  const goesOn = (before, after) => /(?:^|\s)(?:ש|כי|אם|של|על|את|עם|(?<!או )לא|the|a|that|this|will|be|is|if|to|on|of|(?<!or )not)\s*$/i.test(before) || /^\s*ש(?:זה|הוא|היא|אני|אנחנו|יש|יהיה|תהיה)\s/.test(after);

  // The voice that gives the lecture, when the transcript has names: most of
  // the words are its own. The others are guests. Two who share the time are
  // both lecturers, so then nobody is a guest.
  function guests(said) {
    if (said.guests) return said.guests;
    const words = new Map();
    let all = 0;
    for (const c of said.cues) { const n = c.text.split(' ').length; all += n; if (c.speaker) words.set(c.speaker, (words.get(c.speaker) || 0) + n); }
    const main = Math.max(0, ...words.values());
    return said.guests = new Set(main >= all * 0.6 ? [...words].filter(([, n]) => n < all * 0.3).map(([name]) => name) : []);
  }

  // Sets certainty, and turns "will this be on the exam?" "no" into "not on it".
  function judge(h, said, reach) {
    const list = sentences(said), { cues } = said;
    let lo = 0, hi = list.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (list[mid].from <= h.from) lo = mid; else hi = mid - 1; }
    let end = lo;
    while (list[end + 1]?.from < h.to) end++;
    const s = list[lo];
    if (!s) { h.certainty = 'reserved'; h.sentence = ''; return; }
    const text = lo === end ? s.text : list.slice(lo, end + 1).map((x) => x.text).join(' ');
    h.sentence = text;
    h.spoken = said.raw.slice(s.from, list[end].to).replace(/\s+/g, ' ').trim();
    const exact = said.text.slice(h.from, h.to).replace(/\s+/g, ' ').trim(), i = Math.max(0, text.indexOf(exact)), before = text.slice(0, i), after = text.slice(i + exact.length);
    const guest = guests(said).has(s.speaker);
    if (guest) h.guest = true;

    // What is said right after, up to three sentences or half a minute.
    const next = [];
    for (let k = end + 1; k < list.length && next.length < 3; k++) {
      const x = list[k], c = cues[x.first];
      if (!c.untimed && c.start - spoken(cues[h.last]) > 20) break;
      if (guest && (x.speaker === s.speaker || guests(said).has(x.speaker))) continue;
      next.push(x);
    }
    const decide = (certainty, by) => { h.certainty = certainty; if (reach && by) h.until = Math.min(by.last, h.last + 6); };

    const tagged = text.replace(TAG, ''), told = TOLD.exec(text);
    const reported = told && told.index <= i && EXAM_SAID.test(text.slice(told.index + told[0].length));
    // "I always ask: what is the difference?" is not a question to anybody.
    const quoting = !reported && I_ASK.test(text.slice(0, i + exact.length));
    const asks = !quoting && (/\?["')\]]*$/.test(tagged) || (ASKS.test(text) && !/[.!]$/.test(text)) || (h.cat !== 'key' && OR_NOT.test(text) && !/(?:^|\s)(?:בין אם|whether)\s/i.test(text)) || /[,;:]\s*(?:האם|whether)\s[^,;:]*$/i.test(before));
    if (h.cat === 'key' && asks && /^(?:(?:אז|ו|so) )?(?:למה|מדוע|מה|why|what)(?![א-תa-z])/i.test(text)) return decide('definite'); // "why is this so important?"
    if (asks || reported || guest) {
      h.asked = true;
      const rest = !asks && reported ? [{ text: after.replace(/^[\s,.;:-]+/, ''), last: h.last }] : [];
      const { answer, by } = answered([...rest, ...next], h.cat === 'skip');
      // The bare word "exam" in a question says little, unless it is the
      // question: "is the proof on the exam?" "no".
      if (weak(h.cat, h.w, h.w)) { if (!answer || !SHORT_ASK.test(text)) return decide('question'); h.w = 6; }
      if (answer === 'no') { if (h.cat === 'exam' || h.cat === 'key') h.cat = 'skip'; return decide('negative', by); }
      if (answer === 'yes') { if (h.cat === 'skip') h.cat = 'exam'; return decide('definite', by); }
      if (answer === 'unlikely') { h.cat = 'skip'; return decide('reserved', by); }
      if (answer === 'maybe') return decide('reserved', by);
      if (h.cat === 'skip') h.cat = 'exam'; // "isn't this on the exam?" does not say that it is not
      return decide('question');
    }

    const clauses = clausesOf(text, i, i + exact.length), upTo = clauses.own.slice(0, clauses.at + exact.length);
    // The model heard "not on the exam" where there is no "not".
    if (h.turned && OUTRIGHT.test(clauses.own) && !denied(clauses.own)) { h.cat = 'exam'; h.turned = false; }
    const doubt = DOUBT_IT.exec(clauses.own);
    if (h.cat === 'exam' && doubt) { h.cat = 'skip'; return decide('reserved'); }
    const promise = NO_PROMISE.test(text) || (/^[,\s]*(?:אבל |but )?/i.test(after) && clauses.next.split(' ').length <= 4 && (ALONE.test(clauses.next) || HEDGE.test(clauses.next)));
    if (h.cat === 'skip' && NOT_ONLY.test(clauses.own)) h.cat = 'exam'; // "not only for the exam"
    const depends = ONLY_IF.test(clauses.own.slice(clauses.at)) || ON_TERMS.test(clauses.next) || ON_TERMS.test(clauses.before) || (IF.test(clauses.next.slice(0, 12)) && TIME_FOR_IT.test(clauses.next)) || (IF.test(clauses.before.slice(0, 12)) && (TIME_FOR_IT.test(clauses.before) || /^(?:אז|then)\s/i.test(clauses.own)));
    if (promise || depends || UNLESS.test(text) || HEDGE.test(clauses.own) || IF.test(clauses.own.slice(0, clauses.at)) || /(?:^|\s)(?:מה|what) $/i.test(before)) return decide('reserved');
    const late = next.slice(0, 2).find((x, k) => !/\?$/.test(x.text) && (NO_PROMISE.test(x.text) && x.text.split(' ').length <= 12 || (k === 0 && x.text.split(' ').length <= 3 && ALONE.test(x.text))));
    if (late && (h.cat === 'exam' || h.cat === 'skip')) return decide('reserved', late);
    if (h.cat === 'skip') return decide(h.by === 'model' || h.turned ? 'reserved' : 'negative');
    if (h.cat === 'exam') return decide(h.by === 'rule' && OUTRIGHT.test(clauses.own) && !denied(upTo) && !secondHand(upTo) && !/^\s*(?:לא|not?)(?![א-תa-z])/i.test(after) ? 'definite' : 'reserved');
    decide('definite');
  }

  // The part of the sentence around the phrase, and the parts next to it.
  function clausesOf(text, from, to) {
    const cuts = [0];
    for (const m of text.matchAll(/[,;:]\s|\s-\s|\s(?=(?:אבל|אך|אז|ואז|but|so)\s)/gi)) if (m.index >= to || m.index + m[0].length <= from) cuts.push(m.index + m[0].length);
    cuts.push(text.length);
    const k = Math.max(0, cuts.findLastIndex((c) => c <= from)), end = cuts.find((c) => c > from && c >= to) ?? text.length, start = cuts[k];
    const after = cuts.find((c) => c > end) ?? text.length;
    return { own: text.slice(start, end).trim(), at: from - start, next: text.slice(end, after).replace(/^(?:אבל|אך|but)\s/i, '').trim(), before: k ? text.slice(cuts[k - 1], start).trim() : '' };
  }

  // Looks for a clear answer. Small talk is passed over; "let me finish" or a
  // new subject means there was none.
  function answered(next, negated) {
    for (const x of next) {
      const text = x.text.replace(FILLER, '').trim();
      if (!text) continue;
      if (/^(?:ש?כן|yes)\?/i.test(text)) return {}; // "yes?", go ahead
      const short = text.split(' ').length <= 12;
      if (/לא נראה לי|probably not|(?:don't|do not) think so|(?:אני )?לא (?:חושב|חושבת)/i.test(text)) return { answer: 'unlikely', by: x };
      if (short && LATER.test(text) && !YES.test(text) && !NO.test(text) && !NO_PROMISE.test(text) && !ALONE.test(text)) return {};
      const head = text.split(/[,.;:!?]/)[0];
      if (NO_PROMISE.test(text) || ALONE.test(head)) return { answer: 'maybe', by: x };
      if (NO.test(text) && !NOT_NO.test(text)) return { answer: 'no', by: x };
      if (YES.test(text)) {
        if (!negated) return { answer: 'yes', by: x };
        if (/^(?:נכון|right|correct|exactly)/i.test(text)) return { answer: 'no', by: x };
        return /שכן|כן[, ]+(?:צריך|צריכים|זה|חייבים)|yes,? (?:you|it|we|this)|it is|it will/i.test(text) ? { answer: 'yes', by: x } : {};
      }
      if (text.split(' ').length > 5) return {};
    }
    return {};
  }

  // Zoom's player accepts ?startTime=<epoch ms>, which needs to know when the
  // recording began. Without it the link opens the recording from the start.
  function momentUrl(rec, seconds) {
    if (!rec?.url) return '';
    if (!rec.startEpoch) return rec.url;
    try {
      const u = new URL(rec.url);
      u.searchParams.set('startTime', String(Math.round(rec.startEpoch + seconds * 1000)));
      return u.href;
    } catch { return rec.url; }
  }

  // What is said about how sure it is, one key of strings/exam.js for every
  // moment: definite, reserved, question, key (important, the exam was not
  // named), negative, unlikely ("probably not"), mine (starred by the user).
  const sureness = (x) => (x.category === 'mine' ? 'mine' : x.certainty === 'question' ? 'question' : x.category === 'skip' ? (x.certainty === 'reserved' ? 'unlikely' : 'negative') : x.category === 'key' ? 'key' : x.certainty || 'reserved');

  // One self-contained page for the ZIP. recs: [{ topic, date, url, startEpoch, highlights }]
  function highlightsDoc(recs, { lang, t, campus }) {
    const esc = MH.escapeHtml;
    const body = recs.map((r) => {
      const rows = r.highlights.map((h) => {
        const time = h.untimed ? '' : MH.clock(h.start);
        const url = momentUrl(r, h.contextStart ?? h.start);
        const found = h.category && h.category !== 'mine'; // "not on the exam" needs the warning most of all
        return `<li class="${h.category || ''}"><div>${time ? (url ? `<a class="time" href="${esc(url)}">${time}</a>` : `<b class="time">${time}</b>`) : ''}${found ? `<span class="tag warn">${esc(t('hl.candidate'))}</span>` : ''}${h.category ? `<span class="tag">${esc(t('hl.cat.' + h.category))}</span>` : ''}${found && h.certainty && (h.category === 'exam' || h.certainty !== 'definite') ? `<span class="tag">${esc(t('ex.sure.' + (h.category === 'exam' ? sureness(h) : h.certainty)))}</span>` : ''}</div><p dir="auto">${esc(h.text)}</p></li>`;
      }).join('');
      return `<section><h2><bdi>${esc(r.topic)}</bdi> <small>${esc(r.date || '')}</small></h2><ul>${rows}</ul></section>`;
    }).join('');
    return paper({ title: t('hl.title'), body, lang, t, campus });
  }
  // The frame of a saved or printed page. It always says that nobody confirmed
  // what is on it.
  function paper({ title, body, lang, t, campus }) {
    const esc = MH.escapeHtml;
    return `<!doctype html><html lang="${lang}" dir="${lang === 'he' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${MH.campus.sheet(campus)}${DOC_CSS}</style></head><body><main><h1>${esc(title)}</h1><p class="n">${esc(t('hl.note'))}</p><p class="warn">${esc(t('hl.candidate.note'))}</p>${body}</main></body></html>`;
  }
  const DOC_CSS = `*{box-sizing:border-box}html{border-top:3px solid var(--brand-mark);background:var(--bg-canvas)}body{max-width:780px;margin:0 auto;padding:24px 20px 64px;color:var(--text-primary);font:15px/1.65 Rubik,Heebo,"Segoe UI Variable","Segoe UI",-apple-system,"Arial Hebrew",system-ui,sans-serif}
h1{margin:0 0 2px;font-size:22px;font-weight:650;line-height:1.35}h2{margin:24px 0 8px;font-size:16px;font-weight:600;overflow-wrap:anywhere}small,.n{color:var(--text-muted);font-size:13px;font-weight:400}.n{margin:0 0 12px}p.warn{margin:0;padding:8px 12px;border:1px solid var(--status-warn-border);border-inline-start:3px solid var(--status-warn-solid);border-radius:10px;background:var(--status-warn-bg);font-size:14px}
ul{margin:0;padding:0;list-style:none}li{margin-bottom:8px;padding:10px 14px 12px;border:1px solid var(--border-subtle);border-inline-start:3px solid var(--status-warn-solid);border-radius:10px;background:var(--bg-surface);break-inside:avoid}li.mine{border-inline-start-color:var(--accent-edge)}li.done p{color:var(--text-secondary)}h2 .tag{vertical-align:2px;font-weight:600}.where{color:var(--text-muted);font-size:13px}li:is(.skip,[class=""]){border-inline-start-color:var(--border-default)}li>div{display:flex;flex-wrap:wrap;gap:6px}li p{margin:6px 0 0;text-align:start;overflow-wrap:anywhere}
.time,.tag{padding:1px 8px;border:1px solid var(--border-subtle);border-radius:6px;background:var(--bg-subtle);color:var(--text-secondary);font-size:12px;font-weight:600;line-height:1.7;text-decoration:none}.time{border-color:var(--accent-soft-border);background:var(--accent-soft);color:var(--accent-on-soft);font-variant-numeric:tabular-nums}a.time:hover{text-decoration:underline}.tag.warn{border-color:var(--status-warn-border);background:var(--status-warn-bg);color:var(--status-warn-fg)}:focus-visible{outline:2px solid var(--focus-ring);outline-offset:2px}
@media print{html{border:0;background:none}body{max-width:none;padding:0;font-size:10.5pt}h2{break-after:avoid}li{margin-bottom:5pt;padding:5pt 9pt}*{print-color-adjust:exact}}`;

  Object.assign(MH, { findHighlights, examOptions, momentUrl, sureness, highlightsDoc, examPaper: paper, HIGHLIGHT_CATEGORIES: CATEGORIES, CERTAINTY });
})(self.MH = self.MH || {});
