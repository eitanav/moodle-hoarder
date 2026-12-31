// Builds the Chrome Web Store package:  node scripts/build-store.mjs
//   dist/store/                             the folder, for "Load unpacked"
//   dist/moodle-hoarder-store-<version>.zip the file to upload
// The store version has no self-update, no debugger and no fixed key. What is
// left out is marked in the sources: the dev/ folder, "// dev-only" lines, and
// dev:start ... dev:end blocks. The same marks with "video" are the download of
// Zoom videos, which the store version does not have either, and with "personal"
// the personal area (grades, timetable, exams), which it has only with
//   node scripts/build-store.mjs --with-personal
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url)), out = join(root, 'dist/store');
const INCLUDE = ['_locales', 'ai', 'bg', 'icons', 'inject', 'lib', 'options', 'strings', 'study', 'ui', 'vendor', 'LICENSE', 'manifest.json', 'background.js', 'content_dashboard.js', 'i18n.js', 'offscreen.html', 'offscreen.js', 'offscreen-ai.js', 'options.css', 'options.html', 'options.js', 'popup.css', 'popup.html', 'popup.js', 'settings.js', 'study.css', 'study.html', 'study.js', 'theme-bootstrap.js'];

const withPersonal = process.argv.includes('--with-personal');
const PERSONAL = ['personal', 'personal.html', 'personal.css', 'personal.js', 'strings/personal.js', 'lib/grades.js', 'lib/table-reader.js', 'lib/timetable.js'];
const LEFT_OUT = ['dev', 'video', ...(withPersonal ? [] : ['personal'])];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of new Set([...INCLUDE, ...(withPersonal ? PERSONAL : [])])) cpSync(join(root, f), join(out, f), { recursive: true });
if (!withPersonal) for (const f of PERSONAL) rmSync(join(out, f), { recursive: true, force: true });

const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
for (const p of walk(out).filter((x) => /\.(?:js|html)$/.test(x))) {
  const before = readFileSync(p, 'utf8');
  const after = LEFT_OUT.reduce((s, x) => s.replace(new RegExp(`^[^\\n]*// ${x}-only\\n`, 'gm'), '').replace(new RegExp(`<!-- ${x}:start -->[\\s\\S]*?<!-- ${x}:end -->\\n?`, 'g'), '').replace(new RegExp(`^[ \\t]*// ${x}:start\\n[\\s\\S]*?// ${x}:end\\n`, 'gm'), ''), before);
  if (after !== before) writeFileSync(p, after);
}

const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
delete manifest.key;
manifest.permissions = manifest.permissions.filter((x) => !['debugger', 'nativeMessaging'].includes(x));
manifest.host_permissions = manifest.host_permissions.filter((x) => !/githubusercontent/.test(x));
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

// ----- Checks: a package that would fail in the store or on load stops here -----
const problems = [];
const files = walk(out).map((p) => relative(out, p).replaceAll('\\', '/'));
for (const f of files) {
  const s = /\.(?:js|html|json|css)$/.test(f) ? readFileSync(join(out, f), 'utf8') : '';
  if (new RegExp(`\\b(?:${LEFT_OUT.join('|')})[:-](?:start|end|only)`).test(s) || /dev\/|githubusercontent|chrome\.debugger|sendNativeMessage|native-host/.test(s)) problems.push(`${f}: developer code left in`);
  if (/getVideo|runVideos|fetchVideo|setReferer|clickPlay/.test(s)) problems.push(`${f}: video download left in`);
  if (!withPersonal && /personal\.html|mh-personal|MH\.(?:grades|vault|tableReader|timetable)\b/.test(s)) problems.push(`${f}: a trace of the personal area left in`);
  if (/\beval\(|new Function\(|<script[^>]+src=["']https?:/.test(s)) problems.push(`${f}: remote or generated code`);
  if (f.endsWith('.html')) for (const [, ref] of s.matchAll(/(?:src|href)="([^"#:]+)"/g)) if (!files.includes(ref)) problems.push(`${f}: missing ${ref}`);
}
const refs = [manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page, ...Object.values(manifest.icons), ...manifest.content_scripts.flatMap((c) => c.js), ...[...readFileSync(join(out, 'background.js'), 'utf8').matchAll(/'([\w/-]+\.js)'/g)].map((m) => m[1])];
for (const r of refs) if (!files.includes(r)) problems.push(`missing file: ${r}`);
for (const l of ['he', 'en']) {
  const m = JSON.parse(readFileSync(join(out, `_locales/${l}/messages.json`), 'utf8'));
  if (m.name.message.length > 75 || m.description.message.length > 132) problems.push(`${l}: name or description too long`);
}
if (problems.length) { console.error('Not packed:\n' + problems.join('\n')); process.exit(1); }

// Packed with the extension's own ZIP writer.
globalThis.self = globalThis; globalThis.MH = {};
for (const f of ['lib/util.js', 'lib/net.js', 'lib/zip.js']) vm.runInThisContext(readFileSync(join(root, f), 'utf8'));
const blob = await MH.buildZip(files.sort().map((f) => ({ path: f, blob: new Blob([readFileSync(join(out, f))]) })));
const zip = join(root, `dist/moodle-hoarder-store-${manifest.version}${withPersonal ? '-with-personal' : ''}.zip`);
writeFileSync(zip, Buffer.from(await blob.arrayBuffer()));
console.log(`${relative(root, zip)}  ${files.length} files, ${(blob.size / 1024).toFixed(0)} KB\npermissions: ${manifest.permissions.join(', ')}\nhosts: ${manifest.host_permissions.join(', ')}`);
