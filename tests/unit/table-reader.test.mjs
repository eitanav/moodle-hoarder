// Tables the way student portals print them. All names and numbers are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
const { tableReader: R } = loadMH('lib/util.js', 'lib/dates.js', 'lib/grades.js', 'lib/table-reader.js');

const roles = (t) => t.columns.map((c) => c.role).join(',');
const recs = (t, kind = t.kind) => R.records(kind, t);
const good = (t) => recs(t).filter((r) => !r.skip).map((r) => r.rec);
const one = (rows, title = '') => { const out = R.read([{ title, rows }]); assert.equal(out.length, 1, JSON.stringify(out.map((t) => t.head))); return out[0]; };
const tsv = (s) => s.trim().split('\n').map((l) => l.split('|').map((x) => x.trim()));

test('small pieces: times, dates, days, semesters, grades', () => {
  assert.deepEqual(['8:00', '08.30', '0830', '20:15:00', '2:30 PM', '25:00', 'abc', '8'].map((x) => R.time(x)), ['08:00', '08:30', '08:30', '20:15', '14:30', '', '', '']);
  assert.deepEqual(R.range('10:00 - 12:00'), ['10:00', '12:00']); assert.deepEqual(R.range('\u200f12:00-10:00\u200f'), ['10:00', '12:00']); assert.deepEqual(R.range('8:00–9:30'), ['08:00', '09:30']); assert.equal(R.range('10:00'), null);
  assert.deepEqual(['15/01/2027', '5.2.27', '2027-01-15', '15-01-2027 09:00', '31/02/2027', '12 בינואר 2027', 'טרם נקבע', ''].map((x) => R.date(x)), ['2027-01-15', '2027-02-05', '2027-01-15', '2027-01-15', '', '2027-01-12', '', '']);
  assert.deepEqual(['א', "ב'", 'יום ג׳', 'רביעי', 'יום חמישי', 'Fri', 'שבת', 'אבג', 'Sunday', 'su'].map(R.day), [0, 1, 2, 3, 4, 5, 6, -1, 0, -1]);
  const T = (x) => { const { year, term } = R.term(x); return `${year}|${term}`; };
  assert.deepEqual(['תשפ"ז א', 'תשפ״ז סמסטר ב׳', "סמסטר א'", 'קיץ תשפ"ו', '2026/27 א', '2026-2027', '2026-2', '1/2026', '2026', 'שנתי', 'Fall 2026', 'Semester B', 'א', 'תש"ף', 'שנה ב סמסטר א', 'תשלום', 'מבוא לתשתיות'].map(T),
    ['תשפ"ז|א', 'תשפ"ז|ב', '|א', 'תשפ"ו|קיץ', 'תשפ"ז|א', 'תשפ"ז|', '2026|ב', '2026|א', '2026|', '|שנתי', '2026|א', '|ב', '|א', 'תש"ף|', 'שנה ב|א', '|', '|']);
  const G = (x) => { const g = R.grade(x); return g ? g.status + g.grade : null; };
  assert.deepEqual(['95', '87.50', '100', '0', '92*', '(78)', '', '-', 'עובר', 'נכשל', 'פטור', 'לא השלים', 'טרם נבחן', 'Pass', 'Exempt', '105', 'שלום'].map(G), ['graded95', 'graded87.5', 'graded100', 'graded0', 'graded92', 'graded78', 'open', 'open', 'pass', 'fail', 'exempt', 'open', 'open', 'pass', 'exempt', null, null]);
  assert.deepEqual(['מועד א', "מועד ב'", 'ג', 'מועד מיוחד', 'A', 'רגיל'].map(R.sitting), ['א', 'ב', 'ג', 'מיוחד', 'א', '']);
  assert.deepEqual(R.slots("ב 10:00-12:00, יום ה' 08:00-09:30"), [{ day: 1, from: '10:00', to: '12:00' }, { day: 4, from: '08:00', to: '09:30' }]);
});

