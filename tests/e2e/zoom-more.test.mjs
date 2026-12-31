import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { withBrowser, readZip, sleep, until } from './harness.mjs';

const LIST = 'https://applications.zoom.us/lti/rich?launch=1';
const button = (p, name) => p.getByRole('button', { name, exact: true });
const scanned = (p) => p.locator('#zoomCount').waitFor({ timeout: 40000 });
// Picks recordings by their place in the full list (1 = first).
async function pick(p, numbers) {
  await button(p, 'כלום').click();
  for (const n of numbers) await p.locator('.list .item').nth(n - 1).click();
}
const lessonsIn = (z) => Object.entries(z).filter(([k]) => /\.txt$/.test(k)).map(([, v]) => +(v.toString('utf8').match(/זה שיעור (\d+)\./)?.[1] || 0)).filter(Boolean).sort((a, b) => a - b);

describe('Zoom: more', { concurrency: 4 }, () => {
test('inside Moodle: each course has its own list', () => withBrowser(async (b) => {
  const M = 'https://moodlearn.ariel.ac.il/mod/lti/view.php?id=';
  const page = await b.open(`${M}900`);
  let p = await b.popup(page);
  await scanned(p);
  assert.match(await p.locator('#view h2').innerText(), /מבוא למדעי הקוגניציה/);
  await p.close();
  assert.equal(page.url(), `${M}900`, 'a "recordings" link of Moodle was not clicked');
  await page.goto(`${M}901`);
  p = await b.popup(page);
  await scanned(p);
  assert.match(await p.locator('#view h2').innerText(), /סטטיסטיקה ב/);
}));

test('exam page switched off: nothing new is kept, nothing old is deleted', () => withBrowser(async (b) => {
  const rows = () => b.evalSw(() => MH.idb.all('transcripts'));
  const run = async (picks) => {
    const p = await b.popup(await b.open(LIST)); await scanned(p); await pick(p, picks); await button(p, 'תמלולים').click(); await p.close();
    const j = await b.job('transcripts'); await b.evalSw(() => chrome.storage.local.remove('mhJob_transcripts'));
    return j;
  };
  await run([1]);
  await b.evalSw(async () => { const [r] = await MH.idb.all('transcripts'); await MH.idb.put('transcripts', { ...r, stars: { 10: { start: 1, end: 5, text: 'x' } } }); await chrome.storage.local.set({ settings: { examHighlights: false } }); });
  assert.equal((await run([1, 3])).failed, 0);
  const left = await rows();
  assert.equal(left.length, 1); assert.equal(Object.keys(left[0].stars).length, 1);
}));

test('transcripts: continuing after temporary copies were cleaned up', () => withBrowser(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ settings: { examHighlights: false } }));
  const p = await b.popup(await b.open(LIST)); await scanned(p); await pick(p, [1, 2, 3]); await button(p, 'תמלולים').click(); await p.close();
  const half = await until(async () => { const s = (await b.store('mhZoomPending_transcripts')).mhZoomPending_transcripts; return s?.recs.some((r) => r.status === 'done') && s; }, 'one done');
  await b.job('transcripts'); await b.file(/\.zip$/);
  await until(async () => !(await b.store('mhZoomPending_transcripts')).mhZoomPending_transcripts, 'the job is closed'); await sleep(300);
  await b.evalSw(async (s) => { await chrome.storage.local.set({ mhZoomPending_transcripts: s }); await MH.setJob('transcripts', { state: 'interrupted' }); }, half);
  const q = await b.popup(await b.open('https://moodlearn.ariel.ac.il/my/courses.php'));
  await q.getByRole('button', { name: 'המשך' }).click();
  await until(async () => (await b.store('mhJob_transcripts')).mhJob_transcripts.state === 'done', 'done again');
  assert.deepEqual(lessonsIn(readZip((await b.file(/\(1\)\.zip$/)).path)), [1, 2, 3]);
}));

test('"Continue" while the job is still busy does not lose it', () => withBrowser(async (b) => {
  b.state.playDelay = { 1: 6000 }; // while waiting for this, the job writes nothing
  const p = await b.popup(await b.open(LIST)); await scanned(p); await pick(p, [1, 2]); await button(p, 'קישורים').click();
  await until(() => b.state.hits.some((h) => /recording\/play\?n=1/.test(h)), 'waiting for Play');
  await b.evalSw(() => MH.setJob('transcripts', { state: 'interrupted' }));
  await p.getByRole('button', { name: 'המשך' }).click(); await sleep(150);
  const s = await b.store(['mhZoomPending_transcripts', 'mhJob_transcripts']);
  assert.ok(s.mhZoomPending_transcripts); assert.ok(s.mhJob_transcripts);
  assert.equal((await b.job('transcripts', ['done'])).state, 'done');
}));

