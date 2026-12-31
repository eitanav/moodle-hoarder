import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, withBrowser, readZip, sleep, until, killWorker } from './harness.mjs';

const M = 'https://moodlearn.ariel.ac.il';
const MAIN = '#actions .btn.primary';
const text = (z, k) => z[k]?.toString('utf8').replace(/^\ufeff/, '');
const ready = (p) => p.locator(`${MAIN}:not([disabled])`).waitFor();

// Each test has its own browser and its own mock sites, so they can overlap.
describe('Moodle: course downloads', { concurrency: 4 }, () => {
test('course: every kind of item ends up in the ZIP, failures are named', () => withBrowser(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ settings: { includeGrades: true, zipLayout: 'sections' } }));
  const course = await b.open(`${M}/course/view.php?id=101`);
  const p = await b.popup(course);
  await ready(p);
  assert.match(await p.locator('#view h2').innerText(), /מבוא למדעי הקוגניציה/);
  await sleep(500);
  assert.deepEqual(b.state.hits.filter((h) => /\/mod\//.test(h)), [], 'looking at the list must not mark anything as viewed');
  await p.locator(MAIN).click();
  await p.close(); // the popup is not needed any more
  const job = await b.job('course');
  assert.equal(job.state, 'done');
  assert.equal(job.failed, 2);
  const f = await b.file(/\.zip$/);
  assert.equal(f.name, 'מבוא למדעי הקוגניציה.zip');
  const z = readZip(f.path), names = Object.keys(z);
  const has = (re) => assert.ok(names.some((n) => re.test(n)), `${re} not in\n${names.join('\n')}`);
  has(/^01 - כללי\/סילבוס תשפ.*\.pdf$/);
  has(/^02 - .*\/הרצאה 1 - מבוא\.pdf$/); // was "1.pdf" on the server
  has(/^02 - .*\/marr1982\.pdf$/);
  has(/^02 - .*\/download\.pdf$|^02 - .*\/קישור לסילבוס\.pdf$/); // found behind a link
  has(/^02 - .*\/רשימת קריאה\.html$/);
  has(/^03 - .*\/מצגות השבוע.*\.zip$/);
  has(/^03 - .*\/קבצי עזר\/a\.pdf$/); has(/^03 - .*\/קבצי עזר\/sub\/a\.pdf$/); // a folder inside the folder
  has(/מטלה 1.*\/instructions\.pdf$/); has(/_הגשות שלי\/my-answer\.pdf$/); has(/_משוב\/feedback\.pdf$/); has(/הנחיות\.html$/);
  const page = text(z, names.find((n) => /רשימת קריאה\.html$/.test(n)));
  assert.match(page, /src="data:image\/png;base64/); assert.doesNotMatch(page, /alert\(1\)/);
  assert.match(text(z, names.find((n) => /חוברת הקורס\.html$/.test(n))), /תוכן א[\s\S]*תוכן ב/);
  has(/^01 - כללי\/לוח הודעות\/לוח הודעות\.html$/);
  assert.match(text(z, 'recordings.txt'), /youtube|zoom\.us\/rec\/share\/lesson/);
  assert.match(text(z, 'deadlines.ics'), /DTSTART:20260315T120000/);
  assert.match(text(z, 'ציונים.csv'), /מטלה 1,95[\s\S]*'=HYPERLINK/);
  assert.match(text(z, 'info.txt'), /קובץ שבור: .*\(HTTP 500\)/); assert.match(text(z, 'info.txt'), /missing\.pdf/);
  // The start page works offline and its links point at real files.
  const idx = await b.context.newPage();
  await idx.setContent(text(z, 'index.html'));
  const links = await idx.locator('main a.t').evaluateAll((l) => l.map((a) => decodeURIComponent(a.getAttribute('href'))).filter((h) => !/^http/.test(h)));
  assert.ok(links.length > 8); for (const l of links) assert.ok(z[l], l);
  await idx.fill('#q', 'marr'); assert.equal(await idx.locator('main li:visible').count(), 1);
}));

test('course: next visit marks new and replaced files, and "new only" downloads just them', () => withBrowser(async (b) => {
  const course = await b.open(`${M}/course/view.php?id=101`);
  let p = await b.popup(course);
  await ready(p); await p.locator(MAIN).click(); await b.job('course'); await b.file(/\.zip$/); await p.close();
  b.state.replaced = true;
  p = await b.popup(course);
  await ready(p);
  await p.locator('.tag.updated').waitFor();
  assert.match(await p.locator(MAIN).innerText(), /הורדת 15 פריטים/); // the new file is ticked without being asked
  const rowOf = (n) => p.locator('li', { has: p.locator('label.item', { hasText: n }) }).last();
  assert.equal(await rowOf('הרצאה 4 - שפה').locator('.tag.new').count(), 1);
  assert.equal(await rowOf('הרצאה 1 - מבוא').locator('.tag.updated').count(), 1);
  await p.getByRole('button', { name: 'רק חדשים' }).click();
  // Two that failed last time count as new, so they get another chance.
  assert.match(await p.locator(MAIN).innerText(), /הורדת 4 פריטים/);
  await p.locator(MAIN).click();
  await until(async () => (await b.store('downloadHistory')).downloadHistory.length === 2, 'second download');
  const z = readZip((await b.file(/\(1\)\.zip$/)).path);
  assert.ok(Object.keys(z).some((n) => /lecture51\.pdf/.test(n)));
  assert.equal(z[Object.keys(z).find((n) => /הרצאה 1 - מבוא\.pdf$/.test(n))].length, 6018, 'the new version, not the one from last time');
  const seen = (await b.store('seen_101')).seen_101;
  assert.ok(seen.items.length > 10, 'items from the first download are still remembered');
}));

test('course: after the update from 3.0 an assignment does not look changed', () => withBrowser(async (b) => {
  // What 3.0.0 kept about this very course.
  const items = [{ type: 'assign', id: '33', name: 'מטלה 1: ניתוח ניסוי', size: 9977, print: '3.1lvyv1a' }, { type: 'folder', id: '31', name: 'מצגות השבוע', size: 22, print: '9.zzz' }];
  await b.evalSw((x) => chrome.storage.local.set({ seen_101: { courseName: 'x', courseUrl: 'https://moodlearn.ariel.ac.il/course/view.php?id=101', items: x, known: ['assign:33', 'folder:31'], lastDownload: Date.now() - 864e5 } }), items);
  const p = await b.popup(await b.open(`${M}/course/view.php?id=101`)); await ready(p);
  await p.locator('.tag.updated').first().waitFor();
  await until(() => b.state.hits.some((h) => /assign\/view\.php\?id=33/.test(h)), 'the assignment was looked at'); await sleep(300);
  assert.deepEqual(await p.locator('li:has(.tag.updated) .nm').allInnerTexts(), ['מצגות השבוע']);
}));

test('course: a version to share has nothing personal in it', () => withBrowser(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ settings: { includeGrades: true, fileTypes: { url: true } } }));
  // Moodle can add who is asking to a link, under any name (mod/url/locallib.php).
  const link = (to) => ['קישור', `<div class="urlworkaround"><a href="${to.replaceAll('&', '&amp;')}">קישור</a></div>`];
  const page = (id, to) => [`/mod/url/view.php?id=${id}&forceview=1`, link(to)];
  b.state.pages = Object.fromEntries([page(23, 'https://survey.example/f?p=israeli'), page(43, 'https://ariel-ac-il.zoom.us/rec/share/abc?pwd=x&uname=israeli'), page(13, 'https://www.youtube.com/watch?v=abc&t=10')]);
  const p = await b.popup(await b.open(`${M}/course/view.php?id=101`));
  await ready(p); await p.getByRole('button', { name: 'הכול', exact: true }).click(); await p.locator('footer input[type=checkbox]').check(); await p.locator(MAIN).click();
  assert.equal((await b.job('course')).state, 'done');
  const z = readZip((await b.file(/לשיתוף.*\.zip$/)).path);
  for (const n of Object.keys(z)) assert.doesNotMatch(n, /my-answer|feedback|ציונים|debug/);
  assert.doesNotMatch(Object.values(z).map((x) => x.toString('utf8')).join(''), /my-answer|ישראל ישראלי|student(?:%40|@)example|uname=|p=israeli/);
  assert.match(text(z, 'links.txt'), /mod\/url\/view\.php\?id=23/); assert.match(text(z, 'recordings.txt'), /watch\?v=abc&t=10/); assert.match(text(z, 'recordings.txt'), /mod\/url\/view\.php\?id=43/);
}));

