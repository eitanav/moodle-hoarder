// Renders icons/icon-*.png from icons/logo.svg (16 px: icons/logo-16.svg).
//   node scripts/make-icons.mjs
// To use another mark, replace those two files and run this again.
//
// Chrome does not tell an extension whether its toolbar is light or dark (the
// colour scheme a page reports is the system's, and a Chrome theme or an
// incognito window can differ), so the PNGs work on both: the dark box has a
// thin white rim, which shows on a dark toolbar and vanishes on a light one.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../', import.meta.url);
const RIM = { 16: 1, 32: 3, 48: 2.5, 128: 2 }; // in units of the drawing

const browser = await chromium.launch();
for (const size of [16, 32, 48, 128]) {
  const svg = readFileSync(new URL(`icons/${size === 16 ? 'logo-16' : 'logo'}.svg`, root), 'utf8');
  const box = svg.match(/<path class="box" d="([^"]+)"\/>/)[1];
  const rimmed = svg.replace('<path class="box"', `<path d="${box}" fill="#FFF" stroke="#FFF" stroke-width="${RIM[size] * 2}" stroke-linejoin="round"/><path class="box"`);
  const page = await browser.newPage({ viewport: { width: size, height: size }, colorScheme: 'light' });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${rimmed}`);
  await page.screenshot({ path: fileURLToPath(new URL(`icons/icon-${size}.png`, root)), omitBackground: true });
}
await browser.close();
