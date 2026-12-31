import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';

let stored = {};
globalThis.chrome = { storage: { local: { get: async (k) => Object.fromEntries([k].flat().filter((x) => x in stored).map((x) => [x, stored[x]])), set: async (o) => Object.assign(stored, o) } } };
globalThis.document = { documentElement: { dataset: {} } };
const { campus } = loadMH('lib/campus.js');
const auto = { campusAuto: true, campusTheme: 'boost', campusSites: {} };

test('known universities by host, including subdomains, and nobody who only looks like one', () => {
  assert.equal(campus.known('https://moodlearn.ariel.ac.il/my/'), 'ariel');
  assert.equal(campus.known('https://moodle.bgu.ac.il'), 'bgu');
  assert.equal(campus.known('https://moodle.tau.ac.il/course/view.php?id=3'), 'tau');
  assert.equal(campus.known('https://ariel.ac.il'), 'ariel');
  for (const u of ['https://moodle.huji.ac.il', 'https://ariel.ac.il.evil.com', 'https://notariel.ac.il', 'https://evil.com/?x=ariel.ac.il', 'https://user:ariel.ac.il@evil.com/', 'javascript:alert(1)', 'chrome://extensions', '', null, undefined]) assert.equal(campus.known(u), '', String(u));
});
test('order: the choice for this site, then a known site, then Moodle Original', () => {
  const own = { ...auto, campusSites: { 'https://moodlearn.ariel.ac.il': 'tau', 'https://moodle.huji.ac.il': 'bgu' } };
  assert.equal(campus.resolve('https://moodlearn.ariel.ac.il/my/', own), 'tau');
  assert.equal(campus.resolve('https://moodle.huji.ac.il/course/view.php?id=1', own), 'bgu');
  assert.equal(campus.resolve('https://moodle.bgu.ac.il/', own), 'bgu');
  assert.equal(campus.resolve('https://moodle.huji.ac.il/', auto), 'boost');
  assert.equal(campus.resolve('', auto), 'boost');
});
test('automatic off: one palette everywhere', () => {
  assert.equal(campus.resolve('https://moodlearn.ariel.ac.il', { ...auto, campusAuto: false, campusTheme: 'tau' }), 'tau');
  assert.equal(campus.resolve('https://moodlearn.ariel.ac.il', { ...auto, campusAuto: false, campusTheme: 'nonsense' }), 'boost');
});
test('a damaged setting does not get through', () => {
  assert.equal(campus.resolve('https://moodlearn.ariel.ac.il', { ...auto, campusSites: { 'https://moodlearn.ariel.ac.il': '"><script>' } }), 'ariel');
  assert.equal(campus.resolve('https://moodlearn.ariel.ac.il', {}), 'ariel');
  assert.equal(campus.resolve('https://moodlearn.ariel.ac.il'), 'ariel');
});
test('without a Moodle in the tab, the last one counts', async () => {
  stored = {};
  assert.equal(await campus.apply(auto), 'boost');
  await campus.apply(auto, 'https://moodle.tau.ac.il/my/');
  assert.equal(stored.mhCampusOrigin, 'https://moodle.tau.ac.il');
  assert.equal(await campus.apply(auto), 'tau');
  assert.equal(document.documentElement.dataset.campus, 'tau');
  assert.equal(campus.origin, 'https://moodle.tau.ac.il');
});
test('somebody who comes from 3.0 gets the colours of the last download', async () => {
  stored = { downloadHistory: [{ sourceUrl: 'https://ariel-ac-il.zoom.us/rec/1' }, { sourceUrl: 'https://moodlearn.ariel.ac.il/course/view.php?id=7' }] };
  assert.equal(await campus.apply(auto), 'ariel');
  stored = { downloadHistory: 'broken' };
  assert.equal(await campus.apply(auto), 'boost');
});
