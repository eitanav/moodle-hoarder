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
  has(/^03 - .*\/קבצי עזר\/a\.pdf$/); has(/^03 - .*\/קבצי עזר\/a \(2\)\.pdf$|^03 - .*\/קבצי עזר\/a_2\.pdf$|קבצי עזר\/a.+\.pdf$/);
  has(/מטלה 1.*\/instructions\.pdf$/); has(/_הגשות שלי\/my-answer\.pdf$/); has(/_משוב\/feedback\.pdf$/); has(/הנחיות\.html$/);
  const page = text(z, names.find((n) => /רשימת קריאה\.html$/.test(n)));
  assert.match(page, /src="data:image\/png;base64/); assert.doesNotMatch(page, /alert\(1\)/);
  assert.match(text(z, names.find((n) => /חוברת הקורס\.html$/.test(n))), /תוכן א[\s\S]*תוכן ב/);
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
  assert.match(await p.locator(MAIN).innerText(), /הורדת 14 פריטים/); // the new file is ticked without being asked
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

test('course: a version to share has nothing personal in it', () => withBrowser(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ settings: { includeGrades: true } }));
  const p = await b.popup(await b.open(`${M}/course/view.php?id=101`));
  await ready(p); await p.locator('footer input[type=checkbox]').check(); await p.locator(MAIN).click();
  assert.equal((await b.job('course')).state, 'done');
  const z = readZip((await b.file(/לשיתוף.*\.zip$/)).path);
  for (const n of Object.keys(z)) assert.doesNotMatch(n, /my-answer|feedback|ציונים|debug/);
  assert.doesNotMatch(Object.values(z).map((x) => x.toString('utf8')).join(''), /my-answer|ישראל ישראלי/);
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
  await p.locator('.job.error').getByRole('button', { name: 'המשך' }).click();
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
});
