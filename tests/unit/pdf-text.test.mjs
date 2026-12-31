import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH, ALL } from './_load.mjs';
import { makePdf, look, glyphByGlyph } from './_pdf.mjs';
const MH = loadMH(...ALL, 'lib/pdf-text.js');
const quiet = console.warn; console.warn = () => {}; // pdf.js misses a canvas in Node
MH.pdfjs = await import('../../vendor/pdfjs/pdf.min.mjs');
MH.pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
console.warn = quiet;

const read = async (pages, o, opt) => (await MH.pdfText(makePdf(pages, o), opt)).pages.map((p) => p.text);
const line = (s, y, x1 = 540, size = 12, o = {}) => ({ s: look(s), x: x1 - s.length * size / 2, y, size, ...o });

test('Hebrew comes out in reading order, whole or a glyph at a time', async () => {
  const s = 'זיכרון עבודה הוא מערכת';
  assert.deepEqual(await read([[line(s, 700)]]), [s]);
  assert.deepEqual(await read([glyphByGlyph(s, 540, 700)]), [s]);
  // Words in any order, each on its own.
  let x = 540;
  const words = s.split(' ').map((w) => { x -= w.length * 6; const p = { s: look(w), x, y: 700 }; x -= 6; return p; });
  assert.deepEqual(await read([[words[2], words[0], words[3], words[1]]]), [s]);
});
test('English, numbers, dates and percents keep their own direction', () => {
  const f = (visual) => MH.pdfBidi.toLogical(visual, true);
  assert.equal(f('4791 תנשב Baddeley לדומה'), 'המודל Baddeley בשנת 4791');
  assert.equal(f('.(1.3) 62.5% ,12/03/2021-ב'), 'ב-12/03/2021, 62.5% (1.3).');
  assert.equal(f('(Working Memory) הדובע ןורכיז'), 'זיכרון עבודה (Working Memory)');
  assert.equal(f('F(1, 47) = 12.8, ,קהבומ'), 'מובהק, F(1, 47) = 12.8,');
  assert.equal(f('7±2 ךרעב'), 'בערך 7±2');
  assert.equal(f('הלאש .3'), '3. שאלה');
  assert.equal(MH.pdfBidi.toLogical('the word םולש means peace', false), 'the word שלום means peace');
  assert.equal(f('.Attention is all you need'), 'Attention is all you need.');
  assert.equal(f('הסיפת יהמ?'), 'מהי תפיסה?');
  assert.equal(f('Gibson (1966) •'), '• Gibson (1966)');
  assert.equal(f('(tracking'), 'tracking)'); assert.equal(f('..001'), '.001.'); assert.equal(f('2 + 3 = 5'), '2 + 3 = 5');
});
test('brackets named by their meaning instead of their look', async () => {
  // LibreOffice: the glyph "(" is called ")" everywhere in the file.
  const swap = (s) => s.replace(/[()]/g, (c) => (c === '(' ? ')' : '('));
  const visual = ['(rehearsal) ןוניש', 'Logie (1995) לצא'];
  for (const f of [(s) => s, swap]) assert.deepEqual(await read([visual.map((s, i) => ({ s: f(s), x: 300, y: 700 - i * 60 }))]), ['שינון (rehearsal)\nאצל Logie (1995)']);
});
test('fonts from before Unicode', async () => {
  const old = (s) => look(s).replace(/[א-ת]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x5d0 + 0xe0));
  assert.deepEqual(await read([[{ s: old('מבוא לסטטיסטיקה למדעי החברה'), x: 200, y: 700 }]]), ['מבוא לסטטיסטיקה למדעי החברה']);
  assert.deepEqual(await read([[{ s: 'le théâtre français à été créé là où il était né', x: 50, y: 700 }]]), ['le théâtre français à été créé là où il était né']);
});
test('a scan with a text layer (mirrored Hebrew, in reading order)', async () => {
  assert.deepEqual(await read([[{ s: 'מבוא לכלכלה', x: 540, y: 700, m: [-1, 0, 0, 1] }]]), ['מבוא לכלכלה']);
});
test('vowel points stay on their letters', async () => {
  for (const marks of [(s) => look(s), (s) => s.match(/.\p{M}*/gsu).reverse().join('')]) assert.deepEqual(await read([[{ s: marks('שָׁלוֹם'), x: 300, y: 700 }]]), ['שָׁלוֹם'.normalize('NFC')]);
});
test('a paragraph is one line, a list and a new paragraph are not', async () => {
  const long = 'משפט ארוך שממלא את כל רוחב השורה עד הקצה ממש', y = (i) => 700 - i * 18;
  const [page] = await read([[line(long, y(0)), line(long, y(1)), line('וסוף הפסקה.', y(2)), line('פסקה חדשה מתחילה כאן ונמשכת עד קצה השורה.....', y(3)), line('1. סעיף ראשון ברשימה שגם הוא ארוך מאוד מאוד', y(4)), line('2. סעיף שני', y(5))]]);
  assert.deepEqual(page.split('\n'), [`${long} ${long} וסוף הפסקה.`, 'פסקה חדשה מתחילה כאן ונמשכת עד קצה השורה.....', '1. סעיף ראשון ברשימה שגם הוא ארוך מאוד מאוד', '2. סעיף שני']);
  assert.deepEqual(await read([[{ s: 'the experi-', x: 50, y: 700 }, { s: 'ment worked', x: 50, y: 684 }]]), ['the experiment worked']);
});
test('two columns are read one after the other, a table row by row', async () => {
  const right = ['ימין אחת כאן', 'ימין שתיים כ', 'ימין שלוש כא'], left = ['שמאל אחת כאן', 'שמאל שתיים כ', 'שמאל שלוש כא'];
  const at = (s, i, x1) => line(s, 700 - i * 18, x1);
  const columns = [...right.map((s, i) => at(s, i, 540)), ...left.map((s, i) => at(s, i, 260))], rows = right.flatMap((s, i) => [at(s, i, 540), at(left[i], i, 260)]);
  assert.deepEqual((await read([columns]))[0].replace(/\n/g, ' '), [...right, ...left].join(' '));
  assert.deepEqual((await read([rows]))[0], right.map((s, i) => `${s} | ${left[i]}`).join('\n'));
});
test('headers, footers and page numbers that repeat are dropped, titles are not', async () => {
  const pages = Array.from({ length: 6 }, (_, i) => [line('אוניברסיטת אריאל, קוגניציה', 815, 540, 9), line(`פרק ${'אבגדהו'[i]}`, 760, 540, 24), line(`תוכן ייחודי של עמוד ${'אבגדהו'[i]}`, 600), line(`עמוד ${i + 1} מתוך 6`, 30, 320, 9)]);
  assert.deepEqual(await read(pages), Array.from({ length: 6 }, (_, i) => `פרק ${'אבגדהו'[i]}\nתוכן ייחודי של עמוד ${'אבגדהו'[i]}`));
});
test('a turned page, text up the side, bold made by printing twice', async () => {
  const s = 'כותרת הצד של הדף', turned = (x, y) => ({ s: look(s), x, y, m: [0, 1, -1, 0] });
  assert.deepEqual(await read([[turned(100, 200)]], { rotate: 90 }), [s]);
  assert.deepEqual(await read([[turned(30, 200), line('הטקסט של העמוד עצמו', 700)]]), [`הטקסט של העמוד עצמו\n${s}`]);
  assert.deepEqual(await read([[line('מודגש', 700, 540), line('מודגש', 700, 540.4)]]), ['מודגש']);
});
test('no text, encrypted, broken, cancelled', async () => {
  assert.deepEqual(await read([[], []]), []);
  // Glyphs without a meaning, as in files made without a character table.
  const nonsense = [...'אבגדהוזחטיכלמנסעפצקרשתןםךףץ'].map((c, i) => [c, String.fromCharCode(0xe100 + i)]);
  assert.deepEqual(await read([[line('אין כאן טקסט אמיתי', 700, 540, 12, { font: 1 })]], { map: nonsense }), []);
  await assert.rejects(read([[line('סודי', 700)]], { encrypt: true }), (e) => e.code === 'encrypted');
  await assert.rejects(MH.pdfText(new Blob(['%PDF-1.4\n', 'x'.repeat(3000)])), (e) => e.code === 'broken');
  const ctl = new AbortController();
  await assert.rejects(read(Array.from({ length: 50 }, () => [line('עמוד', 700)]), {}, { signal: ctl.signal, onPage: (n) => n === 3 && ctl.abort() }), (e) => e.code === 'cancelled');
});
test('one file that is given up on does not take its neighbour along', async () => {
  const long = Array.from({ length: 60 }, (_, i) => [line(`עמוד מספר ${i}`, 700)]), ctl = new AbortController();
  const [lost, fine] = await Promise.allSettled([MH.pdfText(makePdf(long), { signal: ctl.signal, onPage: (n) => n === 5 && ctl.abort() }), MH.pdfText(makePdf(long))]);
  assert.equal(lost.reason?.code, 'cancelled');
  assert.equal(fine.value?.pages.length, 60);
});
test('the title in the file, and a large file is read in pieces', async () => {
  const r = await MH.pdfText(makePdf([[line('כותרת ראשית', 760, 540, 28), line('גוף הטקסט', 700)]], { title: 'שיעור 4' }));
  assert.equal(r.title, 'שיעור 4');
  assert.deepEqual(r.big.map((x) => [x.text, Math.round(x.h)]), [['כותרת ראשית', 28], ['גוף הטקסט', 12]]);
  const small = makePdf([[line('בסוף קובץ גדול', 700)]]);
  const large = new Blob([small, '\n%', new Uint8Array(9 << 20).fill(32)]);
  let most = 0;
  const slice = large.slice.bind(large);
  large.slice = (a, b) => { most = Math.max(most, b - a); return slice(a, b); };
  assert.deepEqual((await MH.pdfText(large)).pages, [{ n: 1, text: 'בסוף קובץ גדול' }]);
});
test('what pdf.js reorders is undone exactly', () => {
  // Its own reordering, applied to how a line looks and then undone.
  for (const s of ['ןורכיז', 'F(1, 47) = 12.8, קהבומ', '.(3.1 ןקת תייטס) 24.3', 'abc אבג def', '12/03/2021-ב', '7±2 ךרעב']) assert.equal(MH.pdfBidi.reorder(MH.pdfBidi.reorder(s)), s);
});
