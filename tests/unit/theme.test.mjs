// Computes the contrast of every pair the design system uses, in all eight
// combinations of palette and mode, from the CSS itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { loadMH } from './_load.mjs';
const root = new URL('../../', import.meta.url);
const css = readFileSync(new URL('ui/theme.css', root), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const rules = [...css.matchAll(/(:root[^{},]*)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ sel: sel.trim(), vars: Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()])) }));
function tokens(campus, mode) {
  const out = {};
  const hit = (sel) => [...sel.matchAll(/\[data-(\w+)="(\w+)"\]/g)].every(([, k, v]) => ({ campus, mode })[k] === v);
  const weight = (sel) => (sel.match(/\[/g) || []).length;
  // The reduced-motion block has the same selector as the base one, but only durations.
  for (const r of rules.filter((x) => hit(x.sel)).sort((a, b) => weight(a.sel) - weight(b.sel))) for (const [k, v] of Object.entries(r.vars)) if (!(k.startsWith('--dur') && out[k])) out[k] = v;
  return out;
}
const read = (s) => {
  const hex = s.match(/^#([0-9a-f]{6})$/i)?.[1];
  if (hex) return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(1);
  const m = s.match(/^rgba\(([^)]+)\)$/);
  assert.ok(m, `not a colour: ${s}`);
  return m[1].split(',').map(Number);
};
const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
const light = (c) => { const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const x = light(a), y = light(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const PAGE = ['--bg-canvas', '--bg-surface', '--bg-subtle', '--bg-inset', '--bg-hover', '--bg-active'];
const RESTING = PAGE.slice(0, 5);
// [front, backgrounds, needed ratio, what the background lies on]
const PAIRS = [
  ['--text-primary', PAGE, 4.5], ['--text-secondary', PAGE, 4.5], ['--text-muted', PAGE, 4.5], ['--accent-text', PAGE, 4.5],
  ['--accent-on-solid', ['--accent-solid', '--accent-solid-hover', '--accent-solid-active'], 4.5],
  ...['success', 'warn', 'danger'].flatMap((s) => [[`--status-${s}-fg`, [`--status-${s}-bg`], 4.5], [`--status-${s}-fg`, RESTING, 4.5], ['--status-on-solid', [`--status-${s}-solid`], 4.5], [`--status-${s}-solid`, ['--bg-canvas', '--bg-surface', '--bg-subtle'], 3], ['--text-primary', [`--status-${s}-bg`], 4.5], ['--text-secondary', [`--status-${s}-bg`], 4.5]]),
  ['--status-on-solid', ['--status-danger-solid-hover'], 4.5],
  ['--accent-on-soft', ['--accent-soft'], 4.5], ['--accent-text', ['--accent-soft'], 4.5], ['--text-primary', ['--accent-soft'], 4.5], ['--text-muted', ['--accent-soft'], 4.5],
  ['--mark-ink', ['--mark'], 4.5], ['--bg-canvas', ['--text-primary'], 4.5],
  ['--focus-ring', [...PAGE, '--accent-soft'], 3],
  ['--accent-edge', RESTING, 3], ['--border-control', ['--bg-canvas', '--bg-surface', '--bg-subtle', '--bg-inset'], 3], ['--border-strong', RESTING, 3],
];

for (const campus of ['boost', 'ariel', 'bgu', 'tau']) {
  for (const mode of ['light', 'dark']) {
    test(`contrast: ${campus}, ${mode}`, () => {
      const v = tokens(campus, mode), low = [];
      for (const [front, backs, need] of PAIRS) {
        for (const back of backs) {
          // A see-through tint is measured on everything it can lie on.
          for (const under of read(v[back])[3] < 1 ? ['--bg-canvas', '--bg-surface', '--bg-subtle'] : [back]) {
            const bg = over(read(v[back]), read(v[under])), r = ratio(over(read(v[front]), bg), bg);
            if (r < need) low.push(`${front} on ${back}${under === back ? '' : ` over ${under}`}: ${r.toFixed(2)}, needs ${need}`);
          }
        }
      }
      assert.deepEqual(low, []);
    });
  }
}
test('a palette changes colours only', () => {
  const allowed = /^--(?:brand-mark|accent-[\w-]+|focus-ring)$/;
  for (const r of rules.filter((x) => /data-campus/.test(x.sel))) assert.deepEqual(Object.keys(r.vars).filter((k) => !allowed.test(k)), [], r.sel);
  const names = (sel) => Object.keys(rules.find((r) => r.sel === sel).vars).sort();
  for (const c of ['ariel', 'bgu', 'tau']) assert.deepEqual(names(`:root[data-campus="${c}"]`), names(`:root[data-mode="dark"][data-campus="${c}"]`));
});
test('the colours of saved pages are those of the extension', () => {
  const { campus } = loadMH('lib/campus.js');
  for (const c of campus.PALETTES) {
    for (const [i, mode] of ['light', 'dark'].entries()) {
      const v = tokens(c, mode), list = campus.colours(c, i).split(';').map((x) => x.split(':'));
      assert.ok(list.length > 25);
      for (const [k, x] of list) assert.equal(x, v[k], `${c} ${mode} ${k}`);
    }
  }
});
test('the palette cards in the settings show the real colours', () => {
  const options = readFileSync(new URL('options.css', root), 'utf8');
  for (const [, c, solid, soft] of options.matchAll(/\.palette\[data-campus="(\w+)"\] \{ --p-solid: (#\w+); --p-soft: (#\w+)/g)) assert.deepEqual([solid, soft], [tokens(c, 'light')['--accent-solid'], tokens(c, 'light')['--accent-soft']], c);
});
test('dark mode never reaches paper', () => {
  assert.doesNotMatch(css.replace(/@media screen \{[\s\S]*?\n\}/, ''), /data-mode="dark"/);
});

// ----- What the pages do with the tokens -----
const sheets = ['popup.css', 'options.css', 'study.css', 'personal.css', ...readdirSync(new URL('ui/', root)).filter((f) => f.endsWith('.css')).map((f) => `ui/${f}`)].filter((f) => existsSync(new URL(f, root)));
const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
// A few are set from code: the width of a grid, the length of a bar.
for (const d of ['ui/', 'study/', 'options/', 'personal/']) {
  if (existsSync(new URL(d, root))) for (const f of readdirSync(new URL(d, root)).filter((x) => x.endsWith('.js'))) for (const [, name] of readFileSync(new URL(d + f, root), 'utf8').matchAll(/['"`;](--[\w-]+)\s*['":]/g)) defined.add(name);
}
for (const f of sheets) {
  const text = readFileSync(new URL(f, root), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  test(`${f}: only tokens that exist, and no letters in a fill colour`, () => {
    const own = new Set([...text.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    for (const [, name] of text.matchAll(/var\((--[\w-]+)/g)) assert.ok(defined.has(name) || own.has(name), name);
    assert.deepEqual([...text.matchAll(/(?<![\w-])color:\s*var\(--(?:ac|accent-solid|ac-strong|accent-edge)\)/g)].map((m) => m[0]), [], 'orange letters on white: use --accent-text');
  });
}
