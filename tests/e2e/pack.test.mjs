// What is inside the ZIP, and the text of the files.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { withBrowser, readZip, sleep, until } from './harness.mjs';
import { makePdf, look } from '../unit/_pdf.mjs';

// The extension's own ZIP writer, to make folders and Office files.
globalThis.self = globalThis; globalThis.MH = {};
for (const f of ['lib/util.js', 'lib/net.js', 'lib/zip.js']) vm.runInThisContext(readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'));
const { MH } = globalThis;
const zipOf = async (files) => Buffer.from(await (await MH.buildZip(Object.entries(files).map(([path, x]) => ({ path, blob: x instanceof Blob ? x : new Blob([x]) })))).arrayBuffer());
const buffer = async (blob) => Buffer.from(await blob.arrayBuffer());

const M = 'https://moodlearn.ariel.ac.il', MAIN = '#actions .btn.primary';
const text = (z, k) => z[k]?.toString('utf8').replace(/^\ufeff/, '');
const line = (s, y, size = 12) => ({ s: look(s), x: 540 - s.length * size / 2, y, size });
const pdf = (title, ...lines) => buffer(makePdf([[line(title, 760, 26), ...lines.map((s, i) => line(s, 700 - i * 40))]]));

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (list) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
const wp = (s, pPr = '') => `<w:p>${pPr && `<w:pPr>${pPr}</w:pPr>`}<w:r><w:t xml:space="preserve">${s}</w:t></w:r></w:p>`;
const num = (id, level = 0) => `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>`;
const DOCX = {
  '_rels/.rels': rels([['r1', 'officeDocument', 'word/document.xml']]),
  'word/_rels/document.xml.rels': rels([['r1', 'numbering', 'numbering.xml'], ['r2', 'styles', 'styles.xml'], ['r3', 'footnotes', 'footnotes.xml']]),
  'word/numbering.xml': `${XML}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="hebrew1"/><w:lvlText w:val="%2."/></w:lvl></w:abstractNum><w:num w:numId="5"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
  'word/styles.xml': `${XML}<w:styles ${W}><w:style w:styleId="a3"><w:name w:val="Title"/></w:style></w:styles>`,
  'word/footnotes.xml': `${XML}<w:footnotes ${W}><w:footnote w:type="separator" w:id="0"><w:p/></w:footnote><w:footnote w:id="2">${wp('ראו פרק 3')}</w:footnote></w:footnotes>`,
  'word/document.xml': `${XML}<w:document ${W} xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:body>
    ${wp('תרגיל 3: רגרסיה', '<w:pStyle w:val="a3"/>')}
    <w:p><w:r><w:t>ענו על </w:t></w:r><w:del><w:r><w:delText>נמחק</w:delText></w:r></w:del><w:ins><w:r><w:t>השאלות</w:t></w:r></w:ins><w:r><w:instrText>PAGE</w:instrText></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p>
    ${wp('שאלה ראשונה', num(5))}${wp('סעיף', num(5, 1))}${wp('סעיף נוסף', num(5, 1))}${wp('שאלה שנייה', num(5))}
    <w:tbl><w:tr><w:tc>${wp('x')}</w:tc><w:tc>${wp('y &lt; 5')}</w:tc></w:tr></w:tbl>
    <w:p><w:r><mc:AlternateContent><mc:Choice><w:txbxContent>${wp('בתיבה')}</w:txbxContent></mc:Choice><mc:Fallback><w:txbxContent>${wp('בתיבה')}</w:txbxContent></mc:Fallback></mc:AlternateContent></w:r></w:p>
    <w:p><m:oMath><m:f><m:num><m:r><m:t>a+b</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath></w:p>
    <w:p><w:r><w:lastRenderedPageBreak/><w:t>עמוד שני</w:t></w:r></w:p></w:body></w:document>`,
};
const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const sp = (s, type) => `<p:sp><p:nvSpPr><p:nvPr>${type ? `<p:ph type="${type}"/>` : ''}</p:nvPr></p:nvSpPr><p:txBody>${s.split('\n').map((x) => `<a:p><a:r><a:t>${x}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>`;
const slide = (...shapes) => `${XML}<p:sld ${A}><p:cSld><p:spTree>${shapes.join('')}</p:spTree></p:cSld></p:sld>`;
const PPTX = {
  '_rels/.rels': rels([['r1', 'officeDocument', 'ppt/presentation.xml']]),
  'ppt/presentation.xml': `${XML}<p:presentation ${A}><p:sldIdLst><p:sldId id="256" r:id="rId9"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>`,
  'ppt/_rels/presentation.xml.rels': rels([['rId2', 'slide', 'slides/slide1.xml'], ['rId9', 'slide', 'slides/slide2.xml']]),
  'ppt/slides/slide2.xml': slide(sp('גוף השקף\nשורה שנייה'), sp('פתיחה', 'ctrTitle'), sp('7', 'sldNum')),
  'ppt/slides/_rels/slide2.xml.rels': rels([['r1', 'notesSlide', '../notesSlides/notesSlide1.xml']]),
  'ppt/notesSlides/notesSlide1.xml': slide(sp('לשאול את הכיתה', 'body'), sp('1', 'sldNum')),
  'ppt/slides/slide1.xml': slide(`<p:grpSp>${sp('בתוך קבוצה')}</p:grpSp>`, '<p:graphicFrame><a:tbl><a:tr><a:tc><p:txBody/></a:tc></a:tr></a:tbl></p:graphicFrame>'),
};

async function offscreenPage(b) {
  const p = await b.context.newPage();
  p.on('pageerror', (e) => b.logs.push(`[offscreen crash] ${e.message}`));
  await p.goto(`chrome-extension://${b.id}/offscreen.html`);
  p.extract = async (data, name, fn = 'extractText') => p.evaluate(async ([b64, name, fn]) => {
    const blob = await (await fetch(`data:application/octet-stream;base64,${b64}`)).blob();
    try { return await MH[fn](blob, name); } catch (e) { return { code: e.code, error: e.message }; }
  }, [Buffer.from(data).toString('base64'), name, fn]);
  return p;
}
const old = (s) => Buffer.from([...s].map((c) => (/[א-ת]/.test(c) ? c.charCodeAt(0) - 0x5d0 + 0xe0 : c.charCodeAt(0)))); // windows-1255
const flat = (r) => r.pages.map((x) => `${x.n}: ${x.text}`).join('\n');

describe('course files', { concurrency: 4 }, () => {
test('text of Word, PowerPoint, web pages, PDFs and old text files', () => withBrowser(async (b) => {
  const p = await offscreenPage(b);
  const docx = await p.extract(await zipOf(DOCX), 'x.docx');
  assert.equal(docx.title, 'תרגיל 3: רגרסיה');
  assert.equal(flat(docx), '1: תרגיל 3: רגרסיה\nענו על השאלות[2]\n1. שאלה ראשונה\nא. סעיף\nב. סעיף נוסף\n2. שאלה שנייה\nx | y < 5\nבתיבה\n(a+b)/2\n2: עמוד שני\n[2] ראו פרק 3');
  const pptx = await p.extract(await zipOf(PPTX), 'x.pptx');
  assert.equal(flat(pptx), '1: פתיחה\nגוף השקף\nשורה שנייה\nהערות למצגת: לשאול את הכיתה\n2: בתוך קבוצה');
  assert.equal(pptx.title, 'פתיחה');
  assert.equal(flat(await p.extract(old('<html><head><meta charset="windows-1255"><style>p{}</style></head><body><nav>תפריט</nav><h1>כותרת</h1><p>10<sup>6</sup> <b>מודגש</b></p><ul><li>א<li>ב</ul><script>1</script></body></html>'), 'x.html')), '1: תפריט\nכותרת\n10^6 מודגש\n- א\n- ב');
  for (const enc of ['utf8', 'utf16le']) assert.equal(flat(await p.extract(Buffer.from('\ufeffשלום, עולם', enc), 'x.txt')), '1: שלום, עולם');
  assert.equal(flat(await p.extract(old('שלום A'), 'x.txt')), '1: שלום A', 'windows-1255');
  assert.equal(flat(await p.extract(Buffer.from([0x99, 0x8c, 0x85, 0x8d]), 'x.csv')), '1: שלום', 'cp862');
  assert.equal(flat(await p.extract(await pdf('כותרת', 'שורה של טקסט'), 'x.pdf')), '1: כותרת\nשורה של טקסט');
  assert.equal((await p.extract('PK broken', 'x.docx')).code, 'zip');
  assert.equal((await p.extract(Buffer.from('d0cf11e0a1b11ae1', 'hex'), 'x.docx')).code, 'encrypted');
  assert.equal((await p.extract('x', 'x.exe')).code, 'unsupported');
  assert.equal((await p.extract('%PDF-1.4 nothing', 'x.pdf')).code, 'broken');
}));

test('names from inside: only for files whose own name says nothing', () => withBrowser(async (b) => {
  const p = await offscreenPage(b), name = async (data, path) => p.extract(data, path, 'nameFromInside');
  assert.equal(await name(await pdf('עיבוד שפה טבעית', 'טקסט רגיל', 'עוד טקסט'), 'קבצים/1.pdf'), 'קבצים/עיבוד שפה טבעית.pdf');
  assert.equal(await name(await pdf('עיבוד שפה טבעית', 'טקסט'), 'הרצאה 2.pdf'), 'הרצאה 2.pdf');
  assert.equal(await name(await pdf('אוניברסיטת אריאל', 'טקסט'), 'scan0001.pdf'), 'scan0001.pdf');
  // The title field: not when it belongs to another file or to a program.
  const titled = async (title) => name(await buffer(makePdf([[line('גבולות ונגזרות', 760, 26), line('טקסט רגיל', 700), line('עוד אחד', 600)]], { title })), 'download.pdf');
  assert.equal(await titled('Microsoft Word - Document1'), 'גבולות ונגזרות.pdf');
  assert.equal(await titled('סילבוס משנה שעברה'), 'גבולות ונגזרות.pdf');
  assert.equal(await titled('נגזרות'), 'נגזרות.pdf');
  assert.equal(await name(await zipOf(DOCX), 'Microsoft Word - Document1.docx'), 'תרגיל 3_רגרסיה.docx');
  assert.equal(await name(Buffer.from('%PDF-1.4 x'), '1.pdf'), '1.pdf');
}));

test('a course: folders as files, names from inside, and the text is kept for the study page', () => withBrowser(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ settings: { zipLayout: 'sections', keepCourseText: true } }));
  const lecture = await pdf('תפיסה חזותית', 'הטקסט של ההרצאה');
  b.state.files = {
    12: { name: 'סילבוס.docx', data: await zipOf(DOCX), type: 'application/octet-stream' },
    31: { name: 'מצגות השבוע-20260301.zip', type: 'application/zip', data: await zipOf({ 'הרצאה א.pdf': await pdf('הרצאה א', 'תוכן א').then((x) => new Blob([x])), 'עוד/1.pdf': new Blob([lecture]) }) },
  };
  const run = async (n) => {
    const p = await b.popup(await b.open(`${M}/course/view.php?id=101`));
    await p.locator(`${MAIN}:not([disabled])`).waitFor(); await p.locator(MAIN).click();
    await until(async () => (await b.store('downloadHistory')).downloadHistory?.length === n, 'saved');
    const job = await until(async () => { const j = (await b.store('mhJob_course')).mhJob_course; return j?.state === 'done' && j; }, 'done');
    await p.close();
    return job;
  };
  const docs = async () => { const p = await b.context.newPage(); await p.goto(`chrome-extension://${b.id}/study.html`); const d = await p.evaluate(() => MH.idb.all('docs')); await p.close(); return Object.fromEntries(d.map((x) => [x.name, x])); };
  await run(1);
  const z = readZip((await b.file(/\.zip$/)).path), names = Object.keys(z);
  assert.ok(names.some((n) => /^03 - .*\/מצגות השבוע\/הרצאה א\.pdf$/.test(n)), names.join('\n'));
  assert.ok(names.some((n) => /^03 - .*\/מצגות השבוע\/עוד\/תפיסה חזותית\.pdf$/.test(n)), names.join('\n'));
  assert.ok(!names.some((n) => /\.zip$/.test(n)));
  const first = await docs();
  const { at, print, ...d } = first['תפיסה חזותית.pdf'];
  assert.deepEqual(d, { id: '101|31|תפיסה חזותית.pdf', courseId: '101', courseName: 'מבוא למדעי הקוגניציה', section: 'שבוע 2: תפיסה ותשומת לב', name: 'תפיסה חזותית.pdf', type: 'pdf', url: `${M}/mod/folder/view.php?id=31`, kind: 'file', pages: [{ n: 1, text: 'תפיסה חזותית\nהטקסט של ההרצאה' }] });
  assert.match(first['סילבוס.docx'].pages[0].text, /שאלה ראשונה/);
  assert.equal(first['רשימת קריאה'].kind, 'page'); assert.match(first['רשימת קריאה'].pages[0].text, /פרק 2 בספר/);
  assert.ok(!Object.keys(first).some((n) => /my-answer|feedback|marr/.test(n)), 'nothing personal, and no rows without text');
  // Next time: what did not change is left alone, what did is read again.
  b.state.files[31] = { ...b.state.files[31], data: await zipOf({ 'הרצאה ב.pdf': new Blob([await pdf('הרצאה ב', 'חדש')]) }) };
  await sleep(20); await run(2);
  const second = await docs();
  assert.equal(second['סילבוס.docx'].at, first['סילבוס.docx'].at);
  assert.match(second['הרצאה ב.pdf'].pages[0].text, /חדש/);
  assert.equal(second['הרצאה א.pdf'], undefined); assert.equal(second['תפיסה חזותית.pdf'], undefined);
}));

test('the start page: search inside the files, filter, keyboard; Markdown copies; short folders', () => withBrowser(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ settings: { zipLayout: 'sections', keepCourseText: true, exportMarkdown: true, shortSections: true } }));
  b.state.files = { 21: { name: '1.pdf', data: await buffer(makePdf([[line('עמוד ראשון', 700)], [line('כאן מוסבר הזיכרון לטווח ארוך', 700)]])) } };
  const p = await b.popup(await b.open(`${M}/course/view.php?id=101`));
  await p.locator(`${MAIN}:not([disabled])`).waitFor(); await p.locator(MAIN).click();
  assert.equal((await b.job('course')).state, 'done');
  const z = readZip((await b.file(/\.zip$/)).path), dir = mkdtempSync(join(tmpdir(), 'mh-zip-'));
  try {
    assert.match(text(z, '02 - שבוע 1/רשימת קריאה.md'), /^# רשימת קריאה\n[\s\S]*### לקרוא לפני השיעור\n\nפרק 2 בספר\./);
    for (const [k, v] of Object.entries(z)) { mkdirSync(dirname(join(dir, k)), { recursive: true }); writeFileSync(join(dir, k), v); }
    const page = await b.context.newPage(), errors = [], asked = [];
    page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', (r) => asked.push(r.url()));
    await page.goto(`file://${dir}/index.html`);
    assert.equal(await page.getByRole('heading', { name: 'שבוע 1: מהי קוגניציה?' }).count(), 1, 'the full name');
    await page.keyboard.press('/'); await page.keyboard.type('זכרון לטווח'.replace('זכ', 'זיכ'));
    await page.locator('.hits').waitFor();
    assert.equal(await page.locator('main li:visible').count(), 1);
    assert.match(await page.locator('.hits').innerText(), /עמ׳ 2\s*כאן מוסבר הזיכרון לטווח ארוך/);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    assert.match(await page.evaluate(() => document.activeElement.getAttribute('href')), /\.pdf#page=2$/);
    await page.keyboard.press('Escape');
    const all = await page.locator('main li:visible').count();
    await page.getByRole('button', { name: /^PDF/ }).click();
    const some = await page.locator('main li:visible').count();
    assert.ok(some > 0 && some < all);
    await page.fill('#q', 'אין מילה כזאת'); assert.match(await page.locator('#state').innerText(), /לא נמצא/);
    assert.deepEqual(errors, []); assert.ok(asked.every((u) => u.startsWith('file:')), asked.join());
  } finally { rmSync(dir, { recursive: true, force: true }); }
}));

