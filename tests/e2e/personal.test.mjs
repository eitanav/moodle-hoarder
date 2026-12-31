// The personal area in Chromium: consent, reading pages of an imaginary portal,
// the preview, averages and scenarios, the timetable and exams with their
// calendar files, a second import, two open tabs, a copy, and deleting it all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBrowser, until, sleep } from './harness.mjs';
import { page, exams, day } from '../fixtures/personal/load.mjs';

const SITE = 'https://meyda.ariel.ac.il', COURSE = 'https://moodlearn.ariel.ac.il/course/view.php?id=101';
const plain = (s) => s.replace(/[\u200e\u200f\u2066-\u2069]/g, '');
async function portal(b, more = {}) {
  const files = { '/portal/grades': page('grades'), '/portal/frames': page('frames'), '/portal/timetable': page('timetable'), '/portal/login': page('login'), '/portal/messages': page('messages'), ...more };
  await b.context.route(`${SITE}/**`, (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: files[new URL(r.request().url()).pathname] || '<p>-</p>' }));
  return files;
}
async function area(b, hash = '', { open = true } = {}) {
  const p = await b.context.newPage();
  p.on('pageerror', (e) => b.logs.push(`[personal crash] ${e.stack}`)); p.on('console', (m) => m.type() === 'error' && b.logs.push(`[personal] ${m.text()}`));
  await p.goto(`chrome-extension://${b.id}/personal.html${hash}`);
  if (open) { await p.locator('#open').click(); await p.locator('#tabs a').first().waitFor(); }
  return p;
}
async function readPage(b, p, path) {
  const tab = await b.open(`${SITE}${path}`), id = await b.evalSw(async (u) => (await chrome.tabs.query({})).filter((x) => x.url === u).at(-1).id, tab.url());
  await p.bringToFront();
  await p.goto(`chrome-extension://${b.id}/personal.html#data`);
  await p.getByRole('button', { name: /קריאה מלשונית פתוחה|רענון הרשימה/ }).click();
  await p.locator('.me-tabs li').first().waitFor();
  assert.ok(id);
  await p.locator('.me-tabs li').first().getByRole('button').click();
  return tab;
}
const vault = (p) => p.evaluate(async () => MH.vault.load());
const save = async (p) => { await p.locator('.me-bar .primary').click(); await p.locator('.me-bar').waitFor({ state: 'detached' }); };
const text = async (loc) => plain(await loc.innerText());

