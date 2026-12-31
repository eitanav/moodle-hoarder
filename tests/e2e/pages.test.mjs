import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { withBrowser, until, sayYes } from './harness.mjs';

const openPage = async (b, name) => { const p = await b.context.newPage(); p.on('pageerror', (e) => b.logs.push(`[page crash] ${e.message}`)); await sayYes(p); await p.goto(`chrome-extension://${b.id}/${name}`); return p; };
const give = (p, ...files) => p.locator('#files').setInputFiles(files.map(([name, text]) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })));
const stars = (p) => p.locator('.hit .btn[aria-pressed="true"]').count();
const VTT = 'WEBVTT\n\n00:01:00.000 --> 00:01:05.000\nזה יהיה במבחן, תרשמו.\n\n00:10:00.000 --> 00:10:05.000\nסתם משפט על חתולים.\n\n00:20:00.000 --> 00:20:05.000\nאת זה לא צריך לזכור.\n';
const PLAIN = Array.from({ length: 12 }, (_, i) => (i % 4 === 1 ? `נושא ${i} יופיע במבחן.` : `משפט רגיל מספר ${i}.`)).join('\n');

describe('Pages', { concurrency: 4 }, () => {
test('exam page: a transcript without times', () => withBrowser(async (b) => {
  const p = await openPage(b, 'study.html');
  await give(p, ['lecture.txt', PLAIN]);
  await until(async () => (await p.locator('.hit').count()) >= 2, 'moments');
  const n = await p.locator('.hit').count();
  await p.locator('.hit .btn').first().click();
  await until(async () => (await stars(p)) === 1, 'one star');
  await p.reload(); await p.locator('.hit').first().waitFor();
  assert.equal(await p.locator('.hit').count(), n);
  assert.equal(await stars(p), 1, 'only the starred moment is starred');
  assert.doesNotMatch(await p.locator('#out').innerText(), /00:00/);
  await p.locator('#q').fill('משפט רגיל');
  assert.ok(await p.locator('.hit').count() >= 6, 'search finds single lines');
}));

test('exam page: two tabs, same file names, and saving what is on screen', () => withBrowser(async (b) => {
  const a = await openPage(b, 'study.html');
  await give(a, ['transcript.vtt', VTT], ['other.txt', PLAIN]);
  await a.locator('.hit').first().waitFor();
  const c = await openPage(b, 'study.html');
  await c.locator('.hit').first().waitFor();
  await c.locator('.hit .btn').nth(0).click(); await until(async () => (await stars(c)) === 1, 'star 1');
  await a.evaluate(() => document.querySelectorAll('.hit .btn')[1].click()); // the older tab, still in the background
  await until(async () => (await b.evalSw(async () => (await MH.idb.all('transcripts')).reduce((n, r) => n + Object.keys(r.stars || {}).length, 0))) === 2, 'both stars kept');

  await give(a, ['transcript.vtt', VTT.replace('חתולים', 'כלבים')]); // a different lecture with the same name
  await until(async () => (await a.locator('.rec h2').allInnerTexts()).some((x) => /transcript \(2\)/.test(x)), 'second file next to the first');
  await give(a, ['transcript.vtt', VTT]);
  assert.equal((await b.evalSw(() => MH.idb.all('transcripts'))).length, 3, 'the same file again changes nothing');

  await a.locator('#q').fill('חתולים');
  await a.locator('.hit .btn').first().click();
  await a.locator('#q').fill('');
  await a.locator('#export').click();
  const html = (await b.file(/\.html$/)).data.toString('utf8');
  assert.match(html, /במבחן/); assert.match(html, /חתולים/); assert.doesNotMatch(html, /לא צריך לזכור/);
}));

test('language follows Moodle, not Zoom or the browser', () => withBrowser(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ mhLastLang: 'en' }));
  const zoom = await b.open('https://ariel-ac-il.zoom.us/rec/share/lesson-7');
  let p = await b.popup(zoom);
  await p.getByRole('button', { name: 'Transcripts' }).waitFor();
  const o = await openPage(b, 'options.html');
  await until(async () => (await o.evaluate(() => document.documentElement.lang)) === 'en', 'options follow the last Moodle page');
  p = await b.popup(await b.open('https://moodlearn.ariel.ac.il/user/profile.php'));
  await p.locator('.links a').first().waitFor();
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'he');
}));

test('settings: the text of course files can be deleted, with its search data and nothing else', () => withBrowser(async (b) => {
  await b.evalSw(async () => {
    await MH.idb.put('docs', { id: '1|2|a.pdf', courseId: '1', courseName: 'קורס', name: 'a.pdf', pages: [{ n: 1, text: 'טקסט' }], at: 1 });
    await MH.idb.put('transcripts', { id: 't1', topic: 'שיעור', date: '', text: 'שלום', stars: {}, at: 1 });
    for (const id of ['doc|1|2|a.pdf|1|0', 'rec|t1|0']) await MH.idb.put('vectors', { id, model: 'm', hash: '', vec: new Int8Array(2), at: 1 });
  });
  const p = await openPage(b, 'options.html');
  await p.locator('.set', { hasText: 'טקסט של קובצי הקורס' }).getByRole('button', { name: 'מחיקה' }).click();
  await until(async () => (await b.evalSw(() => MH.idb.count('docs'))) === 0, 'the texts are gone');
  await until(async () => (await b.evalSw(async () => (await MH.idb.all('vectors')).map((v) => v.id).join())) === 'rec|t1|0', 'and what was made from them');
  assert.equal(await b.evalSw(() => MH.idb.count('transcripts')), 1);
}));
});
