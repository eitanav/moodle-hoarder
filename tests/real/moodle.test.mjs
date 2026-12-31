// The course scan and the download against a real Moodle (see seed.php).
//   MH_MOODLE=http://127.0.0.1:8081 node --test tests/real/moodle.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readZip } from '../e2e/harness.mjs';
import { withMoodle, SITE, MOODLE } from './real.mjs';

const skip = MOODLE ? false : 'set MH_MOODLE to run against a real Moodle';
const text = (z, k) => z[k]?.toString('utf8');
const MAIN = '#actions .btn.primary';
// Course numbers depend on what was seeded before, so look them up by name.
async function courseId(b, name) {
  const p = await b.open(`${SITE}/course/index.php?categoryid=1`);
  const href = await p.locator(`.coursename a:has-text("${name}"), a.aalink:has-text("${name}")`).first().getAttribute('href');
  await p.close();
  return new URL(href).searchParams.get('id');
}
const engine = (b) => b.open(`chrome-extension://${b.id}/offscreen.html`);
const scan = (p, id) => p.evaluate((u) => MH.scanCourse(u).then((c) => ({ name: c.courseName, missing: c.missing, sections: c.sections.map((s) => ({ name: s.name, items: s.items.map((i) => ({ type: i.type, name: i.name, id: i.id, dup: i.dup, url: i.url })) })) }), (e) => ({ error: `${e.code} ${e.message}` })), `${SITE}/course/view.php?id=${id}`);
const get = (p, item, share = false) => p.evaluate(async ([it, shareMode]) => (await Promise.all((await MH.fetchItem(it, { settings: {}, shareMode, urlTraces: [] })).map(async (r) => (r.blob ? { path: r.path, size: r.blob.size, text: r.text, html: /html/.test(r.blob.type) ? await r.blob.text() : '' } : r)))), [item, share]);

test('real Moodle: scans of every course layout', { skip }, () => withMoodle(async (b) => {
  const p = await engine(b);
  const names = (c) => c.sections.map((s) => `${s.name}: ${s.items.filter((i) => i.type !== 'coursepage').map((i) => i.name).join(', ')}`);
  let hits = b.state.hits.length;
  const plain = await scan(p, await courseId(b, 'מבוא למדעי הקוגניציה'));
  assert.deepEqual(plain.sections.map((s) => s.name), ['General', 'שבוע 1: מהי קוגניציה?', 'שבוע 2: תפיסה ותשומת לב', 'שבוע 3: זיכרון', 'פעילויות']);
  assert.equal(b.state.hits.slice(hits).filter((h) => /course\/(?:view|section)/.test(h)).length, 1, 'an ordinary course is one page');
  assert.ok(!JSON.stringify(plain).includes('מוסתר מהסטודנטים'));
  assert.deepEqual(names(await scan(p, await courseId(b, 'סטטיסטיקה ב'))), ['יחידה 1: תרגיל 1', 'יחידה 2: תרגיל 2', 'יחידה 3: תרגיל 3']);
  assert.deepEqual(names(await scan(p, await courseId(b, 'סטטיסטיקה ג'))), ['פרק 1: דף עבודה 1', 'פרק 1 / תרגול נוסף: תרגיל מתקדם', 'פרק 2: דף עבודה 2']);
  const weeks = names(await scan(p, await courseId(b, 'מתודולוגיה')));
  assert.equal(weeks.length, 2); assert.match(weeks[1], / \/ תת־נושא: דגימה: קובץ בתת־נושא$/);
  assert.deepEqual((await scan(p, await courseId(b, 'סמינר מחקר'))).sections, []);
  const odd = await scan(p, await courseId(b, 'קורס עם כל המקרים')), all = odd.sections.flatMap((s) => s.items);
  assert.ok(all.some((i) => i.type === 'folder' && i.name === 'תיקייה בעמוד הקורס'), 'a folder shown open on the course page');
  assert.deepEqual(all.filter((i) => i.name === 'מצגת').map((i) => i.dup), [undefined, 2]);
  assert.ok(all.some((i) => i.type === 'coursepage')); assert.ok(all.some((i) => i.type === 'data'));
}));

test('real Moodle: no access and no login are told apart', { skip }, () => withMoodle(async (b) => {
  const id = await courseId(b, 'סטטיסטיקה ב');
  const p = await engine(b);
  assert.deepEqual(await scan(p, id), { error: 'http HTTP 403' });
  await b.context.clearCookies();
  assert.match((await scan(p, id)).error, /^auth/);
}, { user: 'other' }));