test('a version to share keeps no text', () => withBrowser(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ settings: { keepCourseText: true } }));
  b.state.files = { 21: { name: 'א.pdf', data: await pdf('כותרת', 'טקסט') } };
  const course = await b.open(`${M}/course/view.php?id=101`), p = await b.popup(course);
  await p.locator(`${MAIN}:not([disabled])`).waitFor(); await p.locator('footer input[type=checkbox]').check(); await p.locator(MAIN).click();
  assert.equal((await b.job('course')).state, 'done');
  const s = await b.context.newPage(); await s.goto(`chrome-extension://${b.id}/study.html`);
  assert.equal(await s.evaluate(() => MH.idb.count('docs')), 0);
  assert.ok(!/<script type="application\/octet-stream" id="text">[^<]/.test(text(readZip((await b.file(/\.zip$/)).path), 'index.html')));
}));
});

// All the Blobs a page builds may take 500 MB together; a real course is larger.
// On its own, after the others: it needs the memory.
test('a course of more than 500 MB', () => withBrowser(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ settings: { zipLayout: 'sections' } }));
  const large = Buffer.alloc(140 << 20, 'a page of a scanned book ');
  b.state.files = Object.fromEntries([12, 21, 22, 44].map((id) => [id, { name: `book${id}.pdf`, data: large }]));
  // And a folder that Moodle compressed: 40 MB in a few KB.
  const tmp = mkdtempSync(join(tmpdir(), 'mh-zip-'));
  try {
    execFileSync('python3', ['-I', '-c', "import sys,zipfile;zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED).writestr('data.csv','1,2,3\\n'*7000000)", join(tmp, 'f.zip')]);
    b.state.files[31] = { name: 'f.zip', type: 'application/zip', data: readFileSync(join(tmp, 'f.zip')) };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  const p = await b.popup(await b.open(`${M}/course/view.php?id=101`));
  await p.locator(`${MAIN}:not([disabled])`).waitFor(); await p.locator(MAIN).click();
  const job = await b.job('course');
  assert.equal(job.state, 'done', job.message);
  const { path } = await b.file(/\.zip$/);
  assert.ok(statSync(path).size > 600e6);
  const list = JSON.parse(execFileSync('python3', ['-I', '-c', 'import sys,zipfile,json;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(json.dumps({i.filename:i.file_size for i in z.infolist()}))', path]).toString());
  assert.equal(list['03 - שבוע 2_תפיסה ותשומת לב/מצגות השבוע/data.csv'], 42000000);
  assert.equal(Object.values(list).filter((n) => n === large.length).length, 4);
  // Nothing of it stays behind on the disk.
  const s = await b.context.newPage(); await s.goto(`chrome-extension://${b.id}/study.html`);
  assert.deepEqual(await s.evaluate(async () => { const names = []; for await (const n of (await navigator.storage.getDirectory()).keys()) names.push(n); return names; }), []);
  assert.equal(await s.evaluate(() => MH.idb.count('checkpoints')), 0);
}));
