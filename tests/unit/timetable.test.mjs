// Which days a lesson falls on, the calendar file, exams that collide, and
// what a second import changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
const MH = loadMH('lib/util.js', 'lib/dates.js', 'lib/planner.js', 'lib/grades.js', 'lib/timetable.js'), T = MH.timetable;

const lesson = (more = {}) => ({ id: 'l1', name: 'הסתברות', code: '7010105', kind: 'שיעור', day: 0, from: '10:00', to: '12:00', place: 'חדר 101', ...more });
const TERM = { start: '2026-10-18', end: '2027-01-15', breaks: [{ from: '2026-12-06', to: '2026-12-11', name: 'חנוכה' }], moves: [] };
const unfold = (ics) => ics.replace(/\r\n /g, '').split('\r\n');
const value = (lines, key) => lines.filter((l) => l.startsWith(key)).map((l) => l.slice(l.indexOf(':') + 1));
const NOW = new Date('2026-10-01T09:00:00Z');

test('the days of a lesson: from the first one on or after the start, without breaks', () => {
  const { on, out } = T.daysOf(lesson(), TERM);
  assert.equal(on[0], '2026-10-18'); assert.equal(on.at(-1), '2027-01-10'); assert.deepEqual(out, ['2026-12-06']); assert.equal(on.length, 12);
  assert.equal(T.daysOf(lesson({ day: 5 }), TERM).on[0], '2026-10-23'); assert.equal(T.daysOf(lesson({ day: 5 }), TERM).on.at(-1), '2027-01-15', 'the last day counts');
  assert.deepEqual(T.daysOf(lesson(), { start: '', end: '2027-01-01' }), { on: [], out: [] }); assert.deepEqual(T.daysOf(lesson(), { start: '2027-02-01', end: '2027-01-01' }).on, []);
  assert.equal(T.clashes([lesson(), lesson({ id: 'b', from: '11:00', to: '13:00' }), lesson({ id: 'c', from: '12:00', to: '13:00' })]).length, 2);
});

test('the calendar file: weekly, in Israel time, with breaks, a cancelled and a moved lesson', () => {
  const term = { ...TERM, moves: [{ lesson: 'l1', date: '2026-11-01', off: true }, { lesson: 'l1', date: '2026-11-08', to: '2026-11-10', from: '16:00', until: '18:00', place: 'חדר 7' }, { lesson: 'other', date: '2026-11-15', off: true }] };
  const plan = T.against({}, T.lessonEvents([lesson()], term, 30), 'lesson-'), ics = T.write(plan.list, { name: 'מערכת שעות', now: NOW }), L = unfold(ics);
  assert.deepEqual(value(L, 'BEGIN'), ['VCALENDAR', 'VTIMEZONE', 'DAYLIGHT', 'STANDARD', 'VEVENT', 'VALARM', 'VEVENT', 'VALARM']);
  assert.deepEqual(value(L, 'DTSTART;TZID'), ['20261018T100000', '20261110T160000']); assert.deepEqual(value(L, 'DTEND;TZID'), ['20261018T120000', '20261110T180000']);
  assert.ok(L.includes('RRULE:FREQ=WEEKLY;UNTIL=20270110T080000Z'), 'the last lesson, in UTC, winter time'); assert.ok(L.includes('EXDATE;TZID=Asia/Jerusalem:20261101T100000,20261206T100000'));
  assert.ok(L.includes('RECURRENCE-ID;TZID=Asia/Jerusalem:20261108T100000')); assert.deepEqual(value(L, 'UID'), ['lesson-l1@moodle-hoarder', 'lesson-l1@moodle-hoarder']); assert.deepEqual(value(L, 'SEQUENCE'), ['0', '0']);
  assert.ok(L.includes('TRIGGER:-PT30M')); assert.ok(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)); assert.ok(!/[^\r]\n/.test(ics));
  // A series that starts in a break starts after it; summer time ends the semester one hour earlier in UTC.
  const spring = T.lessonEvents([lesson()], { start: '2027-03-07', end: '2027-06-20', breaks: [{ from: '2027-03-07', to: '2027-03-07' }] })[0]; assert.equal(spring.date, '2027-03-14'); assert.ok(T.write([spring], { name: 'x' }).includes('UNTIL=20270620T070000Z'));
  // Only once, and moved: one entry, no series.
  const once = T.write(T.lessonEvents([lesson()], { start: '2026-11-08', end: '2026-11-08', moves: [{ lesson: 'l1', date: '2026-11-08', to: '2026-11-09' }] }), { name: 'x' }); assert.equal(once.match(/BEGIN:VEVENT/g).length, 1); assert.ok(/DTSTART;TZID=Asia\/Jerusalem:20261109T100000/.test(once)); assert.ok(!/WEEKLY|RECURRENCE/.test(once));
});

