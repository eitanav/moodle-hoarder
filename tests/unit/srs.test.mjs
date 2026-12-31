process.env.TZ = 'Asia/Jerusalem';
import test from 'node:test';
import assert from 'node:assert/strict';
const { loadMH } = await import('./_load.mjs');
const { srs } = loadMH('lib/srs.js');
const DAY = 864e5;

// From the reference implementation (ts-fsrs 5.4.2, FSRS-6, default parameters,
// no fuzz), one card per line: [minutes from the start, grade, state after it,
// stability, difficulty, next in days (state 2) or minutes].
const REFERENCE = [
  [[0,3,1,2.3065,2.118104,10],[10,3,2,2.3065,2.111214,2],[7210,3,2,18.180154,2.104331,18],[50410,3,2,93.438346,2.097455,93],[184330,3,2,303.181692,2.090586,303],[678250,3,2,915.885626,2.083724,916]],
  [[0,1,1,0.212,6.4133,1],[1,1,1,0.083357,8.806304,1],[2,3,1,0.103141,8.792727,10],[12,3,2,0.125844,8.779162,1],[59052,2,2,1.049618,9.174779,1],[61932,3,2,2.616315,9.160833,3],[76332,1,3,0.740217,9.7094,10],[76342,3,2,0.793309,9.694919,1],[207382,3,2,4.363217,9.680452,4]],
  [[0,4,2,8.2956,1,8],[28800,4,2,111.586294,1,112],[190080,3,2,386.392056,1,386],[803520,2,2,883.600116,4.010609,884]],
  [[0,2,1,1.2931,5.112171,6],[6,3,1,1.3359,5.102287,10],[16,3,2,1.377162,5.092413,1],[2896,1,3,0.423507,8.372138,10],[2906,1,3,0.159108,9.450161,10],[2916,3,2,0.188672,9.435939,1],[133956,4,2,3.174691,9.232685,3]],
  [[0,3,1,2.3065,2.118104,10],[10,3,2,2.3065,2.111214,2],[4330,1,3,0.636978,7.392238,10],[4340,3,2,0.689446,7.380074,1],[5780,3,2,2.533881,7.367923,3],[139700,4,2,41.385413,6.473633,41],[198740,3,2,95.30191,6.462388,95]],
  [[0,1,1,0.212,6.4133,1],[1,2,1,0.212,7.60421,6],[7,3,1,0.246689,7.591834,10],[17,3,2,0.284206,7.57947,1],[131057,1,3,0.234751,9.189617,10],[131067,2,3,0.234751,9.447258,15],[131082,3,2,0.271337,9.433039,1],[149802,3,2,1.749178,9.418835,2],[152682,2,2,2.646319,9.599424,3]],
];
test('the same results as the reference implementation of FSRS-6', () => {
  const start = Date.UTC(2026, 0, 5, 9);
  for (const rows of REFERENCE) {
    let card = {};
    for (const [minutes, g, state, s, d, next] of rows) {
      const at = start + minutes * 60000;
      card = srs.answer(card, g, at);
      const say = JSON.stringify([minutes, g]);
      assert.equal(card.state, state, say);
      assert.ok(Math.abs(card.s - s) < 2e-6 * Math.max(1, s), `${say} stability ${card.s} ${s}`);
      assert.ok(Math.abs(card.d - d) < 2e-6, `${say} difficulty ${card.d} ${d}`);
      if (state === 2) assert.equal(srs.dayOf(card.due) - srs.dayOf(at), next, say); else assert.equal((card.due - at) / 60000, next, say);
    }
  }
});
test('the chance to remember is 90% after as many days as the stability says', () => {
  for (const s of [0.5, 3, 120]) assert.ok(Math.abs(srs.recall(s, s) - 0.9) < 1e-9);
});

