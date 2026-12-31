// Gathers what was said about the exam into topics: every hint of a course,
// by the words in it and around it. Counting words only, no model. A topic
// that came up in several lectures counts more.
//   list: [{ rec, cues, hits }]   hits of lib/highlights.js, one course
(function (MH) {
  'use strict';
  const O = MH.outline;
  const BEFORE = 75, AFTER = 15;   // seconds around a hint that tell what it is about
  const ALIKE = 0.3;               // two hints are about the same thing from here on
  const RANK = { definite: 3, reserved: 2, mine: 1.5, key: 1.2, question: 0.6, unlikely: 0.1, negative: 0 };

  // Words of the hint that are about the exam and not about the subject.
  const HINT = new Set(`מבחן מבחנים בחינה בחינות בוחן מועד חומר נכלל נכללת נכללים יכלול תכלול ייכלל תיכלל נכנס נכנסת ייכנס תיכנס ייכנסו יופיע תופיע יופיעו מופיע מופיעה להופיע להיכנס להיכלל תראו שואל שואלת לשאול אשאל נשאל תישאלו אוהב אוהבת אבקש תצטרכו תצטרך תתבקשו תקבלו תזכרו לזכור זכרו לשנן תשננו להבין תבינו ללמוד תלמדו להתכונן תתכוננו תעברו לעבור שימו תרשמו תסמנו תדעו מבטיח מבטיחה מתחייב מתחייבת החלטתי יודע יודעת אולי כנראה בטוח בוודאות במפורש חשוב חשובה קריטי שווה נקודות נקודה ציון ציונים סעיף סעיפים שאלון סילבוס סמסטר שנים שעברה כוכבית בונוס רלוונטי צריך חייבים חובה הבדל התחרטתי שוב חוזר חוזרת שיעור הרצאה עליו עליה קלאסי קלאסית פתוח פתוחה פתוחות הנושא נושא נושאים עמודים שקפים
    exam exams test midterm final finals quiz ask asked asking include includes included cover covers covered appear appears remember memorize know study important promise promised point points grade material lecture today topic topics semester year likely probably definitely surely expect`.split(/\s+/).flatMap((w) => MH.searchWords(w)));
  // How long, how many questions, open book: about the exam and not about a
  // subject.
  const ITSELF = /שאלות (?:אמריקאיות|פתוחות|סגורות|רב.ברירה|בחירה)|(?:חומר|ספר|ספרים) (?:פתוח|סגור|פתוחים|סגורים)|דפ?ף? ?(?:נוסחאות|עזר)|נוסחאון|מחשבון|(?:\d+|עשר|עשרים|שלושים|ארבעים|חמישים|כמה) שאלות|שעתיים|שעה וחצי|שלוש שעות|(?:משך|מבנה|אורך|מתכונת) ה(?:מבחן|בחינה)|(?:מה|איזה פרקים) (?:יהיה|יהיו) ב(?:מבחן|בחינה)|(?:open|closed)[ -]book|multiple[ -]choice|(?:formula|cheat) sheet|calculator|(?:\d+|how many|ten|twenty|thirty) questions|(?:two|three) hours|what(?:'s| is| will be) on the exam/i;

  // ----- Words -----
  const stop = (w) => O.isFiller(w) || HINT.has(w) || MH.wordForms(w).some((f) => f.length >= w.length - 2 && HINT.has(f));
  // Runs of words that belong together: [[{ w, shown }]]. "של" may stand inside.
  function runs(text, canon) {
    const out = [];
    let run = [], link = '';
    const end = () => { if (run.length) out.push(run); run = []; link = ''; };
    for (const token of MH.stripBidi(text).split(/([.,;:!?()\n]|\s+)/u)) {
      if (!token.trim()) continue;
      const w = MH.searchWords(token)[0];
      if (run.length && token === 'של') { link = ' של'; continue; }
      if (!w || stop(w)) { end(); continue; }
      const shown = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}'׳]+$/gu, ''), c = canon(w);
      run.push({ w: c, shown, link: link || (run.length ? '' : null), bare: bare(shown, w, c) });
      link = '';
    }
    end();
    return out;
  }
  // "לזיכרון" is shown as "זיכרון" when it is known by that name.
  const bare = (shown, w, c) => (w !== c && w.endsWith(c) && shown.length === w.length ? shown.slice(w.length - c.length) : shown);

  // How much a word says about a subject: little if it is all over the course,
  // nothing much if it was said once, and less if it looks like a verb.
  function vocabulary(list) {
    const canon = O.counter(list.map(({ cues }) => cues.map((c) => c.text).join('\n'))), seen = new Map();
    const count = new Map();
    let n = 0;
    for (const { cues } of list) {
      for (let i = 0; i < cues.length;) {
        const words = new Set(), from = cues[i].start;
        let k = i;
        for (; k < cues.length && (cues[k].untimed ? k - i < 12 : cues[k].start - from < 60); k++) for (const x of MH.searchWords(cues[k].text)) { const w = canon(x); words.add(w); count.set(w, (count.get(w) || 0) + 1); }
        for (const w of words) seen.set(w, (seen.get(w) || 0) + 1);
        n++; i = Math.max(k, i + 1);
      }
    }
    const says = (w) => {
      const times = count.get(w) || 0, rare = Math.log((n + 1) / (seen.get(w) || 1)) / Math.log(n + 1);
      return Math.max(0.03, rare * Math.min(1, 0.1 + (times - 1) * 0.45) * (/^ת[א-ת]{3,}ו$/.test(w) ? 0.15 : /^[לה][א-ת]{3,}ו?$/.test(w) && !/[הת]$/.test(w) ? 0.6 : 1));
    };
    return { canon, says };
  }

  // ----- One hint -----
  // "This is on the exam": the subject was named before, not here.
  const POINTS = /(?:^|[\s,.])(?:ו?ש?זה (?:כן |גם |לא |בטוח |כנראה )?(?:יהיה|יופיע|ייכנס|נכנס|במבחן|למבחן|בבחינה|לבחינה|מופיע|נמצא|חשוב)|(?:את|על) זה|עליו|עליה|עליהם|אותו|אותה|אותם|ה(?:זה|זאת) (?:אתם|אתן))(?=[\s,.?]|$)|\b(?:this|that|it)(?:'s| is| will| won't| might| may| could| was)\b/i;
  function look({ rec, cues }, x, words) {
    const hint = (x.sentences?.length ? x.sentences : x.said).join('. ') || x.text;
    const i = cues.findIndex((c) => (c.untimed ? hint.includes(c.text) || c.text.includes(hint.slice(0, 60)) : c.start >= x.start));
    const near = i < 0 ? [] : cues.filter((c, k) => (c.untimed ? k > i - 9 && k < i + 3 : c.start >= x.start - BEFORE && c.start <= x.end + AFTER) && !hint.includes(c.text));
    // What was said a minute ago counts less than what was said just now.
    const weight = (c) => (c.untimed ? 0.7 : c.start >= x.start ? 0.6 : x.start - c.start < 15 ? 1.8 : Math.max(0.3, 1 - (x.start - c.start) / 100));
    const breath = (c) => !c.untimed && c.end > x.start - 3 && c.start < x.start + 9;
    const own = hint.split(/[,.;:?!]+(?:\s|$)/).flatMap((part) => runs(part, words.canon).map((run) => ({ run, by: POINTS.test(part) ? 1.2 : 3 })));
    const named = own.some(({ run, by }) => by === 3 && run.some((t) => words.says(t.w) > 0.25));
    const parts = [...own, ...near.flatMap((c, k) => runs(c.text, words.canon).map((run) => ({ run, by: named ? (breath(c) ? 1 : 0.3) * weight(c) : weight(c) })))];
    return { rec, x, parts, named, vec: vector(parts, words), own: named ? vector(own.filter((o) => o.by === 3), words) : null, itself: ITSELF.test(hint) };
  }
  function vector(parts, words) {
    const vec = new Map();
    for (const { run, by } of parts) for (const t of run) vec.set(t.w, (vec.get(t.w) || 0) + by * words.says(t.w));
    return unit(new Map([...vec].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 12)));
  }
  function unit(vec) {
    const len = Math.sqrt([...vec.values()].reduce((s, v) => s + v * v, 0)) || 1;
    return new Map([...vec].map(([k, v]) => [k, v / len]));
  }

  // ----- Topics -----
  function name(items, words) {
    const found = new Map(), named = items.some((i) => i.named);
    for (const { parts } of items) for (const { run, by } of parts) {
      if (named && by < 3) continue;
      for (let a = 0; a < run.length; a++) for (let n = 1; n <= 3 && a + n <= run.length; n++) {
        const part = run.slice(a, a + n), key = part.map((t) => t.w).join(' ');
        const shown = part.map((t, k) => (k ? `${t.link || ''} ${t.shown}` : t.bare)).join('');
        const f = found.get(key) || { key, score: 0, count: 0, shown: new Map() };
        f.score += by * part.reduce((s, t) => s + words.says(t.w), 0) / n * [0, 1, 1.7, 2][n];
        f.count++; f.shown.set(shown, (f.shown.get(shown) || 0) + 1);
        found.set(key, f);
      }
    }
    const list = [...found.values()].filter((f) => named || f.count > 1 || found.size < 4).sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1)), out = [];
    // "Merge sort" rather than "merge", when it is mostly said that way.
    const whole = (f) => list.find((g) => g !== f && ` ${g.key} `.includes(` ${f.key} `) && g.count >= f.count * 0.6 && g.score >= f.score * 0.6) || f;
    for (const x of list) {
      const f = whole(x);
      if (out.length && f.score < out[0].score * 0.45) break;
      const own = f.key.split(' ');
      if (out.some((o) => own.some((w) => o.key.split(' ').includes(w)))) continue;
      out.push(f);
      if (out.length === 2) break;
    }
    return out.map((f) => [...f.shown].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0]).join(', ');
  }
  function finish(items, words, kind) {
    items.sort((a, b) => a.order - b.order || a.x.start - b.x.start);
    const levels = new Set(items.map((i) => MH.sureness(i.x))), level = ['definite', 'reserved', 'mine', 'key', 'negative', 'unlikely', 'question'].find((l) => levels.has(l));
    const best = new Map();
    for (const i of items) best.set(i.rec.id, Math.max(best.get(i.rec.id) || 0, RANK[MH.sureness(i.x)]));
    const score = Math.max(...best.values()) + (best.size - 1) + Math.min(0.5, (items.length - best.size) * 0.1);
    return {
      kind, name: kind === 'topic' ? name(items, words) : '', level, score: level === 'negative' ? 0 : score, lectures: best.size,
      mixed: levels.has('negative') && (levels.has('definite') || levels.has('reserved')) || levels.has('unlikely') && levels.has('definite'),
      around: kind === 'topic' && !items.some((i) => i.named), // named by what was said around it, nobody said the name
      items: items.map(({ rec, x }) => ({ rec, x })),
    };
  }
  const against = (a, b) => (a.category === 'skip') !== (b.category === 'skip');
  // -> [{ kind: 'topic' | 'itself' | 'loose', name, level, lectures, mixed, around, items: [{ rec, x }] }]
  // level: the surest of its hints, see MH.sureness
  function group(list) {
    const words = vocabulary(list), items = [];
    list.forEach((l, order) => { for (const x of l.hits) if (x.category !== 'task') items.push({ ...look(l, x, words), order }); });
    const itself = items.filter((i) => i.itself), loose = items.filter((i) => !i.itself && !i.vec.size);
    let groups = [];
    const plus = (sum, vec) => { for (const [k, v] of vec || []) sum.set(k, (sum.get(k) || 0) + v); };
    const add = (g, i) => { g.items.push(i); plus(g.sum, i.vec); plus(g.own, i.own); };
    // Hints that name their subject come first, and are compared by that name
    // only: two subjects of one minute are two. "This is on the exam" then
    // finds the one it belongs to by what was said around it.
    for (const i of items.filter((x) => !x.itself && x.vec.size).sort((a, b) => b.named - a.named)) {
      let best = null, top = ALIKE;
      for (const g of groups) {
        // "Not on the exam" a minute after "on the exam" is about something else,
        // unless both name the same subject.
        const s = i.own ? O.cosine(i.own, g.own) : g.items.some((y) => against(i.x, y.x)) ? 0 : O.cosine(i.vec, g.sum) - 0.1;
        if (s >= top) { top = s; best = g; }
      }
      if (!best) groups.push(best = { items: [], sum: new Map(), own: new Map() });
      add(best, i);
    }
    for (let again = true; again;) {
      again = false;
      for (let a = 0; a < groups.length && !again; a++) for (let b = a + 1; b < groups.length; b++) {
        const x = groups[a], y = groups[b], both = x.own.size && y.own.size;
        if ((both ? O.cosine(x.own, y.own) : x.items.some((i) => y.items.some((k) => against(i.x, k.x))) ? 0 : O.cosine(x.sum, y.sum)) < ALIKE + 0.1) continue;
        for (const i of groups[b].items) add(groups[a], i);
        groups.splice(b, 1); again = true; break;
      }
    }
    const topics = groups.map((g) => finish(g.items, words, 'topic'));
    for (const x of topics.filter((x) => !x.name)) x.kind = 'loose';
    const rest = [...loose, ...topics.filter((x) => x.kind === 'loose').flatMap((x) => x.items.map((i) => ({ ...i, order: list.findIndex((l) => l.rec.id === i.rec.id) })))];
    return [
      ...topics.filter((x) => x.kind === 'topic').sort((a, b) => b.score - a.score || b.items.length - a.items.length || a.name.localeCompare(b.name)),
      ...(itself.length ? [finish(itself, words, 'itself')] : []),
      ...(rest.length ? [finish(rest, words, 'loose')] : []),
    ];
  }

  // ----- To take along -----
  // done(topic) says whether the user has checked it.
  const title = (x, t) => (x.kind === 'topic' ? x.name : t(`ex.topics.${x.kind}`));
  const about = (x, t) => [t(`ex.sure.${x.level}`), x.lectures > 1 && t('ex.topics.lectures', { n: x.lectures }), x.mixed && t('ex.topics.mixed')].filter(Boolean);
  const where = (rec, course) => (rec.topic === course && rec.date) || [rec.topic, rec.date].filter(Boolean).join(', ');
  const clockOf = (x) => (x.untimed ? '' : MH.clock(x.start));
  // Speech has no formatting: whatever looks like Markdown in it is meant literally.
  const plain = (s) => String(s).replace(/\s+/g, ' ').replace(/[\\`*_[\]<>#|~]/g, '\\$&');
  function toText(topics, { name, t, done, markdown }) {
    const m = markdown ? plain : (s) => String(s).replace(/\s+/g, ' '), out = [];
    const line = (...x) => out.push(...x, '');
    line(`${markdown ? '# ' : ''}${m(t('ex.topics.title', { name }))}`);
    line(`${markdown ? '> ' : ''}${m(t('hl.candidate.note'))}`);
    for (const x of topics) {
      line(`${markdown ? '## ' : ''}${m(title(x, t))}`);
      line(m([t('hl.candidate'), ...about(x, t), done(x) && t('ex.topics.checked')].filter(Boolean).join(' · ')));
      for (const { rec, x: hit } of x.items) {
        const url = MH.momentUrl(rec, hit.contextStart ?? hit.start), time = clockOf(hit), from = where(rec, name);
        const link = /^https:\/\/[^\s<>()]+$/.test(url);
        out.push(markdown ? `- ${time ? (link ? `[${time}](${url})` : `**${time}**`) + ' ' : ''}${m(from)} (${m(t(`ex.sure.${MH.sureness(hit)}`))}): "${m(hit.text)}"` : `- ${[time, from].filter(Boolean).join(', ')} (${t(`ex.sure.${MH.sureness(hit)}`)}): "${m(hit.text)}"${link ? `\n  ${url}` : ''}`);
      }
      out.push('');
    }
    return out.join('\n').replace(/[\u2066-\u2069]/g, '').trim() + '\n';
  }
  function toPage(topics, { name, t, done, lang, campus }) {
    const esc = MH.escapeHtml, tag = (text, cls = '') => `<span class="tag ${cls}">${esc(text)}</span>`;
    const body = topics.map((x) => `<section><h2><bdi>${esc(title(x, t))}</bdi> ${tag(t('hl.candidate'), 'warn')} ${about(x, t).map((s) => tag(s)).join(' ')}${done(x) ? ` ${tag(t('ex.topics.checked'))}` : ''}</h2><ul>${x.items.map(({ rec, x: hit }) => {
      const url = MH.momentUrl(rec, hit.contextStart ?? hit.start), time = clockOf(hit);
      return `<li class="${esc(hit.category)}${done(x) ? ' done' : ''}"><div>${time ? (/^https:/.test(url) ? `<a class="time" href="${esc(url)}">${time}</a>` : `<b class="time">${time}</b>`) : ''}${tag(t(`ex.sure.${MH.sureness(hit)}`))}<bdi class="where">${esc(where(rec, name))}</bdi></div><p dir="auto">${esc(hit.text)}</p></li>`;
    }).join('')}</ul></section>`).join('');
    return MH.examPaper({ title: t('ex.topics.title', { name }), body, lang, t, campus });
  }

  MH.examTopics = { group, title, about, toText, toPage };
})(self.MH = self.MH || {});
