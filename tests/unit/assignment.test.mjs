// Reading an assignment by rules: requirements, dates, questions, and where
// the lectures speak about each of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMH } from './_load.mjs';
import { recordings, documents } from '../fixtures/ask/load.mjs';

const MH = loadMH('lib/util.js', 'lib/net.js', 'lib/dates.js', 'lib/planner.js', 'lib/transcript.js', 'lib/search.js', 'lib/library.js', 'lib/assignment.js');
const A = MH.assignment, D = MH.days, NOW = Date.UTC(2026, 10, 20);
const file = (n) => readFileSync(new URL(`../fixtures/tasks/${n}`, import.meta.url), 'utf8');
const due = (text, now = NOW) => { const f = A.read(text, { now }).facts.find((x) => x.kind === 'due'); if (!f?.at) return null; const c = D.clockAt(f.at); return `${c.day} ${MH.pad2(Math.floor(c.minutes / 60))}:${MH.pad2(c.minutes % 60)}`; };

for (const set of ['gold.json', 't-gold.json', 'v-gold.json', 'w-gold.json']) test(`the assignments of ${set}: every requirement, nothing invented`, () => {
  for (const [name, g] of Object.entries(JSON.parse(file(set)))) {
    const r = A.read(file(`${name}.txt`), { now: NOW });
    for (const [kind, list] of Object.entries(g.facts)) for (const want of list) assert.ok(r.facts.some((f) => f.kind === kind && new RegExp(want.replace(/[.+()]/g, '\\$&'), 'i').test(f.value)), `${name}: ${kind} "${want}"`);
    for (const kind of g.not || []) assert.deepEqual(r.facts.filter((f) => f.kind === kind).map((f) => f.value), [], `${name}: no ${kind}`);
    const ids = A.flat(r.questions).map((x) => x.q.id);
    if (g.ids) assert.deepEqual(ids, g.ids, name); else assert.equal(ids.length, g.count, name);
    // What is shown can always be found in the text.
    const bare = (x) => x.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    for (const f of r.facts) assert.ok(bare(file(`${name}.txt`)).includes(bare(f.quote).slice(0, 30).trim()), `${name}: ${f.quote}`);
  }
});

test('a word that begins with a letter that could be "the"', () => {
  const what = (x) => A.read(x, { now: NOW }).facts.filter((f) => f.kind === 'deliver').map((f) => f.value);
  assert.deepEqual(what('יש להגיש הצעה של 3 עמודים.'), ['הצעה']); assert.deepEqual(what('יש להגיש את ההצעה ואת הדוח.'), ['הצעה', 'דוח']);
});

test('dates: midnight, no year, a year that turns, words around them', () => {
  assert.equal(due('להגיש עד 17.1.27 בשעה 23:55'), '2027-01-17 23:55');
  assert.equal(due('תאריך הגשה: 3/1'), '2027-01-03 23:59'); // no year and no hour
  assert.equal(due('Submit by January 5, 2027 at 11:59 PM'), '2027-01-05 23:59');
  // The hour is Israel's, before and after the clock changes on 26 March 2027.
  assert.equal(A.read('להגיש עד 25.3.2027 בשעה 12:00', { now: NOW }).facts.find((f) => f.kind === 'due').at, Date.UTC(2027, 2, 25, 10));
  assert.equal(A.read('להגיש עד 28.3.2027 בשעה 12:00', { now: NOW }).facts.find((f) => f.kind === 'due').at, Date.UTC(2027, 2, 28, 9));
  // Not a date to hand in.
  assert.equal(due('המאמר פורסם ב־12.3.2015 ועסק בנושא. סכמו אותו.'), null);
  assert.equal(due('שאלה 1\nחשבו 3.5 + 2.1'), null);
});

