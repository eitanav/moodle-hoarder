import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function load(settings) {
  let store = settings ? { settings } : {};
  const chrome = { storage: { local: { get: async () => structuredClone(store), set: async (x) => { store = { ...store, ...structuredClone(x) }; }, remove: async () => { store = {}; } } } };
  const self = {};
  vm.runInNewContext(readFileSync(new URL('../../settings.js', import.meta.url), 'utf8'), { self, chrome, Object, Promise });
  return { ...self, stored: () => store.settings };
}
const plain = (x) => JSON.parse(JSON.stringify(x));

test('only what differs from the defaults is stored', async () => {
  const s = load();
  await Promise.all([s.updateSetting('compactMode', true), s.updateSetting('fileTypes', { ...s.SETTINGS_DEFAULTS.fileTypes, forum: false })]);
  assert.deepEqual(plain(s.stored()), { compactMode: true, fileTypes: { forum: false }, rev: 1 });
  const all = await s.getSettings();
  assert.equal(all.compactMode, true); assert.equal(all.fileTypes.forum, false); assert.equal(all.fileTypes.quiz, true); assert.ok(!('rev' in all));
  await s.updateSetting('compactMode', false);
  assert.deepEqual(plain(s.stored()), { fileTypes: { forum: false }, rev: 1 });
});

test('settings of 3.0: the new defaults arrive, the user\'s own choices stay', async () => {
  const old = { resource: true, folder: true, assign: true, url: true, page: false, book: true, quiz: true, lesson: true, scorm: true, h5pactivity: false, workshop: false, forum: false, chat: false, feedback: true, choice: false, wiki: true, glossary: false };
  const s = load({ zipLayout: 'flat', theme: 'dark', fileTypes: old });
  const check = async () => {
    const { zipLayout, theme, fileTypes: f } = await s.getSettings();
    assert.deepEqual([zipLayout, theme, f.page, f.feedback, f.wiki], ['flat', 'dark', false, true, true], 'chosen');
    assert.deepEqual([f.forum, f.glossary, f.lesson, f.h5pactivity, f.coursepage], [true, true, false, false, true], 'new defaults');
  };
  await check();
  await s.updateSetting('compactMode', true);
  await check();
  await s.updateSetting('fileTypes', { ...(await s.getSettings()).fileTypes, forum: false, resource: false });
  assert.deepEqual(plain(s.stored().fileTypes), { resource: false, page: false, feedback: true, forum: false });
  assert.equal((await s.getSettings()).fileTypes.forum, false, 'switched off after the upgrade: stays off');
});
