// Another university's Moodle, staying connected, and what is new.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, withBrowser, until, readZip, sleep, killWorker } from './harness.mjs';

const M = 'https://moodlearn.ariel.ac.il', O = 'https://moodle.example.ac.il/moodle', OWN = 'moodle.example.ac.il/moodle';
const MAIN = '#actions .btn.primary', ready = (p) => p.locator(`${MAIN}:not([disabled])`).waitFor();
const grant = ['https://moodle.example.ac.il/*'];
const set = (b, s) => b.evalSw(async (x) => { for (const [k, v] of Object.entries(x)) await updateSetting(k, v); }, s);
const all = (b) => b.evalSw(() => chrome.storage.local.get(null));

// Chrome's own question cannot be answered in a test. The extension has the
// permission from the start here, and its pages are told that it has not.
const undecided = (b, answer = true) => b.context.addInitScript((yes) => {
  if (location.protocol !== 'chrome-extension:') return;
  const has = chrome.permissions.contains.bind(chrome.permissions), strange = (q) => q.origins?.some((o) => o.includes('example.ac.il'));
  chrome.permissions.contains = async (q) => (strange(q) && !localStorage.given ? false : has(q));
  chrome.permissions.request = async (q) => { self.asked = q; if (strange(q) && !yes) return false; localStorage.given = 1; return true; };
}, answer);

