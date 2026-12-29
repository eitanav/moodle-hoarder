import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { withBrowser, readZip, sleep, until } from './harness.mjs';
import { LESSONS } from './mock.mjs';

const LIST = 'https://applications.zoom.us/lti/rich?launch=1';
const button = (p, name) => p.getByRole('button', { name, exact: true });
const scanned = (p) => p.locator('#zoomCount').waitFor({ timeout: 40000 });
// Picks recordings by their place in the full list (1 = first).
async function pick(p, numbers) {
  await button(p, 'כלום').click();
  for (const n of numbers) await p.locator('.list .item').nth(n - 1).click();
}
const lessonsIn = (z) => Object.entries(z).filter(([k]) => /\.txt$/.test(k)).map(([, v]) => +(v.toString('utf8').match(/זה שיעור (\d+)\./)?.[1] || 0)).filter(Boolean).sort((a, b) => a - b);

describe('Zoom: links', { concurrency: 4 }, () => {
test('one open recording, and only links', () => withBrowser(async (b) => {
  const rec = await b.open('https://ariel-ac-il.zoom.us/rec/share/lesson-7');
  let p = await b.popup(rec);
  await button(p, 'תמלולים').click();
  assert.equal((await b.job('transcripts', ['done', 'error'])).failed, 0);
  assert.deepEqual(lessonsIn(readZip((await b.file(/\.zip$/)).path)), [7]);
  await p.close();
  p = await b.popup(await b.open(LIST));
  await scanned(p);
  await pick(p, [8, 23]);
  await button(p, 'קישורים').click();
  await until(async () => (await b.store('mhJob_transcripts')).mhJob_transcripts?.kind === 'links', 'links job');
  assert.equal((await b.job('transcripts', ['done', 'error'])).state, 'done');
  const txt = (await b.file(/קישורים.*\.txt$/)).data.toString('utf8');
  assert.match(txt, /lesson-8\b[\s\S]*lesson-23\b/);
}));

test('links: a slow answer to Play does not go to the next recording; players and parts', () => withBrowser(async (b) => {
  Object.assign(b.state, { playDelay: { 1: 9000 }, ownPlayer: true, parts: 3 });
  const p = await b.popup(await b.open(LIST));
  await scanned(p); await pick(p, [1, 2, 3, 6]); await button(p, 'קישורים').click();
  await until(async () => (await b.store('mhJob_transcripts')).mhJob_transcripts?.done >= 1, 'first link');
  await button(p, 'סריקה מחדש').click(); // the tab is in use, and scanning it now would give half a list
  await p.getByText('הלשונית הזו באמצע עבודה').waitFor();
  const j = await b.job('transcripts'); assert.deepEqual([j.state, j.failed, j.total], ['done', 0, 5]);
  const txt = (await b.file(/קישורים.*\.txt$/)).data.toString('utf8');
  const rows = [...txt.matchAll(/^\d+\. .*\r\n(.*?)  ·.*\r\n.*lesson-(\d+)/gm)].map((m) => [m[1], +m[2]]);
  assert.deepEqual(rows, [[LESSONS[0].date, 1], [LESSONS[1].date, 2], [LESSONS[2].date, 3], [LESSONS[2].date, 103], [LESSONS[5].date, 6]]);
}));

test('links: a slow list is visited once per recording, and "Back" never leaves the Moodle page', () => withBrowser(async (b) => {
  const page = await b.open('https://moodlearn.ariel.ac.il/course/view.php?id=101');
  await page.goto('https://moodlearn.ariel.ac.il/mod/lti/view.php?id=900');
  let p = await b.popup(page); await scanned(p); await p.close();
  b.state.listDelay = 1700; // for the page after the reload, whose frame is new
  await page.reload();
  const frame = page.frameLocator('iframe');
  await frame.getByRole('tab', { name: 'Upcoming Meetings' }).click(); await sleep(2000);
  p = await b.popup(page); await scanned(p); await pick(p, [2, 7]); await button(p, 'קישורים').click();
  const j = await b.job('transcripts'); assert.deepEqual([j.state, j.failed], ['done', 0]);
  assert.match(page.url(), /mod\/lti\/view\.php\?id=900/);
  assert.equal(b.state.hits.filter((h) => /recording\/play/.test(h)).length, 2);
}));

test('scan: a list that stops loading is not passed off as complete', () => withBrowser(async (b) => {
  b.state.deadPage = 3;
  const page = await b.open(LIST);
  let p = await b.popup(page); await scanned(p);
  assert.match(await p.locator('#zoomCount').innerText(), /20 מתוך 20/);
  assert.match(await p.locator('.warn').innerText(), /לסרוק מחדש/);
  assert.equal(await b.evalSw(async () => Object.keys(await chrome.storage.session.get()).filter((k) => k.startsWith('mhZoomScan')).length), 0);
}));
});
