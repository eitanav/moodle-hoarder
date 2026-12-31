// The study planner: days that are not 24 hours, awkward calendars, too little
// time, several courses, and going on after missed days.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
const MH = loadMH('lib/util.js', 'lib/net.js', 'lib/dates.js', 'lib/transcript.js', 'lib/planner.js');
const D = MH.days, { make, again, missed } = MH.planner;
const lectures = (course, n, minutes = 90) => Array.from({ length: n }, (_, i) => ({ id: `${course}${i + 1}`, course, title: `${course} ${i + 1}`, kind: 'learn', minutes }));
const WEEK = [120, 120, 120, 120, 120, 120, 0];
const sum = (d) => d.sessions.reduce((n, s) => n + s.minutes, 0);
const done = (p, id) => p.days.flatMap((d) => d.sessions).filter((s) => s.unit === id).reduce((n, s) => n + s.minutes, 0);

// What must hold for every plan.
function sound(p, input) {
  const exam = new Map(input.courses.map((c) => [c.key, [...(c.exams || [])].sort().find((d) => d >= input.today)]));
  const ids = new Set();
  p.days.forEach((d, i) => {
    if (i) assert.equal(D.diff(p.days[i - 1].day, d.day), 1, 'no day is missing or double');
    assert.ok(sum(d) <= d.free, `${d.day}: ${sum(d)} of ${d.free}`);
    if ((input.off || []).includes(d.day) || !(input.extra?.[d.day] ?? input.week[D.weekday(d.day)])) assert.equal(d.sessions.length, 0, `nothing on ${d.day}`);
    for (const s of d.sessions) {
      assert.ok(s.minutes >= 5 && s.minutes <= d.free && s.minutes % 1 === 0, `${s.minutes} minutes`);
      assert.ok(!ids.has(s.id), `double ${s.id}`); ids.add(s.id);
      const u = input.units.find((x) => x.id === s.unit);
      if (u?.kind === 'task') assert.ok(d.day <= u.until, `${u.id} after its date`); else assert.ok(d.day < exam.get(s.course), `${s.course} after its exam`);
    }
  });
  for (const u of input.units) assert.ok(done(p, u.id) <= u.minutes, `${u.id} too much`);
}

test('days in Israel, around midnight and when the clock changes', () => {
  assert.equal(D.of(Date.UTC(2027, 0, 3, 21, 59)), '2027-01-03');
  assert.equal(D.of(Date.UTC(2027, 0, 3, 22, 0)), '2027-01-04');      // winter, UTC+2
  assert.equal(D.of(Date.UTC(2027, 6, 3, 21, 0)), '2027-07-04');      // summer, UTC+3
  assert.equal(new Date(D.at('2027-03-25', 90)).toISOString(), '2027-03-24T23:30:00.000Z');
  assert.equal(new Date(D.at('2027-03-26', 150)).toISOString(), '2027-03-26T00:30:00.000Z'); // 02:30 does not exist: 03:30
  assert.equal(new Date(D.at('2027-03-26', 23 * 60 + 59)).toISOString(), '2027-03-26T20:59:00.000Z');
  assert.equal(D.of(D.at('2027-10-31', 90)), '2027-10-31');            // an hour that happens twice
  assert.equal(D.diff('2027-03-25', '2027-03-28'), 3);
  assert.equal(D.add('2027-10-30', 2), '2027-11-01');
  assert.equal(D.add('2028-02-28', 1), '2028-02-29');
  assert.equal(D.weekday('2027-01-02'), 6);
  for (const bad of ['2027-02-30', '2027-1-1', '', null, 'x']) assert.equal(D.valid(bad), false);
  // Every day of a year has a midnight of its own.
  for (let d = '2027-01-01'; d < '2028-01-01'; d = D.add(d, 1)) { const c = D.clockAt(D.at(d, 0)); assert.equal(c.day, d); assert.equal(c.minutes, 0); }
});
test('the last day to work on something', () => {
  assert.equal(D.lastDay(D.at('2027-01-18', 0)), '2027-01-17');        // 00:00 is the end of the day before
  assert.equal(D.lastDay(D.at('2027-01-17', 23 * 60 + 59)), '2027-01-17');
  assert.equal(D.lastDay(D.at('2027-01-17', 10 * 60)), '2027-01-16');  // a morning leaves no time
});

