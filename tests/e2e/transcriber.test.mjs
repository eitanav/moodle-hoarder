// The extension with the real transcription tool (transcriber/run_web.py).
// Only the speech model is a fake: it "hears" the tones that speech.py writes
// and answers מילה0, מילה1 ... (transcriber/tests/fake).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBrowser, until, killWorker } from './harness.mjs';

const TOOL = fileURLToPath(new URL('../../transcriber/', import.meta.url));
const LIST = 'https://applications.zoom.us/lti/rich?launch=1';
const GRANT = { grant: ['http://127.0.0.1/*'] };
const button = (p, name) => p.getByRole('button', { name, exact: true });
const env = (more) => ({ ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...more });
let dir, recording;

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'mh-tr-'));
  recording = join(dir, 'lecture.wav');
  execFileSync('python3', ['-c', 'import sys; from speech import make_recording; make_recording(sys.argv[1], 60)', recording], { env: env({ PYTHONPATH: join(TOOL, 'tests') }) });
});
after(() => rmSync(dir, { recursive: true, force: true }));

const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
// The tool with a home folder of its own. stop() ends it the hard way.
async function makeTool(fake = {}) {
  const port = await freePort(), url = `http://127.0.0.1:${port}`, home = mkdtempSync(join(dir, 'home-'));
  let child = null, log = '';
  const tool = {
    url, home,
    async start(options = fake) {
      child = spawn('python3', [join(TOOL, 'run_web.py'), '--no-browser', '--port', String(port)], { env: env({ HOME: home, USERPROFILE: home, PYTHONPATH: join(TOOL, 'tests/fake'), MH_FAKE: JSON.stringify(options) }), detached: true });
      for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log += d; });
      await until(() => fetch(url).then((r) => r.ok, () => false), `the tool (${log})`);
    },
    async stop() { if (!child) return; const gone = new Promise((r) => child.once('exit', r)); try { process.kill(-child.pid, 'SIGKILL'); } catch {} await gone; child = null; },
    async code() { return (await (await fetch(`${url}/api/pair`, { method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' }, body: '{}' })).json()).code; },
    copies() { const at = join(home, '.moodle-hoarder-transcriber', 'uploads'); return existsSync(at) ? readdirSync(at, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name) : []; },
  };
  return tool;
}
async function withTool(fn, fake, opts) {
  const tool = await makeTool(fake);
  await tool.start();
  try { await withBrowser((b) => fn(b, tool), { ...GRANT, ...opts }); } finally { await tool.stop(); }
}
async function connect(b, tool) {
  await b.evalSw(async ([url, code]) => {
    await updateSetting('localTranscriber', true);
    await MH.transcriber.pair(await updateSetting('transcriberUrl', url), code);
  }, [tool.url, await tool.code()]);
}
// The extension without the download of Zoom videos, as in the store. Not
// dist/store: another test builds that at the same time.
function storeCopy() {
  const root = join(TOOL, '..'), copy = join(dir, 'light');
  cpSync(root, copy, { recursive: true, filter: (p) => !/\/(?:\.git|dist|transcriber|native-host|store|tests|training)(?:\/|$)/.test(p.slice(root.length - 1)) });
  for (const f of readdirSync(copy, { recursive: true }).filter((x) => /\.js$/.test(x))) {
    const before = readFileSync(join(copy, f), 'utf8');
    const after = before.replace(/^[^\n]*\/\/ video-only\n/gm, '').replace(/^[ \t]*\/\/ video:start\n[\s\S]*?\/\/ video:end\n/gm, '');
    if (after !== before) writeFileSync(join(copy, f), after);
  }
  return copy;
}
const stored = (b) => b.evalSw(() => MH.idb.all('transcripts'));
const words = (row) => [...row.text.matchAll(/מילה(\d+)/g)].map((m) => +m[1]);
const all60 = Array.from({ length: 60 }, (_, i) => i);
const page = async (b) => { const p = await b.open(`chrome-extension://${b.id}/options/transcribe.html`); p.on('pageerror', (e) => b.logs.push(`[page crash] ${e.message}`)); return p; };

describe('Transcription on this computer', { concurrency: 2 }, () => {
test('settings lead from nothing to a connected tool', async () => {
  const tool = await makeTool();
  try {
    await withBrowser(async (b) => {
      await b.evalSw((url) => updateSetting('transcriberUrl', url), tool.url);
      const o = await b.open(`chrome-extension://${b.id}/options.html`), part = o.locator('#transcriber');
      await part.getByRole('switch').click();
      await part.getByText('הכלי לא עונה').waitFor();
      await tool.start(); // noticed without a click
      const field = part.locator('#tr-code');
      await field.waitFor();
      await field.fill('000000'); await field.press('Enter');
      await part.getByRole('alert').getByText('הקוד לא נכון').waitFor();
      const [own] = await Promise.all([b.context.waitForEvent('page'), part.getByRole('link', { name: 'הצגת הקוד' }).click()]);
      const code = await until(async () => { const c = (await own.locator('#pair-code').innerText()).trim(); return /^\d{6}$/.test(c) && c; }, 'the code');
      await field.fill(code); await field.press('Enter');
      await part.getByText('התוסף מחובר לכלי').waitFor();
      await part.getByText('ivrit-turbo').waitFor();
      assert.equal(await part.locator('.ai-step.done').count(), 4);
      const all = await b.store(null), token = Object.values(all.mhTranscriberToken)[0];
      assert.match(token, /^[\w-]{40,}$/);
      assert.ok(!JSON.stringify(all.settings).includes(token), 'the key is not among the settings');
    }, GRANT);
  } finally { await tool.stop(); }
});

test('from the Zoom list: only what has no transcript there', () => withTool(async (b, tool) => {
  await connect(b, tool);
  b.state.zoom[9] = 'none'; b.state.recording = readFileSync(recording); b.state.videoCuts = 0;
  const p = await b.popup(await b.open(LIST));
  await p.locator('#zoomCount').waitFor({ timeout: 40000 });
  await button(p, 'כלום').click();
  for (const n of [2, 9]) await p.locator('.list .item').nth(n - 1).click();
  await button(p, 'תמלול במחשב שלי').click();
  await p.getByRole('alertdialog').getByText('אם המרצה חסם את ההורדה').waitFor();
  await button(p, 'המשך').click();
  await p.locator('.job[data-key="local"]').waitFor({ timeout: 60000 });
  const job = await b.job('local');
  assert.deepEqual([job.state, job.total, job.failed], ['done', 1, 0], JSON.stringify(job));
  const rows = await stored(b), [mine] = rows.filter((r) => r.source === 'local');
  assert.equal(rows.length, 2);
  assert.deepEqual(words(mine), all60);
  assert.match(mine.text, /^WEBVTT\n\n1\n00:00:0\d\.\d{3} --> /);
  assert.ok(mine.topic && mine.date && /\/rec\//.test(mine.url) && mine.startEpoch > 1e12, 'a link to the moment');
  assert.deepEqual((await b.store('mhLocalWanted')).mhLocalWanted, []);
  assert.deepEqual(tool.copies(), []);
  const left = await b.evalSw(async () => { const out = []; for await (const k of (await navigator.storage.getDirectory()).keys()) out.push(k); return out; });
  assert.deepEqual(left.filter((x) => x.startsWith('video_')), [], 'no video stays in the extension');
  const s = await b.open(`chrome-extension://${b.id}/study.html#exam`);
  await until(async () => (await s.locator('.rec').count()) === 2 || (await s.locator('.recs button').count()) >= 2, 'both lectures in the study page');
}));

test('the store version asks for the file instead of downloading the video', async () => {
  await withTool(async (b, tool) => {
    await connect(b, tool);
    b.state.zoom[9] = 'none';
    const p = await b.popup(await b.open(LIST));
    await p.locator('#zoomCount').waitFor({ timeout: 40000 });
    await button(p, 'כלום').click();
    await p.locator('.list .item').nth(8).click();
    await button(p, 'תמלול במחשב שלי').click();
    await p.getByRole('alertdialog').getByText('מקובץ שכבר ירד למחשב').waitFor();
    await button(p, 'המשך').click();
    const [own] = await Promise.all([b.context.waitForEvent('page', (x) => /transcribe\.html/.test(x.url())), p.locator('.job.done').getByRole('button', { name: 'תמלול במחשב שלי' }).click()]);
    const row = own.locator('.line');
    await row.waitFor();
    assert.equal(await own.getByRole('button', { name: 'הורדה ותמלול' }).count(), 0);
    const [c] = await Promise.all([own.waitForEvent('filechooser'), row.getByRole('button', { name: /^בחירת קובץ/ }).click()]);
    await c.setFiles(recording);
    assert.equal((await b.job('local')).failed, 0);
    const [r] = await stored(b);
    assert.deepEqual([words(r).length, r.source], [60, 'local']);
    assert.ok(r.topic && r.date);
  }, {}, { dir: storeCopy() });
});

test('files: a drop, the tool closed in the middle, cancelling, a stopped worker', () => withTool(async (b, tool) => {
  await connect(b, tool);
  const p = await page(b);
  await p.locator('#pick:enabled').waitFor();
  const choose = async (names) => {
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator('#pick').click()]);
    await chooser.setFiles(names.map((name) => ({ name, mimeType: 'video/mp4', buffer: readFileSync(recording) })));
  };
  await choose(['Bio_2026-05-19_08-42.mp4', 'second.mp4', 'third.mp4']);
  const field = (label) => p.getByLabel(label, { exact: true });
  assert.equal(await field('קורס').first().inputValue(), 'Bio');
  assert.equal(await field('תאריך או שם').first().inputValue(), '2026-05-19 08:42');
  await button(p, 'תמלול').click(); // two names are missing
  assert.equal(await field('קורס').nth(1).getAttribute('aria-invalid'), 'true');
  await field('קורס').nth(1).fill('Bio'); await field('קורס').nth(2).fill('Bio');
  await button(p, 'תמלול').click();
  await until(async () => (await p.locator('.line[data-id]').count()) === 3, 'three in the queue');
  await p.getByRole('button', { name: /^ביטול: .*third/ }).click();
  await until(async () => (await p.locator('.line[data-id]').count()) === 2, 'one cancelled');

  // The file is in the tool now, so nothing but the tool is needed.
  await until(async () => (await b.store('mhLocalQueue')).mhLocalQueue.items.every((x) => x.stage !== 'wait' && x.stage !== 'send'), 'both sent');
  await tool.stop();
  await p.getByText('כלי התמלול לא פועל. מפעילים').first().waitFor();
  await killWorker(b);
  await tool.start({});
  const job = await b.job('local');
  assert.deepEqual([job.state, job.total, job.failed], ['done', 2, 0], JSON.stringify(job));
  const rows = await stored(b);
  assert.deepEqual(rows.map((r) => r.date).sort(), ['2026-05-19 08:42', 'second']);
  for (const r of rows) assert.deepEqual(words(r), all60);
  assert.deepEqual(tool.copies(), []);
}, { slow: 0.4 }));

test('what goes wrong is said: not a video, a broken one, a file that is gone', () => withTool(async (b, tool) => {
  await connect(b, tool);
  await b.evalSw(() => chrome.storage.local.set({ mhLocalWanted: [{ id: 'z1', topic: 'סטטיסטיקה', date: '19/05/2026 08:42', duration: '01:30:00', url: '' }] }));
  const p = await page(b);
  const row = p.locator('.line', { hasText: 'סטטיסטיקה' });
  await row.getByRole('button', { name: /^בחירת קובץ/ }).and(p.locator(':enabled')).waitFor();
  const give = async (file) => { const [c] = await Promise.all([p.waitForEvent('filechooser'), row.getByRole('button', { name: /^בחירת קובץ/ }).click()]); await c.setFiles(file); };
  await give({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
  await p.getByText('הוא לא קובץ וידאו או קול').waitFor();
  await give({ name: 'broken.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(5000, 7) });
  await p.getByText('כלי התמלול לא הצליח לתמלל את הקובץ').waitFor();
  assert.equal((await stored(b)).length, 0);
  // Still in the list, and now with a file that works.
  await give({ name: 'GMT20260519-054200_Recording.mp4', mimeType: 'video/mp4', buffer: readFileSync(recording) });
  await until(async () => (await stored(b)).length === 1, 'the transcript');
  const [r] = await stored(b);
  assert.deepEqual([r.id, r.topic, r.date, r.source], ['z1', 'סטטיסטיקה', '19/05/2026 08:42', 'local']);
  await p.getByText('כשמבקשים מ־Zoom תמלולים').waitFor(); // the list is empty again
  // Chosen, and deleted before it was sent.
  const moved = join(dir, 'moved.wav');
  cpSync(recording, moved);
  const [c] = await Promise.all([p.waitForEvent('filechooser'), p.locator('#pick').click()]);
  await c.setFiles(moved);
  await p.getByLabel('קורס', { exact: true }).fill('Bio');
  rmSync(moved);
  await button(p, 'תמלול').click();
  await p.getByText('צריך לבחור את הקובץ שוב').waitFor();
}));
});