test('nothing before the yes; grades from an open page; averages, scenarios, a target', () => withBrowser(async (b) => {
  await portal(b);
  const p = await area(b, '', { open: false });
  await p.locator('#open').waitFor();
  assert.deepEqual(await p.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).filter((n) => n === 'mh-personal')), []);
  await p.locator('#open').click(); await p.locator('.empty').waitFor();
  assert.match(await text(p.locator('main')), /עוד אין כאן ציונים/);

  // Reading: only what is on screen, all of it as text.
  const tab = await readPage(b, p, '/portal/grades');
  await p.locator('.me-table').first().waitFor();
  assert.equal(await p.locator('.me-table[data-kind="grades"]').count(), 1);
  assert.equal((await text(p.locator('.me-bar .primary'))).trim(), 'שמירת 7 שורות');
  assert.ok(!(await text(p.locator('main'))).includes('סודי'));
  assert.equal(await p.locator('main img').count(), 0);
  assert.deepEqual(await vault(p).then((d) => d.courses), [], 'nothing is saved before the button');
  // A column can be corrected, and corrected back.
  const col = p.locator('.me-table thead select');
  await col.nth(4).selectOption('note'); assert.match(await text(p.locator('.me-as').first()), /^7010101/);
  await col.nth(4).selectOption('name'); assert.match(await text(p.locator('.me-as').first()), /^חשבון דיפרנציאלי · 5 נ"ז · ציון 58/);
  await p.locator('.me-table tbody input[type=checkbox]').nth(2).uncheck(); assert.equal((await text(p.locator('.me-bar .primary'))).trim(), 'שמירת 6 שורות');
  await p.locator('.me-table tbody input[type=checkbox]').nth(2).check();
  await save(p);

  // 4.5*91 + 4*84 + 5*82 + 3*90 = 1425.5 over 16.5; the first attempt is replaced.
  const big = (k) => p.locator(`.me-avg[data-scope="${k}"] .big .num`), all = () => text(big('all'));
  await p.locator('.me-avg').first().waitFor();
  assert.equal(await all(), '86.39'); assert.equal(await text(big('year')), '85.00');
  assert.match(await text(p.locator('tr.out')), /לא נחשב: נלקח הניסיון של תשפ"ז, סמסטר א׳/);
  const id = (await vault(p)).courses.find((c) => c.code === '7010105').id, box = p.locator(`[data-k="if-${id}"]`);
  await box.focus(); await p.keyboard.type('100', { delay: 5 });
  await until(async () => (await all()) === '88.78', 'recalculated'); // (1425.5 + 350) / 20
  assert.equal(await box.inputValue(), '100'); assert.ok(await box.evaluate((e) => e === document.activeElement), 'the cursor stays');
  await p.keyboard.press('Enter'); assert.ok(await box.evaluate((e) => e !== document.activeElement && document.activeElement.matches('.me-if')));
  await until(async () => { const s = (await vault(p)).meta.find((m) => m.id === 'scenarios'); return s?.list[0].grades[id] === '100'; }, 'scenario saved');
  assert.equal((await vault(p)).courses.find((c) => c.id === id).grade, '', 'the official grade is untouched');
  await p.locator('[data-k="sc-new"]').click(); await until(async () => (await all()) === '86.39', 'an empty scenario');
  await p.locator(`[data-k="if-${id}"]`).fill('60'); await p.locator('.me-compare').waitFor();
  assert.match(await text(p.locator('.me-compare')), /88\.78[\s\S]*81\.78/);
  await p.getByRole('button', { name: 'חזרה לציונים הרשמיים' }).click(); await p.locator('.me-compare').waitFor({ state: 'detached' });
  const goal = async (v) => { await p.locator('[data-k="goal"]').fill(v); await p.locator('[data-k="goal"]').press('Enter'); await sleep(250); return text(p.locator('#goal [role=status]')); };
  assert.match(await goal('88'), /לפחות 96 בקורס הפתוח/); // (88*20 - 1425.5) / 3.5 = 95.57
  assert.match(await goal('90'), /אי אפשר להגיע ל־90.*88\.78/); assert.match(await goal('50'), /כל ציון/); assert.match(await goal('abc'), /בין 0 ל־100/); await goal('');
  // Rules: the best attempt, all attempts, two degrees.
  await p.locator('.me-rules summary').click(); await p.locator('[data-k="rule-all"]').click(); await until(async () => (await all()) === '79.79', 'all attempts'); // 1715.5 / 21.5
  await p.locator('[data-k="rule-last"]').click(); await until(async () => (await all()) === '86.39', 'the last attempt');
  await p.getByRole('button', { name: 'יש לי שני תארים' }).click(); await until(() => p.locator('.me-dg').count(), 'degrees');
  assert.equal(await p.locator('.me-avg').count(), 4);
  await tab.close();

  // The course list by hand: Escape leaves, Enter saves, mistakes are said.
  await p.getByRole('button', { name: 'הוספת קורס' }).click(); await p.locator('.me-form').waitFor();
  await p.keyboard.press('Enter'); assert.match(await text(p.locator('.me-form')), /חסר/);
  await p.locator('[data-f=name]').fill('קורס <b>עתידי</b>'); await p.locator('[data-f=credits]').fill('2,5'); await p.keyboard.press('Enter');
  await until(async () => (await vault(p)).courses.length === 8, 'added'); const added = (await vault(p)).courses.at(-1) || {}; assert.ok((await vault(p)).courses.some((c) => c.name === 'קורס <b>עתידי</b>' && c.credits === '2.5' && c.planned), JSON.stringify(added));
  assert.equal(await p.locator('main b:text("עתידי")').count(), 0);
}));

