// The averages of the personal area, against a slow calculation written in
// another way: whole numbers, and every rule spelled out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
const { grades: G } = loadMH('lib/util.js', 'lib/grades.js');

const c = (id, credits, grade, more = {}) => ({ id, name: `course ${id}`, code: id, credits: String(credits), grade: String(grade ?? ''), status: grade == null ? 'open' : 'graded', ...more });
const avg = (list, opts, scope, p = 2) => G.show(G.average(list, opts, scope).avg, p);

test('numbers are read and shown without floating point', () => {
  assert.equal(G.dec('3.5'), 3500n); assert.equal(G.dec('3,5'), 3500n); assert.equal(G.dec(2.25), 2250n); assert.equal(G.dec('0.1'), 100n);
  assert.equal(G.dec('0.12345'), 123n); assert.equal(G.dec('0.0005'), 1n);
  for (const x of ['', null, undefined, 'abc', '-1', '1e3', '=1+1', '1.2.3', 'NaN']) assert.equal(G.dec(x), null, String(x));
  assert.equal(G.gradeValue('100'), 100000n); assert.equal(G.gradeValue('100.5'), null); assert.equal(G.gradeValue('0'), 0n);
  assert.equal(G.showDec(3500n), '3.5'); assert.equal(G.showDec(4000n), '4'); assert.equal(G.showDec(2050n), '2.05');
  assert.equal(G.show({ n: 84995n, d: 1000n }), '85.00'); assert.equal(G.show({ n: 84994n, d: 1000n }), '84.99');
  assert.equal(G.show({ n: -44n, d: 100n }, 2, { sign: true }), '\u22120.44'); assert.equal(G.show({ n: 1n, d: 1000n }, 2, { sign: true }), '+0.00'); assert.equal(G.show({ n: -1n, d: 1000n }, 2, { sign: true }), '+0.00');
});

test('the example of the design: 60 credits at 95 and three courses', () => {
  const list = [c('old', 60, 95, { year: '2025' }), c('ctl', 4, 92, { year: '2026' }), c('alg', 5, 98, { year: '2026' }), c('lab', 3, 90, { year: '2026' })];
  const values = { ctl: '100' }, year = { year: '2026' };
  assert.equal(avg(list, {}, year), '94.00'); assert.equal(avg(list, { values }, year), '96.67'); assert.equal(avg(list, { values }), '95.28');
  assert.equal(G.show(G.effect(list, 'ctl', { values }, year), 2, { sign: true }), '+2.67');
  assert.equal(G.show(G.effect(list, 'ctl', { values }), 2, { sign: true }), '+0.44');
  assert.equal(G.show(G.effect(list, 'alg', { values }), 2, { sign: true }), '+0.00');
  assert.equal(G.show(G.perPoint(list, 'ctl', {}, year), 3), '0.333'); assert.equal(G.show(G.perPoint(list, 'ctl'), 3), '0.056');
});

test('pass, exempt, failed pass/fail and unfinished courses do not count', () => {
  const list = [c('a', 4, 80), c('b', 6, null, { status: 'pass' }), c('d', 6, null, { status: 'exempt' }), c('e', 6, null), c('f', 0, 100), c('g', '', 100), c('h', 2, null, { status: 'fail' })];
  const { rows, all } = G.summary(list, {});
  assert.equal(G.show(all.avg), '80.00'); assert.equal(all.credits, 4000n);
  assert.deepEqual([...rows].map(([id, r]) => `${id}:${r.why}`), ['a:', 'b:pass', 'd:exempt', 'e:open', 'f:credits', 'g:credits', 'h:fail']);
  assert.equal(avg(list, { values: { e: '90', b: '100', a: '70' } }), '82.00', 'a what-if grade does not turn a pass into a grade');
  assert.equal(G.average([], {}).avg, null); assert.equal(G.show(null), '');
});