test('"1.5" alone: a date after a word that speaks of a day, not after a measure or a section', () => {
  for (const x of ['יש להגיש קובץ PDF אחד, עד 3 עמודים, גופן David 12, רווח 1.5.', 'יש להגיש עד 5 עמודים, מרווח 1.5', 'יש להגיש עד 5 עמודים בריווח 1.5', 'יש להגיש עד 5 עמודים, רווח בין השורות: 1.5', 'להגיש ברווח של עד 1.5', 'העבודה תוגש ברווח 1.5 בפונט 12',
    'להגיש עד 3 עמודים, רווח 1.5 נקודות', 'להגיש עד 3 עמודים, שוליים 2.5 ס"מ', 'להגיש עד 3 עמודים, שוליים של 2.5', 'להגיש עד 1.5 עמודים', 'להגיש קובץ בגודל עד 2.5 מגה', 'להגיש עד סעיף 2.3', 'להגיש קוד שרץ עד גרסה 3.1 של פייתון', 'להגיש סיכום של הספר עד פרק 4.2',
    'Submit up to 5 pages by email, spacing 1.5, Arial 12', 'Submit by email, 1.5 spaced', 'Submit your notes up to and by section 2.3', 'Submit code that runs by version 3.1']) assert.equal(due(x), null, x);
  for (const x of ['להגשה עד 1.5', 'עד ה-1.5 בחצות', 'להגיש עד ה־1.5', 'תאריך הגשה: 1.5', 'מועד ההגשה הוא 1.5', 'מועד הגשת הדוח: 1.5', 'להגשה ב-1.5', 'הגשת תרגיל 5 עד 1.5', 'סעיף 2.3 להגשה עד 1.5', 'עבודה ברווח כפול להגשה עד 1.5', 'להגיש עד השיעור האחרון (1.5)', "להגיש עד יום ה', 1.5", 'Due 1/5', 'Submit by 1.5', 'The report is due on 1.5']) assert.equal(due(x), '2027-05-01 23:59', x);
  // The number before it does not hide the date.
  for (const x of ['להגיש עד 4 עמודים ברווח 1.15 עד 3.5.2027', 'להגיש עד 4 עמודים ברווח 1.5 עד 3.5', 'להגיש עד 4 עמודים, רווח 1.15, שוליים 2.5 סמ. מועד הגשה 3.5.2027']) assert.equal(due(x), '2027-05-03 23:59', x);
});

test('the hour of the date: never later than what is written', () => {
  const cases = { 'להגיש עד 1.5 בשעה 12': '12:00', 'להגיש עד 1.5 בשעה 12.30': '12:30', 'להגיש עד 12:00 ב-1.5.2027': '12:00', 'להגיש עד 1.5.2027 ב-9 בבוקר': '09:00', 'להגיש עד 1.5.2027 ב-8 בערב': '20:00', 'להגיש עד 1.5.2027 בצהריים': '12:00', 'להגיש עד 1.5.2027 בשעה 00:00': '00:00', 'Submit by 5pm on 1/5/2027': '17:00', 'Submit by 1 May 2027, 5 pm': '17:00', 'Due May 1st at noon': '12:00' };
  for (const [x, hour] of Object.entries(cases)) assert.equal(due(x), `2027-05-01 ${hour}`, x);
});

test('what is asked for is not lost, and nothing is made of small talk', () => {
  const ids = (x) => A.flat(A.read(x, { now: NOW }).questions).map((q) => q.q.id), texts = (x) => A.flat(A.read(x, { now: NOW }).questions).map((q) => q.q.text), rules = (x) => A.read(x, { now: NOW }).facts.filter((f) => f.kind === 'rule').map((f) => f.value);
  // The numbers go on in the next part.
  assert.deepEqual(ids('Part A\n1. Plot the rate for both temperatures.\n2. Estimate Vmax.\nPart B\n3. Why does the rate level off?\n4. Compare your Km to the published value.'), ['pA', 'pA.1', 'pA.2', 'pB', 'pB.3', 'pB.4']);
  // The work in one sentence, and then a list of demands.
  const stack = 'תרגיל תכנות 4\nממשו מחלקה Stack בפייתון עם הפעולות push ו-pop.\nהדרישות:\n- סיבוכיות זמן O(1) לכל פעולה\n- כתבו לפחות 5 בדיקות יחידה\nהגישו קובץ zip אחד. מועד אחרון: 7/2 בחצות.';
  assert.match(texts(stack)[0], /^ממשו מחלקה Stack/); assert.equal(texts(stack).length, 1);
  assert.deepEqual(rules(stack), ['סיבוכיות זמן O(1) לכל פעולה', 'כתבו לפחות 5 בדיקות יחידה']); assert.equal(due(stack), '2027-02-07 23:59');
  // A name that begins with "reading", and a copy that is brought to class.
  const reading = "Reading response\nRead chapters 4.2 and 4.3 of the textbook. Argue for or against the author's claim. Bring a printed copy to class on 3/2.";
  assert.equal(texts(reading).length, 2); assert.equal(due(reading), '2027-02-03 23:59');
  assert.deepEqual(texts('שלום לכולם,\nבשבוע הבא נתחיל את הפרק על רשתות. בינתיים קראו את המאמר וכתבו עליו פסקה אחת.'), ['בינתיים קראו את המאמר וכתבו עליו פסקה אחת.'], '"next" is not "bring"');
  assert.deepEqual(A.read('Describe the data set. Email it to the TA by next Thursday.', { now: NOW }).facts.filter((f) => /due|where/.test(f.kind)).map((f) => f.way || f.value), ['mail', 'next Thursday']);
  assert.deepEqual(texts('מדד המחירים עלה השנה. בשיעור הבא נמשיך.'), []);
});