test('timetable: a page in a frame, the semester, a one-off change, the calendar file twice', () => withBrowser(async (b) => {
  await portal(b);
  const p = await area(b);
  await readPage(b, p, '/portal/frames'); await p.locator('.me-table').first().waitFor();
  assert.equal((await text(p.locator('.me-bar .primary'))).trim(), 'שמירת 4 שורות'); assert.match(await text(p.locator('.me-table')), /אין יום או שעה/);
  await save(p); await p.locator('.me-week').waitFor();
  assert.equal(await p.locator('.me-lesson').count(), 4); assert.match(await text(p.locator('main')), /באותה שעה \(יום שלישי, 09:00\)/);
  await p.locator('.heading .primary').click(); assert.match(await text(p.locator('.toasts')), /קודם ממלאים/);
  const set = async (k, v) => { await p.locator(`[data-k="${k}"]`).fill(v); await p.locator(`[data-k="${k}"]`).blur(); await sleep(250); };
  const sunday = (n) => day(n - new Date(`${day(n)}T12:00:00Z`).getUTCDay()), start = sunday(14), end = day(80, Date.parse(`${start}T12:00:00Z`));
  await set('sem-start', start); await set('sem-end', end);
  await p.locator('[data-k="br-from"]').fill(day(7, Date.parse(`${start}T12:00:00Z`))); await p.locator('.me-sembox').getByRole('button', { name: 'הוספה', exact: true }).click(); await p.locator('.me-list li').first().waitFor();
  // The second lesson of the course on Sunday is cancelled once.
  await p.locator('.me-day[data-day="0"] .me-lesson').click(); await p.getByRole('button', { name: 'שינוי חד־פעמי' }).click(); await p.locator('[data-f=date]').selectOption({ index: 1 }); await p.keyboard.press('Enter'); await until(async () => (await vault(p)).meta.find((m) => m.id === 'terms').map, 'change'); await p.locator('.me-form').waitFor({ state: 'detached' });
  // One course is not mine.
  await p.locator('.me-week').waitFor(); await p.locator('.chip', { hasText: 'לוגיקה' }).click(); await until(async () => (await p.locator('.me-lesson').count()) === 3, 'without logic');
  await p.locator('.heading .primary').click(); await p.locator('#calendar').waitFor(); assert.match(await text(p.locator('#calendar')), /חדשים: 3\. השתנו: 0/);
  await p.locator('#calendar .primary').click();
  const first = readFileSync((await b.file(/^מערכת שעות.*\.ics$/)).path, 'utf8').replace(/\r\n /g, '');
  assert.equal(first.match(/BEGIN:VEVENT/g).length, 3); assert.equal(first.match(/RRULE:FREQ=WEEKLY/g).length, 3); assert.match(first, /EXDATE;TZID=Asia\/Jerusalem:\d{8}T100000/); assert.match(first, /LOCATION:בניין 3 חדר 10/); assert.match(first, /TZID:Asia\/Jerusalem/);
  // Later: another hour, and a lesson that is gone.
  await p.locator('.me-day[data-day="2"] .me-lesson').click(); await p.locator('[data-f=from]').fill('16:00'); await p.locator('[data-f=to]').fill('17:00'); await p.keyboard.press('Enter'); await p.locator('.me-form').waitFor({ state: 'detached' });
  await p.locator('.me-day[data-day="3"] .me-lesson').click(); await p.locator('.me-form').getByRole('button', { name: 'מחיקה' }).click(); await p.locator('dialog .danger').click(); await until(async () => (await p.locator('.me-lesson').count()) === 2, 'deleted');
  await p.locator('.heading .primary').click(); assert.match(await text(p.locator('#calendar')), /חדשים: 0\. השתנו: 1\. מתבטלים: 1\. בלי שינוי: 1/); await p.locator('#calendar .primary').click();
  const second = readFileSync((await b.file(/^מערכת שעות.*\(1\)\.ics$/)).path, 'utf8').replace(/\r\n /g, ''), uids = (s) => [...s.matchAll(/^UID:(.*)$/gm)].map((m) => m[1].trim()).sort();
  assert.deepEqual(uids(second), uids(first), 'the same identifiers'); assert.equal(second.match(/STATUS:CANCELLED/g).length, 1); assert.deepEqual([...second.matchAll(/^SEQUENCE:(\d)/gm)].map((m) => m[1]).sort(), ['0', '1', '1']);
}));