test('a calm plan: everything learned, reviewed, with free days', () => {
  const input = { today: '2027-01-03', courses: [{ key: 'A', exams: ['2027-02-02'] }], units: lectures('A', 13, 100), week: WEEK };
  const p = make(input);
  sound(p, input);
  assert.equal(p.level, 'calm'); assert.equal(p.missing, 0); assert.deepEqual(p.left, []); assert.deepEqual(p.problems, []);
  for (const u of input.units) assert.equal(done(p, u.id), 100, u.id);
  assert.ok(p.days.filter((d) => d.kind === 'buffer').length >= 3);
  assert.equal(p.days.at(-1).kind, 'exam');
  assert.ok(p.days.at(-2).sessions.some((s) => s.type === 'final'));
  // In order, and each review some days after the learning.
  const first = input.units.map((u) => p.days.findIndex((d) => d.sessions.some((s) => s.unit === u.id)));
  assert.deepEqual(first, [...first].sort((a, b) => a - b));
  for (const u of input.units.slice(0, 10)) {
    const learned = p.days.findLast((d) => d.sessions.some((s) => s.unit === u.id)).day, looked = p.days.filter((d) => d.sessions.some((s) => s.type === 'review' && s.units.includes(u.id))).map((d) => D.diff(learned, d.day));
    assert.ok(looked.length >= 1 && looked[0] >= 2 && looked[0] <= 7, `${u.id} reviewed after ${looked}`);
  }
  // No day off is followed by a kept day.
  p.days.forEach((d, i) => { if (d.kind === 'buffer' && i < p.days.length - 3) assert.notEqual(p.days[i - 1].kind, 'off'); });
  assert.deepEqual(make(input), p, 'the same input gives the same plan');
});
test('less time: first the free days go, then the reviews, then the depth', () => {
  const at = (today, minutes = 100) => { const input = { today, courses: [{ key: 'A', exams: ['2027-02-02'] }], units: lectures('A', 13, minutes), week: WEEK }; const p = make(input); sound(p, input); return p; };
  const order = ['calm', 'steady', 'full', 'tight', 'short'], levels = ['2027-01-03', '2027-01-08', '2027-01-13', '2027-01-18', '2027-01-22', '2027-01-25', '2027-01-28'].map((d) => at(d));
  const rank = levels.map((p) => order.indexOf(p.level));
  assert.deepEqual(rank, [...rank].sort((a, b) => a - b), rank.join());
  const short = at('2027-01-24');
  assert.equal(short.level, 'short'); assert.equal(short.missing, 0); assert.ok(short.depth < 1);
  for (let i = 1; i <= 13; i++) assert.ok(done(short, `A${i}`) >= 50, 'every lecture is seen');
  const never = at('2027-01-28');
  assert.ok(never.missing > 0); assert.ok(never.left.length > 0);
  assert.equal(never.left.reduce((n, x) => n + x.minutes, 0), never.missing);
});
test('one day left, exam today, exam in the past', () => {
  const base = { courses: [{ key: 'A', exams: ['2027-02-02'] }], units: lectures('A', 5, 60), week: [240, 240, 240, 240, 240, 240, 240] };
  const one = make({ ...base, today: '2027-02-01' });
  sound(one, { ...base, today: '2027-02-01' });
  assert.equal(one.days.length, 2); assert.ok(sum(one.days[0]) >= 200); assert.ok(one.days[0].sessions.some((s) => s.type === 'final'));
  const now = make({ ...base, today: '2027-02-02' });
  assert.ok(now.problems.some((x) => x.code === 'today')); assert.equal(now.days.flatMap((d) => d.sessions).length, 0); assert.equal(now.days[0].kind, 'exam');
  const over = make({ ...base, today: '2027-02-03' });
  assert.deepEqual(over.days, []); assert.ok(over.problems.some((x) => x.code === 'past' && x.day === '2027-02-02'));
  // The second date counts when the first is over.
  const second = make({ ...base, courses: [{ key: 'A', exams: ['2027-02-02', '2027-02-20'] }], today: '2027-02-03' });
  assert.equal(second.missing, 0); assert.equal(second.days.at(-1).day, '2027-02-20');
  assert.ok(make({ ...base, courses: [{ key: 'A', exams: [] }], today: '2027-01-01' }).problems.some((x) => x.code === 'no-exam'));
});
test('no hours at all, and nothing to learn', () => {
  const base = { today: '2027-01-03', courses: [{ key: 'A', exams: ['2027-02-02'] }], units: lectures('A', 3), week: [0, 0, 0, 0, 0, 0, 0] };
  const none = make(base);
  assert.ok(none.problems.some((x) => x.code === 'no-time')); assert.equal(none.missing > 0, true); assert.equal(none.days.flatMap((d) => d.sessions).length, 0);
  const off = make({ ...base, week: WEEK, off: Array.from({ length: 31 }, (_, i) => D.add('2027-01-03', i)) });
  assert.ok(off.problems.some((x) => x.code === 'no-time'));
  assert.ok(make({ ...base, week: WEEK, units: [] }).problems.some((x) => x.code === 'nothing'));
  assert.deepEqual(make({ today: '2027-01-03' }).days, []);
  assert.ok(make({ ...base, week: ['x', -5, NaN, null, undefined, 1e9, 0] }).days.every((d) => d.free >= 0 && d.free <= 960));
});
test('days off stay free, one day can have other hours', () => {
  const input = { today: '2027-01-03', courses: [{ key: 'A', exams: ['2027-01-20'] }], units: lectures('A', 6), week: [90, 90, 90, 90, 90, 90, 0], off: ['2027-01-05', '2027-01-06'], extra: { '2027-01-09': 180, '2027-01-10': 0 } };
  const p = make(input), of = (day) => p.days.find((d) => d.day === day);
  sound(p, input);
  assert.equal(of('2027-01-05').kind, 'off'); assert.equal(of('2027-01-10').kind, 'off'); assert.equal(of('2027-01-09').free, 180); assert.equal(of('2027-01-16').kind, 'off');
});
test('several courses and a task compete', () => {
  const input = {
    today: '2027-01-03', week: [180, 180, 180, 180, 180, 120, 0],
    courses: [{ key: 'A', name: 'A', exams: ['2027-02-02'] }, { key: 'B', exams: ['2027-02-05'] }, { key: 'C', exams: ['2027-02-14'] }],
    units: [...lectures('A', 8), ...lectures('B', 8), ...lectures('C', 8), { id: 't1', course: 'B', kind: 'task', title: 'essay', minutes: 300, until: '2027-01-14' }],
  };
  const p = make(input);
  sound(p, input);
  assert.equal(p.missing, 0);
  assert.equal(done(p, 't1'), 300);
  assert.ok(p.days.findLast((d) => d.sessions.some((s) => s.unit === 't1')).day < '2027-01-14', 'the task is ready a day early');
  assert.deepEqual(p.days.find((d) => d.day === '2027-01-14').due, ['t1']);
  // Not one course after the other: in the first two weeks all are touched.
  assert.equal(new Set(p.days.slice(0, 14).flatMap((d) => d.sessions).filter((s) => s.type === 'learn').map((s) => s.course)).size, 3);
  // The nearer exam is ahead of the later ones.
  const half = (c) => p.days.findIndex((d) => d.sessions.some((s) => s.unit === `${c}4`));
  assert.ok(half('A') <= half('C'), `${half('A')} ${half('C')}`);
});
test('exams on two days in a row leave the afternoon between them', () => {
  const input = { today: '2027-01-24', week: [240, 240, 240, 240, 240, 240, 0], courses: [{ key: 'A', exams: ['2027-02-01'] }, { key: 'B', exams: ['2027-02-02'] }], units: [...lectures('A', 5), ...lectures('B', 5)] };
  const p = make(input), day = p.days.find((d) => d.day === '2027-02-01');
  sound(p, input);
  assert.equal(p.missing, 0); assert.equal(day.free, 120); assert.ok(day.sessions.every((s) => s.course === 'B'));
});
test('a task after its date is reported, a task alone is planned', () => {
  const input = { today: '2027-01-10', week: WEEK, courses: [], units: [{ id: 't1', course: '', kind: 'task', title: 'x', minutes: 200, until: '2027-01-20' }, { id: 't2', course: '', kind: 'task', title: 'y', minutes: 60, until: '2027-01-09' }] };
  const p = make(input);
  sound(p, input);
  assert.equal(done(p, 't1'), 200); assert.ok(p.problems.some((x) => x.code === 'late' && x.unit === 't2')); assert.deepEqual(p.left.map((x) => x.unit.id), ['t2']);
});
test('across the change to summer time and back', () => {
  for (const [today, exam] of [['2027-03-18', '2027-04-08'], ['2027-10-20', '2027-11-10']]) {
    const input = { today, courses: [{ key: 'A', exams: [exam] }], units: lectures('A', 8), week: WEEK }, p = make(input);
    sound(p, input);
    assert.equal(p.days.length, D.diff(today, exam) + 1); assert.equal(p.missing, 0);
  }
});