test('a day ends at four in the morning, also when the clock changes', () => {
  const at = (s) => new Date(s).getTime();
  assert.equal(srs.dayOf(at('2026-03-10T03:59:00')), srs.dayOf(at('2026-03-09T12:00:00')));
  assert.equal(srs.dayOf(at('2026-03-10T04:00:00')), srs.dayOf(at('2026-03-09T12:00:00')) + 1);
  // Summer time in Israel began on 27 March 2026 and ended on 25 October 2026.
  for (const [a, b] of [['2026-03-26', '2026-03-27'], ['2026-03-27', '2026-03-28'], ['2026-10-24', '2026-10-25'], ['2026-10-25', '2026-10-26'], ['2026-12-31', '2027-01-01']]) {
    assert.equal(srs.dayOf(at(`${b}T04:30:00`)) - srs.dayOf(at(`${a}T23:00:00`)), 1, b);
    const start = new Date(srs.dayStart(srs.dayOf(at(`${b}T12:00:00`))));
    assert.deepEqual([start.getDate(), start.getHours()], [Number(b.slice(8)), 4], b);
  }
});
test('a card is due from the morning of its day', () => {
  const evening = new Date('2026-03-26T23:30:00').getTime();
  const card = srs.answer({}, 4, evening);
  assert.equal(new Date(card.due).getHours(), 4);
  assert.equal(srs.plan([{ id: 'a', ...card }], { now: card.due - 1 }).review.length, 0);
  assert.equal(srs.plan([{ id: 'a', ...card }], { now: card.due }).review.length, 1);
});
test('the four answers lead further and further', () => {
  let card = {}, now = new Date('2026-02-01T10:00:00').getTime();
  assert.deepEqual(srs.preview(card, now).map((x) => x.minutes || `${x.days}d`), [1, 6, 10, '8d']);
  for (let i = 0; i < 8; i++) {
    card = srs.answer(card, 3, now); now = card.due + 36e5;
    const p = srs.preview(card, now).map((x) => x.due);
    assert.ok(p[0] < p[1] && p[1] <= p[2] && p[2] <= p[3], JSON.stringify(p));
  }
  assert.equal(card.log.length, 8);
});
test('a wrong clock or a damaged row never throws', () => {
  for (const card of [{ state: 2, s: NaN, d: 5, due: 1, last: 1 }, { state: 2, s: 5, d: 5, last: Date.now() + 9 * DAY, due: 5 }, { state: 1, step: 9, s: 1, d: 1, last: 5 }, { state: 3 }, { log: 'x', state: 0 }]) {
    for (const g of [1, 2, 3, 4]) { const x = srs.answer({ ...card, log: [] }, g); assert.ok(x.due > Date.now() && x.s > 0 && x.d >= 1 && x.d <= 10); }
  }
  assert.deepEqual(srs.replay('nonsense'), {});
});

test('answers on two computers can be put together', () => {
  const t0 = new Date('2026-01-05T09:00:00').getTime();
  let one = {};
  for (const [d, g] of [[0, 3], [0.01, 3], [3, 3]]) one = srs.answer(one, g, t0 + d * DAY);
  let two = srs.replay(one.log.slice(0, 2));
  assert.deepEqual(two, srs.replay(two.log), 'the log is all there is');
  two = srs.answer(two, 1, t0 + 4 * DAY);
  const log = srs.joinLogs(one.log, two.log), both = srs.replay(log);
  assert.equal(log.length, 4);
  assert.deepEqual(both, srs.answer(one, 1, t0 + 4 * DAY));
  assert.deepEqual(srs.joinLogs(both.log, one.log), both.log, 'joining again changes nothing');
});