test('a course taken again: last, best, all, and the word of the user', () => {
  const list = [c('x1', 5, 90, { code: '7001', year: 'תשפ"ו', term: 'ב' }), c('x2', 5, 60, { code: '7001', year: 'תשפ"ז', term: 'א' }), c('y', 5, 80)];
  assert.equal(avg(list, { rule: 'last' }), '70.00'); assert.equal(avg(list, { rule: 'best' }), '85.00'); assert.equal(avg(list, { rule: 'all' }), '76.67');
  assert.equal(G.rowsOf(list, { rule: 'last' }).get('x1').by, 'x2'); assert.equal(G.rowsOf(list, { rule: 'best' }).get('x2').by, 'x1');
  assert.equal(avg([...list].reverse(), { rule: 'last' }), '70.00', 'the order of the rows does not matter');
  assert.equal(avg(list.map((x) => (x.id === 'x2' ? { ...x, group: 'x2' } : x)), { rule: 'last' }), '76.67');
  // Not finished yet: the old grade stands, until there is a new one.
  const again = [list[0], c('x3', 5, null, { code: '7001' })];
  assert.equal(avg(again, {}), '90.00'); assert.equal(avg(again, { values: { x3: '70' } }), '70.00'); assert.equal(avg(again, { rule: 'best', values: { x3: '70' } }), '90.00');
  // The exercise group of the same course, without credits, replaces nothing.
  assert.equal(avg([list[0], c('t', 0, 100, { code: '7001', year: 'תשפ"ז' })], {}), '90.00');
  assert.equal(avg([c('m1', 3, 55, { code: '9', sitting: 'א' }), c('m2', 3, 75, { code: '9', sitting: 'ב' })], {}), '75.00');
  assert.equal(avg([c('l', 3, 90, { code: '9', kind: 'שיעור' }), c('t', 1, 50, { code: '9', kind: 'מעבדה' })], {}), '80.00');
});

test('one name with two numbers is a question', () => {
  const same = [c('a', 2, 80, { name: 'סמינר מחקר' }), c('b', 2, 90, { name: 'סמינר  מחקר' }), c('d', 2, 90, { name: 'אלגברה' })];
  assert.deepEqual(G.sameName(same).map((l) => l.map((x) => x.id)), [['a', 'b']]);
  assert.deepEqual(G.sameName(same.map((x) => ({ ...x, group: x.id }))), []);
});

test('years, semesters and degrees', () => {
  assert.equal(G.yearRank('תשפ"ז'), 2027); assert.equal(G.yearRank('תש״ף'), 2020); assert.equal(G.yearRank('2026'), 2026); assert.ok(G.yearRank('שנה ב') > G.yearRank('שנה א')); assert.equal(G.yearRank(''), 0);
  const list = [c('a', 3, 90, { year: 'תשפ"ז', term: 'ב', degrees: ['1'] }), c('b', 3, 70, { year: 'תשפ"ז', term: 'א', degrees: ['1', '2'] }), c('d', 4, 100, { year: 'תשפ"ו', term: 'קיץ', degrees: ['2'] })];
  const s = G.summary(list, { degrees: [{ id: '1' }, { id: '2' }] });
  assert.deepEqual(s.years.map((y) => [y.year, G.show(y.avg), y.terms.map((x) => `${x.term} ${G.show(x.avg)}`)]), [['תשפ"ו', '100.00', ['קיץ 100.00']], ['תשפ"ז', '80.00', ['א 70.00', 'ב 90.00']]]);
  assert.deepEqual(s.degrees.map((d) => G.show(d.avg)), ['80.00', '87.14']); assert.equal(G.show(s.all.avg), '88.00');
});

test('which grade is needed', () => {
  const list = [c('a', 60, 85), c('p', 5, null), c('q', 3, null)];
  let n = G.needed(list, '86');
  assert.equal(n.together.min, 94, '(86*68 - 85*60) / 8 = 93.5'); assert.equal(n.each.find((x) => x.id === 'p').min, 98); assert.equal(n.each.find((x) => x.id === 'q').min, null);
  assert.equal(G.show(n.each.find((x) => x.id === 'q').top), '85.71'); assert.equal(n.reached, false);
  n = G.needed(list, '87'); assert.equal(n.together.min, null); assert.equal(G.show(n.together.top), '86.76');
  n = G.needed(list, '70'); assert.ok(n.reached); assert.equal(n.together.min, 0);
  n = G.needed([c('p', 5, null)], '91'); assert.equal(n.together.min, 91); assert.equal(n.now, null);
  assert.equal(G.needed([c('a', 5, 80)], '90').together, null); assert.equal(G.needed(list, '101'), null); assert.equal(G.needed(list, 'x'), null);
  // "This one alone", when the scenario already says something about the other.
  assert.equal(G.needed(list, '86', { values: { q: '100' } }).each.find((x) => x.id === 'p').min, 90);
});