describe('another Moodle, staying connected, news', { concurrency: 3 }, () => {
test('a Moodle of another university: offered in the popup, and never mixed with the first one', () => withBrowser(async (b) => {
  await undecided(b);
  const course = await b.open(`${O}/course/view.php?id=101`);
  let p = await b.popup(course);
  await p.getByRole('heading', { name: 'זה מודל. להפעיל את התוסף כאן?' }).waitFor();
  assert.match(await p.locator('#view').innerText(), /moodle\.example\.ac\.il\/moodle[\s\S]*לא נבדק/);
  await p.locator(MAIN).click();
  await p.getByRole('heading', { name: 'מבוא לפיזיקה' }).waitFor();
  assert.deepEqual(await p.evaluate(() => self.asked), { origins: ['https://moodle.example.ac.il/*'] }, 'one site only');
  assert.equal((await all(b)).settings.moodleUrl, O);
  await ready(p); await p.locator(MAIN).click();
  assert.equal((await b.job('course', ['done'])).site, O);
  const z = readZip((await b.file(/פיזיקה\.zip$/)).path);
  assert.ok(Object.keys(z).some((n) => /מצגות השבוע/.test(n)), 'folders, whose address is made here, are found in the subfolder');
  assert.ok(!b.state.hits.some((h) => /GET moodlearn\.ariel/.test(h)), 'nothing was asked of the first university');
  await p.close();

  // The same number at the first university, which works as before.
  p = await b.popup(await b.open(`${M}/course/view.php?id=101`));
  await p.getByRole('heading', { name: 'מבוא למדעי הקוגניציה' }).waitFor();
  assert.ok(!(await p.locator('.head').innerText()).includes('לאחרונה'), 'not downloaded yet');
  await ready(p); await p.locator(MAIN).click();
  await until(async () => (await all(b)).seen_101, 'the first course'); await b.job('course', ['done']);
  const s = await all(b);
  assert.equal(s.seen_101.courseName, 'מבוא למדעי הקוגניציה'); assert.equal(s[`seen_${OWN}:101`].courseName, 'מבוא לפיזיקה');
  assert.deepEqual(Object.keys(s['mh-course-clicks']).sort(), ['101', `${OWN}:101`]);
  const sites = await b.evalSw(async () => (await MH.idb.all('docs')).map((d) => d.courseId));
  assert.ok(sites.every((x) => x === '101' || x.startsWith('moodle.example')));
  await p.close();
  // Pins and picks too.
  p = await b.popup(await b.open(`${O}/my/courses.php`));
  await p.locator('[aria-pressed]').first().waitFor();
  assert.ok(!(await p.locator('.list').innerText()).includes('קוגניציה'));
  await p.locator('li', { hasText: 'פיזיקה' }).locator('[aria-pressed]').click();
  assert.deepEqual((await all(b))['mh-course-pins'], [`${OWN}:101`]);
  // The settings' list of downloads knows both.
  const o = await b.open(`chrome-extension://${b.id}/options.html#history`);
  await o.locator('#history tbody tr').first().waitFor();
  assert.equal(await o.locator('#history tbody tr').count(), 2);
}, { grant }));

test('a look for news at one university leaves a download from another one alone', () => withBrowser(async (b) => {
  await set(b, { moodleUrl: O });
  const course = await b.open(`${O}/course/view.php?id=101`);
  const check = () => b.evalSw((site) => chrome.runtime.sendMessage({ to: 'offscreen', type: 'news-check', job: { site, key: '', lang: 'he', settings: {}, courses: [], last: null } }).then((r) => r?.ok), M);
  const names = async (meanwhile) => {
    const p = await b.popup(course);
    await ready(p); b.state.hits.length = 0;
    await b.evalSw(() => chrome.storage.local.remove('mhJob_course'));
    await p.locator(MAIN).click();
    await until(() => b.state.hits.some((h) => /mod\/folder/.test(h)), 'the download runs');
    const said = await meanwhile?.();
    const job = await b.job('course', ['done']);
    await p.close();
    return { said, files: job.files, failed: job.failed };
  };
  const alone = await names(), both = await names(check);
  assert.ok(alone.files > 10);
  assert.deepEqual(both, { ...alone, said: false });
  assert.equal(await check(), true, 'afterwards it may');
}, { grant }));

test('another Moodle: the dashboard, right-click menu and reminders follow the address', () => withBrowser(async (b) => {
  await set(b, { moodleUrl: O });
  await until(() => b.evalSw(async () => (await chrome.scripting.getRegisteredContentScripts()).some((x) => x.id === 'mh-dashboard')), 'the script is registered');
  const dash = await b.open(`${O}/my/`);
  await dash.locator('.mh-btn').first().waitFor();
  await dash.locator('.mh-btn').first().click();
  await until(async () => (await all(b))[`hiddenDeadlines@${OWN}`]?.length === 1, 'hidden there');
  assert.equal((await all(b)).hiddenDeadlines, undefined);
  const home = await b.open(`${M}/my/`);
  await home.locator('.mh-btn').first().waitFor();
  assert.equal(await home.locator('.mh-bar').count(), 0, 'the same assignment number is still shown at the first university');
  const p = await b.popup(dash);
  await ready(p);
  const s = await all(b);
  assert.ok(s[`deadlinesSnapshot@${OWN}`].deadlines.every((d) => d.url.startsWith(O))); assert.equal(s.deadlinesSnapshot, undefined);
  // Back to the first one: the old permission is given back, its script is gone.
  await b.evalSw(() => { self.gone = []; const real = chrome.permissions.remove.bind(chrome.permissions); chrome.permissions.remove = (q) => { gone.push(...q.origins); return real(q); }; });
  await b.evalSw(() => updateSetting('moodleUrl', SETTINGS_DEFAULTS.moodleUrl));
  await until(() => b.evalSw(async () => self.gone.length && !(await chrome.scripting.getRegisteredContentScripts()).length), 'given back');
  assert.deepEqual(await b.evalSw(() => self.gone), ['https://moodle.example.ac.il/*']);
}, { grant }));

const ping = (b, change = {}) => b.evalSw(async (c) => {
  const { mhPing } = await chrome.storage.session.get('mhPing');
  const min = 60000, now = Date.now();
  await chrome.storage.session.set({ mhPing: { ...mhPing, used: now - 6 * min, touched: now - 6 * min, ticked: now - 5 * min, ...Object.fromEntries(Object.entries(c).map(([k, ago]) => [k, now - ago * min])) } });
  await chrome.alarms.create('mh-ping', { when: Date.now() + 50 });
}, change);
const state = (b) => b.evalSw(async () => (await chrome.storage.session.get('mhPing')).mhPing);
const pings = (b) => b.state.hits.filter((h) => /core_session_touch/.test(h)).length;

test('staying connected: only when chosen, while a Moodle tab is open, within limits', () => withBrowser(async (b) => {
  b.state.ajax = (method) => (method === 'core_session_touch' ? true : null);
  const tab = await b.open(`${M}/my/courses.php`);
  assert.deepEqual(await b.evalSw(() => chrome.scripting.getRegisteredContentScripts()), [], 'nothing runs in Moodle until it is needed');
  await set(b, { keepSession: true });
  await until(async () => (await state(b))?.key === 'mockkey', 'the open page was read');
  assert.equal(await b.evalSw(async () => (await chrome.alarms.get('mh-ping')).periodInMinutes), 5);
  await ping(b); await until(() => pings(b) === 1, 'a ping');
  await until(async () => Date.now() - (await state(b)).touched < 5000, 'noted');
  await ping(b, { touched: 1 }); await sleep(600); assert.equal(pings(b), 1, 'not when Moodle was used a moment ago');
  // The computer slept.
  await ping(b, { ticked: 40 }); await until(async () => (await state(b)).stopped === 'sleep', 'stops');
  assert.equal(await b.evalSw(() => chrome.alarms.get('mh-ping').then((a) => !!a)), false);
  // Back at work: the user opens a page.
  await tab.reload(); await until(async () => (await state(b)).key, 'goes on');
  await ping(b, { used: 9 * 60 }); await until(async () => (await state(b)).stopped === 'limit', 'hours without the user');
  await tab.reload(); await until(async () => (await state(b)).key, 'goes on');
  assert.equal(pings(b), 1);
  // Logged out elsewhere.
  b.state.ajax = () => null; await ping(b); await until(async () => (await state(b)).stopped === 'logout', 'logged out');
  await tab.reload(); await until(async () => (await state(b)).key, 'goes on');
  b.state.loggedIn = false; await tab.reload(); await until(async () => (await state(b)).stopped === 'logout', 'the login page');
  b.state.loggedIn = true; await tab.goto(`${M}/my/courses.php`); await until(async () => (await state(b)).key, 'goes on');
  await tab.close();
  await ping(b); await until(async () => (await state(b)).stopped === 'closed', 'no tab');
  await set(b, { keepSession: false });
  await until(() => b.evalSw(async () => !(await chrome.scripting.getRegisteredContentScripts()).length), 'nothing left');
}));

test('a download that stopped at a login goes on after it', () => withBrowser(async (b) => {
  const course = await b.open(`${M}/course/view.php?id=101`);
  const p = await b.popup(course);
  await ready(p);
  b.state.loggedIn = false;
  await b.evalSw(() => { self.told = []; const create = chrome.notifications.create; chrome.notifications.create = (...a) => { self.told.push(a.at(-1).message); return create.apply(chrome.notifications, a); }; });
  await p.locator(MAIN).click();
  assert.equal((await b.job('course')).message, 'auth');
  // One quiet try in the background: the login page stays, so the tab closes.
  await until(() => b.context.pages().some((x) => /\/login\//.test(x.url())), 'a quiet try');
  await p.locator('.job.error', { hasText: 'אחרי כניסה ההורדה תמשיך לבד' }).waitFor();
  assert.equal(await p.locator('.job.error a', { hasText: 'כניסה למודל' }).getAttribute('href'), `${M}/my/`);
  await until(() => !b.context.pages().some((x) => /\/login\//.test(x.url())), 'closed again', 15000);
  await until(async () => (await b.evalSw(() => self.told)).length, 'the user is told');
  assert.deepEqual(await b.evalSw(() => self.told), ['החיבור למודל פג. אחרי כניסה ההורדה תמשיך לבד.']);
  await killWorker(b);
  b.state.loggedIn = true;
  await course.reload();
  assert.equal((await b.job('course', ['done'])).state, 'done');
  assert.equal(b.state.hits.filter((h) => /GET moodlearn.ariel.ac.il\/my\/$/.test(h)).length, 1);
}));

test('the university still knows the user: the download goes on without a word', () => withBrowser(async (b) => {
  // Moodle's own session ends; opening /my/ passes through the single sign-on.
  const p = await b.popup(await b.open(`${M}/course/view.php?id=101`));
  await ready(p);
  b.state.loggedIn = false;
  b.state.trap = (u) => { if (u.pathname === '/my/') b.state.loggedIn = true; };
  await p.locator(MAIN).click();
  assert.equal((await b.job('course', ['done'])).state, 'done');
  await until(() => !b.context.pages().some((x) => x.url() === `${M}/my/`), 'the tab is gone');
}));

test('a login on another host that ends in the middle stops the download, and no file is given up', () => withBrowser(async (b) => {
  await set(b, { moodleUrl: O, resumeAfterLogin: false });
  const p = await b.popup(await b.open(`${O}/course/view.php?id=104`)); // files only, and a file behind a login looks like a dropped connection
  await ready(p);
  b.state.trap = (u) => { if (/resource/.test(u.pathname)) b.state.other.sso = true; };
  await p.locator(MAIN).click();
  const j = await b.job('course', ['error', 'done']); assert.deepEqual([j.state, j.message], ['error', 'auth']);
  b.state.trap = null; b.state.other.sso = false;
  await p.locator('.job.error').getByRole('button', { name: 'המשך' }).click();
  const end = await b.job('course', ['done']); assert.deepEqual([end.files, end.failed], [3, 0]);
}, { grant }));

test('reminders: once for each deadline, not for a hidden one, and not for what was handed in', () => withBrowser(async (b) => {
  await set(b, { deadlineReminders: true });
  const hour = 3600, now = Math.floor(Date.now() / 1000), event = (id, at) => ({ id, name: `x${id}`, activityname: `מטלה ${id}`, timesort: at, url: `${M}/mod/assign/view.php?id=${id}`, course: { fullname: 'קורס' } });
  let events = [event(1, now + 5 * hour), event(2, now + 6 * hour), event(3, now + 30 * hour)];
  b.state.ajax = (name) => (/timesort/.test(name) ? { events } : undefined);
  await b.evalSw(() => { self.told = []; const real = chrome.notifications.create.bind(chrome.notifications); chrome.notifications.create = (o) => { told.push(o.message); return real(o); }; return chrome.storage.local.set({ hiddenDeadlines: ['assign:2'] }); });
  const ring = async () => { await b.evalSw(() => { told.length = 0; return chrome.alarms.create('mh-deadlines', { when: Date.now() + 50 }); }); await sleep(1200); return b.evalSw(() => told); };
  const my = await b.open(`${M}/my/`), p = await b.popup(my); await ready(p);
  const first = await ring(); assert.equal(first.length, 1); assert.match(first[0], /^מטלה 1 [^\n]*$/);
  assert.deepEqual(await ring(), []);
  events = [event(1, now + 7 * hour)]; await p.reload(); await ready(p); // the lecturer gave two more hours
  assert.equal((await ring()).length, 1);
  events = [event(4, now + 3 * hour)]; await p.reload(); await ready(p);
  events = []; await p.reload(); await p.locator('#view .empty').waitFor();
  assert.deepEqual(await ring(), []);
  events = [event(5, now + 40 * hour)]; await p.reload(); await ready(p);
  assert.equal(await p.locator('.tag.new').count(), 1);
}));

test('a permission that is taken away stops the download with a reason, and it goes on once it is back', () => withBrowser(async (b) => {
  await set(b, { moodleUrl: O });
  b.state.slowFile = 60000;
  const p = await b.popup(await b.open(`${O}/course/view.php?id=101`));
  await ready(p); await p.locator(MAIN).click();
  await until(async () => (await b.store('mhJob_course')).mhJob_course?.done >= 5, 'on its way');
  await b.evalSw(async () => { const has = chrome.permissions.contains; self.back = () => { chrome.permissions.contains = has; }; chrome.permissions.contains = async () => false; await MH.stopCourseJob('permission'); });
  const j = await b.job('course', ['error']); assert.equal(j.message, 'permission');
  await p.locator('.job.error', { hasText: 'אין לתוסף הרשאה' }).waitFor();
  await p.locator('.job.error').getByRole('button', { name: 'המשך' }).click(); await sleep(300);
  assert.equal((await b.job('course')).state, 'error', 'not before it is back');
  b.state.slowFile = 0; await b.evalSw(() => self.back());
  await p.evaluate(() => { chrome.permissions.request = async () => true; });
  await p.locator('.job.error').getByRole('button', { name: 'אישור גישה' }).click();
  assert.equal((await b.job('course', ['done'])).state, 'done');
}, { grant }));

test('what is new: files, changed files, grades and deadlines, without visiting the course', () => withBrowser(async (b) => {
  const cm = (id, module, name, more) => ({ id: String(id), module, name, url: `${M}/mod/${module}/view.php?id=${id}`, uservisible: true, ...more });
  let cms = [cm(12, 'resource', 'סילבוס הקורס'), cm(21, 'resource', 'הרצאה 1 - מבוא'), cm(33, 'assign', 'מטלה 1')], grades = '-', updated = [];
  const events = [{ name: 'x', activityname: 'מטלה 1', url: `${M}/mod/assign/view.php?id=33`, timesort: Date.now() / 1000 + 3e5, course: { fullname: 'מבוא' } }];
  const methods = [];
  b.state.ajax = (method, args) => {
    methods.push(`${method} ${args.courseid || ''}`.trim());
    if (method === 'core_calendar_get_action_events_by_timesort') return { events };
    if (method === 'core_course_get_enrolled_courses_by_timeline_classification') return { courses: [{ id: 101, fullname: 'מבוא למדעי הקוגניציה' }, { id: 104, fullname: 'סטטיסטיקה &amp; ב' }] };
    if (method === 'core_courseformat_get_state') return JSON.stringify({ course: {}, section: [], cm: args.courseid === 101 ? cms : [cm(61, 'resource', 'שיעור 1')] });
    if (method === 'core_course_get_updates_since') return { instances: updated.map((id) => ({ contextlevel: 'module', id, updates: [{ name: 'contentfiles' }] })) };
    return null;
  };
  const row = (id, name, grade, cls = '') => `<tr><th class="item column-itemname ${cls}"><a class="gradeitemheader" href="${M}/mod/assign/view.php?id=${id}">${name}</a></th><td class="item column-grade ${cls}">${grade}</td></tr>`;
  const report = () => ['ציונים', `<table class="user-grade"><tbody>${row(33, 'מטלה 1', grades)}<tr><th class="baggt column-itemname"><span class="gradeitemheader">סך הכול</span></th><td class="baggt column-grade">${grades}</td></tr></tbody></table>`];
  b.state.pages = { get '/grade/report/user/index.php?id=101'() { return report(); } };
  // Downloaded in the past: 12 and 21. Pinned and never downloaded: 104.
  await b.evalSw((keys) => chrome.storage.local.set({ 'mh-course-pins': ['104'], seen_101: { courseName: 'מבוא למדעי הקוגניציה', lastDownload: Date.now() - 864e5, items: keys.map((id) => ({ type: 'resource', id, name: id })), known: [...keys.map((id) => `resource:${id}`), 'assign:33'] } }), ['12', '21']);
  let dash = await b.open(`${M}/my/`);
  await dash.locator('.mh-btn').first().waitFor(); await sleep(300);
  assert.deepEqual(methods, [], 'off until it is chosen');
  await set(b, { checkNews: true });
  await dash.reload();
  const news = () => b.evalSw(async () => (await chrome.storage.local.get('mhNews')).mhNews);
  await until(async () => (await news())?.at, 'the first check');
  const badge = () => b.evalSw(() => chrome.action.getBadgeText({}));
  assert.equal(await badge(), '', 'the first time nothing is news');
  assert.ok(!b.state.hits.some((h) => /course\/view\.php/.test(h)), 'no visit to a course');
  let n = methods.length;
  await dash.reload(); await sleep(500); assert.equal(methods.length, n, 'not again within hours');

  cms = [...cms, cm(51, 'resource', 'הרצאה 4 - שפה'), cm(52, 'choice', 'סקר'), cm(53, 'label', 'תווית'), cm(54, 'resource', 'סגור', { uservisible: false })];
  grades = '91.00'; updated = [21, 53]; events.push({ name: 'y', activityname: 'בוחן 2', url: `${M}/mod/quiz/view.php?id=34`, timesort: Date.now() / 1000 + 4e5, course: { fullname: 'מבוא' } });
  await b.evalSw(async () => { const { mhNews } = await chrome.storage.local.get('mhNews'); await chrome.storage.local.set({ mhNews: { ...mhNews, at: Date.now() - 5 * 36e5 } }); });
  await dash.reload();
  await until(async () => (await badge()) === '4', 'one file, one changed, a grade, a deadline');
  let p = await b.popup(dash);
  const card = p.locator('.news');
  await card.waitFor();
  assert.match(await card.innerText(), /מה חדש[\s\S]*מבוא למדעי הקוגניציה[\s\S]*חדש: הרצאה 4 - שפה[\s\S]*עודכן: הרצאה 1 - מבוא[\s\S]*ציון חדש: .?מטלה 1.?, 91\n[\s\S]*מועד הגשה חדש: .?בוחן 2/);
  assert.ok(!/סקר|תווית|סגור|סך הכול|סטטיסטיקה/.test(await card.innerText()));
  assert.ok(!JSON.stringify((await news()).base).includes('91'), 'known grades are only fingerprints');
  await ready(p);
  // The list of deadlines comes from the same place, not from what the page shows.
  assert.deepEqual((await all(b)).deadlinesSnapshot.deadlines.map((d) => [d.id, d.title, d.course]), [['assign:33', 'מטלה 1', 'מבוא'], ['quiz:34', 'בוחן 2', 'מבוא']]);
  // One click brings exactly these.
  b.state.replaced = true;
  await card.locator('li button').first().click();
  assert.equal((await b.job('course', ['done'])).files, 2);
  await until(async () => (await badge()) === '2', 'files taken care of');
  await card.getByRole('button', { name: 'ראיתי' }).click();
  await until(async () => (await badge()) === '', 'seen');
  await card.getByText('אין חדש בקורסים').waitFor();
  // Checked on request; what was seen stays seen.
  await b.evalSw(async () => { const { mhNews } = await chrome.storage.local.get('mhNews'); await chrome.storage.local.set({ mhNews: { ...mhNews, at: Date.now() - 5 * 60000 } }); });
  n = methods.length; updated = [];
  await card.getByRole('button', { name: 'בדיקה עכשיו' }).click();
  await until(() => methods.length > n, 'checked'); await until(async () => Date.now() - (await news()).at < 60000, 'done');
  assert.equal(await badge(), '');
}));

test('settings: choosing an institution, typing an address, and what can go wrong', () => withBrowser(async (b) => {
  await undecided(b);
  const o = await b.open(`chrome-extension://${b.id}/options.html#moodle`);
  const s = o.locator('#moodle'), pick = s.locator('select'), go = s.getByRole('button', { name: 'מעבר למודל הזה' }), say = s.locator('[role=status]');
  await pick.waitFor();
  assert.match(await pick.innerText(), /אוניברסיטת אריאל\n[\s\S]*בן־גוריון.? \(לא נבדק\)[\s\S]*מוסד אחר/);
  assert.equal(await go.isVisible(), false, 'nothing to do');
  const type = async (address) => { await pick.selectOption(''); await s.locator('input[type=text]').fill(address); await go.click(); };
  await type('moodle.example.com'); await say.getByText('ac.il').waitFor();
  await type('שלום'); await say.getByText('זו לא כתובת').waitFor();
  assert.equal(await o.evaluate(() => self.asked), undefined, 'no question about an address that cannot work');
  // A site that is not a Moodle, then one that is, from the address of a page.
  b.state.other.notMoodle = true;
  await type('https://moodle.example.ac.il/moodle/'); await say.getByText('לא מצאתי מודל').waitFor();
  assert.equal((await all(b)).settings?.moodleUrl, undefined);
  b.state.other.notMoodle = false;
  await type('moodle.example.ac.il/moodle/course/view.php?id=101'); await say.getByText('עובד עכשיו עם').waitFor();
  assert.equal((await all(b)).settings.moodleUrl, O);
  assert.equal(await pick.inputValue(), O);
  // The popup now leads there from any page.
  const p = await b.popup(await b.open('about:blank'));
  assert.equal(await p.locator('.links a').first().getAttribute('href'), `${O}/my/courses.php`);
  await pick.selectOption(M); await go.click(); await say.getByText('אריאל').waitFor();
  assert.equal((await all(b)).settings.moodleUrl, undefined, 'the default again');
}, { grant }));

test('the user says no to Chrome: nothing changes', () => withBrowser(async (b) => {
  await undecided(b, false);
  const p = await b.popup(await b.open(`${O}/course/view.php?id=101`));
  await p.locator(MAIN).click();
  await p.locator('footer').getByText('בלי הרשאה לאתר').waitFor();
  assert.equal((await all(b)).settings?.moodleUrl, undefined);
}, { grant }));

test('a university login on another host counts as logged out', () => withBrowser(async (b) => {
  await set(b, { moodleUrl: O, resumeAfterLogin: false });
  b.state.other.sso = true;
  const course = await b.open('about:blank');
  const r = await course.evaluate(() => 1) && await b.open(`chrome-extension://${b.id}/offscreen.html`);
  assert.equal(await r.evaluate((u) => { MH.site.use(u); return MH.scanCourse(u, { retries: 0 }).then(() => 'ok', (e) => e.code); }, `${O}/course/view.php?id=101`), 'auth');
}, { grant }));

test('a script inside a web page cannot start or change anything', () => withBrowser(async (b) => {
  const tab = await b.open(`${M}/my/`);
  await b.evalSw(() => MH.ensureOffscreen());
  const say = (msg) => b.evalSw(async ({ url, msg }) => {
    const [t] = (await chrome.tabs.query({})).filter((x) => x.url === url);
    return (await chrome.scripting.executeScript({ target: { tabId: t.id }, args: [msg], func: (m) => chrome.runtime.sendMessage(m).then((r) => r?.ok ?? null) }))[0].result;
  }, { url: tab.url(), msg });
  assert.equal(await say({ type: 'mh-page', cfg: '' }), true, 'what these scripts are for still arrives');
  for (const msg of [
    { type: 'mh-course-start', courses: [{ courseId: '101', courseName: 'x', courseUrl: `${M}/course/view.php?id=101` }] }, { type: 'mh-zoom-start', mode: 'transcripts', recs: [] }, { type: 'mh-site-set', url: O }, { type: 'mh-news-seen', site: M },
    { type: 'off-course-save', blobUrl: 'data:text/plain,x', filename: 'x.txt' }, { type: 'off-news', site: M, result: { courses: {}, deadlines: [], base: {} } },
    { to: 'offscreen', type: 'news-check', job: { site: M, courses: [], lang: 'he' } }, { to: 'offscreen', type: 'local-drop', ids: ['x'] },
    { to: 'offscreen', type: 'course-start', job: { id: 'x', courses: [], lang: 'he', settings: {} } }, { to: 'offscreen', type: 'zip-text', files: [] }, { to: 'offscreen', type: 'ai-cancel' },
  ]) assert.equal(await say(msg), null, msg.type);
  const s = await all(b);
  assert.ok(!s.mhJob_course && !s.mhNews, 'nothing happened');
}));

// Chrome does not ask again for a permission that the user allowed before. So
// with a profile that remembers one, all of this runs on the real thing.
test('with Chrome\'s own permission: asked for, used, taken away in the middle, given back', async () => {
  const host = 'https://moodle.example.ac.il/*';
  let b = await launch();
  const { id } = b, kept = await b.close({ keep: true }), path = join(kept.profile, 'Default', 'Preferences'), prefs = JSON.parse(readFileSync(path, 'utf8'));
  prefs.extensions.settings[id].runtime_granted_permissions = { api: [], explicit_host: [host], manifest_permissions: [], scriptable_host: [] };
  writeFileSync(path, JSON.stringify(prefs));
  b = await launch({ again: kept });
  try {
    const allowed = () => b.evalSw((o) => chrome.permissions.contains({ origins: [o] }), host), scripts = () => b.evalSw(async () => (await chrome.scripting.getRegisteredContentScripts()).map((x) => x.id));
    assert.equal(await allowed(), false);
    const o = await b.open(`chrome-extension://${id}/options.html#moodle`), s = o.locator('#moodle'), go = s.getByRole('button', { name: 'מעבר למודל הזה' });
    const use = async (value) => { await s.locator('select').selectOption(value.startsWith('http') ? value : ''); if (!value.startsWith('http')) await s.locator('input[type=text]').fill(value); await go.click(); };
    await use('moodle.example.ac.il/moodle'); await s.getByText('עובד עכשיו עם').waitFor();
    assert.equal(await allowed(), true); assert.deepEqual(await scripts(), ['mh-dashboard']);
    // Taken away while a download runs.
    b.state.slowFile = 60000;
    const p = await b.popup(await b.open(`${O}/course/view.php?id=101`));
    await ready(p); await p.locator(MAIN).click();
    await until(async () => (await b.store('mhJob_course')).mhJob_course?.done >= 5, 'on its way');
    await b.evalSw((h) => chrome.permissions.remove({ origins: [h] }), host);
    assert.equal((await b.job('course')).message, 'permission');
    await until(async () => !(await scripts()).length, 'no script without the permission');
    b.state.slowFile = 0;
    await p.locator('.job.error').getByRole('button', { name: 'אישור גישה' }).click();
    assert.equal((await b.job('course', ['done'])).state, 'done');
    // Back to Ariel: Chrome no longer lists the other site.
    await o.reload(); await use(M); await s.getByText('עובד עכשיו עם').waitFor();
    await until(async () => !(await allowed()), 'given back');
  } finally { await b.close(); }
});
});
