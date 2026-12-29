// "Important for the exam": finds what the lecturer flagged out loud.
// Plain phrase matching on this computer; nothing is sent anywhere.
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
    { cat: 'skip', w: 7, re: he(`(?:לא|אין)(?: (?:${WILL_BE}|צריך|צריכים|חייבים|רלוונטי|רלוונטית|חשוב|חלק|חומר|בחומר|מהחומר|שאלות|שאלה|זה|את|על|הזה|הזאת|הזו|כאלה|כאלו|כזאת|כזו|לכם|אתכם|אשאל|נשאל|ישאלו|שואל|שואלת|בכלל))*(?: ה[א-ת]+){0,2} ${IN}`) },
    { cat: 'skip', w: 7, re: he(`לא (?:צריך|צריכים|חייב|חייבים|תצטרכו|נדרש|נדרשים)(?: ${W}){0,2} (?:לדעת|לזכור|ללמוד|לשנן|בעל פה)|לא (?:אשאל|נשאל|שואל|שואלת|ישאלו)(?: אתכם)? (?:על|את) (?:זה|ה[א-ת]+)`) },
    { cat: 'skip', w: 7, re: he('(?:won\'?t|will not|is not|isn\'?t|are not|aren\'?t|not going to|not)(?: (?:be|appear|going|to|really|actually|included|covered|part|of|asked|a|question)){0,4} (?:on|in|for) (?:the |your |this )?(?:exam|test|quiz|midterm|final)') },
    { cat: 'skip', w: 7, re: he('(?:מחוץ ל|לא ב)חומר(?: (?:למבחן|לבחינה|של המבחן))?') },
    { cat: 'skip', w: 7, re: he('you (?:don\'?t|do not) (?:need|have) (?:(?:to (?:know|remember|memorize))|(?:this|that|it) for the exam)') },

    { cat: 'exam', w: 6, re: he(`(?:${WILL_BE})(?: ${W}){0,3} ב(?:מבחן|בחינה|בוחן|מועד)`) },
    { cat: 'exam', w: 6, re: he(`ב(?:מבחן|בחינה)(?: ${W}){0,3} (?:יהיה|תהיה|יהיו|תצטרכו|תתבקשו|תקבלו|אבקש|נבקש|אני מצפה|צריך|צריכים|אשאל|נשאל)`) },
    { cat: 'exam', w: 6, re: he(`ש?(?:זה|הוא|היא|הם)(?: (?:כן|גם|בטוח|בוודאות|תמיד))? ב(?:מבחן|בחינה)`) },
    { cat: 'exam', w: 6, re: he(`(?:שאלה|שאלות)(?: ${W}){0,3} (?:ב|ל|מה)(?:מבחן|בחינה)|(?:שאלת|שאלות) (?:מבחן|בחינה)`) },
    { cat: 'exam', w: 6, re: he(`(?:אשאל|נשאל|אני שואלת?|ישאלו|אפשר לשאול|יכולה? לשאול|אוהבת? לשאול)(?: ${W}){0,4} (?:במבחן|בבחינה|בבוחן)`) },
    { cat: 'exam', w: 6, re: he('(?:אשאל|נשאל|ישאלו|אוהבת? לשאול)(?: אתכם)? (?:על זה|כזה דבר|שאלה כזאת|שאלה כזו|שאלות כאלה)|בטוח (?:אשאל|נשאל)|תישאלו|תצפו ל(?:שאלה|שאלות|זה)') },
    { cat: 'exam', w: 5, re: he(`(?:חומר|סיכום|דף נוסחאות|נוסחאון|הכנה|טיפ|תתכוננו|להתכונן|ללמוד)(?: ${W}){0,2} ל(?:מבחן|בחינה|בוחן)`) },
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

  const CATEGORIES = ['exam', 'key', 'task', 'skip'];
  const PRIORITY = { skip: 0, exam: 1, key: 2, task: 3 };

  // Niqqud and the Hebrew quote marks would break the phrases; keep the string
  // length the same so match positions still map to cues.
  const normalise = (s) => s.toLowerCase().replace(/[’׳`]/g, "'").replace(/[“”״]/g, '"').replace(/[\u05be\u2013\u2014]/g, '-');

  function findHighlights(cues, { gap = 25, context = 1 } = {}) {
    if (!cues || !cues.length) return [];
    // One long string, so a phrase cut between two cues is still found.
    let text = '';
    const starts = [];
    for (const c of cues) { starts.push(text.length); text += normalise(c.text) + ' '; }
    const cueAt = (pos) => {
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; }
      return lo;
    };

    const taken = [];
    const hits = [];
    for (const rule of RULES) {
      for (const m of text.matchAll(rule.re)) {
        const from = m.index, to = from + m[0].length;
        if (taken.some((x) => from < x.to && to > x.from && x.cat !== rule.cat && x.w >= rule.w)) continue;
        taken.push({ from, to, cat: rule.cat, w: rule.w });
        hits.push({ cat: rule.cat, w: rule.w, first: cueAt(from), last: cueAt(to - 1), phrase: m[0].trim() });
      }
    }
    hits.sort((a, b) => a.first - b.first || PRIORITY[a.cat] - PRIORITY[b.cat]);

    // A lecturer says it three times in a row; that is one highlight.
    const groups = [];
    for (const h of hits) {
      const g = [...groups].reverse().find((x) => x.cat === h.cat);
      const near = g && (cues[h.first].untimed ? h.first - g.last <= 2 : cues[h.first].start - cues[g.last].end <= gap);
      if (near) {
        g.last = Math.max(g.last, h.last); g.score += h.w; g.top = Math.max(g.top, h.w); g.phrases.add(h.phrase);
      } else {
        groups.push({ cat: h.cat, first: h.first, last: h.last, score: h.w, top: h.w, phrases: new Set([h.phrase]) });
      }
    }

    return groups
      // "Test" by itself is noise, however often it is said: think of a
      // statistics course. It only adds to a phrase that says more.
      .filter((g) => !(g.cat === 'exam' && g.top < 4) && !(g.cat === 'task' && g.score < 4))
      .map((g) => {
        const a = Math.max(0, g.first - context), b = Math.min(cues.length - 1, g.last + context);
        return {
          category: g.cat,
          start: cues[g.first].start,
          contextStart: cues[a].start,
          end: cues[b].end,
          score: g.score,
          phrases: [...g.phrases],
          text: cues.slice(a, b + 1).map((c) => c.text).join(' '),
          untimed: !!cues[g.first].untimed,
        };
      });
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

  // One self-contained page for the ZIP. recs: [{ topic, date, url, startEpoch, highlights }]
  function highlightsDoc(recs, { lang, t }) {
    const esc = MH.escapeHtml;
    const body = recs.map((r) => {
      const rows = r.highlights.map((h) => {
        const time = h.untimed ? '' : MH.clock(h.start);
        const url = momentUrl(r, h.contextStart ?? h.start);
        return `<li class="${h.category || ''}">${h.category ? `<span class="tag">${esc(t('hl.cat.' + h.category))}</span>` : ''}${time ? (url ? `<a href="${esc(url)}">${time}</a>` : `<b>${time}</b>`) : ''}<p>${esc(h.text)}</p></li>`;
      }).join('');
      return `<section><h2>${esc(r.topic)}</h2><p class="d">${esc(r.date || '')}</p><ul>${rows}</ul></section>`;
    }).join('');
    return `<!doctype html><html lang="${lang}" dir="${lang === 'he' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t('hl.title'))}</title><style>:root{color-scheme:light dark}body{max-width:760px;margin:32px auto;padding:0 20px;font:16px/1.6 "Segoe UI",Arial,sans-serif}h2{margin:32px 0 0}.d,.n{color:#7a7285;margin:0 0 8px}ul{list-style:none;padding:0}li{padding:12px 0;border-bottom:1px solid #8883}li p{margin:4px 0 0}.tag{display:inline-block;margin-inline-end:10px;padding:1px 9px;border-radius:6px;font-size:13px;font-weight:600;background:#8882}.exam .tag{background:#c2264b;color:#fff}.key .tag{background:#f2b134;color:#2b1d00}</style></head><body><h1>${esc(t('hl.title'))}</h1><p class="n">${esc(t('hl.note'))}</p>${body}</body></html>`;
  }

  Object.assign(MH, { findHighlights, momentUrl, highlightsDoc, HIGHLIGHT_CATEGORIES: CATEGORIES });
})(self.MH = self.MH || {});
