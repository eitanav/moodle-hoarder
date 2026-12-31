import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
const MH = loadMH('lib/util.js', 'lib/net.js', 'lib/disk.js');

// A private file system as Chrome has it, with room for so many bytes.
const disk = new Map();
let room = Infinity, writes = 0;
const folder = {
  getFileHandle: async (name) => {
    disk.set(name, new Blob());
    return {
      createWritable: async () => {
        let got = [], size = 0;
        return {
          write: async (b) => { writes++; if ((size += b.length) > room) throw new DOMException('no room', 'QuotaExceededError'); got.push(b.slice()); },
          close: async () => { disk.set(name, new Blob(got)); }, abort: async () => { got = []; },
        };
      },
      getFile: async () => disk.get(name),
    };
  },
  removeEntry: async (name) => { disk.delete(name); },
};
Object.defineProperty(globalThis.navigator, 'storage', { value: { getDirectory: async () => folder }, configurable: true });
const bytes = (n, from = 0) => Uint8Array.from({ length: n }, (_, i) => (from + i) % 251);
const fill = async (out, total, step) => { for (let at = 0; at < total; at += step) await out.write(bytes(Math.min(step, total - at), at)); };

test('small stays in memory, large goes to the disk, and both give the same bytes back', async () => {
  const small = MH.collect({ inMemory: 1000 }); await fill(small, 900, 100);
  const a = await small.done('text/plain');
  assert.equal(disk.size, 0); assert.equal(a.type, 'text/plain');
  assert.deepEqual(new Uint8Array(await a.arrayBuffer()), bytes(900));
  // More than two of the 4 MB pieces that are written at once.
  const large = MH.collect({ inMemory: 1000 }), n = (9 << 20) + 7; await fill(large, n, 777777);
  const b = await large.done('application/pdf');
  assert.equal(disk.size, 1); assert.equal(b.size, n); assert.equal(b.type, 'application/pdf'); assert.equal(writes, 3);
  assert.ok(Buffer.from(await b.arrayBuffer()).equals(Buffer.from(bytes(n))));
  await MH.discard(b); assert.equal(disk.size, 0);
});
test('a full disk is said to be one, until the job is over', async () => {
  room = 5 << 20;
  const out = MH.collect({ inMemory: 1000 });
  await assert.rejects(fill(out, 9 << 20, 1 << 20), (e) => e.code === 'disk');
  await out.drop();
  assert.equal(disk.size, 0); assert.equal(MH.diskFull(), true);
  await MH.dropTemp(); assert.equal(MH.diskFull(), false);
  room = Infinity;
});
test('what a job leaves behind is removed at its end', async () => {
  for (let i = 0; i < 3; i++) { const out = MH.collect({ inMemory: 10 }); await fill(out, 100, 30); await out.done(); }
  assert.equal(disk.size, 3); await MH.dropTemp(); assert.equal(disk.size, 0);
});