test('going on after missed days', () => {
  const input = { today: '2027-01-03', courses: [{ key: 'A', exams: ['2027-02-02'] }], units: lectures('A', 10, 100), week: WEEK };
  const p = make(input), ticks = {};
  // Three days done, then four missed.
  for (const d of p.days.slice(0, 3)) for (const s of d.sessions) ticks[s.id] = true;
  const today = '2027-01-10', lost = missed(p.days, ticks, today);
  assert.ok(lost.length > 0);
  const q = again(input, p.days, ticks, today);
  assert.equal(q.missing, 0);
  assert.equal(missed(q.days, ticks, today).length, 0, 'what was missed is planned again');
  for (const u of input.units) assert.equal(done(q, u.id), 100, `${u.id} is still learned in full`);
  assert.ok(q.days.slice(0, 3).every((d) => d.sessions.every((s) => ticks[s.id])), 'what was done stays');
  // A lecture that was learned is still reviewed.
  assert.ok(q.days.some((d) => d.day >= today && d.sessions.some((s) => s.type === 'review' && s.units.includes('A1'))));
  assert.deepEqual(again(input, q.days, ticks, today).days, q.days, 'doing it twice changes nothing');
});
test('planning again in the middle of a day counts what was done today', () => {
  const input = { today: '2027-01-03', courses: [{ key: 'A', exams: ['2027-02-02'] }], units: lectures('A', 10, 60), week: WEEK };
  const p = make(input), first = p.days[0].sessions[0], q = again(input, p.days, { [first.id]: true }, '2027-01-03');
  const now = q.days[0];
  assert.equal(now.sessions[0].id, first.id); assert.ok(sum(now) <= 120); assert.equal(new Set(now.sessions.map((s) => s.id)).size, now.sessions.length);
  assert.equal(done(q, 'A1'), 60);
});