// ----- Against brute force -----
let seed = 20261230;
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; };
const pick = (l) => l[rnd(l.length)];
function random() {
  return Array.from({ length: 1 + rnd(9) }, (_, i) => {
    const status = pick(['graded', 'graded', 'graded', 'open', 'pass', 'exempt']);
    return { id: `r${i}`, name: 'x', code: pick(['1', '2', '3', '4', '5', '6', '7']), credits: pick(['0', '0.5', '1', '2', '2.5', '3', '3.5', '4', '1.25']), grade: status === 'graded' ? pick([String(rnd(101)), `${rnd(100)}.${rnd(10)}`]) : '', status, year: pick(['2024', '2025', '2026']), term: pick(['א', 'ב', 'קיץ']), order: i, degrees: [['d1'], ['d2'], ['d1', 'd2']][rnd(3)] };
  });
}
// Hundredths as plain integers; an attempt counts if no other one beats it.
function slow(list, rule, values, test = () => true) {
  const int = (s) => Math.round(Number(s) * 100), T = { א: 1, ב: 2, קיץ: 3 };
  const live = list.map((x) => ({ ...x, g: values[x.id] !== undefined && ['graded', 'open'].includes(x.status) ? int(values[x.id]) : x.status === 'graded' ? int(x.grade) : null, k: int(x.credits) })).filter((x) => x.g != null && x.k > 0);
  const time = (x) => (x.status === 'open' ? 1e9 : 0) + Number(x.year) * 1e4 + T[x.term] * 100 + x.order;
  const on = live.filter((x) => rule === 'all' || !live.some((y) => y !== x && y.code === x.code && (rule === 'best' ? y.g > x.g || (y.g === x.g && time(y) > time(x)) : time(y) > time(x)))).filter(test);
  const w = on.reduce((n, x) => n + x.k, 0);
  return w ? { sum: on.reduce((n, x) => n + x.g * x.k, 0), w } : null; // average = sum / w / 100
}
test('900 random transcripts: every average, target and impact equals brute force', () => {
  for (let round = 0; round < 900; round++) {
    const list = random(), rule = pick(['last', 'best', 'all']), values = Object.fromEntries(list.filter(() => rnd(3) === 0).map((x) => [x.id, String(rnd(101))]));
    const same = (r, s, what) => { if (!s) return assert.equal(r, null, what); assert.equal(r.n * BigInt(s.w) * 100n, BigInt(s.sum) * r.d, `${what} ${JSON.stringify({ rule, values, list })}`); };
    const sum = G.summary(list, { rule, values, degrees: [{ id: 'd1' }, { id: 'd2' }] });
    same(sum.all.avg, slow(list, rule, values), 'all');
    for (const y of sum.years) { same(y.avg, slow(list, rule, values, (x) => x.year === y.year), 'year'); for (const m of y.terms) same(m.avg, slow(list, rule, values, (x) => x.year === y.year && x.term === m.term), 'term'); }
    for (const d of sum.degrees) same(d.avg, slow(list, rule, values, (x) => x.degrees.includes(d.id)), 'degree');
    if (round % 6) continue;
    const goal = 40 + rnd(60), scope = pick([null, { degree: 'd1' }, { year: '2026' }]), test = (x) => !scope || (scope.degree ? x.degrees.includes('d1') : x.year === '2026');
    const n = G.needed(list, String(goal), { rule, values }, scope), open = list.filter((x) => x.status === 'open' && Number(x.credits) && test(x));
    const rest = Object.fromEntries(Object.entries(values).filter(([id]) => !open.some((x) => x.id === id)));
    const lowest = (ids, base) => { for (let g = 0; g <= 100; g++) { const s = slow(list, rule, { ...base, ...Object.fromEntries(ids.map((id) => [id, String(g)])) }, test); if (s && s.sum >= goal * 100 * s.w) return g; } return null; };
    if (!open.length) { assert.equal(n.together, null); continue; }
    const top = slow(list, rule, { ...rest, ...Object.fromEntries(open.map((x) => [x.id, '100'])) }, test), topOk = top && top.sum >= goal * 100 * top.w;
    assert.equal(n.together.min, topOk ? lowest(open.map((x) => x.id), rest) : null, `together ${goal} ${JSON.stringify({ rule, values, list })}`);
    for (const e of n.each) { const s = slow(list, rule, { ...values, [e.id]: '100' }, test); assert.equal(e.min, s && s.sum >= goal * 100 * s.w ? lowest([e.id], values) : null, 'each'); }
  }
});
test('one more point is worth exactly what it says', () => {
  for (let round = 0; round < 300; round++) {
    const list = random(), one = list.find((x) => x.status === 'graded' && Number(x.grade) <= 99);
    if (!one) continue;
    const p = G.perPoint(list, one.id, { rule: 'last' });
    if (!p) continue;
    const a = G.average(list, { rule: 'last' }).avg, b = G.average(list, { rule: 'last', values: { [one.id]: String((Math.round(Number(one.grade) * 10) + 10) / 10) } }).avg;
    assert.equal(G.compare(G.minus(b, a), p), 0);
  }
});
