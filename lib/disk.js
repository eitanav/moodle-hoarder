// Temporary files. Chrome keeps every Blob that a page puts together from
// pieces in memory, and all of them together may take about 500 MB; after that
// a Blob comes out broken, without an error. So large ones are written to
// private files on the disk, where they take no memory at all.
(function (MH) {
  'use strict';
  const PREFIX = 'part_', IN_MEMORY = 16 << 20, PIECE = 4 << 20, TOGETHER = 200 << 20;
  const names = new Set(), of = new WeakMap(); // on the disk; blob -> its name, or its size when it is in memory
  let inUse = 0; // bytes of Blobs in memory
  const folder = () => navigator.storage.getDirectory();

  // No room is not a broken connection: the next file will not fit either.
  // Whoever fetches a file may turn this into an error of its own, so it is
  // also remembered until the end of the job.
  let noRoom = false;
  function full(e) {
    if (e?.name !== 'QuotaExceededError') return e;
    noRoom = true;
    return new MH.MHError('disk', 'disk');
  }

  // Collects a stream of pieces: await write(bytes) ..., then await done(type).
  function collect({ inMemory = IN_MEMORY } = {}) {
    let parts = [], held = 0, handle = null, out = null, name = '', piece = null, filled = 0;
    async function open() {
      if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return;
      name = PREFIX + MH.randomId();
      try {
        handle = await (await folder()).getFileHandle(name, { create: true });
        names.add(name);
        out = await handle.createWritable();
      } catch { return; }
      piece = new Uint8Array(PIECE);
      for (const p of parts) await toDisk(p);
      parts = [];
    }
    // Through one buffer that is used again and again, not a new one per write
    // (and not a Blob, which would count towards the same 500 MB).
    async function toDisk(bytes) {
      try { await fill(bytes); } catch (e) { throw full(e); }
    }
    async function fill(bytes) {
      for (let at = 0; at < bytes.length;) {
        const n = Math.min(piece.length - filled, bytes.length - at);
        piece.set(bytes.subarray(at, at + n), filled);
        filled += n; at += n;
        if (filled === piece.length) { await out.write(piece); filled = 0; }
      }
    }
    return {
      async write(bytes) {
        if (out) return toDisk(bytes);
        parts.push(bytes); held += bytes.length;
        if (held > (inUse > TOGETHER && inMemory < Infinity ? 1 << 16 : inMemory)) { await open(); if (!out) inMemory = Infinity; }
      },
      async done(type = '') {
        if (!out) { const blob = new Blob(parts, { type }); inUse += held; of.set(blob, held); return blob; }
        try {
          if (filled) await out.write(piece.subarray(0, filled));
          await out.close();
        } catch (e) { throw full(e); }
        piece = null;
        const file = await handle.getFile(), blob = file.slice(0, file.size, type);
        of.set(blob, name);
        return blob;
      },
      async drop() { parts = []; if (out) { await out.abort().catch(() => {}); await remove(name); } },
    };
  }
  async function remove(name) {
    names.delete(name);
    try { await (await folder()).removeEntry(name); } catch {}
  }
  // The caller has another copy, or needs it no more.
  async function discard(blob) {
    const x = of.get(blob);
    of.delete(blob);
    if (typeof x === 'number') inUse -= x; else if (x) await remove(x);
  }
  const dropTemp = async () => { inUse = 0; noRoom = false; for (const name of [...names]) await remove(name); };

  Object.assign(MH, { collect, discard, dropTemp, diskFull: () => noRoom, TEMP_PREFIX: PREFIX });
})(self.MH = self.MH || {});
