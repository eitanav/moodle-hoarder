import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
const MH = loadMH('lib/util.js', 'lib/dates.js', 'lib/transcript.js', 'lib/search.js', 'lib/library.js');
const { arrange, courseKey, passages, locate } = MH.library;
const rec = (topic, date = '2026-11-10') => ({ id: topic + date, topic, date, text: '[00:00:01] שלום', at: 1 });
const course = (id, name) => ({ id: String(id), name });
// Which course a recording lands in: its number, or '' for a group of its own.
const lands = (topic, seen, date, links) => { const c = arrange({ recs: [rec(topic, date)], seen: seen.map((x, i) => (typeof x === 'string' ? course(100 + i, x) : x)), links }).find((x) => x.recs.length); return c.courseId; };

test('the same course under another name', () => {
  for (const [topic, name] of [
    ['מבוא לפסיכולוגיה', 'מבוא לפסיכולוגיה'],
    ['מבוא לפסיכולוגיה - ד"ר דנה כהן', 'מבוא לפסיכולוגיה'],
    ['ד״ר דנה כהן-לוי: מבוא לפסיכולוגיה קבוצה 2', 'מבוא לפסיכולוגיה - 7012310-01'],
    ['מבוא לפסיכולוגיה הרצאה 7', 'מבוא לפסיכולוגיה (קבוצה 02) סמסטר א\''],
    ['הרצאה 4 | סטטיסטיקה ב\'', 'סטטיסטיקה ב'],
    ['סטטיסטיקה ב תרגול', 'סטטיסטיקה 2'],
    ['פיזיקה 1 מכניקה 22/11/2026', 'פיזיקה 1 - מכניקה, תשפ"ז'],
    ['חדו״א א׳ - זום', 'חדו"א 1'],
    ['Linear Algebra 2 - Lecture 5', 'Linear Algebra II'],
    ['פסיכולוגיה חברתית', 'מבוא לפסיכולוגיה חברתית'],
    ['דיני החוזים', 'דיני חוזים'],
    ['7012310 שיעור', 'מבוא לפסיכולוגיה 7012310-01'],
    ['אלגוריתמים, פרופ\' אבי לוי, תירגול 3', 'אלגוריתמים'],
    ['הקלטה של אנטומיה', 'אנטומיה'],
    ['יום ב 10:00 כלכלה א׳ - הרצאה+תרגול', 'כלכלה א 1-7012310-1'],
    ['מבוא לתכנות ב Python', 'מבוא לתכנות ב-Python'],
    ['אלגברה ליניארית 1', 'אלגברה לינארית א'],
    ['חדוא 2 תרגול 5', 'חדו"א ב\''],
    ['Zoom: Intro to Biology (Prof. Smith)', 'Introduction to Biology'],
  ]) assert.equal(lands(topic, [name]), '100', `${topic} = ${name}`);
});

test('names that must not be merged', () => {
  for (const [topic, name] of [
    ['סטטיסטיקה א', 'סטטיסטיקה ב'],
    ['חדו"א 1', 'חדו"א 2'],
    ['Calculus I', 'Calculus II'],
    ['פיזיקה 1', 'פיזיקה 2 קבוצה 1'],
    ['סטטיסטיקה', 'סטטיסטיקה ב'],
    ['מבוא לכלכלה - מיקרו', 'מבוא לכלכלה - מאקרו'],
    ['מבוא לפסיכולוגיה חברתית', 'מבוא לפסיכולוגיה'],
    ['מבוא לסוציולוגיה', 'מבוא לפסיכולוגיה'],
    ['דיני חוזים', 'דיני עונשין'],
    ['תורת המשחקים', 'תורת המשפט'],
    ['חשבונאות פיננסית', 'חשבונאות ניהולית'],
    ['מבוא למדעי המחשב', 'מבוא למדעי ההתנהגות'],
    ['פיזיקה 1 (חשמל)', 'פיזיקה 1 (מכניקה)'],
    ['מעבדה בפיזיקה 1', 'פיזיקה 1'],
    ['סמינר מחקר', 'סמינר מחקר בכלכלה'],
    ['פיזיולוגיה תשפ"ה', 'פיזיולוגיה תשפ"ו'],
    ['7012310-1 פיזיולוגיה תשפ"ה', 'פיזיולוגיה 7012310-1 תשפ"ו'],
    ['מבוא לתכנות ב-C', 'מבוא לתכנות ב-Python'],
    ['Statistics A', 'Statistics B'],
    ['כימיה 89-195', 'כימיה 89-196'],
    ['Zoom Meeting', 'אנטומיה'],
    ['הפגישה של דנה כהן', 'אנטומיה'],
    ['אלגברה לינארית 1 למדעי המחשב', 'אלגברה לינארית 1 למהנדסים'],
    ['הסתברות', 'הסתברות וסטטיסטיקה'],
    ['פסיכולוגיה התפתחותית', 'פסיכולוגיה התפתחותית מתקדמת'],
    ['כלכלה א\' 2025-26', 'כלכלה א תשפ"ז'],
    ['סטטיסטיקה סמסטר ב', 'סטטיסטיקה ב'],
    ['ביולוגיה של התא', 'ביולוגיה'],
    ['מיקרוכלכלה', 'מקרוכלכלה'],
  ]) assert.equal(lands(topic, [name]), '', `${topic} != ${name}`);
});

