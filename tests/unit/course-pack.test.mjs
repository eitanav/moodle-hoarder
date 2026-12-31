import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH, ALL } from './_load.mjs';
const MH = loadMH('i18n.js', 'strings/pack.js', ...ALL, 'lib/unzip.js', 'lib/site.js', 'lib/campus.js', 'lib/moodle.js', 'lib/course-index.js', 'lib/course-pack.js');

const pack = async (items, results, options = {}) => (await MH.packCourse({ courseName: 'c', courseId: '1', courseUrl: 'https://x/', items, sections: [], results, errors: [], options, version: '0' })).files.map((f) => f.path);
const blob = new Blob(['x']);

test('long names: paths Windows can extract, one folder per section and per activity', async () => {
  const section = 'שבוע 7: '.padEnd(80, 'קשב סלקטיבי ו'), name = 'מטלה '.padEnd(110, 'ניתוח מאמר ');
  const items = [{ type: 'assign', id: '1', name, section, sectionIdx: 6 }, { type: 'resource', id: '2', name: 'קצר', section, sectionIdx: 6 }];
  const long = `${'Attention and executive functions '.repeat(4).slice(0, 110)}.docx`;
  const paths = (await pack(items, [[{ path: `${name}/הנחיות.html`, blob }, { path: `${name}/_הגשות שלי/${long}`, blob }], [{ path: 'קצר.pdf', blob }]], { zipLayout: 'sections' })).filter((p) => p.includes('/'));
  assert.equal(paths.length, 3);
  for (const p of paths) assert.ok(p.length <= 165, `${p.length} ${p}`);
  assert.equal(new Set(paths.map((p) => p.split('/')[0])).size, 1);
  assert.equal(new Set(paths.slice(0, 2).map((p) => p.split('/')[1])).size, 1);
  assert.match(paths[1], /\/_הגשות שלי\/.*\.docx$/);
});
test('ordinary names are left alone', async () => {
  const items = [{ type: 'page', id: '1', name: 'א', section: 'שבוע 1', sectionIdx: 0 }];
  assert.ok((await pack(items, [[{ path: 'א/מאמר.pdf', blob }, { kind: 'print', print: '1.a' }]])).includes('01 - שבוע 1/א/מאמר.pdf'));
});

test('a folder comes out as files; a ZIP that cannot be read stays a ZIP', async () => {
  const item = { type: 'folder', id: '3', name: 'מצגות: כולן' }, print = { kind: 'print', print: '1' };
  const zip = await MH.buildZip(['הרצאה 1.pdf', 'עוד/הרצאה 2.pdf', 'עוד/CON.pdf', '__MACOSX/._x', '.DS_Store'].map((path) => ({ path, blob: new Blob([path]) })));
  const got = await MH.unpackFolder([{ path: 'מצגות-20260301.zip', blob: zip }, print], item);
  assert.deepEqual(got.map((r) => r.path), ['מצגות_כולן/הרצאה 1.pdf', 'מצגות_כולן/עוד/הרצאה 2.pdf', 'מצגות_כולן/עוד/_CON.pdf', undefined]);
  assert.equal(await got[1].blob.text(), 'עוד/הרצאה 2.pdf');
  for (const blob of [new Blob(['PK nonsense']), zip.slice(0, zip.size - 40), await MH.buildZip([])]) {
    const kept = [{ path: 'a.zip', blob }, print];
    assert.equal(await MH.unpackFolder(kept, item), kept);
  }
  // A ZIP the teacher put inside a folder, or an ordinary file, is not touched.
  for (const [it, path] of [[item, 'מצגות_כולן/code.zip'], [{ type: 'resource', id: '4', name: 'x' }, 'x.zip']]) {
    const kept = [{ path, blob: zip }];
    assert.equal(await MH.unpackFolder(kept, it), kept);
  }
});

const full = (over) => MH.packCourse({ courseName: 'קורס', courseId: '1', courseUrl: 'https://x/', items: [], sections: [], results: [], errors: [], options: { zipLayout: 'sections' }, version: '0', ...over });
const read = async (p, name) => (await p.files.find((f) => f.path === name).blob.text()).replace(/^\ufeff/, '');

