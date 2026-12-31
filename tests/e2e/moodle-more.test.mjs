import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withBrowser, readZip, sleep, until } from './harness.mjs';

const M = 'https://moodlearn.ariel.ac.il';
const MAIN = '#actions .btn.primary';
const text = (z, k) => z[k]?.toString('utf8').replace(/^\ufeff/, '');
const ready = (p) => p.locator(`${MAIN}:not([disabled])`).waitFor();

// Each test has its own browser and its own mock sites, so they can overlap.
describe('Moodle: everything else, and what used to go wrong', { concurrency: 4 }, () => {
test('dashboard: hide a task, export the rest to a calendar', () => withBrowser(async (b) => {
  const my = await b.open(`${M}/my/`);
  const row = my.locator('[data-region="event-list-item"]', { hasText: 'בוחן קצר' });
  await row.locator('.mh-btn').click();
  await until(async () => !(await row.isVisible()), 'row hidden');
  assert.match(await my.locator('.mh-bar').innerText(), /מטלה אחת מוסתרת/);
  const p = await b.popup(my);
  await ready(p);
  const shown = await p.locator('.item .nm').allInnerTexts();
  assert.deepEqual(shown, ['תרגיל 3 להגשה', 'מטלה 1: ניתוח ניסוי', 'עבודת סיכום']); // "show more" was opened, the hidden one left out
  await p.locator(MAIN).click();
  const ics = (await b.file(/\.ics$/)).data.toString('utf8').replace(/\r\n /g, '');
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2);
  assert.match(ics, /SUMMARY:מטלה 1: ניתוח ניסוי \(מבוא למדעי הקוגניציה\)/); assert.match(ics, /DTSTART:\d{8}T120000/);
  await my.reload();
  await my.locator('.mh-bar').waitFor();
  assert.equal(await row.isVisible(), false, 'still hidden after a reload');
  await my.locator('.mh-bar .mh-btn').first().click();
  await row.locator('.mh-btn').click();
  await until(async () => (await my.locator('.mh-bar').count()) === 0, 'bar gone');
}));

test('popup: keyboard shortcuts, open/close all, search suggestions', () => withBrowser(async (b) => {
  const course = await b.open(`${M}/course/view.php?id=101`);
  let p = await b.popup(course);
  await ready(p);
  const on = () => p.locator('.item input:checked').count(), shown = () => p.locator('label.item:visible').count(); // a closed item has no label: nothing to pick
  const all = await p.locator('label.item').count(), before = await on();
  assert.ok(before < all);
  await p.locator('body').press('Control+KeyA');
  assert.equal(await on(), all);
  const closed = p.locator('.item.locked');
  assert.match(await closed.innerText(), /פתרון מטלה 1\s+לא זמין אלא אם/); assert.ok(await closed.locator('input').isDisabled());
  await p.locator('.fold').click(); await until(async () => (await shown()) === 0, 'closed'); // it slides
  await p.locator('.fold').click(); await until(async () => (await shown()) === all, 'open again');
  await p.locator('.search input').fill('הרצאה'); await p.locator('.search input').press('Tab');
  await until(async () => (await b.store('mh-search-history'))['mh-search-history']?.[0] === 'הרצאה', 'search kept');
  await p.close();
  p = await b.popup(course);
  await ready(p);
  assert.equal(await p.locator('.search input').getAttribute('list'), 'searchHistory');
  assert.equal(await p.locator('#searchHistory option').getAttribute('value'), 'הרצאה');
  await p.locator('body').press('Control+KeyS');
  await ready(p);
  await p.locator('body').press('Control+KeyD');
  assert.equal((await b.job('course')).state, 'done');
}));

test('course: picks survive closing the popup, and a big file ticked by hand stays ticked', () => withBrowser(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ settings: { maxFileSizeMB: 0.001 } })); // everything is "too big"
  const course = await b.open(`${M}/course/view.php?id=101`);
  const rowOf = (p, n) => p.locator('label.item', { hasText: n }).locator('input[type=checkbox]');
  let p = await b.popup(course);
  await ready(p); await p.locator('.item.big').first().waitFor();
  await until(async () => !(await rowOf(p, 'הרצאה 1 - מבוא').isChecked()), 'big file cleared');
  await rowOf(p, 'הרצאה 1 - מבוא').check(); await rowOf(p, 'רשימת קריאה').uncheck();
  await p.close();
  p = await b.popup(course);
  await ready(p); await p.locator('.item.big').first().waitFor(); await sleep(500);
  assert.equal(await rowOf(p, 'הרצאה 1 - מבוא').isChecked(), true);
  assert.equal(await rowOf(p, 'רשימת קריאה').isChecked(), false);
}));