test('the same course in two years: by the date, and apart when that does not tell', () => {
  const two = [course(500, 'פיזיולוגיה תשפ"ו'), course(900, 'פיזיולוגיה תשפ"ז')];
  assert.equal(lands('פיזיולוגיה', two, '2026-11-10'), '900');
  assert.equal(lands('פיזיולוגיה', two, '2026-05-10'), '500');
  assert.equal(lands('פיזיולוגיה', [course(1, 'פיזיולוגיה'), course(2, 'פיזיולוגיה')], '2026-05-10'), '');
  const all = arrange({ seen: [course(2, 'פיזיולוגיה'), course(1, 'פיזיולוגיה')], docs: [{ id: 'a', courseId: '1', courseName: 'פיזיולוגיה' }, { id: 'b', courseId: '2', courseName: 'פיזיולוגיה' }], recs: [rec('פיזיולוגיה')] });
  assert.equal(all.length, 3);
  assert.equal(new Set(all.map((c) => c.key)).size, 3);
  assert.deepEqual(all.filter((c) => c.courseId).map((c) => c.docs.length), [1, 1]);
});

test('an unsure match is offered, and the user connects or separates', () => {
  const seen = [course(7, 'מבוא לפסיכולוגיה חברתית')];
  const topic = 'פסיכולוגיה חברתית דנה כהן';
  const one = arrange({ recs: [rec(topic)], seen }).find((c) => c.recs.length);
  assert.equal(one.courseId, '');
  assert.equal(one.maybe, courseKey(seen[0].name));
  assert.equal(lands(topic, seen, undefined, { [courseKey(topic)]: one.maybe }), '7');
  assert.equal(lands('פסיכולוגיה חברתית', seen, undefined, { [courseKey('פסיכולוגיה חברתית')]: '' }), '');
  assert.equal(arrange({ recs: [rec('אנטומיה')], seen }).find((c) => c.recs.length).maybe, '');
  for (const [x, name] of [['ד"ר כהן סטטיסטיקה א', 'סטטיסטיקה א'], ['פסיכולוגיה קוגנטיבית', 'פסיכולוגיה קוגניטיבית'], ['שיעור השלמה באנטומיה', 'אנטומיה'], ['Dana Cohen - Anatomy', 'Anatomy']])
    assert.equal(arrange({ recs: [rec(x)], seen: [course(1, name)] }).find((c) => c.recs.length).maybe, courseKey(name), x);
});

test('connected by hand to a course that is made of recordings alone, in any order', () => {
  const a = rec('סטטיסטיקה למדעי החברה'), b = rec('נוירוביולוגיה'), links = { [courseKey(a.topic)]: courseKey(b.topic) };
  for (const recs of [[a, b], [b, a]]) { const list = arrange({ recs, links }); assert.deepEqual(list.map((c) => [c.name, c.recs.length]), [['נוירוביולוגיה', 2]]); }
});

test('notes and cards stay with their lecture when it moves to another course', () => {
  const topic = 'אנטומיה', r = rec(topic), key = courseKey(topic);
  const notes = [{ id: 's', kind: 'summary', ref: `rec|${r.id}`, course: key }, { id: 'q', kind: 'sheet', ref: `course|${key}`, course: key }, { id: 'x', kind: 'step-draft', ref: 'z', course: 'z' }];
  const cards = [{ id: 'c', course: key, src: { kind: 'rec', id: r.id } }, { id: 'd', course: key }];
  const [c, more] = arrange({ recs: [r], notes, cards, seen: [course(3, 'גוף האדם')], links: { [key]: courseKey('גוף האדם') } });
  assert.equal(more, undefined);
  assert.deepEqual([c.courseId, c.notes.length, c.cards.length], ['3', 2, 2]);
});

test('odd names do not break anything', () => {
  for (const x of ['', '   ', 'א', '2', '???', '()', 'שיעור 3', '2026-11-10', 'x'.repeat(5000), '((((', 'ד"ר']) {
    assert.equal(typeof courseKey(x), 'string');
    assert.equal(arrange({ recs: [rec(x)], seen: [course(1, 'אנטומיה')] }).find((c) => c.recs.length).recs.length, 1, x);
  }
});

test('locate finds the passage a sentence is from', () => {
  const list = passages({ docs: [{ id: 'd', name: 'x.pdf', pages: [{ n: 1, text: 'הלב מזרים דם לכל הגוף' }, { n: 2, text: 'הריאות מכניסות חמצן לדם' }] }] });
  assert.equal(locate('בריאות נכנס חמצן אל הדם', list).src.page, 2);
  assert.equal(locate('הכבד מפרק רעלים שונים', list), null);
});
