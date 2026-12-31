// Makes sense of a table from a student portal: is it grades, a timetable or
// exams, and what is in which column. The same reader serves an open page, a
// pasted table and a CSV file. It only suggests; the user sees the result and
// can correct every column before anything is saved.
//
//   table    { title?, rows: [[cell]] }   cell = 'text' or { t, c?: colspan, r?: rowspan, h?: heading }
//   read()   -> [{ kind, title, head: [text], columns: [{ role, sure }], rows: [[text]], at: [{ year, term, day }], pages }]
//   records(kind, read table) -> [{ row, rec, skip }]
//
// Roles are names such as 'name' or 'date'; one row can hold several sittings
// of an exam, so there is also 'date:א', 'time:ב', 'grade:ב'.
(function (MH) {
  'use strict';
  const { squash, stripBidi, pad2 } = MH;

  // ----- Text -----
  // Without vowel signs, quotes and punctuation: נ"ז, נ.ז. and נ׳׳ז are one word.
  const bare = (s) => squash(s).toLowerCase().replace(/[\u0591-\u05c7]/g, '').replace(/(^|\s)((?:[א-ת]\.){2,})/g, (m, a, b) => a + b.replace(/\./g, '')).replace(/["'`״׳’‘“”]/g, '').replace(/[^\p{L}\p{N}\s#]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const LETTER = { א: 'א', ב: 'ב', ג: 'ג', ד: 'ד', a: 'א', b: 'ב', c: 'ג', 1: 'א', 2: 'ב', 3: 'ג', ראשון: 'א', שני: 'ב', שלישי: 'ג', first: 'א', second: 'ב', third: 'ג' };
  const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'], DAYS_EN = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

  function day(text) {
    const s = bare(text).replace(/^יום\s+|^ביום\s+/, '');
    if (/^[א-ז]$/.test(s)) return s === 'ז' ? 6 : 'אבגדהו'.indexOf(s);
    if (s === 'ש') return 6;
    const i = DAYS.indexOf(s === 'ששי' ? 'שישי' : s);
    return i >= 0 ? i : s.length >= 2 && /^[a-z]+$/.test(s) ? DAYS_EN.findIndex((d) => d === s || d.slice(0, 3) === s || (s.length === 4 && d.slice(0, 4) === s) || (s === 'tues' && d === 'tuesday')) : -1;
  }
  // "8:00", "08.30", "0830" -> "08:00". A bare "8" only when asked for.
  function time(text, loose) {
    const m = squash(text).match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(am|pm)?$/i) || squash(text).match(/^([01]\d|2[0-3])([0-5]\d)$/) || (loose && squash(text).match(/^(\d{1,2})$/));
    if (!m) return '';
    let hh = +m[1];
    if (m[3]) hh = (hh % 12) + (/pm/i.test(m[3]) ? 12 : 0);
    return hh < 24 && +(m[2] || 0) < 60 ? `${pad2(hh)}:${m[2] || '00'}` : '';
  }
  // Portals print the range in either direction, so the earlier hour is the start.
  const RANGE = /(\d{1,2}[:.]\d{2})(?::\d{2})?\s*(?:[-–—−־~]+|עד|until|to|\s)\s*(\d{1,2}[:.]\d{2})/i;
  function range(text) {
    const m = stripBidi(text).match(RANGE), a = m && time(m[1]), b = m && time(m[2]);
    return a && b && a !== b ? (a < b ? [a, b] : [b, a]) : null;
  }
  const DATE = /(?:^|[^\d])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)|(\d{4})-(\d{1,2})-(\d{1,2})/;
  function date(text, monthFirst) {
    const s = stripBidi(text), m = s.match(DATE);
    if (!m) { const d = /[א-ת]{3,}|[a-z]{3,}/i.test(s) ? MH.parseDate(s) : null; return d ? MH.isoDate(d) : ''; }
    let [y, mo, d] = m[4] ? [m[4], m[5], m[6]] : [m[3], m[2], m[1]];
    if (!m[4] && monthFirst) [mo, d] = [d, mo];
    y = +y < 100 ? 2000 + +y : +y;
    const real = new Date(Date.UTC(y, mo - 1, d));
    return y > 1990 && y < 2100 && real.getUTCMonth() === mo - 1 && real.getUTCDate() === +d ? `${y}-${pad2(+mo)}-${pad2(+d)}` : '';
  }
  // תשפ"ז, 2026/27 and so on, and the semester next to it. A single number such
  // as 2026 stays as it is: some portals mean the year that starts in it, some
  // the year that ends in it.
  const GEMATRIA = { ת: 400, ש: 300, ק: 100, צ: 90, פ: 80, ע: 70, ס: 60, נ: 50, מ: 40, ל: 30, כ: 20, י: 10, ט: 9, ח: 8, ז: 7, ו: 6, ה: 5, ד: 4, ג: 3, ב: 2, א: 1, ף: 80, ץ: 90 };
  const hebrewYear = (ends) => { // 2027 -> תשפ"ז
    let n = ends - 1240, s = '';
    for (const c of 'תשקצפעסנמלכיטחזוהדגבא') while (n >= GEMATRIA[c]) { s += c; n -= GEMATRIA[c]; }
    s = s.replace(/פ$/, 'ף').replace(/צ$/, 'ץ');
    return `${s.slice(0, -1)}"${s.slice(-1)}`;
  };
  function term(text) {
    let s = ` ${bare(text)} `, year = '', out = '';
    const heb = [...s.matchAll(/(?<![א-ת])[הב]?(תש[א-תףץ]{1,2})(?![א-ת])/g)].map((m) => [...m[1]].reduce((n, c) => n + GEMATRIA[c], 0)).find((n) => n >= 750 && n < 860);
    if (heb) { year = hebrewYear(heb + 1240); s = s.replace(/(?<![א-ת])[הב]?תש[א-תףץ]{1,2}(?![א-ת])/, ' '); }
    const pair = s.match(/(?<!\d)(20\d\d) (?:20)?(\d\d)(?!\d)/), single = s.match(/(?<!\d)(20\d\d)(?!\d)/);
    if (pair && +pair[2] === (+pair[1] + 1) % 100) { year = year || hebrewYear(+pair[1] + 1); s = s.replace(pair[0], ' '); } else if (single) { year = year || single[1]; s = s.replace(single[0], ' '); }
    const nth = s.match(/ שנה ([א-ו])(?= )/);
    if (nth && !year) { year = `שנה ${nth[1]}`; s = s.replace(nth[0], ' '); }
    s = ` ${s.replace(/\s+/g, ' ').trim()} `;
    if (/קיץ|summer/.test(s)) out = 'קיץ';
    else if (/שנתי|annual|yearly/.test(s)) out = 'שנתי';
    else if (/חורף|סתיו|winter|fall|autumn/.test(s)) out = 'א';
    else if (/אביב|spring/.test(s)) out = 'ב';
    else { const m = s.match(/ (?:סמסטר|סמ|semester|sem|term|מחצית) ?([אבגabc123]|ראשון|שני|שלישי)(?= )/) || s.match(/^ ([אבגabc123]) $/); if (m) out = { א: 'א', ב: 'ב', ג: 'קיץ' }[LETTER[m[1]]]; }
    return { year, term: out };
  }
  function sitting(text) {
    const s = bare(text), m = s.match(/(?:^|\s)(?:מועד|moed|sitting|attempt)\s*([אבגדabc1-3]|ראשון|שני|שלישי)(?:\s|$)/) || s.match(/^([אבגדabc123]|ראשון|שני|שלישי)$/);
    if (m) return LETTER[m[1]];
    return /מיוחד|special/.test(s) ? 'מיוחד' : '';
  }
  // A grade cell -> { status, grade }. null = this is no grade at all.
  function grade(text) {
    const s = squash(text), b = bare(s), num = s.match(/^\(?\s*(\d{1,3}(?:[.,]\d+)?)\s*\)?\s*[*%]?$/);
    // "88 (מועד ב)", "עובר 88": one number between words
    const mixed = !num && /^[^\d]*\d{1,3}(?:[.,]\d+)?[^\d]*$/.test(s) && !/פטור|לא |טרם|exempt|not |pending/.test(b) && words(s) ? s.match(/\d{1,3}(?:[.,]\d+)?/) : null;
    if (mixed && MH.grades.gradeValue(mixed[0]) != null) return { status: 'graded', grade: MH.grades.showDec(MH.grades.gradeValue(mixed[0])) };
    if (num) { const g = MH.grades.gradeValue(num[1]); return g == null ? null : { status: 'graded', grade: MH.grades.showDec(g) }; }
    if (!b) return { status: 'open', grade: '' };
    if (/^(?:עובר|עובר בהצטיינות|עבר|עברה|pass(?:ed)?|p|satisfactory)$/.test(b)) return { status: 'pass', grade: '' };
    if (/^(?:נכשל|לא עבר|לא עובר|fail(?:ed)?|f|unsatisfactory)$/.test(b)) return { status: 'fail', grade: '' };
    if (/פטור|הכרה|זיכוי|exempt|waive|transfer/.test(b)) return { status: 'exempt', grade: '' };
    if (/לא השלי|לא הושל|לא נבחן|לא ניגש|חסר|טרם|ממתין|בהמתנה|בתהליך|פעיל|רשו|נוכחי|אין ציון|incomplete|pending|in progress|not taken|registered|n a|^לה$|^ל ה$/.test(b)) return { status: 'open', grade: '' };
    return null;
  }
  const number = (text) => /^\d{1,3}(?:[.,]\d+)?$/.test(squash(text));
  const code = (text) => /^(?=(?:.*\d){3})[a-z]{0,4}[\d][\d.\-/]*[a-z]?$/i.test(squash(text)) && !date(text) && !range(text);
  const words = (text) => (squash(text).match(/[א-תa-z]/gi) || []).length >= 3;
  // "ב 10:00-12:00", "יום ג' 14:00-16:00, יום ה' 08:00-10:00"
  const SLOT = /(?:יום\s*)?(ראשון|שני|שלישי|רביעי|חמישי|שישי|ששי|[א-ו]|sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?)['׳]?[\s,:\-–]*(\d{1,2}[:.]\d{2})\s*(?:[-–—־]|עד|to|\s)\s*(\d{1,2}[:.]\d{2})/gi;
  const slots = (text) => [...stripBidi(text).matchAll(SLOT)].map((m) => ({ day: day(m[1]), hours: range(`${m[2]}-${m[3]}`) })).filter((x) => x.day >= 0 && x.hours).map((x) => ({ day: x.day, from: x.hours[0], to: x.hours[1] }));

  // ----- Headings -----
  // First match wins, so the narrow ones come first.
  const HEADS = [
    ['ignore', /ממוצע|סטיי?ת תקן|חציון|דירוג|average|mean|median|deviation|rank|^פעולות$|^פרטים$|^בחירה$|^actions?$|^details?$/],
    ['slot', /^(?:ימים?|יום) (?:ו ?)?(?:ב?שעות|שעה|ושעה|ושעות)$|^מועדי? ה?(?:שיעור|מפגש|לימוד|קורס|הרצאה)(?:ים)?$|^(?:days? (?:and )?(?:times?|hours?)|schedule|meeting times?)$/],
    ['credits', /^(?:סהכ |מספר |מס )?(?:נז|נקז|נ ז|נקודות|נקודות זכות|נק|נק זכות|זכות|משקל|יחידות|יחידות לימוד|יחל)(?: (?:ל|ב)?(?:קורס|תואר|מקצוע))?$|^(?:credits?|credit points?|cp|ects|points|units|weight)$/],
    ['load', /^(?:שס|שש|ש ש|ש ס|היקף|היקף שעות|שעות סמסטריאליות|שעות שבועיות|(?:semester|weekly|credit) hours)$/],
    ['code', /^(?:קוד|סמל|מספר|מס|סימול|מק ?ט)(?: ה?(?:קורס|מקצוע|שיעור))?$|^(?:קורס|מקצוע) (?:מספר|מס|קוד)$|^(?:course |subject |class )?(?:code|no|number|num|id|#)$/],
    ['lecturer', /^(?:שם )?(?:ה?(?:מרצה|מרצים|מורה|מתרגל|מנחה|סגל)|סגל הוראה)(?: ה?קורס)?$|^(?:lecturer|instructor|teacher|professor|staff)s?(?: name)?$/],
    ['group', /^(?:מספר |מס |קוד )?(?:ה?קבוצה|קב|קבוצת לימוד)$|^(?:group|section)(?: (?:no|number|id))?$/],
    ['kind', /^(?:סוג|סוג ה?(?:שיעור|קורס|מפגש|מקצוע|הוראה|בחינה|מבחן|פעילות)|אופן ה?הוראה|צורת ה?הוראה)$|^(?:type|kind|activity|(?:class|course) type)$/],
    ['state', /^(?:סטטוס|מצב)(?: ה?(?:קורס|בחינה|מבחן|ציון))?$|^(?:status|state)$/],
    ['note', /^(?:הערות?|מידע נוסף)(?: .*)?$|^(?:notes?|comments?|remarks?)$/],
    ['degree', /^(?:תואר|חוג|מסלול|תו?כנית|תו?כנית לימודים|מגמה|התמחות)$|^(?:degree|program(?:me)?|major|track)$/],
    ['term', /^(?:ה?סמסטר|סמ|תקופה|מחצית|שנה ו?סמסטר|סמסטר ו?שנה|שנת לימודים ו?סמסטר)$|^(?:semester|term|period)$/],
    ['year', /^(?:שנה|שנת ה?לימודים?|שנה אקדמית|שנהל)$|^(?:academic |school )?year$/],
    ['duration', /^משך(?: ה?(?:בחינה|מבחן|שיעור))?(?: ב?(?:דקות|שעות))?$|^(?:duration|length)$/],
    ['end', /^(?:שעת ה?(?:סיום|סוף)|עד|עד שעה|סיום|סוף)$|^(?:ends?|end time|until|to|finish)$/],
    ['time', /^(?:ה?שעה|שעות|שעות ה?(?:לימוד|שיעור|בחינה)|שעת (?:ה?(?:התחלה|בחינה|מבחן|שיעור|פתיחה)|התחלת ה?(?:בחינה|שיעור))|משעה|התחלה|זמן)$|^(?:start|starts|from|time|times|hours?|start time|begin(?:s| time)?)$/],
    ['date', /^(?:ה?תאריך|תאריך (?:ו ?שעה|ושעה|ה?(?:בחינה|מבחן|מועד))|(?:מועד|יום) ה?(?:בחינה|מבחן))$|^(?:exam |test )?date(?: (?:and )?time)?$/],
    ['day', /^(?:ה?יום|יום בשבוע|ימים)$|^(?:week ?)?days?(?: of(?: the)? week)?$/],
    ['sitting', /^(?:ה?מועד|סוג ה?מועד|מס(?:פר)? מועד)$|^(?:sitting|attempt|moed|exam (?:type|period))$/],
    ['place', /^(?:ה?חדר|חדרים|ה?כיתה|אולם|מיקום|מקום|מקום ה?(?:בחינה|שיעור)|בנ?יי?ן|בניין ו?חדר|מבנה|קמפוס)$|^(?:rooms?|location|place|building|hall|venue|classroom)$/],
    ['grade', /^ה?ציון(?: (?:סופי|קובע|ה?קורס|בקורס|משוקלל|מסכם|מעודכן|שנתי))*$|^(?:final )?(?:grade|mark|score|result)$|^final$/],
    ['part', /^ציון |(?:exam|test|project|midterm) (?:grade|score|mark)$/], // of a component; only when there is no final one
    ['name', /^(?:(?:שם|תי?אור|כותרת|נושא) )?ה?(?:קורס|מקצוע|שיעור|מבחן|בחינה|שיעור)$|^(?:שם|תי?אור|נושא)$|^(?:course|subject|class|exam)(?: (?:name|title|description))?$|^(?:title|name|description)$/],
  ];
  const HAS_SITTING = /(?:^|\s)(?:מועד|moed)\s*([אבגabc1-3]|ראשון|שני|שלישי)(?=\s|$)|(?:^|\s)(first|second|third)\s+(?:sitting|date|exam)/;
  // What a heading can mean: { role, sitting } or null.
  function heading(text) {
    const s = bare(text);
    if (!s || s.length > 48) return null;
    const m = s.match(HAS_SITTING);
    if (m) {
      const rest = s.replace(m[0], ' ').replace(/\s+/g, ' ').trim(), role = rest ? HEADS.find(([, re]) => re.test(rest))?.[0] : 'sat';
      return role && ['date', 'time', 'end', 'grade', 'place', 'sat', 'part', 'duration'].includes(role) ? { role, sitting: LETTER[m[1] || m[2]] } : null;
    }
    const hit = HEADS.find(([, re]) => re.test(s));
    return hit ? { role: hit[0], sitting: '' } : null;
  }

  // ----- Grid -----
  // Merged cells are filled in: downwards with the text (the semester of ten
  // courses), sideways only in headings.
  function expand(table) {
    const grid = [], held = [];
    for (const row of table.rows || []) {
      const line = [], cells = [...row];
      for (let col = 0; cells.length || held.slice(col).some((x) => x?.left > 0); col++) {
        if (held[col]?.left > 0) { held[col].left--; line[col] = { ...held[col].cell, fill: held[col].cell.fill || 'r' }; continue; }
        if (!cells.length) { line[col] = { t: '', o: {} }; continue; }
        const raw = cells.shift(), cell = typeof raw === 'object' && raw ? raw : { t: raw }, o = {}, t = stripBidi(cell.t).replace(/[ \t\u00a0]+/g, ' ').trim();
        const wide = Math.min(60, Math.max(1, cell.c || 1)), high = Math.min(500, Math.max(1, cell.r || 1));
        for (let i = 0; i < wide; i++) {
          const one = { t, o, h: !!cell.h, wide, ...(i ? { fill: 'c' } : {}) };
          if (i && held[col + i]?.left > 0) break;
          line[col + i] = one;
          held[col + i] = { left: high - 1, cell: one };
        }
        col += wide - 1;
      }
      grid.push(line);
    }
    const width = Math.max(0, ...grid.map((l) => l.length));
    return grid.map((l) => Array.from({ length: width }, (_, i) => l[i] || { t: '', o: {} })).filter((l) => l.some((c) => c.t));
  }
  const own = (line) => line.filter((c) => c.t && c.fill !== 'c');
  const headCount = (line) => own(line).filter((c) => c.fill !== 'r' && heading(c.t)).length;
  const isHead = (line) => { const n = headCount(line), all = own(line).length; return n >= 2 && n / all >= (own(line).every((c) => c.h) ? 0.3 : 0.45); };
  const SUM = /^(?:סהכ|ממוצע|מצטבר|total|average|gpa|cumulative|נקודות מצטברות|סך הכל|סיכום(?: (?:סמסטר|שנה|שנתי|תואר|כללי)| *$))/;
  const PAGER = /(?:עמוד|דף|page)\s*(\d+)\s*(?:מתוך|מ|of|\/)\s*(\d+)/i;

  // One HTML table can hold several lists one after the other, each with its
  // own heading; one list can repeat its heading on every "page".
  function parts(grid) {
    const out = [];
    let cur = { head: null, lines: [] };
    for (let i = 0; i < grid.length; i++) {
      if (!isHead(grid[i])) { cur.lines.push(grid[i]); continue; }
      let line = grid[i].map((c) => c.t), size = 1;
      // A second heading row: "מועד א" over "תאריך | שעה".
      const next = grid[i + 1], splitUp = grid[i].some((c) => c.wide > 1);
      if (next && splitUp && own(next).some((c) => heading(c.t)) && !own(next).some((c) => c.fill !== 'r' && (date(c.t) || range(c.t) || number(c.t)))) { line = line.map((t, k) => (next[k].t && next[k].t !== t ? `${t} ${next[k].t}`.trim() : t)); size = 2; }
      const sign = line.map(bare).join('|');
      if (cur.head && cur.sign === sign) { i += size - 1; continue; }
      const before = cur.head ? [] : cur.lines; // titles above the heading
      if (cur.head && cur.lines.length) out.push(cur);
      cur = { head: line, sign, lines: [], above: before.map((l) => own(l).map((c) => c.t).join(' ')).join(' ').slice(0, 300) };
      i += size - 1;
    }
    out.push(cur);
    return out.filter((p) => p.lines.length || p.head);
  }

  // ----- Columns -----
  const TEST = { date: (v) => !!date(v), time: (v) => !!(time(v) || range(v)), end: (v) => !!time(v), day: (v) => day(v) >= 0, slot: (v) => slots(v).length > 0, grade: (v) => !!grade(v), part: (v) => !!grade(v), credits: number, load: number, code, name: words, lecturer: words, sitting: (v) => !!sitting(v), term: (v) => { const x = term(v); return !!(x.term || x.year); }, year: (v) => !!term(v).year || /^\d{4}$/.test(v) || /^[א-ו]$/.test(bare(v)) };
  const share = (values, test) => (values.length ? values.filter(test).length / values.length : 0);
  function columnsOf(head, lines) {
    const width = Math.max(head?.length || 0, ...lines.map((l) => l.length)), found = [];
    const values = Array.from({ length: width }, (_, i) => lines.slice(0, 300).filter((l) => own(l).length > 1).map((l) => (l[i]?.fill === 'c' ? '' : l[i]?.t || '')).filter(Boolean));
    const counts = (v) => v.length > 1 && v[0].length < 3 && Number(v[0]) < 2 && v.every((x, k) => Number(x) === Number(v[0]) + k); // 1, 2, 3 ...
    const columns = Array.from({ length: width }, () => ({ role: '', sure: true }));
    const taken = new Set(), take = (i, role, sure) => { columns[i] = { role, sure }; if (!['place', 'note', ''].includes(role)) taken.add(role); };
    for (let i = 0; i < width; i++) {
      const hd = head && heading(head[i]), v = values[i];
      if (!hd || hd.role === 'ignore') continue;
      let { role } = hd;
      // The heading "מועד א" alone, "שעות" over numbers and so on: the cells decide.
      if (role === 'sat') role = share(v, TEST.date) >= 0.5 ? 'date' : share(v, TEST.time) >= 0.5 ? 'time' : share(v, TEST.grade) >= 0.5 ? 'grade' : '';
      if (role === 'time' && v.length && share(v, TEST.time) < 0.5) role = share(v, TEST.slot) >= 0.5 ? 'slot' : share(v, number) >= 0.6 ? 'load' : '';
      if (role === 'slot' && share(v, TEST.slot) < 0.4) role = share(v, TEST.date) >= 0.5 ? 'date' : share(v, TEST.time) >= 0.5 ? 'time' : '';
      if (role === 'day' && share(v, TEST.day) < 0.5) role = share(v, TEST.slot) >= 0.5 ? 'slot' : share(v, TEST.date) >= 0.5 ? 'date' : '';
      if (role === 'sitting' && share(v, TEST.sitting) < 0.5) role = share(v, TEST.date) >= 0.5 ? 'date' : '';
      if (role === 'date' && share(v, TEST.date) < 0.5 && share(v, TEST.sitting) >= 0.5) role = 'sitting';
      if (role === 'code' && counts(v)) role = '';
      if (role === 'name' && share(v, TEST.name) < 0.5) role = share(v, TEST.code) >= 0.6 ? 'code' : 'name';
      const fits = !v.length || !TEST[role] || share(v, TEST[role]) >= (role === 'date' ? 0.3 : 0.5), at = role && hd.sitting ? `${role}:${hd.sitting}` : role;
      if (role) found.push({ i, at, score: (fits ? 2 : 0) + (v.length ? 1 : 0), fits });
    }
    for (const f of found.sort((a, b) => b.score - a.score || a.i - b.i)) if (!taken.has(f.at)) take(f.i, f.at, f.fits);
    // Weekly hours stand in for credits, and the grade of the exam for the
    // final one, only where there is nothing better; marked as a guess.
    for (const [from, to] of [['load', 'credits'], ['part', 'grade']]) columns.forEach((c, i) => { if (c.role.split(':')[0] === from) { if (taken.has(to) || columns.some((x) => x.role === to)) columns[i] = { role: '', sure: true }; else take(i, to, false); } });
    // What the headings did not say, or a table without headings.
    const lacks = (role) => !columns.some((c) => c.role.split(':')[0] === role), free = (i) => !columns[i].role && values[i].length > 0 && !(head && heading(head[i])) && !counts(values[i]);
    const best = (role, min, rank = (v) => share(v, TEST[role])) => { if (!lacks(role)) return; const i = values.map((v, k) => (free(k) && share(v, TEST[role]) >= min ? rank(v) : -1)).reduce((b, x, k, a) => (x > (a[b] ?? -1) ? k : b), -1); if (i >= 0) take(i, role, false); };
    if (!head) { for (const r of ['slot', 'date', 'time', 'day']) best(r, 0.7); if (!lacks('time')) best('end', 0.7); best('code', 0.7); } else best('date', 0.9);
    best('name', 0.6, (v) => v.reduce((n, x) => n + Math.min(60, x.length), 0) / v.length * (0.3 + new Set(v).size / v.length));
    if (!head && lacks('date') && lacks('day') && lacks('slot')) { best('term', 0.9); best('credits', 0.9, (v) => (v.every((x) => number(x) && Number(x.replace(',', '.')) <= 12) ? 2 : -1)); best('grade', 0.7); }
    return columns;
  }
  function kindOf(columns, text, lines) {
    const has = (r) => columns.some((c) => c.role.split(':')[0] === r), who = has('name') || has('code');
    const twice = (role) => { const i = columns.findIndex((c) => c.role === role), n = new Map(); if (i >= 0) for (const l of lines) if (l[i]?.t) n.set(l[i].t, (n.get(l[i].t) || 0) + 1); return Math.max(0, ...n.values()); };
    if (!who) return 'none';
    if (has('grade') && !(has('day') && has('time'))) return 'grades';
    if (has('date')) {
      if (has('sitting') || columns.some((c) => /^date:/.test(c.role)) || /בחינ|מבחנ|מבחן|מועדי א|exam/i.test(text)) return 'exams';
      return has('time') && twice('name') < 4 && twice('code') < 4 ? 'exams' : 'none'; // thirteen dates of one course are meetings, not exams
    }
    if (has('slot') || (has('day') && has('time'))) return 'timetable';
    return has('credits') ? 'grades' : 'none';
  }

  // ----- A week drawn as a grid -----
  // Days across, hours down. Turned into an ordinary list, so that the preview
  // is the same one.
  function week(grid) {
    const at = grid.findIndex((l) => own(l).filter((c) => day(c.t) >= 0).length >= 3);
    if (at < 0) return null;
    const cols = grid[at].map((c, i) => ({ i, d: c.fill === 'c' ? -1 : day(c.t) })).filter((x) => x.d >= 0), hoursAt = grid[at].findIndex((c, i) => !cols.some((x) => x.i === i) && grid.slice(at + 1).some((l) => time(l[i]?.t, true) || range(l[i]?.t || '')));
    if (hoursAt < 0 || new Set(cols.map((c) => c.d)).size < 3) return null;
    const body = grid.slice(at + 1).filter((l) => time(l[hoursAt].t, true) || range(l[hoursAt].t));
    const hours = body.map((l) => range(l[hoursAt].t) || [time(l[hoursAt].t, true), '']);
    const plus = (a, min) => { const m = Math.min(1439, +a.slice(0, 2) * 60 + +a.slice(3) + min); return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`; };
    hours.forEach((x, k) => { if (!x[1]) x[1] = hours[k + 1]?.[0] || plus(x[0], 60); });
    const rows = [];
    for (const { i, d } of cols) for (let k = 0; k < body.length; k++) {
      const cell = body[k][i];
      if (!cell.t || (k && (body[k - 1][i].o === cell.o || body[k - 1][i].t === cell.t))) continue;
      let end = k;
      while (end + 1 < body.length && (body[end + 1][i].o === cell.o || body[end + 1][i].t === cell.t)) end++;
      for (const block of cell.t.split(/\n\s*\n/)) {
        const l = { name: '', code: '', room: '', who: '', hours: [hours[k][0], hours[end][1]] };
        for (const line of block.split('\n').map(squash).filter(Boolean)) {
          const span = range(line), text = squash(line.replace(RANGE, ' ')), id = text.match(/(?:^|\s|\()(\d{4,}[\d-]*)(?=\s|\)|$)/);
          if (span) l.hours = span;
          if (id && !l.code) l.code = id[1];
          const rest = squash((id ? text.replace(id[1], ' ') : text).replace(/\(\s*\)/g, ' ').replace(/^[\s:,-]+|[\s:,-]+$/g, ''));
          if (!rest) continue;
          if (/(?:^|\s)(?:חדר|בניין|בנין|כיתה|אולם|מעבדה \d|zoom|זום|room|building|hall)/i.test(rest) || /^\d{1,3}[/.-]\d{1,4}$/.test(rest)) l.room = l.room ? `${l.room} ${rest}` : rest;
          else if (/^(?:ד["״]?ר|פרופ|מר |גב|dr\.? |prof|מרצה|lecturer)/i.test(rest)) l.who = rest.replace(/^(?:מרצה|lecturer)\s*:?\s*/i, '');
          else if (!l.name) l.name = rest;
        }
        if (l.name || l.code) rows.push([l.name, l.code, DAYS[d], l.hours[0], l.hours[1], l.room, l.who]);
      }
    }
    return rows.length ? { head: ['שם קורס', 'קוד קורס', 'יום', 'שעת התחלה', 'שעת סיום', 'חדר', 'מרצה'], roles: ['name', 'code', 'day', 'time', 'end', 'place', 'lecturer'], rows } : null;
  }

  // ----- All tables of a page -----
  // Grid components draw the heading as a table of its own above the rows, so
  // that it stays while the rows scroll.
  function joined(tables) {
    const out = [];
    for (const x of tables) {
      const top = out.at(-1), a = top && expand(top), b = top && expand(x);
      if (a?.length && a.length < 3 && b.length && isHead(a.at(-1)) && !isHead(b[0]) && a[0].length === b[0].length) out[out.length - 1] = { title: top.title || x.title, rows: [...top.rows, ...x.rows] }; else out.push(x);
    }
    return out;
  }
  function read(tables) {
    const out = [];
    for (const table of joined(tables)) {
      const grid = expand(table), all = grid.map((l) => own(l).map((c) => c.t).join(' ')).join('\n'), pages = Number(all.match(PAGER)?.[2]) || 0;
      if (!grid.length) continue;
      const w = week(grid);
      if (w) { const { year, term: sem } = term(table.title || ''); out.push({ kind: 'timetable', title: squash(table.title), head: w.head, columns: w.roles.map((role) => ({ role, sure: true })), rows: w.rows, at: w.rows.map(() => ({ year, term: sem })), pages, grid: true }); continue; }
      for (const p of parts(grid)) {
        const columns = columnsOf(p.head, p.lines), title = squash(table.title), text = `${title} ${p.above || ''} ${(p.head || []).join(' ')}`;
        let ctx = term(`${title} ${p.above || ''}`);
        const rows = [], at = [];
        for (const line of p.lines) {
          const cells = own(line);
          if (!cells.length) continue;
          // One text across the whole table: "סמסטר א תשפ"ז" above its courses.
          if (cells.length === 1 && line.length > 2) {
            const next = term(cells[0].t), d = day(cells[0].t);
            if (d >= 0) ctx = { ...ctx, day: d }; else if (next.year || next.term) ctx = { ...ctx, year: next.year || ctx.year, term: next.term };
            continue;
          }
          rows.push(line.map((c) => (c.fill === 'c' ? '' : c.t)));
          at.push(ctx);
        }
        out.push({ kind: kindOf(columns, text, p.lines), title: title || squash(p.above).slice(0, 120), head: p.head || [], columns, rows, at, pages });
      }
    }
    return out;
  }

  // ----- Rows to records -----
  const clean = (s) => squash(String(s || '').replace(/[\x00-\x1f\x7f]+/g, ' ')).slice(0, 200);
  function records(kind, table) {
    const col = {};
    table.columns.forEach((c, i) => { if (c.role) (col[c.role] = col[c.role] || []).push(i); });
    const of = (row, role) => clean((col[role] || []).map((i) => row[i]).filter(Boolean).join(' '));
    // 13/01/2027 settles for the whole column which number is the month.
    const dates = Object.keys(col).filter((r) => r.split(':')[0] === 'date').flatMap((r) => table.rows.flatMap((row) => col[r].map((i) => stripBidi(row[i]).match(DATE)))).filter((m) => m?.[1]);
    const monthFirst = dates.some((m) => +m[2] > 12) && !dates.some((m) => +m[1] > 12);
    const out = [];
    let last = null;
    table.rows.forEach((row, n) => {
      const raw = (role) => (col[role] || []).map((i) => row[i] || '').join('\n'), ctx = table.at?.[n] || {};
      const first = bare(row.find(Boolean)), sum = [of(row, 'name'), of(row, 'code'), first].some((x) => SUM.test(bare(x)));
      const base = { code: of(row, 'code'), name: of(row, 'name'), kind: of(row, 'kind'), group: of(row, 'group'), lecturer: of(row, 'lecturer'), note: of(row, 'note') };
      if (!base.code && base.name) { // "7023010 - מבוא לפיזיקה", "מבוא לפיזיקה (7023010)"
        const m = base.name.match(/^(\d[\d.\-/]{3,}\d)\s*[-–:]?\s+(.+)$/) || base.name.match(/^(\d{4,})\s*[-–:]\s*(.+)$/), k = !m && base.name.match(/^(.+?)\s*[(\[-]\s*(\d[\d.\-/]{3,}\d)\s*[)\]]?$/);
        if (m) [, base.code, base.name] = m; else if (k) [, base.name, base.code] = k;
      }
      const sem = term(raw('term')), y = col.year ? term(raw('year')).year || of(row, 'year') : '';
      base.year = (/^[א-ו]$/.test(bare(y)) ? `שנה ${bare(y)}` : y) || sem.year || ctx.year || ''; base.term = sem.term || (col.term ? '' : ctx.term) || '';
      const put = (rec, skip) => out.push({ row: n, rec, skip });
      if (sum && !(base.code && code(base.code))) return put(base, 'sum');
      if (!base.name && !base.code) {
        // The second meeting of the course in the row above.
        if (kind === 'timetable' && last && (col.slot || col.day) && (raw('day') || raw('slot'))) Object.assign(base, { ...last, kind: base.kind || last.kind, lecturer: base.lecturer || last.lecturer }); else return put(base, 'empty');
      }
      if (/^(?:עמוד|דף|page|הבא|הקודם|next|previous)(?:\s|$)/.test(first) && own(row.map((t) => ({ t }))).length < 3) return put(base, 'empty');
      if (kind === 'grades') {
        const cells = ['grade', 'grade:ג', 'grade:ב', 'grade:א'].map((r) => [r, of(row, r)]), [role, text] = cells.find(([, v]) => v) || ['', ''];
        const state = grade(of(row, 'state')), credits = MH.grades.dec(of(row, 'credits').replace(/[^\d.,]/g, ''));
        const g = grade(text), rec = { ...base, credits: MH.grades.showDec(credits), ...(g || { status: 'open', grade: '' }), sitting: role.split(':')[1] || sitting(raw('sitting')), degree: of(row, 'degree') };
        if (!text && state && !['open', 'graded'].includes(state.status)) Object.assign(rec, state);
        put({ ...rec, ...(g ? {} : { odd: text }) }, '');
      } else if (kind === 'timetable') {
        last = base;
        const hours = range(raw('time')) || [time(raw('time')), time(raw('end'))], days = raw('day').split(/[,\n]/).map(day).filter((d) => d >= 0);
        const list = col.slot ? slots(raw('slot')) : (days.length ? days : ctx.day >= 0 ? [ctx.day] : []).map((d) => ({ day: d, from: hours[0], to: hours[1] && hours[1] < hours[0] ? hours[0] : hours[1], ...(hours[1] && hours[1] < hours[0] ? { from: hours[1] } : {}) }));
        const good = list.filter((x) => x.from && x.to && x.from < x.to);
        if (!good.length) return put({ ...base, place: of(row, 'place') }, 'when');
        // One line of rooms per line of hours, when they match.
        const rooms = raw('place').split('\n').map(clean).filter(Boolean);
        good.forEach((x, k) => put({ ...base, ...x, place: rooms.length === good.length ? rooms[k] : of(row, 'place') }, ''));
      } else {
        const tags = [...new Set(Object.keys(col).filter((r) => /^date/.test(r)).map((r) => r.split(':')[1] || ''))].sort();
        let any = false;
        for (const tag of tags) {
          const get = (role) => (tag && col[`${role}:${tag}`] ? raw(`${role}:${tag}`) : tag && tags.length > 1 && ['time', 'end'].includes(role) && Object.keys(col).some((r) => r.startsWith(`${role}:`)) ? '' : raw(role));
          const when = get('date'), d = date(when, monthFirst), hours = range(get('time')) || range(when) || [time(get('time')) || time(when.replace(DATE, ' ').match(/\d{1,2}[:.]\d{2}/)?.[0] || ''), time(get('end'))];
          if (!d && tags.length > 1 && !squash(when)) continue;
          any = true;
          const state = `${of(row, 'state')} ${base.note} ${when}`, minutes = lengthOf(get('duration'));
          let end = hours[1] && hours[1] > hours[0] ? hours[1] : '';
          if (!end && hours[0] && minutes) { const m = +hours[0].slice(0, 2) * 60 + +hours[0].slice(3) + minutes; if (m < 1440) end = `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`; }
          put({ ...base, sitting: tag || sitting(raw('sitting')), date: d, time: hours[0] || '', end, place: clean(get('place')), off: /מבוטל|בוטל|בוטלה|cancel/i.test(state) }, d ? '' : 'date');
        }
        if (!any) put({ ...base, sitting: '', date: '', time: '', end: '', place: '' }, 'date');
      }
    });
    return out;
  }
  // "3", "3:00", "180", "180 דקות" -> minutes
  function lengthOf(text) {
    const s = squash(text), m = s.match(/^(\d{1,2})[:.](\d{2})/), n = Number(s.match(/^\d+(?:\.\d+)?/)?.[0] || 0);
    return m ? +m[1] * 60 + +m[2] : n > 0 && n <= 8 ? n * 60 : n >= 20 && n <= 480 ? n : 0;
  }

  // ----- Files and pasted text -----
  // What Excel in Hebrew writes: UTF-8 with or without a mark, UTF-16 ("Unicode
  // text") and Windows-1255 (plain "CSV").
  function decode(buffer) {
    const b = new Uint8Array(buffer), as = (name, from = 0) => new TextDecoder(name).decode(b.subarray(from));
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return as('utf-8', 3);
    if (b[0] === 0xff && b[1] === 0xfe) return as('utf-16le', 2);
    if (b[0] === 0xfe && b[1] === 0xff) return as('utf-16be', 2);
    const zeros = b.subarray(0, 400).reduce((n, x, i) => n + (x === 0 && i % 2), 0);
    if (zeros > 20) return as('utf-16le');
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return as('windows-1255'); }
  }
  // Files that are not text: '' | 'xlsx' | 'xls' | 'pdf'
  function fileType(buffer) {
    const [a, b, c, d] = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
    return a === 0x50 && b === 0x4b ? 'xlsx' : a === 0xd0 && b === 0xcf && c === 0x11 && d === 0xe0 ? 'xls' : a === 0x25 && b === 0x50 && c === 0x44 && d === 0x46 ? 'pdf' : '';
  }
  function split(text, sep) {
    const rows = [];
    let row = [], cell = '', quoted = false;
    const end = () => { row.push(cell); cell = ''; };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) { if (ch !== '"') cell += ch; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else if (ch === '"' && !cell) quoted = true; // תשפ"ז in the middle of a cell is not a quote
      else if (ch === sep) end();
      else if (ch === '\n') { end(); rows.push(row); row = []; } else cell += ch;
    }
    end(); rows.push(row);
    return rows;
  }
  function parseText(text) {
    let s = String(text || '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    const told = s.match(/^sep=(.)\n/i);
    if (told) s = s.slice(told[0].length);
    if (!s.trim()) return [];
    const rank = ['\t', ';', ',', '|'].map((sep) => { const rows = split(s.slice(0, 20000), sep).filter((r) => r.some((c) => c.trim())).slice(0, 40), sizes = rows.map((r) => r.length), mode = sizes.slice().sort((a, b) => a - b)[sizes.length >> 1] || 1; return { sep, mode, even: sizes.filter((n) => n === mode).length / (sizes.length || 1) }; });
    const best = told ? { sep: told[1], mode: 2 } : rank.filter((r) => r.mode > 1).sort((a, b) => b.even * Math.min(b.mode, 6) - a.even * Math.min(a.mode, 6))[0];
    return best ? split(s, best.sep) : s.split('\n').map((l) => l.trim().split(/\s{2,}/));
  }
  // Excel runs a cell that starts with one of these as a formula.
  const csvCell = (v) => { const s = String(v ?? ''), safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(?:\.\d+)?$/.test(s) ? `'${s}` : s; return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
  const toCsv = (rows) => '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

  const ROLES = {
    grades: ['name', 'code', 'credits', 'grade', 'grade:א', 'grade:ב', 'grade:ג', 'year', 'term', 'kind', 'sitting', 'degree', 'state', 'note'],
    timetable: ['name', 'code', 'day', 'time', 'end', 'slot', 'place', 'lecturer', 'group', 'kind', 'year', 'term', 'note'],
    exams: ['name', 'code', 'sitting', 'date', 'time', 'end', 'duration', 'place', 'date:א', 'time:א', 'end:א', 'place:א', 'date:ב', 'time:ב', 'end:ב', 'place:ב', 'date:ג', 'time:ג', 'end:ג', 'place:ג', 'kind', 'group', 'lecturer', 'year', 'term', 'state', 'note'],
  };
  MH.tableReader = { ROLES, DAYS, bare, day, time, range, date, term, sitting, grade, slots, heading, expand, read, records, decode, fileType, parseText, toCsv, clean };
})(self.MH = self.MH || {});
