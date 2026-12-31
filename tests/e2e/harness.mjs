// Runs the unpacked extension in Chromium against the mock sites. All other
// addresses are unreachable, so a test run never leaves this computer.
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync, readdirSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMock } from './mock.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, what, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(100);
  }
}

// Chrome asks the user before giving an optional permission, and a test cannot
// answer. So: a copy of the extension that has these hosts from the start.
function granted(dir, hosts) {
  const copy = mkdtempSync(join(tmpdir(), 'mh-ext-'));
  cpSync(dir, copy, { recursive: true, filter: (p) => !/\/(?:\.git|dist|transcriber|native-host|store|tests|training)(?:\/|$)/.test(p) });
  const m = JSON.parse(readFileSync(join(copy, 'manifest.json'), 'utf8'));
  m.host_permissions.push(...hosts);
  writeFileSync(join(copy, 'manifest.json'), JSON.stringify(m));
  return copy;
}

export async function launch({ dir = fileURLToPath(new URL('../../', import.meta.url)), scale = 1, dark = false, again, moodle = '', grant } = {}) {
  if (grant) dir = granted(dir, grant);
  // `again` = what close({ keep: true }) returned: the same user, a new browser.
  const { mock, profile, downloads } = again || { mock: await startMock({ moodle }), profile: mkdtempSync(join(tmpdir(), 'mh-profile-')), downloads: mkdtempSync(join(tmpdir(), 'mh-downloads-')) };
  mkdirSync(join(profile, 'Default'), { recursive: true });
  if (!again) writeFileSync(join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false } }));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, env: { ...process.env, LC_ALL: 'C.UTF-8' }, // Hebrew file names need a UTF-8 locale
    viewport: { width: 1280, height: 860 }, deviceScaleFactor: scale, colorScheme: dark ? 'dark' : 'light', locale: 'he-IL', timezoneId: 'Asia/Jerusalem',
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`, '--no-proxy-server',
      `--host-resolver-rules=MAP *.ariel.ac.il 127.0.0.1:${mock.port}, MAP moodle.example.ac.il 127.0.0.1:${mock.port}, MAP *.zoom.us 127.0.0.1:${mock.port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
      `--ignore-certificate-errors-spki-list=${mock.spki}`],
  });
  const worker = async () => context.serviceWorkers()[0] || context.waitForEvent('serviceworker', { timeout: 30000 }); // the first start on a busy machine is slow
  // An open server would keep a test file that failed here running for ever.
  const sw = await worker().catch(async (e) => { await context.close().catch(() => {}); mock.close(); throw e; });
  const id = new URL(sw.url()).host;
  const logs = [];
  sw.on('console', (m) => logs.push(`[sw ${m.type()}] ${m.text()}`));
  // Playwright gives downloads random names; go back to Chrome's own behaviour.
  const page0 = context.pages()[0];
  const cdp = await context.browser()?.newBrowserCDPSession?.().catch(() => null) || await context.newCDPSession(page0);
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' }).catch((e) => logs.push('downloadBehavior: ' + e.message));

  const api = {
    context, mock, state: mock.state, id, logs, downloads,
    worker,
    evalSw: async (fn, arg) => (await worker()).evaluate(fn, arg),
    store: async (keys) => (await worker()).evaluate((k) => chrome.storage.local.get(k), keys),
    async open(url) { const p = await context.newPage(); await p.goto(url); return p; },
    // The popup, as a tab that believes `target` is the active one.
    async popup(target, { accept = true } = {}) {
      if (accept) await api.evalSw(() => chrome.storage.local.set({ mhDisclaimerAccepted: true }));
      const url = target.url();
      const p = await context.newPage();
      await p.setViewportSize({ width: 380, height: 600 });
      p.on('console', (m) => logs.push(`[popup ${m.type()}] ${m.text()}`));
      p.on('pageerror', (e) => logs.push(`[popup crash] ${e.message}`));
      await p.addInitScript((u) => {
        const real = chrome.tabs.query.bind(chrome.tabs);
        chrome.tabs.query = async (q) => (q.active ? (await real({})).filter((t) => t.url === u).slice(-1) : real(q));
      }, url);
      await p.goto(`chrome-extension://${id}/popup.html`);
      return p;
    },
    async job(key, want = ['done', 'error', 'cancelled', 'interrupted'], ms = 60000) {
      return until(async () => { const j = (await api.store(`mhJob_${key}`))[`mhJob_${key}`]; return j && want.includes(j.state) && j; }, `job ${key} -> ${want}`, ms);
    },
    async file(match, ms = 15000) {
      const name = await until(() => readdirSync(downloads).find((f) => match.test(f) && !/crdownload/.test(f)), `file ${match} (have: ${readdirSync(downloads)})`, ms);
      return { name, path: join(downloads, name), data: readFileSync(join(downloads, name)) };
    },
    async close({ keep = false } = {}) { await context.close().catch(() => {}); if (grant) rmSync(dir, { recursive: true, force: true }); if (keep) return { mock, profile, downloads }; mock.close(); for (const d of [profile, downloads]) if (existsSync(d)) rmSync(d, { recursive: true, force: true }); },
  };
  return api;
}

// Reads a ZIP with Python, i.e. with code that is not ours.
import { execFileSync } from 'node:child_process';
export function readZip(path) {
  const py = 'import sys,zipfile,json,base64\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(json.dumps({i.filename:base64.b64encode(z.read(i)).decode() for i in z.infolist()}))';
  const raw = JSON.parse(execFileSync('python3', ['-I', '-c', py, path], { maxBuffer: 1 << 28 }).toString());
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Buffer.from(v, 'base64')]));
}
// Stops the service worker the way Chrome does when it is idle too long.
export async function killWorker(b) {
  const page = await b.context.newPage();
  await page.goto(`chrome-extension://${b.id}/study.html`).catch(() => {});
  const cdp = await b.context.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await sleep(300);
  await page.close();
}
// Answers yes to every question the extension's own dialog asks (ui/overlay.js).
export async function sayYes(page) {
  const watch = () => new MutationObserver(() => document.querySelector('dialog.ask[open] .btn:last-child')?.click()).observe(document, { childList: true, subtree: true, attributeFilter: ['open'] });
  await page.addInitScript(watch);
  await page.evaluate(`(${watch})(), 0`).catch(() => {}); // the page may be open already
}
// One browser per test. Fails on any uncaught error in an extension page, and
// shows the browser's log when something goes wrong.
export async function withBrowser(fn, opts) {
  const b = await launch(opts);
  try {
    await fn(b);
    const crashes = b.logs.filter((l) => /crash/.test(l));
    if (crashes.length) throw new Error('an extension page crashed');
  } catch (e) { e.message += `\n--- log ---\n${b.logs.join('\n')}`; throw e; } finally { await b.close(); }
}