test('course: cancel stops it, and trying again reuses what was fetched', () => withBrowser(async (b) => {
  b.state.slowFile = 60000;
  const course = await b.open(`${M}/course/view.php?id=101`);
  const p = await b.popup(course);
  await ready(p); await p.locator(MAIN).click();
  await until(async () => (await b.store('mhJob_course')).mhJob_course?.done >= 10, 'most items done');
  await p.getByRole('button', { name: 'ביטול' }).click();
  assert.equal((await b.job('course')).state, 'cancelled');
  await until(async () => (await p.locator('.job').count()) === 0, 'strip gone');
  b.state.slowFile = 0;
  const before = b.state.hits.filter((h) => /GET .*mod\/book/.test(h)).length;
  await ready(p); await p.locator(MAIN).click();
  assert.equal((await b.job('course', ['done', 'error'])).state, 'done');
  assert.equal(b.state.hits.filter((h) => /GET .*mod\/book/.test(h)).length, before, 'book was not fetched again');
}));

test('course: closing the whole browser half way, then continuing', async () => {
  let b = await launch();
  b.state.slowFile = 60000;
  let p = await b.popup(await b.open(`${M}/course/view.php?id=101`));
  await ready(p); await p.locator(MAIN).click();
  await until(async () => (await b.store('mhJob_course')).mhJob_course?.done >= 10, 'most items done');
  b = await launch({ again: await b.close({ keep: true }) });
  try {
    b.state.slowFile = 0;
    assert.equal((await b.job('course')).state, 'interrupted');
    const before = b.state.hits.filter((h) => /GET .*mod\/book/.test(h)).length;
    p = await b.popup(await b.open(`${M}/user/profile.php`));
    await p.locator('.job').getByRole('button', { name: 'המשך' }).click();
    assert.equal((await b.job('course', ['done', 'error'])).state, 'done');
    assert.ok(Object.keys(readZip((await b.file(/\.zip$/)).path)).length > 15);
    assert.equal(b.state.hits.filter((h) => /GET .*mod\/book/.test(h)).length, before, 'book was not fetched again');
  } catch (e) { e.message += `\n--- log ---\n${b.logs.join('\n')}`; throw e; } finally { await b.close(); }
});

