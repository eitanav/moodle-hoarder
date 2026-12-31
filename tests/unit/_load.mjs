// The extension's lib files are classic scripts that attach to `self.MH`.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const root = new URL('../../', import.meta.url);
export function loadMH(...files) {
  globalThis.self = globalThis;
  globalThis.MH = {};
  for (const f of files) vm.runInThisContext(readFileSync(new URL(f, root), 'utf8'), { filename: f });
  return globalThis.MH;
}
export const ALL = ['lib/util.js', 'lib/net.js', 'lib/disk.js', 'lib/dates.js', 'lib/transcript.js', 'lib/highlights.js', 'lib/zip.js'];