test('real Moodle: assignments for the study page', { skip }, () => withMoodle(async (b) => {
  const id = await courseId(b, 'קורס עם כל המקרים'), p = await engine(b);
  const items = (await scan(p, id)).sections.flatMap((s) => s.items).filter((i) => i.type === 'assign');
  const [graded, extended, free] = await p.evaluate((urls) => Promise.all(urls.map((u) => MH.fetchAssignment(u))), items.map((i) => i.url));
  assert.equal(graded.name, 'עבודה שהוגשה ונבדקה'); assert.equal(graded.courseId, id); assert.equal(graded.courseName, 'קורס עם כל המקרים'); assert.equal(graded.id, items[0].id);
  assert.match(graded.intro, /^כתבו סקירה\. \[מחוון\]\nמקורות: רשימה$/);
  assert.equal(graded.status, 'submitted'); assert.match(graded.grade, /87\.50.*100/); assert.deepEqual(graded.attachments.map((a) => a.name).sort(), ['טופס הגשה.docx', 'רשימה']);
  assert.ok(graded.due < Date.now());
  assert.equal(extended.status, 'none'); assert.ok(extended.due > graded.due + 7 * 864e5, 'the extension counts');
  assert.equal(free.due, null);
}));

test('real Moodle: the whole course through the popup, as a student', { skip }, () => withMoodle(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ settings: { uiLanguage: 'he', includeGrades: true, zipLayout: 'sections', fileTypes: { lesson: true, h5pactivity: true, choice: true, feedback: true, workshop: true } } }));
  const course = await b.open(`${SITE}/course/view.php?id=${await courseId(b, 'קורס עם כל המקרים')}`);
  const pop = await b.popup(course);
  await pop.locator(`${MAIN}:not([disabled])`).waitFor();
  await pop.locator(MAIN).click();
  const job = await b.job('course', undefined, 90000);
  assert.equal(job.state, 'done', JSON.stringify(job)); assert.equal(job.failed, 0, JSON.stringify(job.failures));
  const z = readZip((await b.file(/\.zip$/)).path), names = Object.keys(z);
  const find = (re) => { const n = names.find((x) => re.test(x)); assert.ok(n, `${re} not in\n${names.join('\n')}`); return n; };
  // Every local link of every page made here leads to a file in the ZIP.
  for (const n of names.filter((x) => /\.html$/.test(x) && x !== 'index.html')) {
    for (const [, to] of text(z, n).matchAll(/(?:href|src)="(?!https?:|data:|#|mailto:)([^"]+)"/g)) assert.ok(names.includes(`${n.replace(/[^/]*$/, '')}${decodeURIComponent(to)}`), `${n} -> ${decodeURIComponent(to)}`);
    assert.doesNotMatch(text(z, n), /<script|sesskey|onclick=/, n);
  }
  const quiz = text(z, find(/בוחן אמצע\/ניסיון 1\.html$/));
  assert.match(quiz, /src="data:image\/png/); assert.match(quiz, /◉/); assert.match(quiz, /class="rightanswer mh-right"/);
  assert.equal((quiz.match(/class="mh-item"/g) || []).length, 8, 'all pages of the attempt'); find(/בוחן אמצע\/ניסיון 2\.html$/);
  assert.ok(!names.some((n) => /בוחן אמצע\/ניסיון 3/.test(n)), 'the open attempt is left alone');
  const forum = text(z, find(/שאלות ותשובות\.html$/));
  assert.match(forum, /תוכן שאלה 1\./); assert.match(forum, /תוכן שאלה 130\./); assert.match(forum, /מציבים את הנתונים/); find(/שאלות ותשובות\/חישוב\.pdf$/);
  assert.equal((text(z, find(/מילון גדול\.html$/)).match(/class="mh-item"/g) || []).length, 65); assert.match(text(z, find(/מילון גדול\.html$/)), /Alias/);
  assert.match(text(z, find(/ויקי עם תמונות\.html$/)), /אף אחד לא מקשר אליי/);
  assert.match(text(z, find(/שיעור שלא התחיל\.html$/)), /מתחילה ניסיון/);
  assert.match(text(z, find(/_הגשות שלי\/ההגשה שלי\.html$/)), /סוף הטקסט/); assert.match(text(z, find(/_משוב\/משוב\.html$/)), /חסר דיון במגבלות/); find(/_משוב\/הערות הבודק\.pdf$/);
  assert.match(text(z, find(/ספר עם תת־פרקים\.html$/)), /href="#ch\d+"/); find(/ספר עם תת־פרקים\/table\.pdf$/);
  find(/אתר קטן\/a\.png$/); find(/multiple-choice-2-6\.h5p$/); find(/עמוד הקורס\.html$/);
  assert.ok(!b.state.hits.some((h) => /\/mod\/(?:lesson|scorm)\/(?:view|player|continue)\.php|startattempt|processattempt|[?&]mode=(?!letter)|[?&]perpage=/.test(h)), 'nothing that starts, answers or saves a preference');
  assert.match(text(z, 'ציונים.csv'), /87\.5/);
}));

test('real Moodle: a version to share names nobody', { skip }, () => withMoodle(async (b) => {
  const p = await engine(b), id = await courseId(b, 'קורס עם כל המקרים');
  const items = (await scan(p, id)).sections.flatMap((s) => s.items).filter((i) => /^(?:quiz|glossary|wiki|choice|workshop|assign)$/.test(i.type) || i.name === 'לוח הודעות');
  for (const it of items) {
    const got = JSON.stringify(await get(p, it, true));
    assert.doesNotMatch(got, /דנה|נועם|טל מזרחי|87\.50|זה טקסט ארוך|פעם אחת חלמתי|הערות אישיות/, it.name);
  }
}));
