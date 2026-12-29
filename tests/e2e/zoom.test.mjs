import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { withBrowser, readZip, until, killWorker } from './harness.mjs';
import { LESSONS, VIDEO } from './mock.mjs';

const LIST = 'https://applications.zoom.us/lti/rich?launch=1';
const button = (p, name) => p.getByRole('button', { name, exact: true });
const scanned = (p) => p.locator('#zoomCount').waitFor({ timeout: 40000 });
// Picks recordings by their place in the full list (1 = first).
async function pick(p, numbers) {
  await button(p, 'כלום').click();
  for (const n of numbers) await p.locator('.list .item').nth(n - 1).click();
}
const lessonsIn = (z) => Object.entries(z).filter(([k]) => /\.txt$/.test(k)).map(([, v]) => +(v.toString('utf8').match(/זה שיעור (\d+)\./)?.[1] || 0)).filter(Boolean).sort((a, b) => a - b);

describe('Zoom', { concurrency: 4 }, () => {
test('scan reads all pages, starting from "Upcoming Meetings"', () => withBrowser(async (b) => {
  const p = await b.popup(await b.open(LIST));
  await scanned(p);
  assert.match(await p.locator('#zoomCount').innerText(), /23 מתוך 23/);
  assert.equal(await p.locator('.list .item').count(), LESSONS.length);
  assert.equal(b.state.zoomLoads, 1, 'the list page is never loaded twice');
}));

test('transcripts: the picked recordings, whichever way Zoom serves them', () => withBrowser(async (b) => {
  // 2 the normal way; 5 (second take of 4) and 21 with every address and field
  // renamed; 14 only after pressing the transcript button; 9 has none.
  Object.assign(b.state.zoom, { 5: 'moved', 21: 'moved', 14: 'button', 9: 'none', 17: 'passcode' });
  const list = await b.open('https://moodlearn.ariel.ac.il/mod/lti/view.php?id=900'); // inside Moodle, in a frame
  const p = await b.popup(list);
  await scanned(p);
  await pick(p, [2, 5, 9, 14, 17, 21]);
  await button(p, 'תמלולים').click();
  await p.locator('.job.running').waitFor();
  await list.frameLocator('iframe').locator('#mh-zoom-cover').waitFor({ state: 'attached' });
  await p.close();
  const job = await b.job('transcripts', ['done', 'error'], 80000);
  assert.equal(job.state, 'done'); assert.equal(job.total, 6);
  assert.deepEqual(job.reasons, { 'no-transcript': 1, passcode: 1 });
  const z = readZip((await b.file(/\.zip$/)).path);
  assert.deepEqual(lessonsIn(z), [2, 5, 14, 21]);
  assert.match(z[Object.keys(z).find((k) => /^חשוב למבחן\.html$/.test(k))].toString('utf8'), /באדלי יופיע במבחן/);
  assert.equal(b.state.zoomLoads, 1);
  await until(async () => b.context.pages().every((x) => !/\/rec\//.test(x.url())), 'player tabs closed');
  assert.equal(await list.frameLocator('iframe').locator('#mh-zoom-cover').count(), 0);

  // They are now on the exam page.
  const h = await b.context.newPage();
  const errors = []; h.on('pageerror', (e) => errors.push(e.message));
  await h.goto(`chrome-extension://${b.id}/highlights.html`);
  await h.locator('.hit').first().waitFor();
  assert.equal(await h.locator('.rec').count(), 4);
  assert.match(await h.locator('.hit a.time').first().getAttribute('href'), /zoom\.us\/rec\/share\/.*startTime=\d{13}/);
  await h.fill('#q', 'זיכרון עבודה');
  assert.equal(await h.locator('.hit').count(), 4);
  await h.fill('#q', '');
  await h.locator('.hit .btn').first().click();
  await h.getByRole('button', { name: 'הכוכבים שלי' }).click();
  assert.equal(await h.locator('.hit').count(), 1);
  assert.deepEqual(errors, []);
}));

test('videos: right file under each name, despite a dropped connection', () => withBrowser(async (b) => {
  const p = await b.popup(await b.open(LIST));
  await scanned(p);
  await pick(p, [3, 12]);
  await button(p, 'סרטונים').click();
  const job = await b.job('videos', ['done', 'error'], 60000);
  assert.deepEqual([job.state, job.failed], ['done', 0], JSON.stringify(job));
  const rows = (await b.store('downloadHistory')).downloadHistory;
  assert.equal(rows[0].type, 'zoom-videos');
  for (const n of [3, 12]) {
    const f = await b.file(n === 3 ? /2026-03-08_10-05.*mp4$/ : /2026-04-05_14-05.*mp4$/);
    assert.ok(f.data.equals(VIDEO(n)), `lesson ${n}`);
  }
  // Nothing is left in the extension's own storage.
  const page = await b.context.newPage(); await page.goto(`chrome-extension://${b.id}/options.html`);
  await until(() => page.evaluate(async () => { const d = await navigator.storage.getDirectory(); for await (const k of d.keys()) return !k; return true; }), 'private files removed');
}));

test('videos: cancel in the middle', () => withBrowser(async (b) => {
  b.state.zoom.all = 'slow';
  const p = await b.popup(await b.open(LIST));
  await scanned(p);
  await pick(p, [1]);
  await button(p, 'סרטונים').click();
  await until(async () => (await b.store('mhJob_videos')).mhJob_videos?.received > 0, 'bytes arriving');
  await p.locator('.job').getByRole('button', { name: 'ביטול' }).click();
  assert.equal((await b.job('videos')).state, 'cancelled');
}));

test('transcripts: Chrome stops the service worker half way', () => withBrowser(async (b) => {
  const p = await b.popup(await b.open(LIST));
  await scanned(p);
  await pick(p, [1, 2, 11, 12]);
  await button(p, 'תמלולים').click();
  await until(async () => (await b.store('mhJob_transcripts')).mhJob_transcripts?.done >= 1, 'first one done');
  await killWorker(b);
  await p.evaluate(() => chrome.runtime.sendMessage({ type: 'nothing' }).catch(() => {})); // any event wakes it
  const job = await b.job('transcripts', ['done', 'error'], 60000);
  assert.deepEqual([job.state, job.failed, job.total], ['done', 0, 4], JSON.stringify(job));
  assert.deepEqual(lessonsIn(readZip((await b.file(/\.zip$/)).path)), [1, 2, 11, 12]);
}));

test('transcripts: a slow list page is not mistaken for the last one', () => withBrowser(async (b) => {
  b.state.listDelay = 1800;
  const p = await b.popup(await b.open(LIST));
  await scanned(p);
  assert.equal(await p.locator('.list .item').count(), 23);
}));
});