test('exams: two sittings a row, conflicts, what changed, a date for the study plan', () => withBrowser(async (b) => {
  const one = [{ code: '7010105', name: 'הסתברות', a: day(20), at: '09:00', room: '3.10', b: day(55), bt: '16:00' }, { code: '7010106', name: 'לוגיקה', a: day(21), at: '09:00', b: day(55), bt: '09:00' }, { code: '7010107', name: 'אתיקה', a: day(30) }, { code: '7010108', name: 'רטוריקה' }];
  const files = await portal(b, { '/portal/exams': exams(one) }), p = await area(b);
  let tab = await readPage(b, p, '/portal/exams'); await p.locator('.me-table').first().waitFor();
  assert.equal((await text(p.locator('.me-bar .primary'))).trim(), 'שמירת 5 שורות'); await save(p);
  await p.locator('.me-exams tbody tr').first().waitFor(); assert.equal(await p.locator('.me-exams tbody tr').count(), 5);
  assert.match(await text(p.locator('.me-near')), /עד 24 שעות[\s\S]*באותו יום/); assert.match(await text(p.locator('.me-exams')), /בעוד 20 ימים/); assert.match(await text(p.locator('.me-exams')), /השעה לא ידועה/);
  const kept = (await vault(p)).exams.find((x) => x.code === '7010105' && x.sitting === 'א').id;
  // An exam that is not mine leaves the clash check.
  await p.locator('.me-exams tr', { hasText: 'לוגיקה' }).first().locator('input').uncheck(); await until(async () => (await p.locator('.me-near p').count()) === 1, 'one clash left');
  await p.locator('.heading .primary').click(); await p.locator('#calendar .primary').click(); const ics = readFileSync((await b.file(/^מבחנים.*\.ics$/)).path, 'utf8'); assert.equal(ics.match(/BEGIN:VEVENT/g).length, 4); assert.equal(ics.match(/DTSTART;VALUE=DATE/g).length, 1); assert.ok(!/RRULE:FREQ=WEEKLY/.test(ics));

  // The page a week later: one moved, one gone, one cancelled.
  files['/portal/exams'] = exams([{ ...one[0], a: day(22), at: '13:00' }, { ...one[1], b: '' }, { ...one[2], note: 'המבחן בוטל' }]); await tab.close();
  tab = await readPage(b, p, '/portal/exams'); await p.locator('.me-table').first().waitFor(); assert.match(await text(p.locator('.me-left')), /מבחן אחד ששמור כאן לא מופיע/); assert.ok(await p.locator('.me-left input').isChecked()); await save(p);
  await p.locator('.me-exams').waitFor(); const now = (await vault(p)).exams; assert.equal(now.length, 5); assert.equal(now.find((x) => x.id === kept).date, day(22), 'the same exam, not a second one');
  const rows = await text(p.locator('.me-exams')); assert.match(rows, /השתנה[\s\S]*היה: /); assert.match(rows, /לא הופיע בקריאה האחרונה/); assert.match(rows, /בוטל/);
  await p.getByRole('button', { name: 'מתקיים' }).click(); await until(async () => !(await vault(p)).exams.some((x) => x.gone), 'still on'); await p.getByRole('button', { name: 'ראיתי' }).first().click(); await until(async () => !(await vault(p)).exams.find((x) => x.id === kept).changed, 'seen');

  // Only the name and the date go to the study page.
  const opened = b.context.waitForEvent('page'); await p.locator(`tr[data-id="${kept}"]`).getByRole('button', { name: 'תכנון הלמידה' }).click(); const study = await opened;
  await study.locator('.pl-course').waitFor(); assert.match(await text(study.locator('.pl-course strong')), /הסתברות/); assert.equal(await study.locator('.pl-dates input').inputValue(), day(22)); assert.ok(study.url().endsWith('#plan'));
}));