test('texts that are hardly there, or far too long', () => {
  for (const x of ['', ' ', '\n\n', '???', 'א', null]) { const r = A.read(x, { now: NOW }); assert.deepEqual([r.facts, r.questions], [[], []]); }
  const start = Date.now(), r = A.read(Array.from({ length: 400 }, (_, i) => `שאלה ${i + 1}\nהסבירו את המושג ${i}. ${'מילים רבות מאוד. '.repeat(40)}`).join('\n'), { now: NOW });
  assert.equal(r.questions.length, 99); // a question number has two digits
  assert.ok(Date.now() - start < 4000);
  for (const x of ['א'.repeat(1e5) + ' (1) '.repeat(20000), 'מילה '.repeat(60000), '1'.repeat(2e5), '"'.repeat(5e4)]) { const from = Date.now(); A.read(x, { now: NOW }); assert.ok(Date.now() - from < 9000, `${x.slice(0, 5)} ${Date.now() - from}`); }
  // A page without line ends still gives its questions.
  assert.equal(A.read(`הקדמה ${'ארוכה מאוד. '.repeat(120)} שאלה 1: הסבירו את המושג. שאלה 2: תארו את התהליך.`, { now: NOW }).facts.length, 0);
});

test('places in the lectures: the right lecture, and nothing when it is not there', () => {
  const recs = recordings().map((r) => ({ ...r, at: 1 })), index = MH.buildIndex(MH.library.passages({ recs, docs: documents() }));
  const first = (text) => { const { questions } = A.read(text, { now: NOW }), x = A.flat(questions).find((q) => q.leaf); return A.places(x.q, x.above, index, {})[0]?.passage.src.id; };
  assert.equal(first('1. הציגו את המושג "עובדה חברתית" אצל דורקהיים.'), 'sociology');
  assert.equal(first('1. הסבירו את ההבדל בין טעות מסוג ראשון לטעות מסוג שני.'), 'stats');
  assert.equal(first('1. תארו את תהליך הפוטוסינתזה בצמחים.'), undefined);
  assert.equal(first('1. קראו את ההוראות בעיון.'), undefined);
});

