// The look, as far as a machine can check it: right colours from the first
// frame, everything reachable by keyboard, nothing wider than its window.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { withBrowser, until, readZip } from './harness.mjs';

const COURSE = 'https://moodlearn.ariel.ac.il/course/view.php?id=101';
const look = (p) => p.evaluate(() => { const r = document.documentElement; return `${r.dataset.campus} ${r.dataset.mode}`; });
const settings = (b, s) => b.evalSw((s) => chrome.storage.local.set({ settings: { rev: 1, ...s } }), s);
const page = async (b, name, size = [1280, 800]) => {
  const p = await b.context.newPage();
  p.on('pageerror', (e) => b.logs.push(`[page crash] ${e.message}`));
  await p.setViewportSize({ width: size[0], height: size[1] });
  await p.goto(`chrome-extension://${b.id}/${name}`);
  return p;
};
const ready = (p) => p.locator('#actions .btn.primary:not([disabled])').waitFor();
const wide = (p) => p.evaluate(() => {
  const w = document.documentElement.clientWidth;
  return document.documentElement.scrollWidth > w ? [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > w + 1 || r.left < -1); }).slice(0, 3).map((e) => `${e.tagName}.${e.className}`) : [];
});
const focus = (p) => p.evaluate(() => { const e = document.activeElement, c = getComputedStyle(e); return { on: `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}`, text: e.innerText || e.getAttribute('aria-label') || '', ring: c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) >= 2 }; });