test('short folder names, one of a kind, with the full name in info.txt', async () => {
  const names = ['תרגול 1: זרימה ולחץ, חלק א', 'תרגול 2 - המשך', 'שבוע 3: מבוא', 'שבוע 3: תרגיל', 'Week 12 – Memory', 'הרצאה 3.5 בונוס', "שיעור ב' | רגרסיה", 'חומר עזר (לא חובה)', 'נושא ארוך מאוד בלי שום סימן שאפשר לחתוך בו', ''];
  const items = names.map((section, i) => ({ type: 'resource', id: String(i), name: `f${i}`, section, sectionIdx: i, url: '' }));
  const p = await full({ items, results: items.map((it) => [{ path: `${it.name}.pdf`, blob }]), options: { zipLayout: 'sections', shortSections: true } });
  assert.deepEqual(p.files.slice(0, names.length).map((f) => f.path.split('/')[0]), ['01 - תרגול 1', '02 - תרגול 2', '03 - שבוע 3_מבוא', '04 - שבוע 3_תרגיל', '05 - Week 12', '06 - הרצאה 3.5 בונוס', "07 - שיעור ב'", '08 - חומר עזר', '09 - נושא ארוך מאוד בלי שום סימן', '10 - כללי']);
  assert.match(await read(p, 'info.txt'), /01 - תרגול 1: תרגול 1: זרימה ולחץ, חלק א/);
});
test('the texts in the ZIP follow the language', async () => {
  const item = { type: 'resource', id: '1', name: 'x', section: '', sectionIdx: 0, url: 'https://x/1' };
  const args = { items: [item, { ...item, id: '2' }], results: [[{ path: 'x.pdf', blob }], null], errors: [{ item, message: 'HTTP 404' }], gradesCsv: 'a', options: {} };
  applyLanguage('en', { document: false });
  try {
    const p = await full(args), all = `${await read(p, 'info.txt')}${(await read(p, 'index.html')).replace(/<script type[\s\S]*/, '')}${p.files.map((f) => f.path).join()}`.replace(/קורס/g, '');
    assert.doesNotMatch(all, /[א-ת]|pack\./);
    assert.match(all, /lang="en" dir="ltr"/); assert.ok(p.files.some((f) => f.path === 'Grades.csv') && p.files.some((f) => f.path === '00 - All files/x.pdf'));
  } finally { applyLanguage('he', { document: false }); }
  assert.ok((await full(args)).files.some((f) => f.path === '00 - כל הקבצים/x.pdf'));
});
test('names cannot break out of the start page', async () => {
  const evil = '</script><img src=x onerror=alert(1)>"\'<b>', item = { type: 'resource', id: '1', name: evil, section: evil, sectionIdx: 0, url: 'javascript:alert(1)' }, r = { path: `a"b/${MH.sanitizeFilename(evil)}#?.pdf`, blob };
  const p = await full({ courseName: evil, courseUrl: 'javascript:alert(1)', items: [item], results: [[r, { kind: 'link', name: evil, url: 'javascript:alert(1)' }, { kind: 'recording', name: evil, url: 'data:text/html,x' }]], texts: new Map([[r, [{ n: 1, text: evil }]]]) });
  const html = await read(p, 'index.html');
  assert.doesNotMatch(html, /<img|onerror=alert\(1\)>"|href="(?:javascript|data)/);
  assert.equal(html.match(/<script/g).length, 3);
  assert.match(html, /%23%3F\.pdf"/);
});

test('numbered files keep their number next to the name from inside', async () => {
  MH.nameFromInside = async (b, path) => path.replace(/[^/]*$/, 'נושא.pdf');
  const items = [{ type: 'folder', id: '1', name: 'ת', sectionIdx: 0 }, { type: 'resource', id: '2', name: '7', sectionIdx: 0 }];
  const out = await MH.prepare([[{ path: 'ת/1.pdf', blob }, { path: 'ת/02.pdf', blob }, { path: 'ת/סיכום.pdf', blob }], [{ path: '7.pdf', blob }, { kind: 'print' }]], items, {});
  assert.deepEqual(out.map((l) => l.map((r) => r.path)), [['ת/1 - נושא.pdf', 'ת/02 - נושא.pdf', 'ת/סיכום.pdf'], ['נושא.pdf', undefined]]);
  assert.equal((await MH.prepare([[{ path: '7.pdf', blob }]], [items[1]], { smartNames: false }))[0][0].path, '7.pdf');
});

test('the flat folder: a page and the files it points at stay together when names collide', async () => {
  const items = ['פורום א', 'פורום ב', 'מאמר', 'אתר'].map((name, i) => ({ type: i === 2 ? 'resource' : 'forum', id: String(i), name, section: 'ש', sectionIdx: 0 }));
  const linked = true;
  const paths = await pack(items, [
    [{ path: 'פורום א/פורום א.html', blob }, { path: 'פורום א/1.pdf', blob, linked }],
    [{ path: 'פורום ב/פורום ב.html', blob }, { path: 'פורום ב/1.pdf', blob, linked }],
    [{ path: '1.pdf', blob }],
    [{ path: 'אתר/index.html', blob, linked }, { path: 'אתר/img/a.png', blob, linked }],
  ], { zipLayout: 'flat' });
  const dir = paths[0].split('/')[0];
  assert.deepEqual(paths.filter((p) => p.startsWith(dir)), ['פורום א.html', '1.pdf', 'פורום ב/פורום ב.html', 'פורום ב/1.pdf', '1 (2).pdf', 'אתר/index.html', 'אתר/img/a.png'].map((p) => `${dir}/${p}`));
});