test('a later file: the same, changed, cancelled and new entries', () => {
  const make = (lessons, log) => T.against(log, T.lessonEvents(lessons, { ...TERM, start: '2099-10-18', end: '2100-01-15', breaks: [] }), 'lesson-'), a = lesson(), b = lesson({ id: 'l2', name: 'גרפים', day: 2 });
  const sum = (x) => x.list.map((e) => `${e.uid.slice(7, 9)} ${e.state} ${e.seq}`);
  const one = make([a, b], { 'exam-1@moodle-hoarder': { seq: 3, sign: 'x', event: {} } }); assert.deepEqual(sum(one), ['l1 new 0', 'l2 new 0']); assert.ok(one.log['exam-1@moodle-hoarder'], 'the exams are not touched');
  const two = make([a, b], one.log); assert.deepEqual(sum(two), ['l1 same 0', 'l2 same 0']);
  const three = make([{ ...a, from: '11:00' }], two.log); assert.deepEqual(sum(three), ['l1 changed 1', 'l2 cancelled 1']);
  const ics = T.write(three.list, { name: 'x' }); assert.equal(ics.match(/STATUS:CANCELLED/g).length, 1); assert.ok(/UID:lesson-l2@moodle-hoarder[\s\S]*SEQUENCE:1[\s\S]*STATUS:CANCELLED/.test(ics));
  const four = make([{ ...a, from: '11:00' }], three.log); assert.deepEqual(sum(four), ['l1 same 1', 'l2 cancelled 1'], 'said again, for a calendar that missed the last file');
  const five = make([{ ...a, from: '11:00' }, b], four.log); assert.deepEqual(sum(five), ['l1 same 1', 'l2 new 2'], 'back again: a higher number than the cancellation');
});

test('exams in the calendar: known hours, unknown end, unknown hour, cancelled', () => {
  const words = { title: ({ name, sitting }) => `מבחן: ${name}, מועד ${sitting}`, noTime: 'השעה לא ידועה', noEnd: 'שעת הסיום לא ידועה' };
  const exam = (id, more) => ({ id, name: 'לוגיקה', sitting: 'א', date: '2099-02-03', time: '', end: '', place: '', ...more });
  const ev = T.examEvents([exam('1', { time: '09:00', end: '12:00' }), exam('2', { time: '09:00' }), exam('3'), exam('4', { off: true }), exam('5', { date: '' })], words, 1440), plan = T.against({}, ev, 'exam-'), L = unfold(T.write(plan.list, { name: 'x', now: NOW }));
  assert.equal(plan.list.length, 3); assert.deepEqual(value(L, 'DTEND'), ['20990203T120000', '20990204']); assert.deepEqual(value(L, 'DTSTART;VALUE'), ['20990203']); assert.ok(L.includes('DESCRIPTION:שעת הסיום לא ידועה')); assert.ok(L.includes('TRIGGER:-PT1440M'));
  const later = T.against(plan.log, T.examEvents([exam('1', { time: '09:00', end: '12:00', off: true })], words, 1440), 'exam-'); assert.deepEqual(later.list.map((e) => `${e.state} ${e.seq}`), ['cancelled 1', 'cancelled 1', 'cancelled 1']);
});

test('text from a page cannot add lines to the calendar', () => {
  const evil = lesson({ id: 'a\r\nX:1', name: 'א\r\nBEGIN:VEVENT\rUID:x\u2028y;z,\\', place: 'חדר\nATTACH:http://x', lecturer: 'a\u0000b' }), ics = T.write(T.lessonEvents([evil], TERM), { name: 'x\r\nY:1' }), L = unfold(ics);
  assert.equal(L.filter((l) => l === 'BEGIN:VEVENT').length, 1); assert.ok(!L.some((l) => /^(?:X:|Y:|ATTACH|y)/.test(l))); assert.ok(!/\r(?!\n)|[\u0000\u2028]/.test(ics)); assert.ok(L.some((l) => l.startsWith('SUMMARY:א\\nBEGIN:VEVENT\\nUID:x y\\;z\\,\\\\')));
});

test('holidays from the Hebrew calendar', () => {
  const list = T.holidays('2026-10-18', '2027-06-25').map((x) => `${x.id} ${x.from} ${x.to}`);
  assert.deepEqual(list, ['hanukkah 2026-12-05 2026-12-12', 'purim 2027-03-23 2027-03-24', 'pesach 2027-04-21 2027-04-28', 'independence 2027-05-11 2027-05-12', 'shavuot 2027-06-10 2027-06-11']);
  assert.deepEqual(T.holidays('2025-04-28', '2025-05-05').map((x) => `${x.from} ${x.to}`), ['2025-04-30 2025-05-01'], '5 Iyar was a Saturday'); assert.deepEqual(T.holidays('2024-05-10', '2024-05-16').map((x) => `${x.from} ${x.to}`), ['2024-05-13 2024-05-14'], '5 Iyar was a Monday'); assert.deepEqual(T.holidays('2026-04-19', '2026-04-23').map((x) => `${x.from} ${x.to}`), ['2026-04-21 2026-04-22'], '5 Iyar on Wednesday stays'); assert.deepEqual(T.holidays('', ''), []);
  assert.deepEqual(T.holidays('2025-10-01', '2025-10-20').map((x) => `${x.id} ${x.from} ${x.to}`), ['kippur 2025-10-01 2025-10-02', 'sukkot 2025-10-06 2025-10-14']);
});