test('the list: Moodle, saved files and notes become one row; order; what is finished', () => {
  const now = Date.now(), H = 36e5, courses = MH.library.arrange({ docs: [{ id: 'assign|7|intro', kind: 'assign', name: 'תרגיל 7', courseId: '5', courseName: 'כימיה', pages: [{ n: 1, text: 'תרגיל 7\n\nפתרו את שאלות 1-3 מהספר והגישו בזוגות.' }], url: 'x' }], notes: [{ id: 'task|own:a', ref: 'task|own:a', kind: 'task', course: 'שלי', courseName: 'שלי', title: 'שלי', data: { text: 'טקסט', due: now + H } }, { id: 'task|assign:8', ref: 'task|assign:8', kind: 'task', course: 'כימיה', courseName: 'כימיה', title: '', data: { text: 'קראתי', finished: true } }] });
  const rows = A.gather({ timeline: [{ cmid: '7', title: 'תרגיל 7', course: 'כימיה', courseId: '5', due: now + 5 * H, url: 'u7' }, { cmid: '8', title: 'תרגיל 8', course: 'כימיה', courseId: '5', due: now + 2 * H, url: 'u8' }, { cmid: '9', title: 'תרגיל 9', course: 'כימיה', courseId: '5', due: now - H, url: 'u9' }, { cmid: '10', title: 'הוגש', course: 'כימיה', courseId: '5', due: now + H, url: 'u', left: true }], snapshot: [{ id: 'assign:7', title: 'אחר', due: 1, course: 'כימיה' }], courses, base: 'https://m' });
  assert.equal(rows.length, 5);
  const seven = rows.find((r) => r.key === 'assign:7');
  assert.equal(seven.title, 'תרגיל 7'); assert.equal(seven.due, now + 5 * H); assert.match(seven.text, /בזוגות/); assert.equal(seven.course.courseId, '5');
  const s = A.sorted(rows, now);
  assert.deepEqual([s.open, s.late, s.done].map((g) => g.map((r) => r.key).sort()), [['assign:7', 'own:a'], ['assign:9'], ['assign:10', 'assign:8']]);
  assert.equal(s.open[0].key, 'own:a');
  // The page knew of an extension; a later date in the list counts again.
  const list = (due) => [{ cmid: '7', title: 'x', course: 'כימיה', courseId: '5', due, url: 'u7' }], T = Date.UTC(2027, 0, 10, 21, 59), noted = MH.library.arrange({ notes: [{ id: 'task|assign:7', ref: 'task|assign:7', kind: 'task', course: MH.library.courseKey('כימיה'), courseName: 'כימיה', title: 'x', data: { text: 'x', due: T + 72 * H, listed: T } }] });
  assert.equal(A.gather({ timeline: list(T), courses: noted })[0].due, T + 72 * H);
  assert.equal(A.gather({ timeline: list(T + 24 * H), courses: noted })[0].due, T + 24 * H);
  // A page in another time zone shows the same moment; an extension is another one.
  assert.equal(A.sameDue(T - 2 * H, T + 47000), T + 47000); assert.equal(A.sameDue(T + 72 * H, T), T + 72 * H); assert.equal(A.sameDue(null, T), T); assert.equal(A.sameDue(T, undefined), T); assert.equal(A.sameDue(null, undefined), null);
  // Recordings whose name is a little different still help; the user's "no" counts.
  const recs = recordings().filter((r) => r.id === 'sociology'), other = MH.library.arrange({ recs }), one = [{ cmid: '1', title: 'x', course: 'מבוא לסוציולוגיה', courseId: '3', due: now, url: 'u' }];
  assert.equal(A.gather({ timeline: one, courses: other })[0].look.recs.length, 1);
  assert.equal(A.gather({ timeline: one, courses: other, links: { [MH.library.courseKey(recs[0].topic)]: '' } })[0].look.recs.length, 0);
  assert.equal(A.gather({ timeline: [{ ...one[0], course: 'מיקרוביולוגיה' }], courses: other })[0].look.recs.length, 0);
});

test('assignment 7 of one university is not assignment 7 of another', () => {
  const was = MH.site; MH.site = { ...was, scoped: (url, id) => (/moodle\.other/.test(url) ? `other~${id}` : String(id)) };
  try {
    const doc = (host, courseName) => ({ id: `5|7|intro`, kind: 'assign', name: 'תרגיל', courseId: host === 'home' ? '5' : 'other~5', courseName, at: 1, pages: [{ n: 1, text: `תרגיל\n\nהסבירו מה למדתם על ${courseName}.` }], url: `https://moodle.${host}/mod/assign/view.php?id=7` });
    const docs = [doc('home', 'כימיה'), doc('other', 'ביולוגיה')], due = Date.now() + 36e5, at = (host) => `https://moodle.${host}/mod/assign/view.php?id=7`;
    const rows = A.gather({ courses: MH.library.arrange({ docs }), base: 'https://moodle.home', timeline: [{ cmid: '7', title: 'x', course: 'כימיה', courseId: '5', due, url: at('home') }], snapshot: [{ id: 'assign:7', title: 'y', course: 'ביולוגיה', due, url: `${at('other')}&action=editsubmission` }] });
    assert.deepEqual(rows.map((r) => [r.key, r.course.name, r.url]).sort(), [['assign:7', 'כימיה', at('home')], ['assign:other~7', 'ביולוגיה', at('other')]]);
    assert.match(rows.find((r) => r.key === 'assign:other~7').text, /ביולוגיה/);
    assert.equal(A.cmidOf(docs[1]), 'other~7');
    assert.equal(A.scoped(at('other'), 'other~7'), 'other~7'); // once is enough
  } finally { MH.site = was; }
});
