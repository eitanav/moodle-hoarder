// What needs no browser; Word, PowerPoint and web pages are in e2e/pack.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH, ALL } from './_load.mjs';
import { makePdf, look } from './_pdf.mjs';
const MH = loadMH(...ALL, 'lib/unzip.js', 'lib/pdf-text.js', 'lib/extract.js');
const quiet = console.warn; console.warn = () => {};
MH.pdfjs = await import('../../vendor/pdfjs/pdf.min.mjs');
MH.pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
console.warn = quiet;
const page = (...rows) => rows.map(([s, size], i) => ({ s: look(s), x: 540 - s.length * size / 2, y: 760 - i * 40, size }));

test('which files can be read', () => {
  assert.deepEqual(['א.PDF', 'b.docx', 'c.pptm', 'd.ppsx', 'e.htm', 'f.ipynb', 'g.doc', 'h.zip', 'i'].map(MH.textType), ['pdf', 'docx', 'pptx', 'pptx', 'html', 'text', '', '', '']);
});
test('text files in every encoding Hebrew comes in', () => {
  const s = 'שלום לכולם, שיעור 1', bytes = (f) => Uint8Array.from([...s].map(f));
  const read = (b) => MH.decodeText(b).replace(/^\ufeff/, '');
  assert.equal(read(new TextEncoder().encode(s)), s);
  assert.equal(read(bytes((c) => (c >= 'א' ? c.charCodeAt(0) - 0x4f0 : c.charCodeAt(0)))), s);
  assert.equal(read(bytes((c) => (c >= 'א' ? c.charCodeAt(0) - 0x550 : c.charCodeAt(0)))), s);
  assert.equal(read(new Uint8Array(Uint16Array.from([...s].map((c) => c.charCodeAt(0))).buffer)), s);
  assert.equal(read(Uint8Array.from([0x63, 0x61, 0x66, 0xe9])), 'café');
  // UTF-8 that was cut in the middle of a letter stays UTF-8.
  assert.equal(read(new TextEncoder().encode(s.repeat(9)).slice(0, -30).subarray(0, 201)).slice(0, 19), s);
});
test('a title that programs or templates left behind is no title', () => {
  for (const s of ['', 'Microsoft Word - Document1', 'PowerPoint Presentation', 'מצגת של PowerPoint', 'Slide 1', 'untitled', 'scan0004', 'îáåà ìëìëìä', '????? ????', 'אוניברסיטת אריאל בשומרון', 'ex3_final2', '12.3.2024', 'x'.repeat(200)]) assert.equal(MH.sensibleTitle(s), '', s);
  assert.equal(MH.sensibleTitle('Microsoft Word - תרגיל 3 בסטטיסטיקה.doc'), 'תרגיל 3 בסטטיסטיקה');
  assert.equal(MH.sensibleTitle('  Attention Is All You Need  '), 'Attention Is All You Need');
});
test('a name from inside, only where the name says nothing', async () => {
  const pdf = (rows, o) => makePdf([page(...rows)], o), rename = (blob, name) => MH.nameFromInside(blob, name);
  const lecture = [['אוניברסיטת אריאל', 30], ['מבוא לעיבוד אותות', 24], ['מרצה: ישראלה', 14], ['טקסט רגיל של העמוד הראשון', 11], ['ועוד שורה של טקסט', 11], ['ועוד שורה', 11], ['ושורה אחרונה', 11]];
  assert.equal(await rename(pdf(lecture), 'קבצים/scan0001.pdf'), 'קבצים/מבוא לעיבוד אותות.pdf');
  assert.equal(await rename(pdf(lecture), 'signals.pdf'), 'signals.pdf');
  // All in one size: no telling what the title is.
  assert.equal(await rename(pdf(lecture.map(([s]) => [s, 11])), '1.pdf'), '1.pdf');
  assert.equal(await rename(pdf(lecture, { title: 'כלכלה למתחילים' }), '1.pdf'), 'מבוא לעיבוד אותות.pdf', 'the title of some other file');
  assert.equal(await rename(new Blob(['%PDF-1.4']), '1.pdf'), '1.pdf');
});
test('a document is cut at its limit, and time can run out in the middle', async () => {
  const many = makePdf(Array.from({ length: 40 }, () => page(['עמוד עם קצת טקסט', 12])));
  const r = await MH.extractText(many, 'א.pdf', { until: Date.now() - 1 });
  assert.deepEqual([r.type, r.pages.length], ['pdf', 0]);
  assert.equal((await MH.extractText(new Blob(['1,2\n'.repeat(1e5)]), 'data.csv')).pages[0].text.length, 2e5);
  await assert.rejects(MH.extractText(new Blob(['x']), 'a.doc'), (e) => e.code === 'unsupported');
  await assert.rejects(MH.extractText(new Blob([new Uint8Array(500)]), 'a.txt'), (e) => e.code === 'broken');
});