test('right-click on an activity, and a link that ends at a sign-in page', () => withBrowser(async (b) => {
  const click = (linkUrl) => b.evalSw((url) => chrome.contextMenus.onClicked.dispatch({ menuItemId: 'mh-now', linkUrl: url }, {}), linkUrl);
  await click(`${M}/mod/resource/view.php?id=21`);
  assert.equal((await b.job('course')).state, 'done');
  await b.file(/^1\.pdf$/);
  await b.evalSw(() => chrome.storage.local.remove('mhJob_course'));
  await click(`${M}/course/view.php?id=106`);
  assert.equal((await b.job('course')).state, 'done');
  const z = readZip((await b.file(/קורס קטן\.zip$/)).path);
  assert.match(text(z, 'recordings.txt'), /rec\/share\/lesson/); assert.doesNotMatch(text(z, 'recordings.txt'), /signin/);
}));

test('finished jobs leave the popup, and never push the list out', () => withBrowser(async (b) => {
  const course = await b.open(`${M}/course/view.php?id=101`);
  const job = (id, extra) => ({ id, state: 'done', title: 'קורס', done: 3, total: 3, files: 3, bytes: 1, finishedAt: Date.now(), ...extra });
  await b.evalSw((s) => chrome.storage.local.set(s), { mhJob_course: job('a'), mhJob_transcripts: job('b', { failed: 3, reasons: { changed: 1, other: 2 } }), mhJob_videos: job('c'), rightClickQueue: [{ url: 'https://moodlearn.ariel.ac.il/x', addedAt: 1 }] });
  let p = await b.popup(course);
  await ready(p); await sleep(300);
  assert.equal(await p.locator('.job.done').count(), 3);
  assert.match(await p.locator('.job details').innerText(), /3 לא ירדו/);
  await p.locator('.job summary').click();
  assert.doesNotMatch(await p.locator('.job details').innerText(), /changed|other/);
  const box = (s) => p.locator(s).evaluate((e) => { const r = e.getBoundingClientRect(); return [r.top, r.bottom, r.height]; });
  assert.ok((await box('.list'))[2] >= 150); assert.ok((await box('footer'))[1] <= 600);
  await p.close();
  p = await b.popup(course);
  await ready(p); await sleep(300);
  assert.equal(await p.locator('.job.done').count(), 1, 'only the one with failures is still shown');
}));

test('course: nothing is lost without a word', () => withBrowser(async (b) => {
  const course = await b.open(`${M}/course/view.php?id=107`);
  const p = await b.popup(course);
  await ready(p); assert.match(await p.locator(MAIN).innerText(), /הורדת 10 פריטים/); // links of week 1 are on, although "general" is empty
  await p.locator(MAIN).click();
  const job = await b.job('course');
  assert.equal(job.state, 'done', job.message); assert.equal(job.failed, 1);
  const z = readZip((await b.file(/קורס מוזר\.zip$/)).path), names = Object.keys(z), all = names.join('\n');
  assert.match(all, /02 - שבוע 1\/מצגת פתיחה\.pdf|02 - שבוע 1\/slides-week1\.pdf/);
  assert.match(text(z, names.find((n) => /עמוד הקורס\.html$/.test(n))), /<h2>שבוע 1<\/h2>[\s\S]*המצגת/); // what is written between the activities
  assert.match(all, /תרגיל קצר\/הנחיות\.html/);
  assert.doesNotMatch(all, /accessibility|file\.html/);
  assert.match(text(z, 'info.txt'), /old-site\.pdf: .*כניסה/); assert.match(text(z, 'info.txt'), /old-course\.pdf: אין קובץ/);
  for (const u of ['https://course.example/', 'https://old.ariel.ac.il/area', '/mod/quiz/view.php?id=34', 'https://lab.ariel.ac.il/home']) assert.ok(text(z, 'links.txt').includes(u), u);
  assert.ok(!names.includes('recordings.txt'), 'the video a quiz mentions is not where the link leads');
  const page = text(z, names.find((n) => /דף עם איורים\.html$/.test(n)));
  const img = (n) => Buffer.from(page.match(new RegExp(`alt="${n}" src="data:image/png;base64,([^"]+)`))[1], 'base64').toString('latin1');
  assert.match(img('b'), /b\.png$/); assert.match(img('c'), /c\.png$/);
  assert.doesNotMatch(Object.values(z).map((x) => x.toString('utf8')).join(''), /ישראל ישראלי/);

  // "Only new" notices a file added to a folder that was already downloaded.
  const again = () => b.evalSw((u) => MH.startCourseJob({ kind: 'courses', courses: [{ courseId: '107', courseName: 'קורס מוזר', courseUrl: u, onlyNew: true }] }), course.url());
  b.state.grown = true;
  await p.close();
  const p2 = await b.popup(course); await ready(p2);
  await until(async () => (await p2.locator('.tag.updated').count()) === 1, 'the folder is marked as updated'); await p2.close();
  await again(); await until(async () => (await b.store('downloadHistory')).downloadHistory.length === 2, 'second download');
  const z2 = Object.keys(readZip((await b.file(/\(1\)\.zip$/)).path)).join('\n');
  assert.match(z2, /week2\.pdf/); assert.doesNotMatch(z2, /slides-week1|מצגת פתיחה|תרגיל קצר/);
}));

