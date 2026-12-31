// Store-only ZIP writer (course files are already compressed).
// The archive is a list of references to the original Blobs, so a 2 GB course
// is no longer copied into memory; only the CRC pass streams through it.
// Sizes and offsets past 4 GB use ZIP64.
(function (MH) {
  'use strict';

  // Slicing-by-4 tables: about three times faster than byte-at-a-time.
  const T = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    T[0][i] = c;
  }
  for (let i = 0; i < 256; i++) for (let k = 1; k < 4; k++) T[k][i] = (T[k - 1][i] >>> 8) ^ T[0][T[k - 1][i] & 0xff];

  function crcUpdate(c, d) {
    let i = 0;
    const end4 = d.length - 3;
    for (; i < end4; i += 4) {
      c ^= d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24);
      c = T[3][c & 0xff] ^ T[2][(c >>> 8) & 0xff] ^ T[1][(c >>> 16) & 0xff] ^ T[0][c >>> 24];
    }
    for (; i < d.length; i++) c = T[0][(c ^ d[i]) & 0xff] ^ (c >>> 8);
    return c;
  }
  const crc32 = (bytes) => (crcUpdate(-1, bytes) ^ -1) >>> 0;

  // Remembered per Blob: the "both views" layout lists each file twice, and an
  // unpacked folder was already checked once.
  const known = new WeakMap();
  async function crcOf(blob) {
    if (known.has(blob)) return known.get(blob);
    let c = -1;
    if (blob.size < 1 << 20) c = crcUpdate(c, new Uint8Array(await blob.arrayBuffer()));
    else {
      const reader = blob.stream().getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) c = crcUpdate(c, r.value);
    }
    c = (c ^ -1) >>> 0;
    known.set(blob, c);
    return c;
  }

  function dosDateTime(d) {
    const year = Math.max(1980, d.getFullYear());
    return {
      time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
      date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    };
  }

  // Header names are ASCII, and the real UTF-8 name goes in Info-ZIP's Unicode
  // Path field (0x7075). Setting the UTF-8 flag as well made some Windows
  // builds refuse the archive, so keep it this way.
  const asciiFallback = (s) => [...s].map((ch) => (ch >= ' ' && ch <= '~' ? ch : '_')).join('');
  function unicodeExtra(asciiBytes, utf8) {
    const buf = new Uint8Array(9 + utf8.length);
    const dv = new DataView(buf.buffer);
    dv.setUint16(0, 0x7075, true); dv.setUint16(2, 5 + utf8.length, true);
    dv.setUint8(4, 1); dv.setUint32(5, crc32(asciiBytes), true);
    buf.set(utf8, 9);
    return buf;
  }
  function zip64Extra(values) {
    const buf = new Uint8Array(4 + values.length * 8);
    const dv = new DataView(buf.buffer);
    dv.setUint16(0, 1, true); dv.setUint16(2, values.length * 8, true);
    values.forEach((v, i) => dv.setBigUint64(4 + i * 8, BigInt(v), true));
    return buf;
  }
  const concat = (...arrs) => {
    const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
    let o = 0;
    for (const a of arrs) { out.set(a, o); o += a.length; }
    return out;
  };

  const MAX32 = 0xffffffff;

  // files: [{ path, blob }]. onProgress(done, total) after each file.
  async function buildZip(files, { now = new Date(), onProgress, signal } = {}) {
    const enc = new TextEncoder();
    const { time, date } = dosDateTime(now);
    const parts = [], central = [];
    let offset = 0;

    for (let i = 0; i < files.length; i++) {
      if (signal?.aborted) throw new MH.MHError('cancelled');
      const { path, blob } = files[i];
      const utf8 = enc.encode(path), ascii = asciiFallback(path), isAscii = ascii === path;
      const name = isAscii ? utf8 : enc.encode(ascii);
      const uni = isAscii ? new Uint8Array(0) : unicodeExtra(name, utf8);
      const crc = await crcOf(blob);
      const size = blob.size, big = size >= MAX32, far = offset >= MAX32;

      const lExtra = big ? concat(zip64Extra([size, size]), uni) : uni;
      const lfh = new Uint8Array(30 + name.length + lExtra.length);
      const lv = new DataView(lfh.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, big ? 45 : 20, true);
      lv.setUint16(10, time, true); lv.setUint16(12, date, true); lv.setUint32(14, crc, true);
      lv.setUint32(18, big ? MAX32 : size, true); lv.setUint32(22, big ? MAX32 : size, true);
      lv.setUint16(26, name.length, true); lv.setUint16(28, lExtra.length, true);
      lfh.set(name, 30); lfh.set(lExtra, 30 + name.length);
      parts.push(lfh, blob);

      const z = [...(big ? [size, size] : []), ...(far ? [offset] : [])];
      const cExtra = z.length ? concat(zip64Extra(z), uni) : uni;
      const cdh = new Uint8Array(46 + name.length + cExtra.length);
      const cv = new DataView(cdh.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, z.length ? 45 : 20, true); cv.setUint16(6, z.length ? 45 : 20, true);
      cv.setUint16(12, time, true); cv.setUint16(14, date, true); cv.setUint32(16, crc, true);
      cv.setUint32(20, big ? MAX32 : size, true); cv.setUint32(24, big ? MAX32 : size, true);
      cv.setUint16(28, name.length, true); cv.setUint16(30, cExtra.length, true);
      cv.setUint32(42, far ? MAX32 : offset, true);
      cdh.set(name, 46); cdh.set(cExtra, 46 + name.length);
      central.push(cdh);

      offset += lfh.length + size;
      onProgress?.(i + 1, files.length);
    }

    const cdStart = offset, cdSize = central.reduce((n, c) => n + c.length, 0), count = central.length;
    parts.push(...central);
    if (count > 0xffff || cdStart >= MAX32 || cdSize >= MAX32) {
      const e64 = new Uint8Array(56 + 20);
      const v = new DataView(e64.buffer);
      v.setUint32(0, 0x06064b50, true); v.setBigUint64(4, 44n, true); v.setUint16(12, 45, true); v.setUint16(14, 45, true);
      v.setBigUint64(24, BigInt(count), true); v.setBigUint64(32, BigInt(count), true);
      v.setBigUint64(40, BigInt(cdSize), true); v.setBigUint64(48, BigInt(cdStart), true);
      v.setUint32(56, 0x07064b50, true); v.setBigUint64(64, BigInt(cdStart + cdSize), true); v.setUint32(72, 1, true);
      parts.push(e64);
    }
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, Math.min(count, 0xffff), true); ev.setUint16(10, Math.min(count, 0xffff), true);
    ev.setUint32(12, Math.min(cdSize, MAX32), true); ev.setUint32(16, Math.min(cdStart, MAX32), true);
    parts.push(eocd);
    return new Blob(parts, { type: 'application/zip' });
  }

  Object.assign(MH, { buildZip, crc32, crcOf });
})(self.MH = self.MH || {});
