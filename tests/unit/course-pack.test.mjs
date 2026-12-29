import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH, ALL } from './_load.mjs';
const MH = loadMH('i18n.js', ...ALL, 'lib/moodle.js', 'lib/course-pack.js');

const pack = (items, results, options = {}) => MH.packCourse({ courseName: 'c', courseId: '1', courseUrl: 'https://x/', items, sections: [], results, errors: [], options, version: '0' }).files.map((f) => f.path);
const blob = new Blob(['x']);

test('long names: paths Windows can extract, one folder per section and per activity', () => {
  const section = 'שבוע 7: '.padEnd(80, 'קשב סלקטיבי ו'), name = 'מטלה '.padEnd(110, 'ניתוח מאמר ');
  const items = [{ type: 'assign', id: '1', name, section, sectionIdx: 6 }, { type: 'resource', id: '2', name: 'קצר', section, sectionIdx: 6 }];
  const long = `${'Attention and executive functions '.repeat(4).slice(0, 110)}.docx`;
  const paths = pack(items, [[{ path: `${name}/הנחיות.html`, blob }, { path: `${name}/_הגשות שלי/${long}`, blob }], [{ path: 'קצר.pdf', blob }]], { zipLayout: 'sections' }).filter((p) => p.includes('/'));
  assert.equal(paths.length, 3);
  for (const p of paths) assert.ok(p.length <= 165, `${p.length} ${p}`);
  assert.equal(new Set(paths.map((p) => p.split('/')[0])).size, 1);
  assert.equal(new Set(paths.slice(0, 2).map((p) => p.split('/')[1])).size, 1);
  assert.match(paths[1], /\/_הגשות שלי\/.*\.docx$/);
});
test('ordinary names are left alone', () => {
  const items = [{ type: 'page', id: '1', name: 'א', section: 'שבוע 1', sectionIdx: 0 }];
  assert.ok(pack(items, [[{ path: 'א/מאמר.pdf', blob }, { kind: 'print', print: '1.a' }]]).includes('01 - שבוע 1/א/מאמר.pdf'));
});