test('a grades list with year, semester, running number, credits and hours', () => {
  const t = one(tsv(`
שנה | סמסטר | מס' | מספר קורס | שם קורס | סוג | נק"ז | ש"ס | ציון | הערות
תשפ"ו | א | 1 | 7010101 | חשבון דיפרנציאלי | שיעור | 5.0 | 6 | 88 |
תשפ"ו | א | 2 | 7010102 | אלגברה לינארית | שיעור | 4.5 | 5 | 91.5 |
תשפ"ו | ב | 3 | 7010103 | מעבדה בפיזיקה | מעבדה | 1 | 2 | עובר |
תשפ"ו | ב | 4 | 7010104 | אנגלית ב' | שיעור | 2 | 4 | פטור | פסיכומטרי
תשפ"ז | א | 5 | 7010105 | הסתברות | שיעור | 3.5 | 4 | |
 | | | | ממוצע מצטבר | | 16 | | 89.66 |
סה"כ נקודות | | | | | | 16 | | |`));
  assert.equal(t.kind, 'grades'); assert.equal(roles(t), 'year,term,,code,name,kind,credits,,grade,note');
  const all = recs(t);
  assert.deepEqual(all.filter((r) => r.skip).map((r) => r.skip), ['sum', 'sum']);
  assert.deepEqual(good(t).map((r) => [r.code, r.credits, r.status, r.grade, r.year, r.term].join(' ')), ['7010101 5 graded 88 תשפ"ו א', '7010102 4.5 graded 91.5 תשפ"ו א', '7010103 1 pass  תשפ"ו ב', '7010104 2 exempt  תשפ"ו ב', '7010105 3.5 open  תשפ"ז א']);
});

test('sections, repeated headings, merged cells, footers', () => {
  const sec = (s) => [{ t: s, c: 4 }], head = ['קוד קורס', 'שם הקורס', 'נ"ז', 'ציון סופי'].map((t) => ({ t, h: true }));
  let t = one([[{ t: 'גיליון ציונים', c: 4 }], sec('סמסטר א תשפ"ו'), head, ['101', 'מבוא לכלכלה', '3', '80'], ['102', 'סטטיסטיקה א', '4', '90'], [{ t: 'ממוצע סמסטריאלי', c: 3 }, '85.71'], sec('סמסטר ב תשפ"ו'), head, ['103', 'סטטיסטיקה ב', '4', '70'], [{ t: 'עמוד 1 מתוך 3', c: 4 }]]);
  assert.equal(t.kind, 'grades'); assert.equal(t.pages, 3);
  assert.deepEqual(good(t).map((r) => `${r.code} ${r.year} ${r.term}`), ['101 תשפ"ו א', '102 תשפ"ו א', '103 תשפ"ו ב']);
  t = one([['סמסטר', 'שם קורס', 'נקודות זכות', 'ציון', 'ממוצע כיתה'], [{ t: 'תשפ"ז א', r: 3 }, 'לוגיקה', '3', '77', '70.1'], ['אתיקה', '2', '95', '88'], ['רטוריקה', '2', 'טרם', ''], [{ t: 'תשפ"ז ב', r: 1 }, 'מחקר איכותני', '4', '100', '82']]);
  assert.equal(roles(t), 'term,name,credits,grade,');
  assert.deepEqual(good(t).map((r) => `${r.name} ${r.year} ${r.term} ${r.status}${r.grade}`), ['לוגיקה תשפ"ז א graded77', 'אתיקה תשפ"ז א graded95', 'רטוריקה תשפ"ז א open', 'מחקר איכותני תשפ"ז ב graded100']);
  // The title of the page says which semester it is.
  t = one([['שם קורס', 'נ.ז.', 'ציון'], ['גאומטריה', '3', '60']], "ציונים, שנת תשפ\"ז סמסטר ב'"); assert.deepEqual([good(t)[0].year, good(t)[0].term], ['תשפ"ז', 'ב']);
});

test('which grade is the grade', () => {
  let t = one(tsv(`קורס | נ"ז | ציון מועד א | ציון מועד ב | ציון סופי\nתורת הקבוצות | 4 | 50 | 81 | 81\nגרפים | 3 | 90 | | 90`));
  assert.equal(roles(t), 'name,credits,grade:א,grade:ב,grade'); assert.deepEqual(good(t).map((r) => r.grade), ['81', '90']);
  t = one(tsv(`קורס | נ"ז | ציון מועד א | ציון מועד ב\nתורת הקבוצות | 4 | 50 | 81\nגרפים | 3 | 90 |`)); assert.deepEqual(good(t).map((r) => r.grade + r.sitting), ['81ב', '90א']);
  t = one(tsv(`קורס | ש"ס | ציון בחינה\nתורת הקבוצות | 4 | 50`)); assert.equal(roles(t), 'name,credits,grade'); assert.deepEqual(t.columns.map((c) => c.sure), [true, false, false]);
  t = one(tsv(`Course No | Course Name | Credits | Semester | Final Grade\nCS-1010 | Intro to Programming | 5 | Fall 2026 | 93\nCS-1020 | Logic | 3 | Spring 2027 | Pass`)); assert.deepEqual(good(t).map((r) => `${r.code} ${r.year} ${r.term} ${r.status}`), ['CS-1010 2026 א graded', 'CS-1020 2027 ב pass']);
  t = one(tsv(`קורס | נ"ז | ציון\n7023010 - מבוא לפיזיקה | 5 | 88\nמכניקה (7023011) | 5 | 250`)); assert.deepEqual(good(t).map((r) => [r.code, r.name, r.odd]), [['7023010', 'מבוא לפיזיקה', undefined], ['7023011', 'מכניקה', '250']]);
});

