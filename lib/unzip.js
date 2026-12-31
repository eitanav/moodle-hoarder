// Reads ZIP files: the folders Moodle packs, and Word and PowerPoint files,
// which are ZIPs too. Works on a Blob piece by piece, so a large archive is
// never in memory as a whole; stored entries are just slices of it. Needs
// lib/zip.js (checksums) and lib/disk.js.
(function (MH) {
  'use strict';
  const EOCD = 0x06054b50, EOCD64 = 0x06064b50, LOCATOR64 = 0x07064b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;
  const MAX16 = 0xffff, MAX32 = 0xffffffff, DIRECTORY_LIMIT = 64 << 20;
  const bad = (why) => new MH.MHError('zip', `zip: ${why}`);

  // The code page of Hebrew DOS and of Windows' own "Send to ZIP": the letters
  // are at 0x80, the rest is as in every other DOS code page.
  const CP862 = 'אבגדהוזחטיךכלםמןנסעףפץצקרשת¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
  const count = (bytes, from, to) => bytes.reduce((n, b) => n + (b >= from && b <= to), 0);
  function decodeLegacy(bytes) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {}
    if (count(bytes, 0xe0, 0xfa) > count(bytes, 0x80, 0x9a)) return new TextDecoder('windows-1255').decode(bytes);
    return Array.from(bytes, (b) => (b < 0x80 ? String.fromCharCode(b) : CP862[b - 0x80])).join('');
  }

  // Never leaves the folder it is extracted to, whatever the archive says.
  const safePath = (name) => name.replace(/[\0-\x1f\x7f]/g, '').split(/[\\/]+/).filter((p) => p && p !== '.' && p !== '..' && !/^[a-z]:$/i.test(p)).join('/');

  function* extraFields(dv, from, to) {
    while (from + 4 <= to) {
      const id = dv.getUint16(from, true), size = dv.getUint16(from + 2, true);
      if (from + 4 + size > to) return;
      yield { id, at: from + 4, size };
      from += 4 + size;
    }
  }
  const view = async (blob, from, to) => new DataView(await blob.slice(from, to).arrayBuffer());

  async function findDirectory(blob) {
    const tailAt = Math.max(0, blob.size - 22 - MAX16 - 20), tail = await view(blob, tailAt, blob.size);
    let at = tail.byteLength - 22;
    // The comment after the record may hold anything, so its length has to fit.
    while (at >= 0 && !(tail.getUint32(at, true) === EOCD && at + 22 + tail.getUint16(at + 20, true) <= tail.byteLength)) at--;
    if (at < 0) throw bad('not an archive');
    let entries = tail.getUint16(at + 10, true), size = tail.getUint32(at + 12, true), start = tail.getUint32(at + 16, true), end = tailAt + at;
    if (tail.getUint16(at + 4, true) !== tail.getUint16(at + 6, true)) throw bad('split archive');
    if (at >= 20 && tail.getUint32(at - 20, true) === LOCATOR64) {
      const at64 = Number(tail.getBigUint64(at - 20 + 8, true));
      const z = await view(blob, at64, at64 + 56);
      if (z.byteLength < 56 || z.getUint32(0, true) !== EOCD64) throw bad('damaged');
      entries = Number(z.getBigUint64(32, true)); size = Number(z.getBigUint64(40, true)); start = Number(z.getBigUint64(48, true)); end = at64;
    }
    // Something may stand before the archive (self-extracting files); then all
    // the offsets inside it are off by as much.
    const shift = end - size - start;
    if (size > DIRECTORY_LIMIT || end - size < 0 || shift < 0) throw bad('damaged');
    return { entries, shift, dir: await view(blob, end - size, end) };
  }

  // -> [{ path, size, encrypted, blob() }], without the folder entries.
  // limitBytes counts what comes out, so a small file cannot fill the disk.
  async function unzip(blob, { limitFiles = 10000, limitBytes = 4 * 2 ** 30, signal } = {}) {
    const { entries, shift, dir } = await findDirectory(blob);
    if (entries > limitFiles) throw bad('too many files');
    const out = [];
    let at = 0, total = 0;
    for (let i = 0; i < entries; i++) {
      if (at + 46 > dir.byteLength || dir.getUint32(at, true) !== CENTRAL) throw bad('damaged');
      const flags = dir.getUint16(at + 8, true), method = dir.getUint16(at + 10, true), crc = dir.getUint32(at + 16, true);
      let packed = dir.getUint32(at + 20, true), size = dir.getUint32(at + 24, true), offset = dir.getUint32(at + 42, true);
      const nameLength = dir.getUint16(at + 28, true), extraAt = at + 46 + nameLength, extraEnd = extraAt + dir.getUint16(at + 30, true);
      const next = extraEnd + dir.getUint16(at + 32, true);
      if (next > dir.byteLength) throw bad('damaged');
      const raw = new Uint8Array(dir.buffer, at + 46, nameLength);
      let name = '';
      for (const f of extraFields(dir, extraAt, extraEnd)) {
        if (f.id === 1) { // ZIP64: only the values that did not fit are here
          let p = f.at;
          const big = () => { if (p + 8 > f.at + f.size) throw bad('damaged'); p += 8; return Number(dir.getBigUint64(p - 8, true)); };
          if (size === MAX32) size = big();
          if (packed === MAX32) packed = big();
          if (offset === MAX32) offset = big();
        } else if (f.id === 0x7075 && f.size > 5 && dir.getUint8(f.at) === 1 && dir.getUint32(f.at + 1, true) === MH.crc32(raw)) {
          name = new TextDecoder().decode(new Uint8Array(dir.buffer, f.at + 5, f.size - 5));
        }
      }
      at = next;
      name = name || (flags & 0x800 ? new TextDecoder().decode(raw) : decodeLegacy(raw));
      const path = safePath(name);
      if (!path || /[\\/]$/.test(name)) continue;
      total += size;
      if (total > limitBytes) throw bad('too large');
      const entry = { method, crc, packed, size, offset: offset + shift, encrypted: !!(flags & 1) };
      out.push({ path, size, encrypted: entry.encrypted, blob: () => read(blob, entry, signal) });
    }
    return out;
  }

  async function read(blob, e, signal) {
    if (e.encrypted) throw new MH.MHError('encrypted', 'zip: encrypted');
    const head = await view(blob, e.offset, e.offset + 30);
    if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL) throw bad('damaged');
    const from = e.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const data = blob.slice(from, from + e.packed);
    if (data.size !== e.packed) throw bad('cut off');
    let out = data;
    if (e.method === 8) out = await inflate(data, e.size, signal);
    else if (e.method !== 0) throw bad(`method ${e.method}`);
    if (out.size !== e.size || await MH.crcOf(out) !== e.crc) throw bad('damaged');
    return out;
  }

  async function inflate(data, size, signal) {
    let got = 0;
    const out = MH.collect({ inMemory: 1 << 20 }); // a folder may hold hundreds of files
    const reader = data.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    try {
      for (;;) {
        if (signal?.aborted) throw new MH.MHError('cancelled');
        const { done, value } = await reader.read();
        if (done) break;
        got += value.length;
        if (got > size) throw bad('larger than it says');
        await out.write(value);
      }
    } catch (e) {
      reader.cancel().catch(() => {});
      await out.drop();
      throw typeof e.code === 'string' ? e : bad('damaged');
    }
    return out.done();
  }

  Object.assign(MH, { unzip, CP862 });
})(self.MH = self.MH || {});