test('work done ahead of its day is not planned again', () => {
  const input = { today: '2027-01-03', courses: [{ key: 'A', exams: ['2027-02-02'] }], units: lectures('A', 10, 60), week: WEEK };
  const p = make(input), ahead = p.days.flatMap((d) => d.sessions).filter((s) => ['A1', 'A2', 'A3'].includes(s.unit)), ticks = Object.fromEntries(ahead.map((s) => [s.id, true]));
  let q = again(input, p.days, ticks, '2027-01-04');
  for (let k = 0; k < 3; k++) q = again(input, q.days, ticks, '2027-01-04');
  for (const u of input.units) assert.equal(done(q, u.id), 60, u.id);
  assert.deepEqual(q.days.filter((d) => d.day <= '2027-01-04').map((d) => d.sessions.filter((s) => ticks[s.id]).length), [1, ahead.length - 1]);
});
test('a lecture gone over in half the time is not planned again', () => {
  const input = { today: '2027-01-24', courses: [{ key: 'A', exams: ['2027-02-02'] }], units: lectures('A', 13, 100), week: WEEK }, p = make(input);
  const ticks = Object.fromEntries(p.days[1].sessions.map((s) => [s.id, true])), q = again(input, p.days, ticks, '2027-01-26');
  assert.ok(p.depth < 1);
  for (const s of p.days[1].sessions) assert.equal(q.days.filter((d) => d.day >= '2027-01-26').flatMap((d) => d.sessions).filter((x) => x.unit === s.unit && x.type === 'learn').length, 0);
});