test('paste, files, pages with nothing in them, and the way in from the popup', () => withBrowser(async (b) => {
  await portal(b);
  const p = await area(b, '#data'), note = () => text(p.locator('.warn[role=alert]'));
  const paste = async (html, plainText) => { await p.goto(`chrome-extension://${b.id}/personal.html#data`); await p.reload(); await p.locator('[data-k=paste]').waitFor(); await p.evaluate(([html, plainText]) => { const d = new DataTransfer(); if (html) d.setData('text/html', html); d.setData('text/plain', plainText); document.querySelector('[data-k=paste]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, [html, plainText]); };
  await paste('<meta charset=utf-8><table><tr><td>שם קורס</td><td>נ"ז</td><td>ציון</td></tr><tr><td>לוגיקה<img src=x onerror="document.body.dataset.bad=1"><script>document.body.dataset.bad=1</script></td><td>3</td><td>90</td></tr></table>', 'x');
  await p.locator('.me-as').waitFor(); assert.match(await text(p.locator('.me-as')), /^לוגיקה · 3 נ"ז · ציון 90/); assert.equal(await p.evaluate(() => document.body.dataset.bad), undefined);
  // Rows without a year get one.
  await p.locator('[data-k=year0]').fill('2026/27'); await p.locator('[data-k=year0]').blur(); await p.locator('[data-k=term0]').selectOption('ב'); await save(p); assert.deepEqual((await vault(p)).courses.map((c) => `${c.year} ${c.term}`), ['תשפ"ז ב']);
  await paste('', 'שם קורס\tנ"ז\tציון\nלוגיקה\t3\t95\n=cmd|calc\t2\t70'); await p.locator('.me-as').first().waitFor(); assert.match(await text(p.locator('.me-table tbody')), /השתנה[\s\S]*חדש/); await save(p); assert.equal((await vault(p)).courses.length, 2);
  await paste('', 'סתם טקסט'); assert.match(await note(), /לא נמצאה שם טבלה/);
  const put = async (name, body) => { await p.goto(`chrome-extension://${b.id}/personal.html#data`); await p.reload(); await p.locator('#file').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(body) }); };
  const heb = (s) => Buffer.from(Uint8Array.from(s, (c) => (c >= 'א' && c <= 'ת' ? c.charCodeAt(0) - 0x5d0 + 0xe0 : c.charCodeAt(0))));
  await put('ציונים.csv', heb('שם קורס,נ"ז,ציון\r\n"מבוא, חלק א",2,88\r\n')); await p.locator('.me-as').waitFor(); assert.match(await text(p.locator('.me-as')), /^מבוא, חלק א · 2 נ"ז · ציון 88/);
  await put('page.xls', page('timetable')); await p.locator('.me-table[data-kind="timetable"]').waitFor();
  await put('a.xlsx', Buffer.from([0x50, 0x4b, 3, 4, 0, 0])); await p.locator('.warn[role=alert]').waitFor(); assert.match(await note(), /קובץ אקסל/);
  for (const [path, want] of [['/portal/login', /דף התחברות/], ['/portal/none', /לא נמצאה שם טבלה/], ['/portal/messages', /לא זוהו/]]) { const tab = await readPage(b, p, path); await p.locator('.warn[role=alert]').waitFor(); assert.match(await note(), want); assert.ok(!(await p.content()).includes('do-not-read-me')); await tab.close(); await p.reload(); }
  // An address that Chrome may not grant.
  await p.goto(`chrome-extension://${b.id}/personal.html#data`); await p.locator('details summary').first().click(); await p.locator('[data-k=site]').fill('example.com'); await p.keyboard.press('Enter'); await until(async () => /אי אפשר לתת הרשאה/.test(await note().catch(() => '')), 'refused');
  // From the popup, on the page itself.
  const tab = await b.open(`${SITE}/portal/grades`), pop = await b.popup(tab), opened = b.context.waitForEvent('page');
  await pop.locator('.links a', { hasText: 'קריאה לאזור האישי' }).click(); const mine = await opened; await mine.locator('.me-table[data-kind="grades"]').waitFor(); assert.ok(mine.url().endsWith('#data'), 'a reload does not read again');
  await mine.close(); await pop.close(); await tab.close();
}));

test('two tabs, a copy, CSV, and deleting everything; nothing of it elsewhere', () => withBrowser(async (b) => {
  await portal(b);
  const p = await area(b), q = await area(b, '', { open: false });
  await readPage(b, p, '/portal/grades'); await p.locator('.me-table').first().waitFor(); await save(p);
  await until(async () => (await q.locator('.me-grades tr[data-id]').count()) === 7, 'the other tab shows it');
  // Both type at once: neither undoes the other.
  const ids = (await vault(p)).courses.filter((c) => c.status === 'graded').map((c) => c.id);
  await Promise.all([p.locator(`[data-k="if-${ids[1]}"]`).fill('99'), q.locator(`[data-k="if-${ids[2]}"]`).fill('98')]);
  await until(async () => { const g = (await vault(p)).meta.find((m) => m.id === 'scenarios')?.list[0].grades || {}; return g[ids[1]] === '99' && g[ids[2]] === '98'; }, 'both kept');

  await p.goto(`chrome-extension://${b.id}/personal.html#data`);
  await p.getByRole('button', { name: 'ציונים לאקסל (CSV)' }).click(); const csv = (await b.file(/^ציונים.*\.csv$/)).data.toString(); assert.ok(csv.startsWith('\ufeffשם קורס,מספר קורס')); assert.ok(csv.includes('7010103,מעבדה,1,עובר,"תשפ""ו",סמסטר ב׳'));
  await p.getByRole('button', { name: 'שמירת עותק' }).click(); const copy = await b.file(/^האזור האישי.*\.json$/), before = await vault(p);

  // It is in no other place of the extension, and in no course ZIP.
  const stored = JSON.stringify(await b.evalSw(async () => [await chrome.storage.local.get(null), await chrome.storage.session.get(null)])); assert.ok(!/7010101|אלגברה לינארית/.test(stored));
  const main = await p.evaluate(async () => { const db = await new Promise((r) => { const q = indexedDB.open('moodle-hoarder'); q.onsuccess = () => r(q.result); q.onupgradeneeded = () => {}; }); const out = []; for (const s of db.objectStoreNames) out.push(...await new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); })); db.close(); return JSON.stringify(out); }); assert.ok(!/7010101/.test(main));
  const pop = await b.popup(await b.open(COURSE)); await pop.locator('#actions .btn.primary:not([disabled])').click(); assert.equal((await b.job('course')).state, 'done'); const zip = await b.file(/\.zip$/);
  assert.equal(execFileSync('python3', ['-I', '-c', 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nprint(any(b"7010101" in z.read(n) or "7010101" in n for n in z.namelist()))', zip.path]).toString().trim(), 'False');

  // Delete: both tabs are back at the question, and the database is gone.
  await p.bringToFront(); await p.getByRole('button', { name: 'מחיקת הכול' }).click(); await p.locator('dialog .danger').click(); await p.locator('#open').waitFor(); await q.locator('#open').waitFor();
  assert.ok(!(await p.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === 'mh-personal'))));
  // The copy brings it all back; a foreign file does nothing.
  await p.locator('#open').click(); await p.goto(`chrome-extension://${b.id}/personal.html#data`); await p.reload(); await p.locator('#copy').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"what":"else"}') }); await until(async () => /לא עותק/.test(await text(p.locator('.toasts')).catch(() => '')), 'refused');
  await p.locator('#copy').setInputFiles(copy.path); await until(async () => (await vault(p)).courses.length === 7, 'restored'); const after = await vault(p), by = (l) => [...l].sort((x, y) => x.id.localeCompare(y.id)).map((c) => `${c.id}${c.name}${c.grade}${c.credits}${c.year}${c.term}`);
  assert.deepEqual(by(after.courses), by(before.courses)); assert.deepEqual(after.meta.find((m) => m.id === 'scenarios').list[0].grades, before.meta.find((m) => m.id === 'scenarios').list[0].grades);
}));

test('the store package has no personal area, unless it is asked for', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url)), build = readFileSync(join(root, 'scripts/build-store.mjs'), 'utf8');
  assert.match(build, /--with-personal/);
  for (const f of ['popup.js', 'popup.html', 'study.html', 'study/plan.js']) { const s = readFileSync(join(root, f), 'utf8'); assert.ok(s.includes('personal:start'), f); assert.equal(s.split('personal:start').length, s.split('personal:end').length, f); }
});