test('today: limits, order, and what waits', () => {
  const now = new Date('2026-05-10T10:00:00').getTime(), old = now - 40 * DAY;
  const fresh = (i, x) => ({ id: `n${i}`, at: old + i, ...x });
  const begun = (id, days) => ({ id, state: 2, s: 5, d: 5, last: now - 10 * DAY, due: srs.dayStart(srs.dayOf(now) - days), log: [[now - 10 * DAY, 3]] });
  const cards = [
    ...Array.from({ length: 30 }, (_, i) => fresh(i)),
    fresh(-2, { origin: 'ai' }), fresh(-1, { off: true }), fresh(99, { origin: 'ai', ok: 1, at: 1 }),
    begun('r1', 0), begun('r2', 5), begun('r3', -1),
    { id: 'l1', state: 1, step: 1, s: 1, d: 5, due: now + 5 * 60000, last: now - 60000, log: [[now - 60000, 3]] },
  ];
  const p = srs.plan(cards, { now, perDay: 10 });
  assert.equal(p.began, 1, 'l1 began today');
  assert.deepEqual(p.fresh.map((c) => c.id), ['n99', 'n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'], 'nine more, the first made first, without what is set aside or not approved');
  assert.equal(p.left, 22);
  assert.deepEqual(p.review.map((c) => c.id), ['r2', 'r1']);
  assert.deepEqual(p.learning.map((c) => c.id), ['l1']);
  assert.equal(srs.plan(cards, { now, perDay: 0 }).fresh.length, 0);
  // The sitting: what was wrong comes back when its time has come, or at the end.
  const sit = srs.sitting([{ ...p, fresh: p.fresh.slice(0, 1) }]);
  assert.deepEqual([srs.next(sit, now).id, srs.next(sit, now + 6 * 60000).id], ['r2', 'l1']);
  assert.deepEqual([srs.next(sit, now).id, srs.next(sit, now).id, srs.next(sit, now)], ['n99', 'r1', null]);
  sit.learning.push({ id: 'z', due: now + 9 * 60000 });
  assert.equal(srs.next(sit, now).id, 'z');
  assert.equal(srs.plan(cards, { now: now + DAY, perDay: 10 }).fresh.length, 10, 'a new day');
});
test('new cards are spread among the reviews', () => {
  const a = Array.from({ length: 9 }, (_, i) => `r${i}`), all = srs.mix(a, ['x', 'y']);
  assert.equal(all.length, 11);
  assert.ok(all.indexOf('x') > 1 && all.indexOf('x') < 5 && all.indexOf('y') > 5 && all.indexOf('y') < 10, all.join());
  assert.deepEqual(srs.mix([], ['x', 'y']), ['x', 'y']);
  assert.deepEqual(srs.mix(['a'], []), ['a']);
});
test('forecast and retention', () => {
  const now = new Date('2026-05-10T10:00:00').getTime(), today = srs.dayOf(now), at = (d) => srs.dayStart(today + d);
  const cards = [{ id: 'a', state: 2, due: at(-3), log: [[at(-9), 3], [at(-8), 3], [at(-5), 1]] }, { id: 'b', state: 2, due: at(1), log: [[at(-50), 3], [at(-40), 1], [at(-1), 2]] }, { id: 'c', state: 2, due: at(40), log: [] }, { id: 'd', state: 2, due: at(1), off: true }, { id: 'e' }];
  assert.deepEqual(srs.forecast(cards, { now, days: 3 }), [1, 1, 0]);
  assert.deepEqual(srs.retention(cards, { now }), { seen: 3, right: 2 });
  assert.deepEqual(srs.activity(cards, { now, days: 6 }), [1, 0, 0, 0, 1, 0]);
});
test('ten thousand cards are planned at once', () => {
  const now = Date.now(), cards = Array.from({ length: 10000 }, (_, i) => ({ id: `c${i}`, at: i, ...(i % 2 ? srs.answer({}, 4, now - 30 * DAY) : {}) }));
  const from = performance.now(), p = srs.plan(cards, { now });
  srs.forecast(cards, { now }); srs.retention(cards, { now });
  assert.equal(p.review.length, 5000);
  assert.ok(performance.now() - from < 1000);
});