test('two thousand random calendars', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  const t0 = Date.now();
  for (let k = 0; k < 2000; k++) {
    const today = D.add('2027-01-01', rnd(330)), keys = ['A', 'B', 'C', 'D'].slice(0, 1 + rnd(4));
    const input = {
      today, week: Array.from({ length: 7 }, () => rnd(3) ? rnd(9) * 30 : 0), off: Array.from({ length: rnd(4) }, () => D.add(today, rnd(30))), extra: rnd(3) ? {} : { [D.add(today, rnd(20))]: rnd(500) },
      courses: keys.map((key) => ({ key, exams: rnd(8) ? [D.add(today, rnd(45) - 3)] : [] })), spent: 0,
      units: keys.flatMap((key) => [...lectures(key, rnd(9), 10 + rnd(34) * 5), ...(rnd(2) ? [{ id: `t${key}`, course: key, kind: 'task', title: 't', minutes: 30 + rnd(80) * 5, until: D.add(today, rnd(30) - 2) }] : [])]),
    };
    const p = make(input);
    try { sound(p, input); } catch (e) { e.message += `\n${JSON.stringify(input)}`; throw e; }
    if (p.level === 'calm' && !p.left.length) for (const u of input.units) if (u.kind === 'task' || p.days.length && input.courses.find((c) => c.key === u.course).exams[0] > today) assert.equal(done(p, u.id), u.minutes, JSON.stringify(input));
    // Half of it is done, a few days pass.
    const ticks = {}, later = D.add(today, rnd(6));
    for (const d of p.days) for (const s of d.sessions) if (d.day <= later && rnd(2)) ticks[s.id] = true;
    const q = again(input, p.days, ticks, later);
    for (const d of q.days) assert.ok(d.day < later || sum(d) <= Math.max(d.free, d.sessions.filter((s) => ticks[s.id]).reduce((n, s) => n + s.minutes, 0)), `${d.day} is too full\n${JSON.stringify(input)}`);
    assert.equal(new Set(q.days.flatMap((d) => d.sessions.map((s) => s.id))).size, q.days.flatMap((d) => d.sessions).length);
  }
  assert.ok(Date.now() - t0 < 20000, `${Date.now() - t0} ms`);
});
test('a whole degree of material in reasonable time', () => {
  const keys = ['A', 'B', 'C', 'D', 'E', 'F'], input = { today: '2027-01-03', week: [300, 300, 300, 300, 300, 200, 0], courses: keys.map((key, i) => ({ key, exams: [D.add('2027-02-20', i * 7)] })), units: keys.flatMap((k) => lectures(k, 30)) };
  const t0 = Date.now(), p = make(input);
  sound(p, input);
  assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
});

test('how long things take', () => {
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:09.000\nשלום\n\n01:29:50.000 --> 01:30:00.000\nסוף\n';
  assert.equal(MH.planner.minutesOf({ rec: { text: vtt } }, false), 105); assert.equal(MH.planner.minutesOf({ rec: { text: vtt } }, true), 45);
  const slides = { type: 'pptx', pages: Array.from({ length: 40 }, (_, n) => ({ n, text: 'x'.repeat(200) })) };
  assert.equal(MH.planner.minutesOf({ doc: slides }, false), 80);
  assert.equal(MH.planner.minutesOf({ doc: { type: 'pdf', pages: [] } }, false), 10);
});

