import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, gunzipSync, gzipSync } from 'node:zlib';
import { rmSync, writeFileSync } from 'node:fs';
import { withBrowser, readZip, sayYes, until } from './harness.mjs';

const STORES = ['transcripts', 'docs', 'notes', 'cards'];
const DATA = {
  transcripts: [{ id: 'r1', topic: 'הסתברות', date: '2026-03-01 10:00', url: 'https://ariel-ac-il.zoom.us/rec/play/a', text: 'WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nשלום 🙂 לכולם\n', stars: { 10: { start: 1, end: 5, text: 'שלום' } }, hidden: {}, at: 5 }, { id: 'tmp', topic: 'x', text: 'y', temp: true, at: 1 }],
  docs: [{ id: '7|1|a.pdf', courseId: '7', courseName: 'הסתברות', name: 'a.pdf', type: 'pdf', url: 'https://moodlearn.ariel.ac.il/x', kind: 'file', at: 3, pages: [{ n: 1, text: 'שורה\nשנייה \u2028 "ציטוט"' }] }],
  notes: [{ id: 'summary|rec|r1', ref: 'rec|r1', kind: 'summary', course: 'הסתברות', at: 4, data: { sections: [] } }, { id: 'ask|', ref: 'course|', kind: 'ask', course: '', at: 4, data: { threads: [{ id: 't', at: 1, turns: [{ at: 1, q: 'מה?' }] }] } }, { id: 'plan|main', ref: 'plan', kind: 'plan', course: '', at: 4, data: { courses: [] } }, { id: 'step|x', ref: 'x', kind: 'step', at: 4, data: {} }],
  cards: [{ id: 'c1', course: 'הסתברות', courseName: 'הסתברות', front: 'שאלה', back: 'תשובה', origin: 'manual', at: 1, state: 2, step: 0, s: 8.3, d: 3.2, due: 1770000000000, last: 1769000000000, log: [[1769000000000, 4]] }],
};
const put = (b, data) => b.evalSw(async (d) => { for (const [s, rows] of Object.entries(d)) for (const r of rows) await MH.idb.put(s, r); }, data);
const get = (b) => b.evalSw(async (stores) => Object.fromEntries(await Promise.all(stores.map(async (s) => [s, await MH.idb.all(s)]))), STORES);
const wipe = (b) => b.evalSw(async (stores) => { for (const s of stores) await MH.idb.clear(s); await chrome.storage.local.remove(['mhCourseLinks', 'mhExamLearned']); }, STORES);
async function options(b) {
  const p = await b.context.newPage();
  p.on('pageerror', (e) => b.logs.push(`[options crash] ${e.message}`));
  await p.goto(`chrome-extension://${b.id}/options.html#storage`);
  await sayYes(p);
  await p.locator('#bk-make').waitFor();
  return p;
}
const said = async (p) => (await p.locator('.bk-status').innerText()).replace(/[\u2068\u2069]/g, '');
async function restore(p, path, want) {
  await p.locator('#bk-file').setInputFiles(path);
  await until(async () => want.test(await said(p)), String(want)).catch(async (e) => { throw new Error(`${e.message}, it says: ${await said(p)}`); });
}
// The file as Python and Node's zlib read it, changed and packed again.
function repack(path, out, edit) {
  const files = readZip(path), head = JSON.parse(files['backup.json']), rows = Object.fromEntries(STORES.map((s) => [s, gunzipSync(files[`${s}.jsonl.gz`]).toString().trim().split('\n').filter(Boolean)]));
  edit(head, rows);
  const parts = [], central = [];
  let offset = 0;
  for (const [name, data] of [['backup.json', Buffer.from(JSON.stringify(head))], ...STORES.map((s) => [`${s}.jsonl.gz`, gzipSync(rows[s].join('\n'))])]) {
    const n = Buffer.from(name), fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0); fields.writeUInt32LE(crc32(data), 10); fields.writeUInt32LE(data.length, 14); fields.writeUInt32LE(data.length, 18); fields.writeUInt16LE(n.length, 22);
    parts.push(Buffer.from('PK\x03\x04'), fields, n, data);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), fields, tail, n]));
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  writeFileSync(out, Buffer.concat([...parts, dir, end]));
}

