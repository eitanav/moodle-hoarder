import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH, ALL } from './_load.mjs';
const MH = loadMH(...ALL, 'lib/extract.js', 'lib/course-text.js');

const docs = new Map(), read = [];
MH.idb = { byIndex: async () => [...docs.values()].map((d) => ({ ...d })), put: async (s, row) => { docs.set(row.id, row); }, del: async (s, id) => { docs.delete(id); } };
MH.extractText = async (blob, name) => { read.push(name); const text = await blob.text(); if (text === 'broken') throw new MH.MHError('broken'); return { type: 'pdf', pages: text === 'scan' ? [] : [{ n: 1, text }] }; };
const file = (path, text) => ({ path, blob: new Blob([text]) }), item = (id, type = 'resource', name = `item ${id}`) => ({ id, type, name, section: 'שבוע 1', url: `https://x/${id}` });
const course = (items, results, more = {}) => MH.courseText({ courseId: '7', courseName: 'קורס', items, results, ...more });
const run = async (...args) => { read.length = 0; const t = course(...args); await t.read(); await t.save(); return t; };

test('reads what can be read, once, and not what is personal', async () => {
  const items = [item('1'), item('2', 'assign', 'מטלה 1'), item('3', 'page', 'דף'), item('4')];
  const t = await run(items, [[file('א.pdf', 'אחת'), file('x.zip', 'z'), file('scan.pdf', 'scan'), file('bad.pdf', 'broken')],
    [file('מטלה 1/_הגשות שלי/mine.pdf', 'שלי'), file('מטלה 1/_משוב/f.pdf', 'משוב'), { ...file('מטלה 1/הנחיות.html', '<p>'), text: [{ n: 1, text: 'להגיש' }, { n: 2, text: ' ' }] }],
    [{ ...file('דף.html', '<b>'), text: [{ n: 1, text: 'תוכן' }] }, { kind: 'print', print: '1' }], [file('again.pdf', 'אחת'), file('א.pdf', 'שתיים'), file('sub/א.pdf', 'שלוש')], null]);
  assert.deepEqual([...docs.keys()].sort(), ['7|1|א.pdf', '7|2|הנחיות.html', '7|3|דף.html', '7|4|א.pdf', '7|4|א.pdf (2)']);
  const { at, print, ...row } = docs.get('7|2|הנחיות.html');
  assert.deepEqual(row, { id: '7|2|הנחיות.html', courseId: '7', courseName: 'קורס', section: 'שבוע 1', name: 'מטלה 1: הנחיות', type: 'html', url: 'https://x/2', kind: 'assign', pages: [{ n: 1, text: 'להגיש' }] });
  assert.equal(docs.get('7|3|דף.html').name, 'דף'); assert.equal(docs.get('7|1|א.pdf').kind, 'file');
  // The start page finds the text of the second copy, too.
  assert.equal(t.pages.size, 7); // the scan as well, with no pages
});
test('next time: unchanged files are not read again, replaced and removed ones go', async () => {
  const before = docs.get('7|1|א.pdf');
  await run([item('1'), item('4')], [[file('א.pdf', 'אחת')], [file('א.pdf', 'חדש')]], { known: ['resource:1', 'assign:2', 'resource:4'] });
  assert.deepEqual(read, ['א.pdf'], 'only the new one');
  assert.deepEqual([...docs.keys()].sort(), ['7|1|א.pdf', '7|2|הנחיות.html', '7|4|א.pdf'], 'the page left the course, the assignment was only not picked');
  assert.equal(docs.get('7|1|א.pdf').at, before.at); assert.equal(docs.get('7|4|א.pdf').pages[0].text, 'חדש');
});
test('stops when the time is up, goes on later, and a cancel keeps what was read', async () => {
  docs.clear();
  const items = [item('1')], results = [Array.from({ length: 6 }, (_, i) => file(`${i}.pdf`, `t${i}`))];
  const t = course(items, results), steps = [];
  assert.equal(await t.read(Date.now() - 1), false); assert.equal(t.pages.size, 0);
  assert.equal(await t.read(), true); assert.equal(t.pages.size, 6);
  const ctl = new AbortController(), c = course(items, results, { signal: ctl.signal, onProgress: (p) => { steps.push(p.done); if (p.done === 3) ctl.abort(); } });
  await assert.rejects(c.read(), (e) => e.code === 'cancelled');
  await c.save();
  assert.ok(docs.size >= 2 && docs.size < 6, String(docs.size)); assert.deepEqual(steps.slice(0, 4), [0, 1, 2, 3]);
  // Cut short: what the last time gave and this time did not reach stays.
  const kept = docs.size, d = course(items, results); await d.read(Date.now() - 1); await d.save();
  assert.equal(docs.size, kept);
});