test('an exam that cannot be saved takes nothing from the next one', () => {
  const input = { today: '2027-04-03', courses: [{ key: 'A', exams: ['2027-04-04'] }, { key: 'B', exams: ['2027-04-17'] }], units: [...lectures('A', 4, 120), ...lectures('B', 7, 100)], week: [60, 60, 300, 60, 60, 60, 180] };
  const p = make(input);
  sound(p, input);
  assert.ok(p.missing > 0 && p.left.every((x) => x.unit.course === 'A'));
  assert.deepEqual([p.depth, p.crunch], [0.5, '2027-04-03'], 'and it is said what gets half of its time');
  for (let i = 1; i <= 7; i++) assert.equal(done(p, `B${i}`), 100);
  assert.ok(p.days.some((d) => d.sessions.some((s) => s.type === 'review' && s.course === 'B')));
});
test('a sitting that was done ahead does not tick another one of the same day', () => {
  const input = { today: '2027-01-03', courses: [{ key: 'A', exams: ['2027-01-20'] }], units: [{ id: 'A1', course: 'A', title: 'A1', kind: 'learn', minutes: 480 }], week: [60, 60, 60, 60, 60, 60, 60] };
  const old = make(input).days, ahead = old[1].sessions.find((s) => s.unit === 'A1'), ticks = { [ahead.id]: 1 };
  const p = again(input, old, ticks, '2027-01-03'), ticked = p.days.flatMap((d) => d.sessions).filter((s) => ticks[s.id]);
  assert.equal(ticked.length, 1, 'only what was done is done');
  assert.equal(done(p, 'A1'), 480);
  // Also when that day comes and the plan is made again.
  const later = again(input, p.days, ticks, '2027-01-04');
  assert.equal(later.days.flatMap((d) => d.sessions).filter((s) => ticks[s.id]).length, 1);
});
// What the page promises, on hundreds of random terms: the hours of a day, days
// off, dates, and that everything is planned or said to be missing. Some of it
// is then ticked, days pass, and the plan is made again.
test('random terms keep every promise', () => {
  let seed = 20270103;
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }, int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), pick = (a) => a[int(0, a.length - 1)], round5 = (n) => Math.max(5, Math.round(n / 5) * 5);
  const hours = () => Array.from({ length: 7 }, () => pick([0, 0, 30, 60, 120, 120, 180, 300, 600, 5, 45]));
  const nextOf = (input, key) => input.courses.find((c) => c.key === key)?.exams.filter((d) => d >= input.today).sort()[0];
  function check(input, p, ticks = {}, was = new Map(), asked = new Map()) { // asked: what the plan before had for it, and said was missing
    const say = (x) => `${x} ${JSON.stringify(input)}`, ids = new Set(), got = new Map(), add = (m, k, n) => m.set(k, (m.get(k) || 0) + n);
    for (const d of p.days) {
      const fresh = d.sessions.filter((s) => !ticks[s.id]), old = sum(d) - sum({ sessions: fresh });
      for (const s of d.sessions) { assert.ok(!ids.has(s.id), say(`double ${s.id}`)); ids.add(s.id); }
      if (d.day < input.today) continue;
      let most = input.off.includes(d.day) ? 0 : Math.min(960, input.extra[d.day] ?? input.week[D.weekday(d.day)]);
      if (input.courses.some((c) => c.exams.includes(d.day))) most = input.courses.some((c) => { const n = nextOf(input, c.key); return n > d.day && D.diff(d.day, n) <= 3; }) ? Math.floor(most / 2) : 0;
      assert.ok(sum({ sessions: fresh }) <= Math.max(0, most - (d.day === input.today ? old : 0)), say(`${d.day}: more than ${most}`));
      for (const s of fresh) { const u = input.units.find((x) => x.id === s.unit); assert.ok(s.type === 'task' ? d.day <= u.until : d.day < nextOf(input, s.course), say(`${s.id} too late`)); if (s.unit) add(got, s.unit, s.minutes); }
    }
    const left = new Map(); for (const x of p.left) add(left, x.unit.id, x.minutes);
    let missing = 0;
    for (const u of input.units) {
      const until = u.kind === 'task' ? u.until : nextOf(input, u.course) > input.today ? D.add(nextOf(input, u.course), -1) : '', todo = u.minutes - (was.get(u.id) || 0);
      if (!until) { assert.ok(!got.has(u.id), say(`${u.id} for an exam that is over`)); continue; }
      if (until < input.today) { assert.ok(left.has(u.id) || todo < 10, say(`${u.id} is late and nothing says so`)); continue; }
      if (was.get(u.id) && (todo < 10 || u.kind !== 'task' && !got.has(u.id) && !left.has(u.id) && was.get(u.id) >= asked.get(u.id))) continue; // done, as far as it was planned
      const want = u.kind === 'task' || p.depth === 1 || until > p.crunch ? round5(todo) : Math.min(round5(todo), Math.max(15, round5(round5(todo) * p.depth)));
      assert.equal((got.get(u.id) || 0) + (left.get(u.id) || 0), want, say(`${u.id} is not all there`));
      missing += left.get(u.id) || 0;
    }
    assert.equal(p.missing, missing, say('missing'));
  }
  for (let k = 0; k < 400; k++) {
    const today = D.add('2026-10-20', int(0, 200)), courses = Array.from({ length: int(0, 5) }, (_, i) => ({ key: `c${i}`, exams: Array.from({ length: pick([1, 1, 1, 2, 2, 0]) }, () => D.add(today, int(-5, pick([5, 30, 90])))) })), units = [];
    for (const c of courses) { for (let i = int(0, 14); i > 0; i--) units.push({ id: `rec|${c.key}|${i}`, course: c.key, title: 'x', kind: 'learn', minutes: int(5, pick([60, 120, 480])) }); if (rnd() < 0.6) units.push({ id: `practice|${c.key}`, course: c.key, title: 'x', kind: 'practice', minutes: int(15, 240) }); }
    for (let i = int(0, 3); i > 0; i--) units.push({ id: `task|${i}`, course: `c${int(0, 5)}`, title: 'x', kind: 'task', minutes: int(15, 600), until: D.add(today, int(rnd() < 0.1 ? -3 : 0, 40)) });
    const input = { today, courses, units, week: hours(), off: Array.from({ length: int(0, 6) }, () => D.add(today, int(0, 30))), extra: Object.fromEntries(Array.from({ length: int(0, 3) }, () => [D.add(today, int(0, 20)), pick([0, 30, 90, 240])])) };
    let p = make(input), now = today;
    check(input, p);
    const ticks = {};
    for (let round = 0; round < 3 && p.days.length; round++) {
      const all = p.days.flatMap((d) => d.sessions.map((s) => ({ ...s, day: d.day }))), was = new Map();
      for (const s of all) if (!ticks[s.id] && rnd() < (s.day <= now ? 0.7 : 0.05)) ticks[s.id] = 1;
      for (const s of all) if (ticks[s.id] && s.unit) was.set(s.unit, (was.get(s.unit) || 0) + s.minutes);
      now = D.add(now, int(0, 6));
      const asked = new Map(p.left.map((x) => [x.unit.id, x.minutes])); for (const s of all) if (s.unit) asked.set(s.unit, (asked.get(s.unit) || 0) + s.minutes);
      const next = { ...input, today: now, week: rnd() < 0.3 ? hours() : input.week }, q = again(next, p.days, ticks, now, p.left);
      for (const [id, n] of was) assert.equal(q.days.flatMap((d) => d.sessions).filter((s) => ticks[s.id] && s.unit === id).reduce((a, s) => a + s.minutes, 0), n, `${id}: what was done stays`);
      check(next, q, ticks, was, asked); p = q;
    }
  }
});

test('the length of a lecture: the last time in the file, in every form a transcript has', () => {
  const minutes = (text) => MH.planner.minutesOf({ rec: { id: 'x', text } });
  const vtt = (h) => `WEBVTT\n\n1\n00:00:01.000 --> 00:00:04.000\nשלום --> לכם\n\n2\n${h} --> ${h}\nתודה\n`;
  assert.equal(minutes(vtt('01:30:00.000')), 105); assert.equal(minutes(vtt('30:00.000')), 35);
  assert.equal(minutes('[00:00:05] שלום\n[01:00:00] תודה רבה'), 70);
  assert.equal(minutes('מילה '.repeat(1300)), 10); // no times: by the words
});