test('exams that are too close', () => {
  const x = (id, date, time = '', more = {}) => ({ id, name: `קורס ${id}`, date, time, ...more }), say = (l) => T.conflicts(l).map((c) => `${c.a.id}${c.b.id} ${c.level} ${c.hours}`);
  assert.deepEqual(say([x('a', '2027-02-03', '09:00'), x('b', '2027-02-03', '16:00')]), ['ab day 7']); assert.deepEqual(say([x('b', '2027-02-04', '09:00'), x('a', '2027-02-03', '16:00')]), ['ab h24 17']); assert.deepEqual(say([x('a', '2027-02-03', '09:00'), x('b', '2027-02-05', '09:00')]), ['ab h48 48']); assert.deepEqual(say([x('a', '2027-02-03', '09:00'), x('b', '2027-02-05', '10:00')]), []);
  assert.deepEqual(say([x('a', '2027-02-03'), x('b', '2027-02-04')]), ['ab h48 null']); assert.deepEqual(say([x('a', '2027-02-03'), x('b', '2027-02-05')]), []); assert.deepEqual(say([x('a', '2027-02-03'), x('b', '2027-02-03', '', { off: true })]), []); assert.deepEqual(say([x('a', '2027-02-03'), { ...x('a', '2027-02-04'), id: 'z' }]), [], 'two sittings of one course');
  assert.deepEqual(say([x('a', '2027-03-25', '12:00'), x('b', '2027-03-26', '12:00')]), ['ab h24 23'], 'the night the clock changes has 23 hours');
});

test('a second import finds its old rows', () => {
  const many = Array.from({ length: 2000 }, (_, i) => ({ id: `m${i}`, name: `קורס ${i}`, code: String(i), sitting: 'א', date: '2027-02-03', time: '09:00', end: '', place: '' })), at = Date.now(), big = T.match('exams', many, many.map((x) => ({ ...x, id: '', date: '2027-02-04' }))); assert.ok(big.rows.every((r) => r.old.name === r.rec.name)); assert.ok(Date.now() - at < 1500, `${Date.now() - at} ms`);
  const e = (id, more) => ({ id, name: 'לוגיקה', code: '1', sitting: 'א', date: '2027-02-03', time: '09:00', end: '', place: '', ...more });
  let m = T.match('exams', [e('o1'), e('o2', { sitting: 'ב', date: '2027-03-03' }), e('o3', { code: '2', name: 'אתיקה' })], [e('', { date: '2027-02-10' }), e('', { sitting: 'ב', date: '2027-03-03' }), e('', { code: '3', name: 'גרפים' })]);
  assert.deepEqual(m.rows.map((r) => `${r.old?.id} ${r.state} ${r.diff.map((d) => `${d.field}:${d.was}`)}`), ['o1 changed date:2027-02-03', 'o2 same ', 'undefined new ']); assert.deepEqual(m.left.map((x) => x.id), ['o3']);
  assert.equal(T.match('exams', [e('old', { date: '2026-02-03' })], [e('', {})]).rows[0].state, 'new', 'last year is another exam');
  const c = (id, more) => ({ id, name: 'לוגיקה', code: '1', kind: '', credits: '3', status: 'open', grade: '', year: 'תשפ"ז', term: 'א', sitting: '', ...more });
  m = T.match('grades', [c('p', { code: '', year: '' }), c('q', { code: '2', name: 'אתיקה', status: 'graded', grade: '70' })], [c('', { status: 'graded', grade: '90' }), c('', { code: '2', name: 'אתיקה', status: 'graded', grade: '80', term: 'ב' })]);
  assert.deepEqual(m.rows.map((r) => `${r.old?.id || '-'} ${r.state}`), ['p changed', '- new'], 'a planned course typed by hand becomes the real one; the same course in another semester is another attempt');
  const l = (id, more) => ({ id, name: 'לוגיקה', code: '1', kind: 'שיעור', group: '', year: '', term: 'א', day: 0, from: '10:00', to: '12:00', place: '', ...more });
  m = T.match('timetable', [l('a'), l('b', { day: 3 })], [l('', { day: 3, from: '14:00', to: '16:00' }), l('', { day: 1 })]); assert.deepEqual(m.rows.map((r) => `${r.old.id} ${r.diff.map((d) => d.field)}`), ['b from,to', 'a day']);
});