test('exams: one row per sitting, and all sittings in one row', () => {
  let t = one(tsv(`
קוד קורס | שם קורס | מועד | יום | תאריך | שעה | חדר | הערות
7010101 | חשבון דיפרנציאלי | א | ג | 02/02/2027 | 09:00 | 3.1.10 |
7010101 | חשבון דיפרנציאלי | ב | א | 07/03/2027 | 13:30 - 16:30 | 3.1.10 |
7010105 | הסתברות | א | ד | 03/02/2027 | 09:00 | | המועד מבוטל
7010106 | גרפים | ב | | טרם נקבע | | |`));
  assert.equal(t.kind, 'exams'); assert.equal(roles(t), 'code,name,sitting,day,date,time,place,note');
  assert.deepEqual(recs(t).map((r) => [r.rec.sitting, r.rec.date, r.rec.time, r.rec.end, !!r.rec.off, r.skip].join(' ')), ['א 2027-02-02 09:00  false ', 'ב 2027-03-07 13:30 16:30 false ', 'א 2027-02-03 09:00  true ', 'ב    false date']);
  const two = [[{ t: 'שם קורס', r: 2 }, { t: "מועד א'", c: 2 }, { t: "מועד ב'", c: 2 }], ['תאריך', 'שעה', 'תאריך', 'שעה'], ['לוגיקה', '01/02/2027', '9:00', '01/03/2027', '16:00'], ['אתיקה', '04/02/2027', '9:00', '', '']];
  t = one(two); assert.equal(t.kind, 'exams'); assert.equal(roles(t), 'name,date:א,time:א,date:ב,time:ב');
  assert.deepEqual(good(t).map((r) => `${r.name} ${r.sitting} ${r.date} ${r.time}`), ['לוגיקה א 2027-02-01 09:00', 'לוגיקה ב 2027-03-01 16:00', 'אתיקה א 2027-02-04 09:00']);
  t = one(tsv(`שם הקורס | מועד א | שעה | מועד ב\nלוגיקה | 01/02/2027 09:00 | | 01/03/2027`)); assert.deepEqual(good(t).map((r) => `${r.sitting} ${r.date} ${r.time}`), ['א 2027-02-01 09:00', 'ב 2027-03-01 ']);
  t = one(tsv(`Course | Exam date | Start time | Duration | Room\nLogic | 01/13/2027 | 9:00 | 180 | 12\nEthics | 02/04/2027 | 9:00 | 2:30 | 14`)); assert.deepEqual(good(t).map((r) => `${r.date} ${r.time}-${r.end}`), ['2027-01-13 09:00-12:00', '2027-02-04 09:00-11:30']);
});

