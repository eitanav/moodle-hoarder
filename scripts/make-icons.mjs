// Renders icons/icon-*.png from the SVG sources. Usage: node scripts/make-icons.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../', import.meta.url);
const browser = await chromium.launch();
for (const size of [16, 32, 48, 128]) {
  const svg = readFileSync(new URL(`store/assets/${size <= 32 ? 'icon-small' : 'icon'}.svg`, root), 'utf8');
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: new URL(`icons/icon-${size}.png`, root).pathname, omitBackground: true });
}
await browser.close();