test('course: goes on when Chrome stops the service worker in the middle', () => withBrowser(async (b) => {
  b.state.slowFile = 5000;
  const p = await b.popup(await b.open(`${M}/course/view.php?id=101`));
  await ready(p); await p.locator(MAIN).click();
  await until(async () => (await b.store('mhJob_course')).mhJob_course?.done >= 10, 'most items done');
  await killWorker(b);
  await b.file(/\.zip$/, 20000);
  await p.locator('.job.done').waitFor();
  assert.match(await p.locator('.job.done .title').innerText(), /ירדו/);
}));

test('course: an expired login is explained, before and during a download', () => withBrowser(async (b) => {
  const course = await b.open(`${M}/course/view.php?id=101`);
  let p = await b.popup(course);
  await ready(p);
  b.state.loggedIn = false;
  await p.locator(MAIN).click();
  assert.equal((await b.job('course')).message, 'auth');
  await p.locator('.job.error').waitFor();
  assert.match(await p.locator('.job.error').innerText(), /החיבור למודל פג/);
  await p.close();
  p = await b.popup(course);
  await p.locator('.empty h2').waitFor();
  assert.match(await p.locator('#view').innerText(), /להתחבר/);
  b.state.loggedIn = true;
  await p.locator('.job.error').getByRole('link', { name: 'כניסה למודל' }).click(); // goes on by itself
  assert.equal((await b.job('course', ['done'])).state, 'done');
}));

test('my courses: several at once, including one section per page and an empty one', () => withBrowser(async (b) => {
  const p = await b.popup(await b.open(`${M}/my/courses.php`));
  await p.locator('.item').nth(2).waitFor();
  await p.getByRole('button', { name: 'הכול' }).click();
  await p.locator(MAIN).click();
  const job = await b.job('course');
  assert.equal(job.state, 'done');
  const z = readZip((await b.file(/סטטיסטיקה ב\.zip$/)).path);
  for (const n of [1, 2, 3]) assert.ok(Object.keys(z).some((k) => new RegExp(`יחידה ${n}/`).test(k)), `unit ${n}\n${Object.keys(z).join('\n')}`);
  await b.file(/מבוא למדעי הקוגניציה\.zip$/);
  await p.locator('.job.done').waitFor();
  assert.match(await p.locator('.job.done').innerText(), /2 קורסים/);
}));

test('my courses: a course that cannot be read is not counted as downloaded', () => withBrowser(async (b) => {
  const p = await b.popup(await b.open(`${M}/my/courses.php`));
  await p.locator('.item').nth(2).waitFor(); await p.getByRole('button', { name: 'הכול' }).click();
  b.state.trap = (u) => { if (u.pathname === '/course/view.php' && u.searchParams.get('id') === '104') u.pathname = '/gone'; };
  await p.locator(MAIN).click();
  const job = await b.job('course');
  assert.deepEqual([job.state, job.title, job.failures.some((f) => f.name === 'סטטיסטיקה ב')], ['done', '1', true]);
  await p.locator('.job.done').waitFor();
  assert.match(await p.locator('.job.done').innerText(), /קורס אחד/);
}));
});
