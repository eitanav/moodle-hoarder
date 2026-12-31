// What counts as new, and what does not. The check as a whole is in
// tests/e2e/site.test.mjs and, against a real Moodle, tests/real/site.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
const MH = loadMH('lib/util.js', 'lib/site.js', 'lib/net.js', 'lib/news.js'), N = MH.news;
const plain = (x) => JSON.parse(JSON.stringify(x));

test('a changed file is news, a changed title or deadline is not', () => {
  const items = [{ id: '1', type: 'resource' }, { id: '2', type: 'assign' }, { id: '3', type: 'page' }, { id: '4', type: 'folder' }, { id: '5', type: 'forum' }];
  const at = (id, ...names) => ({ contextlevel: 'module', id, updates: names.map((name) => ({ name })) });
  assert.deepEqual([...N.readUpdates({ instances: [at(1, 'contentfiles', 'configuration'), at(2, 'configuration'), at(3, 'configuration'), at(4, 'contentfiles'), at(5, 'discussions'), at(9, 'contentfiles')] }, items)], ['1', '3', '4']);
  for (const nothing of [undefined, null, {}, { instances: [{ contextlevel: 'module', id: 1 }] }]) assert.equal(N.readUpdates(nothing, items).size, 0);
});
test('grades: the first look is not news, a new one is, a corrected one says so', () => {
  const rows = (...g) => g.map(([id, grade]) => ({ id, name: `מטלה ${id}`, grade }));
  const first = N.compareGrades(rows(['1', '91'], ['2', '']), undefined);
  assert.deepEqual(plain(first.news), []);
  assert.ok(!JSON.stringify(first.now).includes('91'), 'only a fingerprint is remembered');
  const second = N.compareGrades(rows(['1', '91'], ['2', '80']), first.now);
  assert.deepEqual(plain(second.news), [{ name: 'מטלה 2', grade: '80', again: false }]);
  assert.deepEqual(plain(N.compareGrades(rows(['1', '95'], ['2', '80']), second.now).news), [{ name: 'מטלה 1', grade: '95', again: true }]);
  assert.deepEqual(plain(N.compareGrades(rows(['1', ''], ['2', '80']), second.now).news), [], 'a grade that was taken back');
});
test('events of the timeline', () => {
  const url = 'https://moodle.example.ac.il/moodle/mod/assign/view.php?id=7';
  assert.deepEqual(plain(N.readEvents([{ activityname: ' מטלה  1 ', name: 'x is due', timesort: 1000, url, course: { fullnamedisplay: 'קורס' }, overdue: true }, { name: 'no time', url }, { name: 'not an activity', timesort: 5, url: 'https://x/calendar' }, {}])),
    [{ id: 'assign:7', title: 'מטלה 1', course: 'קורס', due: 1000000, url, late: true }]);
  assert.equal(N.readEvents({ error: 1 }).length, 0);
  // Addresses end up in links and in calendar files.
  assert.equal(N.readEvents([{ timesort: 5, url: 'javascript:alert(1)//mod/assign/view.php?id=7' }]).length, 0);
  assert.ok(!/\s/.test(N.readEvents([{ timesort: 5, url: `${url}\r\nEND:VEVENT\r\nBEGIN:VEVENT` }])[0].url), 'no line of its own in a calendar file');
});
test('all the pages of the timeline, and each task once', async () => {
  const calls = [], event = (i) => ({ id: i, name: `t${i}`, timesort: 1000 + i, url: `https://m.ac.il/mod/assign/view.php?id=${i % 60}` });
  const answer = (list) => { MH.fetchRetry = async (_, init) => { calls.push(JSON.parse(init.body)[0].args); return { json: async () => list(calls.length) }; }; };
  answer((n) => [{ error: false, data: { events: n === 1 ? Array.from({ length: 50 }, (_, i) => event(i)) : Array.from({ length: 20 }, (_, i) => event(50 + i)) } }]);
  assert.equal((await N.timeline('https://m.ac.il', 'key')).length, 60);
  assert.equal(calls.length, 2); assert.equal(calls[1].aftereventid, 49); assert.equal('aftereventid' in calls[0], false);
  answer(() => [{ error: true, exception: { errorcode: 'servicenotavailable' } }]);
  assert.equal(await N.timeline('https://m.ac.il', 'key'), null, 'no service: the page is read instead');
  answer(() => [{ error: true, exception: { errorcode: 'invalidsesskey' } }]);
  await assert.rejects(N.timeline('https://m.ac.il', 'key'), { code: 'auth' });
  assert.equal(await N.timeline('https://m.ac.il', ''), null);
});
test('what was seen is known from then on', () => {
  const news = { at: 50, error: '', courses: { 5: { name: 'א', url: 'u', fresh: [{ id: '3' }], changed: [{ id: '1' }], grades: [{ name: 'מ', grade: '90' }] } }, deadlines: [{ id: 'assign:1' }], base: { courses: { 5: { known: ['1'], since: 10, grades: { a: 'b' } } }, deadlines: ['assign:1'] } };
  const after = plain(N.acknowledge(news));
  assert.deepEqual(after.courses[5], { name: 'א', url: 'u', fresh: [], changed: [], grades: [] });
  assert.deepEqual(after.base, { courses: { 5: { known: ['1', '3'], since: 50, grades: { a: 'b' } } }, deadlines: ['assign:1'] });
  assert.deepEqual(after.deadlines, []); assert.ok(!JSON.stringify(after).includes('90'), 'the grade itself is not kept');
  assert.equal(N.acknowledge(undefined), undefined);
});
