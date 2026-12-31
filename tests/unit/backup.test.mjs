process.env.TZ = 'Asia/Jerusalem';
import test from 'node:test';
import assert from 'node:assert/strict';
const { loadMH } = await import('./_load.mjs');
const { backup, srs } = loadMH('lib/util.js', 'lib/net.js', 'lib/srs.js', 'lib/anki.js', 'lib/backup.js');
const { merge, check, cardFinder } = backup;
const T = new Date('2026-05-01T10:00:00').getTime(), DAY = 864e5;
const study = (card, ...answers) => answers.reduce((c, [day, g]) => ({ ...c, ...srs.answer(c, g, T + day * DAY) }), card);

test('cards: the answers of both, whatever the direction', () => {
  const base = study({ id: 'a', course: 'k', front: 'q', back: 'a', at: 1 }, [0, 4]);
  const here = study(base, [8, 3]), there = study(base, [9, 1], [9.01, 3]);
  const one = merge.cards(here, there), two = merge.cards(there, here);
  assert.deepEqual(one.log.map((x) => x[1]), [4, 3, 1, 3]);
  for (const k of ['s', 'd', 'due', 'state', 'last', 'log']) assert.deepEqual(one[k], two[k], k);
  assert.equal(merge.cards(one, there), one, 'a second time changes nothing');
  assert.equal(merge.cards(here, base), here, 'an older backup takes nothing back');
  assert.deepEqual(srs.progressOf(merge.cards(base, here)), srs.progressOf(here));
  const plain = { id: 'a', course: 'k', front: 'q', back: 'a', at: 1 };
  assert.equal(merge.cards(here, plain), here);
});
test('cards: the last wording stays', () => {
  const old = { id: 'a', front: 'q', back: 'a' }, edited = { ...old, front: 'better', edited: 5 };
  assert.equal(merge.cards(old, edited).front, 'better');
  assert.equal(merge.cards(edited, old), edited);
  assert.equal(merge.cards({ ...old, front: 'best', edited: 9 }, edited).front, 'best');
});
test('cards: the same one under another id', () => {
  const here = [{ id: 'card|1', made: 'ai|x', course: 'k', front: 'q', back: 'a', ok: 1 }, { id: 'ai|y', course: 'k', front: 'q2', back: 'a2', origin: 'ai' }, { id: 'card|3', course: 'k', front: 'מה זה?', back: 'ככה' }];
  const { find } = cardFinder(here);
  assert.equal(find({ id: 'ai|x', front: 'q', back: 'a' }).id, 'card|1', 'waiting there, approved here');
  assert.equal(find({ id: 'card|9', made: 'ai|x', front: 'other words', back: 'a' }).id, 'card|1', 'approved in both');
  assert.equal(find({ id: 'card|8', made: 'ai|y', front: 'q2', back: 'a2' }).id, 'ai|y', 'approved there, waiting here');
  assert.equal(find({ id: 'card|7', course: 'k', front: 'מה זה', back: 'ככה.' }).id, 'card|3');
  assert.equal(find({ id: 'card|7', course: 'other', front: 'מה זה', back: 'ככה.' }), undefined);
});
test('transcripts: marks of both, the newer text', () => {
  const old = { id: 'r', text: 'a', at: 5, stars: { 1: { text: 'mine' } }, review: { x: 'no' } };
  const out = merge.transcripts(old, { id: 'r', text: 'b', at: 9, stars: { 1: { text: 'theirs' }, 2: {} }, hidden: { x: {} }, review: { x: 'ok', y: 'no' } });
  assert.deepEqual([out.text, Object.keys(out.stars), out.stars[1].text, Object.keys(out.hidden), out.review], ['b', ['1', '2'], 'mine', ['x'], { x: 'no', y: 'no' }]);
  assert.equal(merge.transcripts(old, { id: 'r', text: 'older', at: 1, stars: {} }), old);
});
test('notes: the newer one, but never over what was edited by hand', () => {
  const n = (at, edited, x) => ({ id: 'n', kind: 'summary', at, data: { x, ...(edited ? { edited } : {}) } });
  assert.equal(merge.notes(n(1, 0, 'a'), n(2, 0, 'b')).data.x, 'b');
  assert.equal(merge.notes(n(2, 0, 'a'), n(1, 0, 'b')).data.x, 'a');
  assert.equal(merge.notes(n(1, 3, 'mine'), n(9, 0, 'b')).data.x, 'mine');
  assert.equal(merge.notes(n(9, 0, 'a'), n(1, 3, 'mine')).data.x, 'mine');
  assert.equal(merge.notes(n(1, 3, 'a'), n(1, 4, 'b')).data.x, 'b');
});
test('questions and quiz results are put together', () => {
  const ask = (...threads) => ({ id: 'ask|k', kind: 'ask', at: 1, data: { threads } }), th = (id, ...ats) => ({ id, at: Math.max(...ats), turns: ats.map((at) => ({ at, q: `${id}${at}` })) });
  const a = ask(th('x', 1, 2), th('y', 5)), b = ask(th('x', 1, 3), th('z', 4)), out = merge.notes(a, b);
  assert.deepEqual(out.data.threads.map((t) => [t.id, t.turns.map((k) => k.at).join()]), [['y', '5'], ['z', '4'], ['x', '1,2,3']]);
  assert.deepEqual(merge.notes(out, b), out);
  const log = (...at) => ({ id: 'quizlog|q', kind: 'quizlog', at: 1, data: { runs: at.map((x) => ({ at: x, right: 1, n: 2 })), open: null } });
  assert.deepEqual(merge.notes(log(1, 3), log(2, 3)).data.runs.map((r) => r.at), [1, 2, 3]);
});
test('assignments: ticks of both computers, and nothing that one of them lacks is lost', () => {
  const task = (at, data) => ({ id: 'task|assign:7', ref: 'task|assign:7', kind: 'task', at, model: data.ai ? 'm' : undefined, data });
  // The assignment was only opened here, after the backup was made elsewhere.
  const file = task(5, { text: 'x', due: 9, finished: true, ticks: { q1: 1, s2: 2 }, ai: { at: 4, steps: [{ id: 's2', text: 'a' }] } }), here = task(8, { text: 'x', due: 10 });
  const out = merge.notes(here, file);
  assert.deepEqual([out.data.ticks, out.data.finished, out.data.ai.at, out.data.due, out.model], [{ q1: 1, s2: 2 }, true, 4, 10, 'm']);
  assert.equal(merge.notes(out, file), out, 'a second time changes nothing');
  // Both worked on it: the ticks of the questions together, the steps with the text they belong to.
  const two = merge.notes(task(8, { text: 'x', ticks: { q2: 1, s1: 1 }, ai: { at: 7, steps: [] } }), file);
  assert.deepEqual([two.data.ticks, two.data.ai.at], [{ q1: 1, q2: 1, s1: 1 }, 7]);
  assert.equal(merge.notes(task(8, { finished: false }), file).data.finished, false, 'opened again on purpose');
  const own = () => task(8, { ticks: { s1: 1, q1: 2, c1: 3 }, ai: { at: 1 } }), here2 = own(); // no text at all
  assert.equal(merge.notes(here2, own()), here2, 'the same row is no news');
});
test('a study plan: the newer one, with what was ticked in either', () => {
  const plan = (at, ticks, ids = ['a', 'b']) => ({ id: 'plan|main', ref: 'plan', kind: 'plan', at, data: { days: [{ day: '2027-01-03', sessions: ids.map((id) => ({ id })) }], ticks } });
  assert.deepEqual(merge.notes(plan(2, { a: 1 }), plan(1, { b: 1 })).data.ticks, { a: 1, b: 1 });
  assert.deepEqual(merge.notes(plan(1, { a: 1, x: 1 }, ['a', 'x']), plan(2, { b: 1 })).data.ticks, { a: 1, b: 1 });
  for (const ticks of [{ a: 1 }, undefined]) { const old = plan(2, ticks); assert.equal(merge.notes(old, plan(1, ticks)), old); }
});
test('damaged and hostile rows', () => {
  assert.equal(check.transcripts({ id: 'a', topic: 'x' }), null);
  assert.equal(check.transcripts({ id: 'a', topic: 'x', text: 't', url: 'javascript:alert(1)' }).url, '');
  assert.equal(check.docs({ id: 'a', name: 'x', pages: [{ n: 1 }] }), null);
  assert.equal(check.notes({ id: 'a', kind: 'step-draft', data: {} }), null);
  assert.equal(check.cards({ id: 'a', front: ' ', back: 'x' }), null);
  const c = check.cards({ id: 'a', front: 'q', back: 'x', state: 2, s: 'NaN', d: null, due: 5, last: 5, log: [[T, 3], [T + 6e5, 3], ['x', 9]] });
  assert.deepEqual([c.state, c.log.length], [2, 2]); assert.ok(c.s > 0 && c.due > T);
});
