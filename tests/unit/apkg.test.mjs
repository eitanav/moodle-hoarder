// The database is read back with the SQLite that comes with Node. That Anki
// itself takes the file was checked by hand with its Python package.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadMH } from './_load.mjs';
const { anki, srs } = loadMH('lib/util.js', 'lib/zip.js', 'lib/srs.js', 'lib/anki.js', 'lib/apkg.js');
const { DatabaseSync } = await import('node:sqlite').catch(() => ({}));
const skip = DatabaseSync ? false : 'this Node has no SQLite';

async function opened(blob, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'mh-apkg-')), file = join(dir, 'a.db');
  writeFileSync(file, Buffer.from(await blob.arrayBuffer()));
  const db = new DatabaseSync(file);
  try { assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map((x) => x.integrity_check), ['ok']); fn((sql) => db.prepare(sql).all().map((x) => Object.values(x))); } finally { db.close(); rmSync(dir, { recursive: true }); }
}

test('the database: long rows, many pages, every size of number', { skip }, async () => {
  const rows = [];
  let id = 0;
  for (let n = 4040; n < 4110; n++) rows.push([id += 3, 'x'.repeat(n), n]);
  for (let n = 4070; n < 4100; n++) rows.push([id += 1e6, 'ש'.repeat(n), -n]);
  for (const v of [0, 1, -1, 127, 128, -129, 32768, -32769, 8388608, -8388609, 2147483647, 2147483648, -2147483649, 1.7e12, -1.7e12, 1.5]) rows.push([id += 1e9, '', v]);
  for (let i = 0; i < 60000; i++) rows.push([++id, `r${i}`, i]); // three levels of pages
  await opened(anki.sqlite([{ name: 't', sql: 'CREATE TABLE t (id integer PRIMARY KEY, a text, b)', rows: rows.map(([i, ...r]) => [i, null, ...r]) }, { name: 'e', sql: 'CREATE TABLE e (a)', rows: [] }]), (all) => {
    assert.deepEqual(all('SELECT id, a, b FROM t'), rows);
    assert.deepEqual(all(`SELECT a FROM t WHERE id = ${rows[40000][0]}`), [[rows[40000][1]]]);
    assert.deepEqual(all('SELECT * FROM e'), []);
  });
});

test('a package with the progress of the cards', { skip }, async () => {
  const now = new Date(2026, 2, 10, 12).getTime(), DAY = 864e5, log = [[now - 20 * DAY, 3], [now - 20 * DAY + 6e5, 3], [now - 10 * DAY, 1], [now - 10 * DAY + 7e5, 3]];
  const old = { id: 'card|old', at: now - 30 * DAY, ...srs.replay(log) }, row = (card, front, deck) => ({ id: card.id, card, front, back: 'ת\nש', deck, tags: ['א ב'], source: 'הרצאה', url: 'https://x.zoom.us/a' });
  const zip = await anki.toPackage([row({ id: 'new', at: now }, '1789', 'ב'), row({ ...old, off: true }, 'שאלה & "כן"', 'א::ב')], now);
  const { files } = await (async () => { const b = Buffer.from(await zip.arrayBuffer()), at = b.indexOf('collection.anki2') + 16, size = b.readUInt32LE(at - 16 - 30 + 22); return { files: [b.subarray(at, at + size)] }; })();
  await opened(new Blob(files), (all) => {
    assert.deepEqual(all('SELECT guid, tags, sfld, flds FROM notes'), [['card|old', ' moodle-hoarder א_ב ', 'שאלה & "כן"', '<div dir="rtl">שאלה &amp; &quot;כן&quot;</div>\x1f<div dir="rtl">ת<br>ש</div><div class="mh-source" dir="rtl"><small><a href="https://x.zoom.us/a">הרצאה</a></small></div>'],
      ['new', ' moodle-hoarder א_ב ', 1789, '1789\x1f<div dir="rtl">ת<br>ש</div><div class="mh-source" dir="rtl"><small><a href="https://x.zoom.us/a">הרצאה</a></small></div>']]);
    const [[crt, decks]] = all('SELECT crt, decks FROM col'), day = srs.dayOf(crt * 1000), [a, b] = all('SELECT type, queue, due, ivl, reps, lapses, data FROM cards');
    assert.deepEqual(Object.values(JSON.parse(decks)).map((d) => d.name), ['Default', 'א:ב', 'ב']);
    assert.deepEqual(a.slice(0, 6), [2, -1, srs.dayOf(old.due) - day, Math.round((old.due - old.last) / DAY), 4, 1]);
    assert.ok(Math.abs(JSON.parse(a[6]).s - old.s) < 1e-3);
    assert.deepEqual(b, [0, 0, 2, 0, 0, 0, '{}']);
    assert.deepEqual(all('SELECT id, ease, type FROM revlog'), log.map(([ts, g], i) => [ts, g, [0, 0, 1, 2][i]]));
  });
});
