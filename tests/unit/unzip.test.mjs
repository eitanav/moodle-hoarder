import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadMH, ALL } from './_load.mjs';
const MH = loadMH(...ALL, 'lib/unzip.js');

// Archives made by Python, i.e. by code that is not ours.
function python(code) {
  const dir = mkdtempSync(join(tmpdir(), 'mhunzip-'));
  try {
    execFileSync('python3', ['-I', '-c', `import sys,zipfile,struct,zlib\nfrom zipfile import *\nf=sys.argv[1]\n${code}`, join(dir, 'a.zip')]);
    return new Blob([readFileSync(join(dir, 'a.zip'))]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const names = async (blob, o) => (await MH.unzip(blob, o)).map((e) => e.path);
const text = async (e) => (await e.blob()).text();

test('what buildZip writes comes back, Hebrew names included', async () => {
  const files = [['01 - שיעור/מצגת.pdf', 'א'.repeat(5000)], ['a.txt', 'hello'], ['empty.txt', '']];
  const got = await MH.unzip(await MH.buildZip(files.map(([path, s]) => ({ path, blob: new Blob([s]) }))));
  assert.deepEqual(got.map((e) => e.path), files.map((f) => f[0]));
  for (let i = 0; i < files.length; i++) assert.equal(await text(got[i]), files[i][1]);
});
test('deflate, folders, UTF-8 names, a comment and something before the archive', async () => {
  const zip = python(`
z=ZipFile(f,'w',ZIP_DEFLATED);z.writestr('תיקייה/','');z.writestr('תיקייה/קובץ א.txt','שלום '*20000);z.writestr('b.txt','x');z.comment=b'PK\\x05\\x06 made by hand';z.close()`);
  for (const blob of [zip, new Blob(['MZ stub', zip])]) {
    const got = await MH.unzip(blob);
    assert.deepEqual(got.map((e) => e.path), ['תיקייה/קובץ א.txt', 'b.txt']);
    assert.equal(await text(got[0]), 'שלום '.repeat(20000));
  }
});
test('sizes that are known only at the end (data descriptors), as Moodle writes them', async () => {
  const zip = python(`
class Pipe:
  def __init__(s,o): s.o=o
  def write(s,b): return s.o.write(b)
  def flush(s): s.o.flush()
z=ZipFile(Pipe(open(f,'wb')),'w',ZIP_DEFLATED);z.writestr('א.txt','abc'*1000);z.writestr('ב.txt','d');z.close()`);
  const got = await MH.unzip(zip);
  assert.equal(await text(got[0]), 'abc'.repeat(1000)); assert.equal(await text(got[1]), 'd');
});
test('ZIP64 records and more than 65535 entries', async () => {
  const one = await MH.unzip(python(`
z=ZipFile(f,'w')
with z.open('big.txt','w',force_zip64=True) as o: o.write(b'hi')
z.close()`));
  assert.equal(await text(one[0]), 'hi');
  const many = python(`
z=ZipFile(f,'w')
for i in range(65540): z.writestr('f%d'%i,'')
z.close()`);
  assert.equal((await MH.unzip(many, { limitFiles: 1e5 })).length, 65540);
  await assert.rejects(MH.unzip(many), /too many/);
});
test('names in the old Hebrew code pages', async () => {
  const legacy = (enc) => python(`
z=ZipFile(f,'w');z.writestr('XXXX XXX.txt','x');z.close()
b=open(f,'rb').read().replace(b'XXXX XXX','שיעו מבא'.encode('${enc}'));open(f,'wb').write(b)`);
  assert.deepEqual(await names(legacy('cp862')), ['שיעו מבא.txt']);
  assert.deepEqual(await names(legacy('cp1255')), ['שיעו מבא.txt']);
  assert.equal(MH.CP862.length, 128);
});
test('paths never lead out of the folder', async () => {
  const zip = python(`
z=ZipFile(f,'w')
for n in ['../../etc/passwd','/abs.txt','C:\\\\win\\\\x.txt','a/./b/../c.txt','..','ok.txt']: z.writestr(n,'x')
z.close()`);
  assert.deepEqual(await names(zip), ['etc/passwd', 'abs.txt', 'win/x.txt', 'a/b/c.txt', 'ok.txt']);
});
test('encrypted, damaged, cut off and lying archives are refused', async () => {
  const good = python(`z=ZipFile(f,'w',ZIP_DEFLATED);z.writestr('a.txt','abc'*9999);z.close()`), bytes = new Uint8Array(await good.arrayBuffer());
  const patch = (fn) => { const b = bytes.slice(); fn(b, new DataView(b.buffer)); return new Blob([b]); };
  const cd = bytes.length - 22 - 46 - 5;
  const locked = await MH.unzip(patch((b) => { b[cd + 8] |= 1; }));
  assert.equal(locked[0].encrypted, true);
  await assert.rejects(locked[0].blob(), (e) => e.code === 'encrypted');
  // Says 100 bytes, unpacks to 30 KB.
  await assert.rejects((await MH.unzip(patch((b, v) => v.setUint32(cd + 24, 100, true))))[0].blob(), /larger/);
  await assert.rejects((await MH.unzip(patch((b) => { b[60] ^= 0xff; })))[0].blob(), /damaged/);
  await assert.rejects((await MH.unzip(patch((b, v) => v.setUint16(cd + 10, 12, true))))[0].blob(), /method 12/);
  await assert.rejects(MH.unzip(good.slice(0, good.size - 30)), /not an archive/);
  await assert.rejects(MH.unzip(good.slice(40)), /damaged/);
  await assert.rejects(MH.unzip(new Blob(['%PDF-1.4'])), /not an archive/);
  await assert.rejects(MH.unzip(new Blob([])), /not an archive/);
  await assert.rejects(MH.unzip(good, { limitBytes: 1000 }), /too large/);
});
