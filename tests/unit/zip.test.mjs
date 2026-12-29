import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadMH, ALL } from './_load.mjs';
const MH = loadMH(...ALL);

test('crc32 reference value', () => assert.equal(MH.crc32(new TextEncoder().encode('123456789')), 0xcbf43926));

test('archive passes python zipfile and unzip checks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mhzip-'));
  try {
    const big = new Blob([new Uint8Array(3 << 20).fill(7), 'x']);
    const zip = await MH.buildZip([
      { path: 'a.txt', blob: new Blob(['hello']) }, { path: '01 - שיעור/מצגת.pdf', blob: big },
      { path: '00/copy.pdf', blob: big }, { path: 'empty.txt', blob: new Blob([]) },
    ]);
    const f = join(dir, 't.zip');
    writeFileSync(f, Buffer.from(await zip.arrayBuffer()));
    const out = execFileSync('python3', ['-I', '-c',
      'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None\nprint(len(z.namelist()),z.read("a.txt").decode(),z.infolist()[1].file_size)', f]).toString();
    assert.equal(out.trim(), '4 hello 3145729');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('more than 65535 entries uses ZIP64', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mhzip-'));
  try {
    const blob = new Blob(['x']);
    const zip = await MH.buildZip(Array.from({ length: 65540 }, (_, i) => ({ path: `f${i}`, blob })));
    const f = join(dir, 't.zip');
    writeFileSync(f, Buffer.from(await zip.arrayBuffer()));
    assert.equal(execFileSync('python3', ['-I', '-c', 'import sys,zipfile;print(len(zipfile.ZipFile(sys.argv[1]).namelist()))', f]).toString().trim(), '65540');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
