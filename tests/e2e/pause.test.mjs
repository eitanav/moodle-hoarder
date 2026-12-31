import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { withBrowser, readZip, killWorker, until, sleep } from './harness.mjs';

const M = 'https://moodlearn.ariel.ac.il', LIST = 'https://applications.zoom.us/lti/rich?launch=1';
const strip = (p, key) => p.locator(`.job[data-key="${key}"]`);
const press = (p, key, name) => strip(p, key).getByRole('button', { name, exact: true }).click();

test('course: pause, a stopped worker, and going on without fetching again', () => withBrowser(async (b) => {
  b.state.slowFile = 60000;
  const p = await b.popup(await b.open(`${M}/course/view.php?id=101`));
  await p.locator('#actions .btn.primary:not([disabled])').click();
  await until(async () => (await b.store('mhJob_course')).mhJob_course?.done >= 10, 'most items done');
  await press(p, 'course', 'השהיה');
  assert.equal((await b.job('course', ['paused', 'cancelled', 'error'])).state, 'paused');
  assert.ok((await b.store('mhCoursePending')).mhCoursePending, 'the job is kept');
  await killWorker(b);
  b.state.slowFile = 0;
  const books = () => b.state.hits.filter((h) => /GET .*mod\/book/.test(h)).length, before = books();
  await press(p, 'course', 'המשך');
  const done = await b.job('course', ['done', 'error']);
  assert.equal(done.state, 'done'); assert.equal(done.failed, 2); // the same two as in a download without a pause
  assert.equal(books(), before, 'nothing fetched twice');
}));

// With the exam page off, texts are kept only until the ZIP is written, and a
// pause must not lose them.
test('transcripts: pause and go on, with nothing kept', () => withBrowser(async (b) => {
  await b.evalSw(() => updateSetting('examHighlights', false));
  const p = await b.popup(await b.open(LIST));
  await p.locator('#zoomCount').waitFor({ timeout: 40000 });
  await p.getByRole('button', { name: 'כלום', exact: true }).click();
  for (const n of [1, 2, 11, 12]) await p.locator('.list .item').nth(n - 1).click();
  await p.getByRole('button', { name: 'תמלולים', exact: true }).click();
  await until(async () => (await b.store('mhJob_transcripts')).mhJob_transcripts?.done >= 1, 'one transcript');
  await press(p, 'transcripts', 'השהיה');
  assert.equal((await b.job('transcripts', ['paused', 'cancelled', 'error', 'done'])).state, 'paused');
  await press(p, 'transcripts', 'המשך');
  const j = await b.job('transcripts', ['done', 'error', 'cancelled']);
  assert.equal(j.state, 'done'); assert.equal(j.failed, 0);
  const zip = readZip((await b.file(/\.zip$/)).path);
  assert.equal(Object.keys(zip).filter((f) => /\.txt$/.test(f)).length >= 4, true, Object.keys(zip).join());
}));

test('videos: pause and go on', () => withBrowser(async (b) => {
  b.state.zoom.all = 'slow';
  const p = await b.popup(await b.open(LIST));
  await p.locator('#zoomCount').waitFor({ timeout: 40000 });
  await p.getByRole('button', { name: 'כלום', exact: true }).click();
  await p.locator('.list .item').first().click();
  await p.getByRole('button', { name: 'סרטונים', exact: true }).click();
  await until(async () => (await b.store('mhJob_videos')).mhJob_videos?.received > 0, 'bytes arriving');
  await press(p, 'videos', 'השהיה');
  assert.equal((await b.job('videos', ['paused', 'cancelled', 'error'])).state, 'paused');
  b.state.zoom.all = '';
  await press(p, 'videos', 'המשך');
  assert.equal((await b.job('videos', ['done', 'error', 'cancelled'])).state, 'done');
  await b.file(/\.mp4$/);
}));

const course = (id) => ({ courseUrl: `${M}/course/view.php?id=${id}`, courseId: String(id), courseName: 'x' });
const ask = (p, msg) => p.evaluate((m) => MH.send(m), msg);

test('course: the page that does the work disappears, and the job does not run for ever', () => withBrowser(async (b) => {
  b.state.slowFile = 60000;
  const p = await b.popup(await b.open(`${M}/course/view.php?id=101`));
  await p.locator('#actions .btn.primary:not([disabled])').click();
  await until(async () => (await b.store('mhJob_course')).mhJob_course?.done >= 10, 'most items done');
  await b.evalSw(async () => { await MH.checkCourseJob(); await chrome.offscreen.closeDocument(); });
  assert.equal((await b.store('mhJob_course')).mhJob_course.state, 'running');
  await ask(p, { type: 'mh-news-seen' }); await b.evalSw(() => MH.ensureOffscreen()); // another job may have opened a new one
  await b.evalSw(() => MH.checkCourseJob());
  assert.equal((await b.job('course')).state, 'interrupted');
  b.state.slowFile = 0;
  await press(p, 'course', 'המשך');
  assert.equal((await b.job('course', ['done', 'error'])).state, 'done');
}));

test('course: cancel right after the start, two starts at once, and a last word that comes late', () => withBrowser(async (b) => {
  const p = await b.popup(await b.open(`${M}/course/view.php?id=101`));
  await b.evalSw(() => { const real = MH.hold; self.held = 0; MH.hold = (name) => { const free = real(name); if (name === 'course') held++; return () => { if (name === 'course') held--; free(); }; }; });
  for (const wait of [0, 10, 25]) {
    await b.evalSw(() => chrome.offscreen.closeDocument().catch(() => {}));
    await p.evaluate(async ([c, ms]) => { const started = MH.send({ type: 'mh-course-start', courses: [c] }); await new Promise((r) => setTimeout(r, ms)); await Promise.all([started, MH.send({ type: 'mh-course-cancel' })]); }, [course(101), wait]);
    assert.equal((await b.job('course')).state, 'cancelled');
  }
  await sleep(1500);
  assert.deepEqual(readdirSync(b.downloads), [], 'cancelled means that no file comes');
  const { id } = (await b.store('mhJob_course')).mhJob_course;
  await ask(p, { type: 'off-course-status', id, patch: { done: 1 } });
  assert.equal(await b.evalSw(() => held), 0, 'the worker may sleep');

  const answers = await p.evaluate((c) => Promise.all(c.map((x) => MH.send({ type: 'mh-course-start', courses: [x] }))), [course(104), course(106)]);
  assert.deepEqual(answers, [{ ok: true }, { ok: false, error: 'busy' }]);
  const done = await b.job('course');
  assert.deepEqual([done.state, done.title], ['done', 'סטטיסטיקה ב']);
}));