describe('Backup', { concurrency: 2 }, () => {
test('out, back on an empty computer, and twice', () => withBrowser(async (b) => {
  let p = await options(b);
  await p.click('#bk-make');
  await p.getByText('אין עדיין מה לגבות').waitFor();
  await put(b, DATA);
  await b.evalSw(() => chrome.storage.local.set({ mhCourseLinks: { a: 'b' }, mhExamLearned: { v: 1, at: 1, examples: [{ rec: 'r1', key: 'k', label: 'exam', text: 'x', at: 1 }] } }));
  await b.evalSw(() => MH.idb.put('vectors', { id: 'v', model: 'm', vec: new Int8Array(3), at: 1 }));
  await p.click('#bk-make');
  await until(async () => /הגיבוי נשמר[^]*תמלול אחד, קובץ אחד, 3 סיכומים[^]*כרטיסייה אחת/.test(await said(p)), 'made');
  const { path } = await b.file(/^moodle-hoarder-backup_.*\.zip$/), files = readZip(path);
  assert.deepEqual(Object.keys(files).sort(), ['backup.json', 'cards.jsonl.gz', 'docs.jsonl.gz', 'notes.jsonl.gz', 'transcripts.jsonl.gz']);
  assert.equal(JSON.parse(files['backup.json']).version, 1);
  const whole = Object.keys(files).map((n) => (n.endsWith('.gz') ? gunzipSync(files[n]) : files[n]).toString()).join('');
  assert.doesNotMatch(whole, /"tmp"|step\|x|Int8|vectors/);
  await wipe(b);
  await restore(p, path, /נוספו: תמלול אחד, קובץ אחד, 3 סיכומים/);
  const want = { ...DATA, transcripts: [DATA.transcripts[0]], notes: DATA.notes.slice(0, 3).sort((x, y) => (x.id < y.id ? -1 : 1)) };
  assert.deepEqual(await get(b), want);
  assert.deepEqual(await b.store(['mhCourseLinks']), { mhCourseLinks: { a: 'b' } });
  assert.equal((await b.store('mhExamLearned')).mhExamLearned.examples.length, 1);
  await restore(p, path, /הכול כבר היה כאן\.$/);
  assert.deepEqual(await get(b), want);
  // The study page works with what came back.
  p = await b.open(`chrome-extension://${b.id}/study.html#cards?view=list`);
  await p.locator('.cd-row').waitFor();
}));

test('joining with what is here; damaged, foreign and newer files; a write that fails', () => withBrowser(async (b) => {
  await put(b, DATA);
  const p = await options(b);
  await p.click('#bk-make');
  const { path, data } = await b.file(/^moodle-hoarder-backup_.*\.zip$/), before = await get(b), bad = (name) => `${b.downloads}/${name}`;
  writeFileSync(bad('cut.zip'), data.subarray(0, data.length - 60)); writeFileSync(bad('text.zip'), 'hello');
  await restore(p, bad('text.zip'), /זה לא קובץ גיבוי/);
  await restore(p, bad('cut.zip'), /זה לא קובץ גיבוי/);
  const broken = Buffer.from(data); broken.fill(0, data.indexOf('cards.jsonl.gz') + 14, data.indexOf('cards.jsonl.gz') + 40); writeFileSync(bad('broken.zip'), broken);
  await restore(p, bad('broken.zip'), /פגום/);
  repack(path, bad('newer.zip'), (head) => { head.version = 2; });
  await restore(p, bad('newer.zip'), /גרסה חדשה יותר/);
  assert.deepEqual(await get(b), before);
  // Another computer: one card studied further, one more, and lines that are not right.
  repack(path, bad('other.zip'), (head, rows) => {
    const c = JSON.parse(rows.cards[0]);
    c.log.push([1770100000000, 1]); Object.assign(c, { state: 3, last: 1770100000000, due: 1770100600000 });
    rows.cards = [JSON.stringify(c), JSON.stringify({ id: 'c2', course: 'הסתברות', front: 'ש2', back: 'ת2', at: 1 }), '{"id":"c3","front":"","back":""}', '{broken', '[]', JSON.stringify({ id: '__proto__', front: 'x', back: 'y' })];
    rows.transcripts.push(JSON.stringify({ id: 'r9', topic: 'y', text: 'z', url: 'javascript:alert(1)' }));
  });
  await b.evalSw(() => MH.idb.get('cards', 'c1').then((c) => MH.idb.put('cards', { ...c, last: 1769900000000, log: [...c.log, [1769900000000, 3]] })));
  // First the disk is full in the middle: nothing at all is written.
  const mid = await get(b);
  await p.evaluate(() => { self.realPut = IDBObjectStore.prototype.put; let n = 0; IDBObjectStore.prototype.put = function (...a) { const r = self.realPut.apply(this, a); if (++n === 3) this.transaction.abort(); return r; }; });
  await restore(p, bad('other.zip'), /לא הצליח, ושום דבר לא השתנה/);
  assert.deepEqual(await get(b), mid);
  await p.evaluate(() => { IDBObjectStore.prototype.put = self.realPut; });
  await restore(p, bad('other.zip'), /נוספו: תמלול אחד, 2 כרטיסיות\. דבר אחד עודכן\. 3 שורות פגומות/);
  const now = await get(b), c1 = now.cards.find((c) => c.id === 'c1');
  assert.deepEqual(c1.log.map((x) => x[1]), [4, 3, 1], 'the answers of both computers');
  assert.equal(now.transcripts.find((r) => r.id === 'r9').url, '');
}));

test('a large library', () => withBrowser(async (b) => {
  const p = await options(b);
  await p.evaluate(async () => {
    const line = 'משפט ארוך מספיק מתוך הרצאה שנאמר בכיתה ביום חם. ';
    await MH.deck.transact(['transcripts', 'docs', 'cards'], async (ask) => {
      for (let i = 0; i < 60; i++) await ask('transcripts', 'put', { id: `r${i}`, topic: 'קורס', date: '', text: `WEBVTT\n${i}\n${line.repeat(2000)}`, stars: {}, at: i });
      for (let i = 0; i < 200; i++) await ask('docs', 'put', { id: `7|${i}|a.pdf`, courseId: '7', courseName: 'קורס', name: 'a.pdf', kind: 'file', type: 'pdf', at: i, pages: Array.from({ length: 40 }, (_, n) => ({ n: n + 1, text: line.repeat(20) })) });
      for (let i = 0; i < 5000; i++) await ask('cards', 'put', { id: `c${i}`, course: 'קורס', front: `ש${i}`, back: line, at: i, ...MH.srs.replay([[1769000000000, 3], [1769000600000, 3], [1769900000000, 3]]) });
    });
  });
  const from = Date.now();
  await p.click('#bk-make');
  const { path, data } = await b.file(/^moodle-hoarder-backup_.*\.zip$/, 30000), made = Date.now();
  await wipe(b);
  await restore(p, path, /5000 כרטיסיות|5,000 כרטיסיות/);
  const back = Date.now();
  await restore(p, path, /הכול כבר היה כאן/);
  const times = `made ${made - from} ms (${Math.round(data.length / 1024)} KB), restored ${back - made} ms, again ${Date.now() - back} ms`;
  if (process.env.SHOW) console.log(times);
  assert.ok(Date.now() - from < 60000, times);
  assert.equal(await b.evalSw(() => MH.idb.count('cards')), 5000);
  rmSync(path);
}));
});
