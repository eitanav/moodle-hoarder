// What of lib/moodle.js and lib/activities.js works without a page. The rest is
// tested in Chromium: tests/e2e/moodle-activities.test.mjs and tests/real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadMH } from './_load.mjs';
const root = new URL('../../', import.meta.url), read = (f) => readFileSync(new URL(f, root), 'utf8');
const MH = loadMH('i18n.js', 'strings/activities.js', 'lib/util.js', 'lib/net.js', 'lib/site.js', 'lib/dates.js', 'lib/moodle.js', 'lib/activities.js');
vm.runInThisContext(read('settings.js'));

test('texts of the files: every key is used, every used key exists', () => {
  const code = read('lib/moodle.js') + read('lib/activities.js');
  const used = new Set([...code.matchAll(/'(act\.[\w.]+)'/g)].map((m) => m[1]));
  for (const k of used) assert.ok(MH_STRINGS[k], `missing: ${k}`);
  for (const k of Object.keys(MH_STRINGS)) if (k.startsWith('act.')) assert.ok(used.has(k.replace('|1', '')), `unused: ${k}`);
});

test('every type has a name, a default and a picture', () => {
  const icons = read('ui/dom.js');
  for (const type of Object.keys(SETTINGS_DEFAULTS.fileTypes)) { assert.ok(MH_STRINGS[`ft.${type}`], type); assert.match(icons, new RegExp(`\\b${type}: '`), type); }
  for (const type of Object.keys(MH.activities)) assert.ok(type in SETTINGS_DEFAULTS.fileTypes, type);
  const on = (type, settings = SETTINGS_DEFAULTS) => MH.defaultChecked({ type }, settings);
  for (const type of ['quiz', 'forum', 'glossary', 'wiki', 'coursepage', 'resource', 'assign']) assert.ok(on(type) && on(type, null), type);
  for (const type of ['lesson', 'choice', 'feedback', 'workshop', 'h5pactivity', 'data', 'other']) assert.ok(!on(type) && !on(type, null), type);
  assert.ok(on('lesson', { fileTypes: { lesson: true } }));
});

test('never more than five requests at once, and a failed one makes room', async () => {
  let now = 0, most = 0, done = 0;
  MH.fetchRetry = async (url) => {
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 5));
    if (/7/.test(url)) { now--; throw new MH.MHError('network', 'x'); }
    return { ok: true, status: 200, url, headers: new Headers({ 'Content-Type': 'application/pdf' }) };
  };
  MH.bodyBlob = async () => { await new Promise((r) => setTimeout(r, 5)); now--; return new Blob(['x']); };
  await Promise.all(Array.from({ length: 40 }, (_, i) => MH.fetchFile(`https://moodlearn.ariel.ac.il/pluginfile.php/1/x/${i}.pdf`, {}).then(() => done++, () => {})));
  assert.equal(most, 5); assert.equal(done, 36); assert.equal(now, 0);
  await MH.fetchFile('https://moodlearn.ariel.ac.il/pluginfile.php/1/x/a.pdf', {}); // still works
});

test('the code has no address that starts, answers or changes something', () => {
  const code = (read('lib/moodle.js') + read('lib/activities.js')).replace(/^\s*\/\/.*$/gm, '');
  for (const bad of [/startattempt/, /processattempt/, /method:\s*'POST'/, /mod\/lesson\/(?:continue|lesson)\.php/, /mod\/scorm/, /sesskey/, /mode=(?!letter)/, /perpage=/, /[?&]o=/]) assert.doesNotMatch(code, bad);
});

test('a picture or a link in a post cannot make the extension open an activity', () => {
  const M = 'https://moodlearn.ariel.ac.il', ok = MH.moodlePage.isFileAddress;
  for (const u of ['/pluginfile.php/5/a.png', '/pluginfile.php?file=/5/a.png', '/moodle4.5/pluginfile.php/5/index.php.png', '/webservice/pluginfile.php/5/a.png', '/theme/image.php/boost/core/1/i', '/filter/tex/pix.php/abc.gif', '/logo.png']) assert.ok(ok(M + u), u);
  for (const u of ['/mod/lesson/view.php?id=5', '/mod/lesson/view.php/pluginfile.php/a.png', '/mod/lesson/view%2Ephp?id=5', '/mod/lesson/view%2ephp/a.png', '/MOD/quiz/startattempt.PHP?x=pluginfile.php/1', '/login/logout.php']) assert.ok(!ok(M + u), u);
  assert.ok(!ok('https://evil.example/pluginfile.php/5/a.png')); assert.ok(!ok('javascript:alert(1)'));
});

test('Hebrew that opens with a Latin word still reads from right to left', () => {
  const rtl = MH.moodlePage.startsLatin;
  for (const s of ['H5P בלי הורדה', 'PDF של ההרצאה.', '1. HTML הוא שפת סימון']) assert.ok(rtl(s), s);
  for (const s of ['מאמר על HTML', 'Working memory (זיכרון עבודה) is limited', 'Baddeley 2000', '', '12']) assert.ok(!rtl(s), s);
});