test('a timetable as a list', () => {
  let t = one(tsv(`
סמסטר | מס' קורס | שם קורס | סוג | מרצה | יום | משעה | עד שעה | חדר
א | 7010105 | הסתברות | שיעור | ד"ר ירוק | א | 10:00 | 12:00 | 3.1.10
א | 7010105 | הסתברות | תרגיל | מר כחול | ג' | 8:00 | 9:00 | 5.2
א | 7010107 | אנגלית | שיעור | | מקוון | | |`), 'מערכת שעות תשפ"ז');
  assert.equal(t.kind, 'timetable'); assert.equal(roles(t), 'term,code,name,kind,lecturer,day,time,end,place');
  assert.deepEqual(good(t).map((r) => [r.day, r.from, r.to, r.place, r.year, r.term].join(' ')), ['0 10:00 12:00 3.1.10 תשפ"ז א', '2 08:00 09:00 5.2 תשפ"ז א']);
  assert.equal(recs(t)[2].skip, 'when');
  // Day and hours in one cell, two meetings of one course.
  t = one([['שם קורס', 'יום ושעה', 'חדר'], ['הסתברות', "א 10:00-12:00\nיום ד' 14:00-16:00", '101\n202'], ['גרפים', 'ה 12:00-10:00', '303']]);
  assert.equal(roles(t), 'name,slot,place'); assert.deepEqual(good(t).map((r) => `${r.name} ${r.day} ${r.from}-${r.to} ${r.place}`), ['הסתברות 0 10:00-12:00 101', 'הסתברות 3 14:00-16:00 202', 'גרפים 4 10:00-12:00 303']);
  // The second meeting on a row of its own.
  t = one(tsv(`שם קורס | יום | שעות | בניין | חדר\nהסתברות | א | 10:00-12:00 | 3 | 101\n | ד | 14:00-16:00 | 4 | 202`)); assert.deepEqual(good(t).map((r) => `${r.name} ${r.day} ${r.from} ${r.place}`), ['הסתברות 0 10:00 3 101', 'הסתברות 3 14:00 4 202']);
  // The day as a line across the table.
  t = one([['שעות', 'קורס', 'חדר'], [{ t: 'יום ראשון', c: 3 }], ['10:00-12:00', 'הסתברות', '1'], [{ t: 'יום שלישי', c: 3 }], ['12:00-14:00', 'גרפים', '2']]); assert.deepEqual(good({ ...t, kind: 'timetable' }).map((r) => `${r.name} ${r.day}`), ['הסתברות 0', 'גרפים 2']);
});

