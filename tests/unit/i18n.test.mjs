import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
const root = new URL('../../', import.meta.url);
globalThis.self = globalThis;
for (const f of ['i18n.js', ...readdirSync(new URL('strings/', root)).map((x) => `strings/${x}`)]) vm.runInThisContext(readFileSync(new URL(f, root), 'utf8'));
const S = globalThis.MH_STRINGS;

const files = ['popup.js', 'options.js', 'study.js', 'study.html', 'offscreen.js', 'offscreen-ai.js', 'content_dashboard.js', 'personal.js', 'personal.html', ...['ai', 'bg', 'ui', 'dev', 'lib', 'study', 'options', 'personal'].flatMap((d) => readdirSync(new URL(d + '/', root)).filter((f) => f.endsWith('.js')).map((f) => `${d}/${f}`))];
const code = files.map((f) => readFileSync(new URL(f, root), 'utf8')).join('\n');

test('every string has both languages with the same placeholders', () => {
  for (const [k, v] of Object.entries(S)) {
    assert.equal(v.length, 2, k);
    assert.ok(v[0] && v[1], k);
    const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
    assert.equal(vars(v[0]), vars(v[1]), k);
  }
});
test('exactly one has its own wording', () => {
  assert.equal(translate('he', 'course.go', { n: 1 }), 'הורדת פריט אחד');
  assert.equal(translate('he', 'course.go', { n: 2 }), 'הורדת 2 פריטים');
  assert.equal(translate('en', 'dash.count.hidden', { n: 1 }), 'One hidden task');
});
test('every key used in the code exists', () => {
  const used = [...code.matchAll(/\bt\(\s*'([\w.-]+)'/g), ...code.matchAll(/data-i18n="([\w.-]+)"/g)].map((m) => m[1]).filter((k) => !k.endsWith('.'));
  assert.ok(used.length > 80);
  for (const k of used) assert.ok(S[k], `missing: ${k}`);
});
test('error codes raised by the Zoom code have a text', () => {
  const codes = [...code.matchAll(/new MHError\('([\w-]+)'/g), ...code.matchAll(/rec\.error = '([\w-]+)'/g)].map((m) => m[1]);
  for (const c of new Set(codes)) if (!['cancelled', 'auth', 'no-file', 'empty', 'resolver-busy', 'unsupported', 'encrypted', 'broken'].includes(c)) assert.ok(S[`zerr.${c}`] || S[`err.${c}`], `missing: zerr.${c}`);
});
test('option rows and choices have a text', () => {
  for (const [, key, seg] of code.matchAll(/key: '(\w+)'(?:, seg: \[([^\]]+)\])?/g)) {
    assert.ok(S[`set.${key}`] && S[`set.${key}.hint`], key);
    for (const m of (seg || '').matchAll(/'([\w-]+)'/g)) assert.ok(S[`set.${key}.${m[1]}`], `${key}.${m[1]}`);
  }
});
test('no emoji and no unused strings', () => {
  const dynamic = /^(site\.name|me\.(?:tab|kind|col|status|skip|state|rule|feast)|look|ex\.(?:sure|view|topics)|sum\.empty|pack\.type|zerr|merr|set|ft|opt|hl\.cat|job|notif|err|deadlines|tag|disc|tab|cd\.nav|cd\.f|qz\.when)\./;
  for (const [full, v] of Object.entries(S)) {
    const k = full.replace('|1', '');
    assert.ok(!/\p{Extended_Pictographic}/u.test(v.join('')), k);
    if (!dynamic.test(k)) assert.ok(code.includes(`'${k}'`) || code.includes(`"${k}"`), `unused: ${k}`);
  }
});
