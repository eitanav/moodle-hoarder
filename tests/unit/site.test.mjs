import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
const MH = loadMH('lib/site.js'), S = MH.site;
const BGU = 'https://moodle.bgu.ac.il/moodle', TAU = 'https://moodle.tau.ac.il';

test('the address of a Moodle, from any address inside it', () => {
  for (const [url, base] of [
    ['https://moodlearn.ariel.ac.il/course/view.php?id=5#section-3', S.ARIEL], ['https://moodlearn.ariel.ac.il/', S.ARIEL], ['https://moodlearn.ariel.ac.il', S.ARIEL],
    [`${BGU}/course/view.php?id=5`, BGU], [`${BGU}/`, BGU], [`${BGU}/index.php`, BGU], [`${BGU}/pluginfile.php/12/mod_resource/content/1/course/my/a.pdf`, BGU], [`${BGU}/webservice/pluginfile.php/1/x`, BGU],
    [`${TAU}/2023/mod/resource/view.php?id=1`, `${TAU}/2023`], [`${TAU}/2023/?lang=en`, `${TAU}/2023`], [`${TAU}/my/`, TAU], [`${TAU}/my`, TAU],
    ['chrome://extensions', ''], ['', ''], ['nonsense', ''], [undefined, ''], ['file:///c:/course/view.php', ''],
  ]) assert.equal(S.baseOf(url), base, url);
});
test('ids of two Moodles never mix, and those of Ariel stay as they were', () => {
  const at = (base) => S.scoped(`${base}/course/view.php?id=101`, '101');
  assert.equal(at(S.ARIEL), '101');
  const all = [S.ARIEL, BGU, TAU, `${TAU}/2023`, 'https://old.ariel.ac.il'].map(at);
  assert.equal(new Set(all).size, all.length);
  assert.equal(at(BGU), 'moodle.bgu.ac.il/moodle:101');
  assert.equal(S.scoped(BGU, at(BGU)), at(BGU), 'twice is once');
  assert.equal(S.scoped(BGU, ''), ''); assert.equal(S.scoped(BGU, 7), 'moodle.bgu.ac.il/moodle:7');
  assert.equal(S.plainId(at(BGU)), '101'); assert.equal(S.plainId('101'), '101');
  assert.ok(S.owns(BGU, at(BGU)) && S.owns(S.ARIEL, '101') && !S.owns(BGU, '101') && !S.owns(TAU, at(BGU)) && !S.owns(S.ARIEL, at(BGU)));
  assert.equal(S.key('hiddenDeadlines', S.ARIEL), 'hiddenDeadlines'); assert.equal(S.key('hiddenDeadlines', `${BGU}/my/`), 'hiddenDeadlines@moodle.bgu.ac.il/moodle');
});
test('the site in use', () => {
  assert.equal(S.url, S.ARIEL); assert.equal(S.courseUrl(5), `${S.ARIEL}/course/view.php?id=5`);
  assert.equal(S.use(`${BGU}/my/`), BGU);
  assert.equal(S.host, 'moodle.bgu.ac.il'); assert.equal(S.courseUrl('moodle.bgu.ac.il/moodle:5'), `${BGU}/course/view.php?id=5`); assert.equal(S.page('/my/'), `${BGU}/my/`);
  assert.ok(S.isMoodle(`${BGU}/mod/quiz/view.php?id=1`)); assert.ok(!S.isMoodle('https://moodle.bgu.ac.il/other/x.html')); assert.ok(!S.isMoodle(`${TAU}/my/`));
  assert.ok(S.mayRead('https://moodle.bgu.ac.il/x.pdf')); assert.ok(S.mayRead('https://syllabus.ariel.ac.il/')); assert.ok(!S.mayRead('https://moodle.tau.ac.il/')); assert.ok(!S.mayRead('https://ariel.ac.il.evil.com/'));
  S.use(S.ARIEL); S.use('nonsense'); assert.equal(S.url, S.ARIEL);
});
test('an address someone typed', () => {
  assert.deepEqual(S.parse(' moodle.bgu.ac.il/moodle/course/view.php?id=9 '), { url: BGU });
  assert.deepEqual(S.parse('http://lemida.biu.ac.il/'), { url: 'https://lemida.biu.ac.il' });
  assert.deepEqual(S.parse('\u200fHTTPS://Moodle.TAU.ac.il/my/'), { url: TAU });
  for (const [text, error] of [['', 'empty'], ['moodle.example.com', 'domain'], ['https://ac.il.example.com', 'domain'], ['https://ac.il', 'domain'], ['אוניברסיטה', 'address'], ['javascript:alert(1)', 'address'], ['file:///etc', 'address'], ['tau', 'address'], ['https://x.ac.il:8443/', 'address']]) assert.deepEqual(S.parse(text), { error }, text);
});
test('what a page says about itself', () => {
  const html = 'x <script>//<![CDATA[\nvar M = {}; M.yui = {};\nM.cfg = {"wwwroot":"https:\\/\\/moodle.bgu.ac.il\\/moodle","sesskey":"aB1","sessiontimeout":"7200","a":{"b":1}};var yui1ConfigFn = 1;\n</script>';
  assert.deepEqual(S.readPage(html), { url: BGU, key: 'aB1', timeout: 7200, user: null });
  assert.equal(S.readPage('<p>wwwroot</p>'), null); assert.equal(S.readPage(''), null); assert.equal(S.readPage('"wwwroot":"javascript:alert(1)"'), null);
});
