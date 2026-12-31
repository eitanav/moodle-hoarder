// News and the dashboard against a real Moodle, and staying connected against
// one with a very short session:
//   MH_MOODLE=http://127.0.0.1:8081 node --test tests/real/site.test.mjs
//   MH_MOODLE_SHORT=http://127.0.0.1:8082   the same site with
//     $CFG->sessiontimeout = 60 (and a session_file_save_path of its own)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sleep, until } from '../e2e/harness.mjs';
import { withMoodle, SITE, MOODLE } from './real.mjs';

const SHORT = process.env.MH_MOODLE_SHORT || '';
const skip = MOODLE ? false : 'set MH_MOODLE to run against a real Moodle';
const set = (b, s) => b.evalSw(async (x) => { for (const [k, v] of Object.entries(x)) await updateSetting(k, v); }, s);
const news = (b) => b.evalSw(async () => (await chrome.storage.local.get('mhNews')).mhNews);

test('real Moodle: news of two courses', { skip }, () => withMoodle(async (b, page) => {
  await set(b, { checkNews: true });
  await b.evalSw(() => chrome.storage.local.set({ 'mh-course-pins': ['2', '10'] }));
  const hits = b.state.hits.length;
  await page.goto(`${SITE}/my/`);
  const first = await until(async () => { const n = await news(b); return n?.at && n; }, 'the first check');
  assert.equal(first.error, ''); assert.deepEqual(Object.keys(first.courses), ['2', '10']);
  assert.equal(first.courses[2].name, 'מבוא למדעי הקוגניציה');
  assert.ok(first.base.courses[2].known.length > 10); assert.ok(Object.values(first.base.courses[2].grades).filter(Boolean).length >= 2, 'grades were read');
  assert.ok(!b.state.hits.slice(hits).some((h) => /course\/view\.php/.test(h)), 'without opening the course');
  assert.equal(await b.evalSw(() => chrome.action.getBadgeText({})), '');
  // As if two files and a grade were added since then, and one file replaced.
  await b.evalSw(async () => {
    const { mhNews: n } = await chrome.storage.local.get('mhNews'), c = n.base.courses[2];
    c.known = c.known.filter((id) => !['1', '2'].includes(id)); c.since = 1000; n.at = 0; n.base.deadlines = [];
    c.grades = Object.fromEntries(Object.keys(c.grades).map((k) => [k, undefined]));
    await chrome.storage.local.set({ mhNews: n });
  });
  await page.reload();
  const second = await until(async () => { const n = await news(b); return n?.at && n; }, 'the second check'), c = second.courses[2];
  assert.deepEqual(c.fresh.map((i) => i.name).sort(), ['הרצאה 1 - מבוא', 'סילבוס הקורס']);
  assert.ok(c.changed.length && c.changed.every((i) => !['1', '2'].includes(i.id)));
  assert.deepEqual(c.grades.find((g) => g.name === 'מטלה 1: ניתוח ניסוי'), { name: 'מטלה 1: ניתוח ניסוי', grade: '91', again: false });
  assert.ok(second.deadlines.length >= 1 && second.deadlines.every((d) => d.due > Date.now() && /^\w+:\d+$/.test(d.id)));
}));

const connected = (b) => b.evalSw((u) => fetch(u, { credentials: 'include' }).then((r) => !/\/login\//.test(r.url)), `${SITE}/user/preferences.php`);
test('real Moodle: a session of one minute lasts with a ping, and ends without', { skip: SHORT ? false : 'set MH_MOODLE_SHORT', timeout: 240000 }, async () => {
  const run = (keepSession) => withMoodle(async (b, page) => {
    await set(b, { keepSession });
    await page.goto(`${SITE}/my/courses.php`);
    await sleep(100000);
    const pings = b.state.hits.filter((h) => /core_session_touch/.test(h)).length;
    return { on: await connected(b), pings, warned: await page.locator('.modal.show').count() };
  }, { user: 'other', moodle: SHORT });
  const [kept, left] = await Promise.all([run(true), run(false)]);
  assert.deepEqual([kept.on, left.on], [true, false]);
  assert.ok(kept.pings >= 2 && kept.pings <= 4, `${kept.pings} pings`); assert.equal(left.pings, 0);
  assert.equal(kept.warned, 0, 'and Moodle has no reason to warn');
});

test('real Moodle: the dashboard, its times, and a hidden task', { skip }, () => withMoodle(async (b, page) => {
  await page.goto(`${SITE}/my/`);
  await page.locator('.mh-btn').first().waitFor();
  const p = await b.popup(page);
  await p.locator('#view .list').waitFor();
  const list = (await until(async () => (await b.store('deadlinesSnapshot')).deadlinesSnapshot, 'the list')).deadlines;
  assert.ok(list.length > 1, 'more than the week that the page shows'); assert.ok(list.every((d) => d.course && d.due && d.title && !/Overdue/.test(d.title)));
  // The page says the same, though the browser is in another time zone than the
  // user's profile. Moodle writes minutes, its service seconds.
  const filter = (name) => page.evaluate((n) => document.querySelector(`.block_timeline [data-filtername="${n}"]`).click(), name);
  await page.waitForLoadState('networkidle');
  await filter('all'); // Moodle remembers it, so it goes back below
  await until(async () => await page.locator('[data-region="view-dates"] .mh-btn').count() === list.length, 'all of them on the page');
  const shown = await p.evaluate(async (u) => {
    const [tab] = (await chrome.tabs.query({})).filter((x) => x.url === u), target = { tabId: tab.id };
    await chrome.scripting.executeScript({ target, files: ['lib/util.js', 'lib/dates.js', 'lib/deadlines.js'] });
    return (await chrome.scripting.executeScript({ target, func: () => MH.deadlines.readDeadlines() }))[0].result;
  }, page.url());
  const brief = (l) => l.map((d) => [d.id, d.title, d.course, Math.floor(d.due / 60000)]).sort();
  assert.deepEqual(brief(shown), brief(list));
  // Hidden in the timeline: gone from the calendar below as well.
  const row = page.locator('[data-region="view-dates"] [data-region="event-list-item"]').first(), id = (await row.locator('a[href*="/mod/"]').first().getAttribute('href')).match(/id=(\d+)/)[1];
  await page.evaluate(() => document.querySelector('[data-region="view-dates"] .mh-btn').click());
  await page.locator('.mh-bar').waitFor();
  assert.equal(await page.locator(`li[data-region="event-item"]:has(a[href*="id=${id}"])`).evaluateAll((l) => l.every((x) => getComputedStyle(x).display === 'none')), true);
  await filter('next7days'); await sleep(1500);
}));