describe('Design', { concurrency: 3 }, () => {
test('the colours of the Moodle in front, from the first frame', () => withBrowser(async (b) => {
  const course = await b.open(COURSE);
  await b.evalSw(() => chrome.storage.local.set({ mhDisclaimerAccepted: true }));
  // The popup may never show another palette, not even once, not even on the
  // first day.
  for (const nth of ['first', 'second']) {
  const p = await b.context.newPage();
  await p.addInitScript((u) => {
    const real = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (q) => (q.active ? (await real({})).filter((t) => t.url === u).slice(-1) : real(q));
    self.seen = [];
    const frame = () => { if (document.body && getComputedStyle(document.body).visibility !== 'hidden') self.seen.push(`${document.documentElement.dataset.campus} ${getComputedStyle(document.documentElement).getPropertyValue('--accent-solid').trim()} ${document.documentElement.dir}`); requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
  }, course.url());
  await p.goto(`chrome-extension://${b.id}/popup.html`); await ready(p);
  assert.deepEqual([...new Set(await p.evaluate(() => self.seen))], ['ariel #0E72ED rtl'], nth);
  await p.close();
  }
  // A page without a Moodle keeps the last one.
  assert.match(await look(await page(b, 'options.html')), /^ariel /);
}));

test('settings: palette by hand, by site, automatic again; light, dark, auto', () => withBrowser(async (b) => {
  await ready(await b.popup(await b.open(COURSE)));
  const p = await page(b, 'options.html');
  const is = (what) => until(async () => (await look(p)) === what, what, 5000);
  const saved = async () => (await b.store('settings')).settings || {};
  await is('ariel light');
  await p.locator('.palette[data-campus="tau"]').click(); await is('tau light');
  assert.equal((await saved()).campusAuto, false);
  await p.locator('.palette[data-campus="boost"]').click(); await is('boost light');
  await p.locator('#s-campusAuto').click(); await is('ariel light');
  await p.locator('.sites select').selectOption('bgu'); await is('bgu light');
  assert.deepEqual((await saved()).campusSites, { 'https://moodlearn.ariel.ac.il': 'bgu' });
  const pop = await b.popup(await b.open(COURSE)); await ready(pop);
  assert.match(await look(pop), /^bgu /);
  // The start page inside the ZIP follows the same choice.
  await pop.locator('#actions .btn.primary').click(); await b.job('course');
  assert.match(String(readZip((await b.file(/\.zip$/)).path)['index.html']), /--accent-solid:#9B3B00/);
  const mode = p.locator('input[name="s-theme"]'); // auto, light, dark
  await mode.nth(2).check({ force: true }); await is('bgu dark');
  await mode.nth(0).check({ force: true }); await is('bgu light');
  await p.emulateMedia({ colorScheme: 'dark' }); await is('bgu dark');
  // Paper is white whatever the screen shows.
  await p.emulateMedia({ media: 'print', colorScheme: 'dark' });
  assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-surface').trim()), '#FFFFFF');
}));

test('popup: size, keyboard only, closed items, folding', () => withBrowser(async (b) => {
  const p = await b.popup(await b.open(COURSE)); await ready(p);
  const box = await p.evaluate(() => { const r = document.body.getBoundingClientRect(); return [r.width, r.height]; });
  assert.ok(box[0] === 380 && box[1] <= 600, String(box));
  const seen = [];
  let first = '';
  for (let i = 0; i < 40; i++) {
    await p.keyboard.press('Tab');
    const f = await focus(p);
    if (f.on === 'body') break;
    if (first && `${f.on}|${f.text}|${i}` === first) break;
    assert.ok(f.ring, `no focus ring on ${f.on} ${f.text}`);
    seen.push(f.on);
    if (/הורדת/.test(f.text)) break;
  }
  assert.ok(seen.includes('a') || seen.includes('button'), seen.join());
  assert.match((await focus(p)).text, /הורדת/, 'the download button is reached');
  // A section closes with the keyboard, and then has no stops inside.
  const head = p.locator('.gh button').first(), inside = p.locator('.group').first().locator('li input');
  await head.focus(); await p.keyboard.press('Enter');
  assert.equal(await head.getAttribute('aria-expanded'), 'false');
  await until(async () => !(await inside.first().isVisible()), 'closed');
  await p.keyboard.press('Tab');
  assert.ok(!(await inside.first().evaluate((e) => e === document.activeElement)));
  // Three states of the box of a section.
  const all = p.locator('.gh input').nth(1), one = p.locator('.group').nth(1).locator('li input').first();
  await one.focus(); await p.keyboard.press('Space');
  assert.ok(await all.evaluate((e) => e.indeterminate) || !(await all.isChecked()));
  await all.focus(); await p.keyboard.press('Space');
  assert.ok(await all.isChecked() && await one.isChecked());
  assert.ok(await p.locator('.item.locked input').isDisabled());
}));

test('questions, messages and menus: focus in, Escape, focus back', () => withBrowser(async (b) => {
  const p = await page(b, 'options.html');
  await p.evaluate(() => {
    const go = MH.h('button', { id: 'try', onclick: async () => { self.answer = await MH.ask('בטוח? אי אפשר לבטל.', { yes: 'מחיקה', danger: true }); } }, 'x');
    const menu = MH.h('button', { id: 'try-menu', 'aria-expanded': 'false', onclick: () => MH.menu(menu, ['א', 'ב', 'ג'].map((label) => ({ label, run: () => { self.ran = label; } }))) }, 'm');
    document.body.prepend(go, menu);
  });
  await p.locator('#try').focus(); await p.keyboard.press('Enter');
  await p.locator('dialog.ask[open]').waitFor();
  assert.deepEqual([await p.locator('#ask-title').innerText(), await p.locator('#ask-text').innerText()], ['בטוח?', 'אי אפשר לבטל.']);
  assert.doesNotMatch((await focus(p)).text, /מחיקה/, 'starts on the harmless button');
  await p.keyboard.press('Escape');
  await until(() => p.evaluate(() => self.answer === false), 'no');
  assert.equal((await focus(p)).on, 'button#try');
  await p.keyboard.press('Enter'); await p.locator('dialog.ask .btn.danger').click();
  await until(() => p.evaluate(() => self.answer === true), 'yes');
  assert.equal(await p.locator('dialog').count(), 0);
  // The menu
  await p.locator('#try-menu').focus(); await p.keyboard.press('Enter');
  await p.locator('.menu').waitFor();
  assert.equal((await focus(p)).text, 'א');
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
  assert.equal((await focus(p)).text, 'א', 'goes round');
  await p.keyboard.press('ArrowUp'); assert.equal((await focus(p)).text, 'ג');
  await p.keyboard.press('Escape');
  await until(async () => (await p.locator('.menu').count()) === 0, 'menu gone');
  assert.equal((await focus(p)).on, 'button#try-menu');
  await p.keyboard.press('Enter'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter');
  await until(() => p.evaluate(() => self.ran === 'ב'), 'item ran');
}));

test('nothing scrolls sideways, at 200% zoom and in both languages; no motion when asked', () => withBrowser(async (b) => {
  const course = await b.open(COURSE);
  for (const uiLanguage of ['he', 'en']) {
    await settings(b, { uiLanguage });
    const pop = await b.popup(course); await ready(pop);
    await pop.setViewportSize({ width: 380, height: 600 });
    assert.deepEqual(await wide(pop), [], `popup ${uiLanguage}`);
    // A window of 1280 at 200% is 640 wide; 360 is the narrowest worth asking for.
    for (const name of ['options.html', 'study.html#exam', 'study.html#ask', 'study.html#summary', 'study.html#tasks', 'study.html#plan']) {
      const p = await page(b, name, [640, 400]);
      await p.locator('h1').first().waitFor(); await p.waitForTimeout(250);
      assert.deepEqual(await wide(p), [], `${name} ${uiLanguage} 640`);
      await p.setViewportSize({ width: 360, height: 640 });
      assert.deepEqual(await wide(p), [], `${name} ${uiLanguage} 360`);
      await p.close();
    }
    await pop.close();
  }
  const p = await b.popup(course); await ready(p); await p.emulateMedia({ reducedMotion: 'reduce' });
  const slow = await p.evaluate(() => [...document.querySelectorAll('*')].filter((e) => { const c = getComputedStyle(e); return [...c.transitionDuration.split(','), ...c.animationDuration.split(',')].some((x) => parseFloat(x) > 0.02); }).map((e) => e.className).slice(0, 3));
  assert.deepEqual(slow, []);
}));

test('study page: one main heading, no level skipped, the links stay in sight', () => withBrowser(async (b) => {
  const p = await page(b, 'study.html', [1280, 760]);
  await p.locator('h1').first().waitFor();
  await p.evaluate(async () => { for (let i = 0; i < 40; i++) await MH.idb.put('transcripts', { id: `r${i}`, topic: `קורס ${i % 9}`, date: `2026-11-${10 + i % 20}`, url: `https://zoom.us/rec/play/r${i}`, stars: {}, text: 'WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nזה יהיה במבחן\n' }); });
  for (const tab of ['exam', 'ask', 'summary', 'cards', 'cards?view=quiz', 'cards?view=stats', 'tasks', 'plan']) {
    await p.goto(`chrome-extension://${b.id}/study.html#${tab}`); await p.reload();
    await p.locator('h1').first().waitFor(); await p.waitForTimeout(150);
    if (tab === 'plan') { await p.locator('.empty .btn.primary').click(); await p.locator('.pl-field').first().waitFor(); }
    const levels = await p.evaluate(() => [...document.querySelectorAll('h1, h2, h3, h4')].filter((e) => e.getClientRects().length && e.closest('main')).map((e) => Number(e.tagName[1])));
    assert.equal(levels.filter((x) => x === 1).length, 1, `${tab}: ${levels}`);
    levels.reduce((was, x) => { assert.ok(x <= was + 1, `${tab}: ${levels}`); return x; });
    const seen = await p.evaluate(() => { const r = document.getElementById('toOptions').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.height >= 24; });
    assert.ok(seen, `${tab}: the settings are in sight below a long list`);
    // On paper the column at the side is gone, and so is its room.
    await p.emulateMedia({ media: 'print' });
    assert.ok(await p.evaluate(() => !document.querySelector('aside').getClientRects().length && document.getElementById('main').clientWidth > innerWidth * .9), `${tab}: print`);
    await p.emulateMedia({ media: 'screen' });
  }
}));

test('the bar in Moodle brings its own colours and touches nothing else', () => withBrowser(async (b) => {
  await settings(b, { deadlineHideMode: 'show' });
  const p = await b.open('https://moodlearn.ariel.ac.il/my/');
  const styles = () => p.evaluate(() => JSON.stringify([...document.querySelectorAll('body, body *')].filter((e) => !e.closest('[class^="mh-"], [data-mh-off]') && !e.matches('style, script')).map((e) => { const c = getComputedStyle(e); return [c.color, c.backgroundColor, c.font, c.margin, c.padding, c.borderColor]; })));
  await p.locator('.mh-btn').first().waitFor();
  const root = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent-solid'));
  assert.equal(root, '', 'no variables outside our own elements');
  const mine = await p.locator('.mh-row-controls').first().evaluate((e) => getComputedStyle(e).getPropertyValue('--accent-solid').trim());
  assert.equal(mine, '#0E72ED');
  const before = await styles();
  await p.evaluate(() => document.querySelectorAll('style').forEach((s) => { if (/\.mh-bar/.test(s.textContent)) s.disabled = true; }));
  assert.equal(await styles(), before);
}));
});