test('course: a section that cannot be read is reported', () => withBrowser(async (b) => {
  b.state.brokenSection = 2;
  const p = await b.popup(await b.open(`${M}/course/view.php?id=104`));
  await ready(p);
  assert.match(await p.locator('.warn').innerText(), /יחידה 2/);
  await p.locator(MAIN).click();
  const job = await b.job('course'); assert.equal(job.failed, 1);
  assert.match(text(readZip((await b.file(/\.zip$/)).path), 'info.txt'), /יחידה 2: .*HTTP 500/);
}));

test('course: not saved means not downloaded', () => withBrowser(async (b) => {
  const run = async () => { await b.evalSw((u) => MH.startCourseJob({ kind: 'courses', courses: [{ courseId: '106', courseName: 'קורס קטן', courseUrl: u }] }), `${M}/course/view.php?id=106`); await sleep(300); return b.job('course'); };
  const books = async () => { const s = await b.store(['downloadHistory', 'seen_106']); return [s.downloadHistory?.length || 0, !!s.seen_106]; };
  // A headless browser closes the "Save as" window by itself.
  await b.evalSw(() => chrome.storage.local.set({ settings: { saveAs: true } }));
  assert.equal((await run()).state, 'cancelled'); assert.deepEqual(await books(), [0, false]);
  writeFileSync(join(b.downloads, 'taken'), 'a file where the folder should be');
  await b.evalSw(() => chrome.storage.local.set({ settings: { saveAs: false, downloadSubfolder: 'taken' } }));
  const j = await run(); assert.deepEqual([j.state, j.message], ['error', 'save']); assert.deepEqual(await books(), [0, false]);
  await b.evalSw(() => chrome.storage.local.set({ settings: {} }));
  const p = await b.popup(await b.open(`${M}/course/view.php?id=106`));
  await p.getByRole('button', { name: 'המשך' }).click();
  await until(async () => (await books())[0] === 1, 'saved on the next attempt'); await b.file(/קורס קטן\.zip$/);
}));

test('several courses: "continue" does not repeat the finished ones', () => withBrowser(async (b) => {
  await b.evalSw(() => updateSetting('resumeAfterLogin', false)); // or it would not wait for the button, see site.test.mjs
  b.state.trap = (u) => { if (u.pathname === '/course/view.php' && u.searchParams.get('id') === '101') b.state.loggedIn = false; };
  await b.evalSw((M) => MH.startCourseJob({ kind: 'courses', courses: [104, 101].map((id) => ({ courseId: String(id), courseName: String(id), courseUrl: `${M}/course/view.php?id=${id}` })) }), M);
  const j = await b.job('course'); assert.deepEqual([j.state, j.message], ['error', 'auth']);
  b.state.trap = null; b.state.loggedIn = true;
  const p = await b.popup(await b.open(`${M}/my/courses.php`));
  await p.getByRole('button', { name: 'המשך' }).click();
  await until(async () => (await b.store('mhJob_course')).mhJob_course.state === 'done', 'done');
  assert.deepEqual(readdirSync(b.downloads).filter((f) => /\.zip$/.test(f)).sort(), ['מבוא למדעי הקוגניציה.zip', 'סטטיסטיקה ב.zip']);
}));

test('right-click queue, options and first run', () => withBrowser(async (b) => {
  const home = await b.open(`${M}/user/profile.php`);
  const p = await b.popup(home, { accept: false });
  await p.locator(MAIN).click();
  await p.locator('.links a').first().waitFor();
  await b.evalSw((M) => chrome.storage.local.set({ rightClickQueue: [{ url: `${M}/mod/resource/view.php?id=21`, linkText: '', addedAt: 1 }, { url: `${M}/mod/url/view.php?id=43`, linkText: 'הקלטה', addedAt: 2 }] }), M);
  await p.locator('#queue').getByRole('button', { name: 'הורדה' }).click();
  assert.equal((await b.job('course')).state, 'done');
  const z = readZip((await b.file(/queue.*\.zip$/)).path);
  assert.deepEqual(Object.keys(z).sort(), ['1.pdf', 'links.txt']);
  await until(async () => !(await b.store('rightClickQueue')).rightClickQueue.length, 'queue emptied');

  const o = await b.context.newPage();
  const errors = []; o.on('pageerror', (e) => errors.push(e.message));
  await o.goto(`chrome-extension://${b.id}/options.html`);
  await o.locator('#s-smartNames').uncheck();
  await o.getByRole('radio', { name: 'כהה' }).check();
  await o.locator('#s-downloadSubfolder').fill('Moodle');
  await until(async () => (await b.store('settings')).settings?.downloadSubfolder === 'Moodle', 'text saved');
  const s = (await b.store('settings')).settings;
  assert.equal(s.smartNames, false); assert.equal(s.theme, 'dark');
  await o.getByRole('radio', { name: 'English' }).check();
  await until(async () => (await o.locator('h2').first().innerText()) === 'Look and language', 'English');
  assert.equal(await o.evaluate(() => document.documentElement.dir), 'ltr');
  assert.match(await o.locator('#history').innerText(), /moodle-hoarder-queue/);
  assert.deepEqual(errors, []);
}));
});