test('a timetable drawn as a week', () => {
  const t = one([
    ['שעה', 'ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי'],
    ['08:00-09:00', '', { t: 'הסתברות\n7010105\nד"ר ירוק\nחדר 101', r: 2 }, '', '', '', ''],
    ['09:00-10:00', '', '', '', '', ''],
    ['10:00-11:00', 'גרפים\nבניין 3 חדר 7', '', '', '', { t: 'לוגיקה 10:15-12:45', r: 3 }, ''],
    ['11:00-12:00', 'גרפים\nבניין 3 חדר 7', '', '', '', ''],
    ['12:00-13:00', '', '', '', '', ''],
  ], 'מערכת שעות סמסטר א תשפ"ז');
  assert.equal(t.kind, 'timetable'); assert.ok(t.grid);
  assert.deepEqual(good(t).map((r) => [r.day, r.from, r.to, r.name, r.code, r.place, r.lecturer, r.year, r.term].join('|')), ['0|10:00|12:00|גרפים||בניין 3 חדר 7||תשפ"ז|א', '1|08:00|10:00|הסתברות|7010105|חדר 101|ד"ר ירוק|תשפ"ז|א', '4|10:15|12:45|לוגיקה||||תשפ"ז|א']);
  const en = one([['', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'], ['8:00', 'Logic', '', '', '', ''], ['9:00', '', 'Ethics', '', '', '']]); assert.deepEqual(good(en).map((r) => `${r.name} ${r.day} ${r.from}-${r.to}`), ['Logic 0 08:00-09:00', 'Ethics 1 09:00-10:00']);
});

test('tables that are nothing of the kind', () => {
  for (const rows of ['תאריך | נושא | שולח\n01/02/2027 | ברוכים הבאים | המזכירות\n02/02/2027 | עדכון שכר לימוד | המזכירות', 'שם | טלפון\nמוקד התמיכה | 03-0000000', 'סעיף | סכום\nשכר לימוד | 1000\nדמי רווחה | 200', 'א | ב\nג | ד']) assert.equal(R.read([{ rows: tsv(rows) }])[0].kind, 'none', rows);
  assert.deepEqual(R.read([]), []); assert.deepEqual(R.read([{ rows: [] }, { rows: [['']] }]), []);
  assert.doesNotThrow(() => R.read([{ rows: [[{ t: 'x', c: 999, r: 99999 }], ['y']] }]).map((t) => R.records('grades', t)));
});

test('two lists inside one table, and a table without headings', () => {
  const two = R.read([{ rows: tsv(`שם קורס | נ"ז | ציון\nלוגיקה | 3 | 77\nשם קורס | תאריך בחינה | שעה\nגרפים | 01/02/2027 | 09:00`) }]);
  assert.deepEqual(two.map((t) => t.kind), ['grades', 'exams']);
  const bare = one(tsv(`7010101 | חשבון דיפרנציאלי | 5 | 88\n7010102 | אלגברה לינארית | 4.5 | 91`)); assert.equal(bare.kind, 'grades'); assert.equal(roles(bare), 'code,name,credits,grade'); assert.ok(bare.columns.every((c) => !c.sure));
});

test('files: encodings, separators, quotes, formulas', () => {
  const text = 'שם קורס,נ"ז,ציון\r\n"מבוא, חלק א","4","90"\r\n"תשפ""ז",3,80\r\n', L1255 = (s) => Uint8Array.from(s, (c) => (c >= 'א' && c <= 'ת' ? c.charCodeAt(0) - 0x5d0 + 0xe0 : c.charCodeAt(0)));
  const utf8 = new TextEncoder().encode(text), utf16 = new Uint8Array(new Uint16Array([0xfeff, ...[...text.replaceAll(',', '\t')].map((c) => c.charCodeAt(0))]).buffer);
  const want = [['שם קורס', 'נ"ז', 'ציון'], ['מבוא, חלק א', '4', '90'], ['תשפ"ז', '3', '80']];
  for (const [what, bytes] of [['utf-8', utf8], ['utf-8 bom', new Uint8Array([0xef, 0xbb, 0xbf, ...utf8])], ['windows-1255', L1255(text)]]) assert.deepEqual(R.parseText(R.decode(bytes.buffer)), want, what);
  assert.equal(R.parseText(R.decode(utf16.buffer))[0].length, 3);
  assert.deepEqual(R.parseText('sep=;\nא;ב,ג\n'), [['א', 'ב,ג']]); assert.deepEqual(R.parseText('קורס\tציון\nא, ב\t5'), [['קורס', 'ציון'], ['א, ב', '5']]); assert.deepEqual(R.parseText('לוגיקה   3   90'), [['לוגיקה', '3', '90']]); assert.deepEqual(R.parseText('  \n'), []);
  assert.equal(R.fileType(new Uint8Array([0x50, 0x4b, 3, 4]).buffer), 'xlsx'); assert.equal(R.fileType(utf8.buffer), ''); assert.equal(R.fileType(new Uint8Array([]).buffer), '');
  assert.equal(R.toCsv([['=cmd|\' /C calc\'!A0', '-5', '+1+1', '@x', 'a"b,c', 'ציון\n2']]), '\ufeff\'=cmd|\' /C calc\'!A0,-5,\'+1+1,\'@x,"a""b,c","ציון\n2"\r\n');
});

test('grids of components, sorted headings, grades with a word, meetings by date', () => {
  // The heading is a table of its own above the rows.
  const t = R.read([{ title: 'ציונים', rows: [['שם קורס ▲', 'נ"ז', 'ציון ⇅'].map((x) => ({ t: x, h: true }))] }, { rows: tsv('לוגיקה | 3 | 77 (מועד ב)\nאתיקה | 2 | עובר 95\nגרפים | 2 | לא נבחן 0') }]);
  assert.equal(t.length, 1); assert.equal(t[0].title, 'ציונים'); assert.equal(roles(t[0]), 'name,credits,grade'); assert.deepEqual(good(t[0]).map((r) => r.status + r.grade), ['graded77', 'graded95', 'open']);
  const meetings = 'קורס | תאריך | שעה\n' + Array.from({ length: 13 }, (_, i) => `לוגיקה | ${i + 1}/02/2027 | 09:00`).join('\n'); assert.equal(one(tsv(meetings)).kind, 'none');
  assert.equal(one(tsv('קורס | תאריך | שעה\nלוגיקה | 1/02/2027 | 09:00\nאתיקה | 3/02/2027 | 09:00')).kind, 'exams');
});

test('hostile and odd text stays text', () => {
  const t = one([['שם קורס', 'נ"ז', 'ציון'], ['<img src=x onerror=alert(1)>', '3', '90'], ['שם\r\nBEGIN:VEVENT\u0000', '3', '80'], ['x'.repeat(5000), '3', '70']]);
  const names = good(t).map((r) => r.name);
  assert.equal(names[0], '<img src=x onerror=alert(1)>'); assert.equal(names[1], 'שם BEGIN:VEVENT'); assert.equal(names[2].length, 200);
  const big = [['שם קורס', 'נ"ז', 'ציון'], ...Array.from({ length: 3000 }, (_, i) => [`קורס ${'ב'.repeat(i % 40)}`, '3', String(i % 101)])], at = Date.now(); assert.equal(good(one(big)).length, 3000); assert.ok(Date.now() - at < 3000);
});