test('transcripts: every part of a recording, also the second time', () => withBrowser(async (b) => {
  b.state.parts = 3;
  const p = await b.popup(await b.open(LIST)); await scanned(p); await pick(p, [3]);
  const texts = async (re) => Object.keys(readZip((await b.file(re)).path)).filter((k) => /_2026-03-08.*\.txt$/.test(k)).length;
  await button(p, 'תמלולים').click(); assert.equal((await b.job('transcripts')).total, 2);
  assert.equal(await texts(/תמלולים[^(]*\.zip$/), 2);
  await until(async () => !(await b.store('mhZoomPending_transcripts')).mhZoomPending_transcripts, 'closed'); await sleep(300);
  const plays = () => b.state.hits.filter((h) => /recording\/play/.test(h)).length, before = plays();
  await button(p, 'תמלולים').click(); assert.equal(await texts(/\(1\)\.zip$/), 2);
  assert.equal(plays(), before); // both were kept
  // One part is gone, so both are read again; what the user marked stays.
  await until(async () => !(await b.store('mhZoomPending_transcripts')).mhZoomPending_transcripts, 'closed again'); await sleep(300);
  const marked = await b.evalSw(async () => {
    const [one, two] = (await MH.idb.all('transcripts')).sort((x, y) => x.id.length - y.id.length);
    await MH.idb.put('transcripts', { ...one, stars: { 10: { start: 1, end: 5, text: 'x' } }, hidden: { y: { start: 2 } } }); await MH.idb.del('transcripts', two.id);
    await chrome.storage.local.set({ settings: { exportMarkdown: true, examHighlights: false } });
    return one.id;
  });
  await button(p, 'תמלולים').click();
  const md = Object.entries(readZip((await b.file(/\(2\)\.zip$/)).path)).filter(([k]) => /\.md$/.test(k));
  assert.equal(md.length, 2); assert.match(md[0][1].toString('utf8'), /^# .+\n\n[^\n]*2026/);
  assert.ok(plays() > before);
  const row = await b.evalSw((id) => MH.idb.get('transcripts', id), marked);
  assert.deepEqual([Object.keys(row.stars), Object.keys(row.hidden), row.temp], [['10'], ['y'], undefined]);
}));

test('videos: the second part of a recording is not taken for the next one', () => withBrowser(async (b) => {
  await b.evalSw(() => updateSetting('videoConcurrency', 2));
  b.state.parts = 3; b.state.zoom[4] = 'slow';
  const p = await b.popup(await b.open(LIST)); await scanned(p);
  await pick(p, [4]); await button(p, 'קישורים').click(); await b.job('transcripts', ['done']); // its address is known now, so it comes first
  await pick(p, [3, 4]); await button(p, 'סרטונים').click();
  await until(() => b.state.hits.some((h) => /ssrweb.*lesson-103/.test(h)), 'the second part is fetched by itself');
  await p.evaluate(() => MH.send({ type: 'mh-zoom-cancel', key: 'videos' }));
  await b.job('videos', ['cancelled']);
}));

test('"Continue" while the other job reads the list: told to wait, and nothing is lost', () => withBrowser(async (b) => {
  b.state.listDelay = 500;
  const p = await b.popup(await b.open(LIST)); await scanned(p);
  await button(p, 'תמלולים').click();
  await until(async () => (await b.store('mhJob_transcripts')).mhJob_transcripts?.done >= 1, 'one transcript');
  await p.evaluate(() => MH.send({ type: 'mh-zoom-pause', key: 'transcripts' })); await b.job('transcripts', ['paused']);
  await button(p, 'סרטונים').click();
  await until(async () => (await b.store('mhJob_videos')).mhJob_videos?.resolving, 'videos read the list');
  assert.deepEqual(await p.evaluate(() => MH.send({ type: 'mh-zoom-resume', key: 'transcripts' })), { ok: false, error: 'resolver-busy' });
  const s = await b.store(['mhJob_transcripts', 'mhZoomPending_transcripts']);
  assert.deepEqual([s.mhJob_transcripts.state, !!s.mhZoomPending_transcripts], ['paused', true]);
}));

test('transcripts: a renamed field, a page that never finishes loading, a link to another day, tabs left open', () => withBrowser(async (b) => {
  Object.assign(b.state.zoom, { 1: 'renamed', 2: 'wrong-day', 4: 'stalled', 5: 'odd-day' });
  const stray = await b.context.newPage(); await stray.goto('https://ariel-ac-il.zoom.us/rec/share/lesson-9');
  await b.evalSw(async () => { const [t] = await chrome.tabs.query({ url: 'https://ariel-ac-il.zoom.us/*' }); await chrome.storage.session.set({ mhPlayerTabs: [t.id] }); await MH.resumeZoomJobs(); });
  await until(() => stray.isClosed(), 'the tab of a stopped worker is closed');
  const p = await b.popup(await b.open(LIST)); await scanned(p); await pick(p, [1, 2, 3, 4, 5]); await button(p, 'תמלולים').click();
  const j = await b.job('transcripts'); assert.deepEqual([j.state, j.reasons], ['done', { mismatch: 1 }]);
  assert.deepEqual(lessonsIn(readZip((await b.file(/\.zip$/)).path)), [1, 3, 4, 5]);
}));
});
