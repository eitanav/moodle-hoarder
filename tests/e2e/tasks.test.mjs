// The tabs "assignments" and "study plan" in Chromium: the list from Moodle, an
// assignment with an attached file, ticking off, the local assistant, and a
// plan that is made, missed, made again and exported.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withBrowser, until, sleep, sayYes } from './harness.mjs';
import { startOllama } from './ollama.mjs';
import { recordings, documents } from '../fixtures/ask/load.mjs';
import { makePdf, look } from '../unit/_pdf.mjs';

const M = 'https://moodlearn.ariel.ac.il', DAY = 864e5;
const text = (name) => readFileSync(new URL(`../fixtures/tasks/${name}.txt`, import.meta.url), 'utf8').trim();
const recs = () => recordings().map((r) => ({ ...r, url: `https://zoom.us/rec/play/${r.id}`, startEpoch: 1.7e12, stars: {} }));
// Tomorrow and so on, as seen in Israel.
const israel = (days, h = 23, m = 59) => { const d = new Date(new Date(Date.now() + days * DAY).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' }) + 'T00:00:00Z'); for (const off of [2, 3]) { const t = d.getTime() + (h - off) * 36e5 + m * 6e4; if (+new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hourCycle: 'h23' }) === h) return t; } return d.getTime(); };
const event = (id, name, due, course, more = {}) => ({ id, name: `${name} is due`, activityname: name, modulename: 'assign', instance: id, timesort: due / 1000, url: `${M}/mod/assign/view.php?id=${id}`, description: '', course: { id: course[0], fullname: course[1] }, ...more });
const SOC = [201, 'מבוא לסוציולוגיה'], STAT = [202, "סטטיסטיקה ב'"];

async function open(b, hash, { lectures = recs(), files = documents(), notes = [] } = {}) {
  const p = await b.context.newPage();
  p.on('pageerror', (e) => b.logs.push(`[study crash] ${e.stack}`));
  await sayYes(p);
  await p.goto(`chrome-extension://${b.id}/study.html`);
  await p.evaluate(async ({ lectures, files, notes }) => { for (const [store, rows] of [['transcripts', lectures], ['docs', files], ['notes', notes]]) for (const r of rows) await MH.idb.put(store, r); }, { lectures, files, notes });
  await p.goto(`chrome-extension://${b.id}/study.html#${hash}`);
  await p.reload();
  return p;
}
const say = (p, sel) => p.locator(sel).first().innerText();
const plain = (s) => s.replace(/[\u200e\u200f\u2066-\u2069]/g, '');
const note = (p, id) => p.evaluate((id) => MH.idb.get('notes', id), id);

test('assignments from Moodle: the list, the page, its file, ticks', () => withBrowser(async (b) => {
  const essay = text('essay').split('\n').slice(3).join('</p><p>');
  let events = [event(501, 'עבודת אמצע', israel(9), SOC), event(502, 'גיליון 5', israel(2, 0, 0), STAT, { description: '<p>שאלה 1</p><p>הסבירו את ההבדל בין טעות מסוג ראשון לטעות מסוג שני.</p>' }), event(503, 'תרגיל ישן', israel(-3), STAT), event(9, 'בוחן', israel(4), STAT, { modulename: 'quiz', url: `${M}/mod/quiz/view.php?id=9` })];
  const asked = [];
  b.state.ajax = (method, args) => { asked.push(method); return method.endsWith('by_timesort') ? { events: events.filter((e) => e.timesort >= args.timesortfrom) } : null; };
  const line = (s, y) => ({ s: look(s), x: 540 - s.length * 6, y, size: 12 });
  b.state.files = { ...b.state.files, 501: { name: 'instructions.pdf', type: 'application/pdf', data: Buffer.from(await makePdf([[line('הנחיות נוספות לעבודה', 700), { ...line('', 660), x: 330, s: `hw_ID.docx ${look('שם הקובץ יהיה')}` }]]).arrayBuffer()) } };
  b.state.pages = { '/mod/assign/view.php?id=501': ['עבודת אמצע', `<nav class="breadcrumb"><a href="${M}/course/view.php?id=201" title="${SOC[1]}">סוצ</a></nav><h2>עבודת אמצע</h2><div class="activity-dates"><div data-region="activity-date"><strong>תאריך הגשה:</strong> <span data-timestamp="${israel(9) / 1000}">x</span></div></div><div id="intro" class="activity-description"><p>${essay}</p><ul><li><a href="${M}/pluginfile.php/501/mod_assign/introattachment/0/instructions.pdf?forcedownload=1">instructions.pdf</a></li><li><a href="${M}/pluginfile.php/502/mod_assign/introattachment/0/data.sav?forcedownload=1">data.sav</a></li></ul></div><table class="submissionstatustable"><tr><th>x</th><td class="submissionstatusdraft">טיוטה</td></tr></table>`] };

  const p = await open(b, 'tasks');
  await p.locator('.empty').waitFor();
  assert.equal(asked.length, 0, 'nothing is asked from Moodle before a click');
  await p.click('.empty .btn.primary');
  await p.locator('.tk-row').first().waitFor();
  const rows = (await p.locator('.tk-group').first().locator('.tk-row').allInnerTexts()).map(plain);
  assert.equal(rows.length, 2);
  // 00:00 in two days is the end of tomorrow.
  assert.match(rows[0], /גיליון 5[\s\S]*בחצות[\s\S]*מחר/); assert.match(rows[1], /עבודת אמצע[\s\S]*23:59[\s\S]*עוד 9 ימים/);
  assert.match(plain(await p.locator('.tk-group').nth(1).innerText()), /המועד עבר\s*1/);

  await p.locator('.tk-row', { hasText: 'עבודת אמצע' }).click();
  await p.locator('.tk-questions').waitFor();
  assert.equal(await p.locator('.tk-questions input').count(), 3);
  const facts = plain(await p.locator('.tk-facts').innerText());
  for (const x of ['4-6 עמודים', 'David', 'Word', 'ביחידים או בזוגות', 'APA 7', '30%', 'hw_ID.docx']) assert.ok(facts.includes(x), `${x} in ${facts}`);
  assert.match(plain(await say(p, 'main')), /טיוטה/);
  assert.match(plain(await say(p, 'main')), /לא נקראו:\s*data\.sav/);
  // The text gives another date than Moodle does.
  assert.match(plain(await say(p, '.tk-note')), /17\.1.*23:55[\s\S]*ובמודל/);
  // Where the lecture speaks about it, by its words.
  const place = p.locator('.tk-questions .tk-place').first();
  await place.waitFor();
  assert.match(await place.innerText(), /סוציולוגיה/);
  await place.locator('summary').click();
  assert.match(await place.locator('.tk-quote p').innerText(), /דורקהיים|התאבדות|חברתי/);
  assert.match(await place.locator('a').first().getAttribute('href'), /^https:\/\/zoom\.us\/rec\/play\//);

  // Where nothing surely fits there is a search instead.
  const near = p.locator('.tk-places > a').first();
  if (await near.count()) assert.match(decodeURIComponent(await near.getAttribute('href')), /^#ask\?.*q=\S/);
  await p.locator('.tk-questions input').nth(1).check();
  await until(async () => (await note(p, 'task|assign:501'))?.data.ticks?.q2, 'the tick is kept');
  assert.match(plain(await say(p, '#tk-progress')), /1 מתוך 3/);
  await p.reload();
  await p.locator('.tk-questions').waitFor();
  assert.equal(await p.locator('.tk-questions input').nth(1).isChecked(), true);
  await p.click('.tk-back');
  await p.locator('.tk-row .bar').waitFor();
  assert.match(await p.locator('.tk-row', { hasText: 'עבודת אמצע' }).innerText(), /1\/3/);

  // Handed in: Moodle takes it off its list.
  events = events.filter((e) => e.id !== 502);
  // The list of another Moodle, from before the address was changed, does not
  // count as handed in only because this one does not know it.
  await b.evalSw(async (due) => { const { mhAssignments: x } = await chrome.storage.local.get('mhAssignments'); x.list.push({ cmid: '9001', title: 'במקום אחר', course: 'כימיה', courseId: '7', due, url: 'https://moodle.example.ac.il/mod/assign/view.php?id=9001', text: '' }); await chrome.storage.local.set({ mhAssignments: x }); }, israel(5));
  await p.goto(`chrome-extension://${b.id}/study.html#tasks`);
  await p.locator('.tk-row', { hasText: 'גיליון 5' }).waitFor();
  await p.click('.heading .btn');
  await until(async () => /הוגשו או הסתיימו\s*1/.test(plain(await say(p, 'main'))), 'the finished one moves');
  assert.match(await p.locator('.tk-group').first().innerText(), /במקום אחר/);
  // What Moodle gave twice is there once.
  assert.equal(await p.locator('.tk-row', { hasText: 'עבודת אמצע' }).count(), 1);
}));

test('Moodle asks to log in, or answers with nonsense', () => withBrowser(async (b) => {
  b.state.loggedIn = false;
  const p = await open(b, 'tasks', { lectures: [], files: [] });
  await p.click('.empty .btn.primary');
  await p.locator('.tk-alert').waitFor();
  assert.match(await say(p, '.tk-alert'), /להיכנס למודל/);
  b.state.loggedIn = true; b.state.ajax = () => null;
  await p.locator('.heading .btn, .empty .btn.primary').first().click();
  await until(async () => /המודל לא מסר/i.test(await say(p, '.tk-alert').catch(() => '')), 'an error in words');
  b.state.ajax = () => ({ events: [] });
  await p.locator('.heading .btn, .empty .btn.primary').first().click();
  await p.locator('.tk-none').waitFor();
  assert.equal(await p.locator('.tk-alert').count(), 0);
  // An assignment that is gone, and no word about Zoom.
  await p.route('**/mod/assign/view.php?id=98765', (r) => r.fulfill({ status: 404, contentType: 'text/html', body: '<html><body>gone</body></html>' }));
  await p.goto(`chrome-extension://${b.id}/study.html#tasks?task=assign:98765`);
  await p.locator('.tk-invite').waitFor();
  assert.match(await say(p, '.tk-alert'), /המודל/); assert.doesNotMatch(await say(p, '.tk-alert'), /Zoom/);
}));

test('an assignment that is pasted or dropped', () => withBrowser(async (b) => {
  const p = await open(b, 'tasks', { lectures: [], files: [] });
  await p.click('#tk-add > summary');
  await p.click('#tk-add .btn.primary');
  assert.match(await say(p, '#tk-add [role=status]'), /יותר טקסט/);
  await p.fill('#tk-text', 'https://moodle.example.ac.il/mod/assign/view.php?id=501');
  await p.click('#tk-add .btn.primary');
  assert.match(await say(p, '#tk-add [role=status]'), /לאתר אחר/);
  await p.fill('#tk-text', '');
  // A file, with a name of its own.
  await p.setInputFiles('#tk-file', { name: 'גיליון 5.txt', mimeType: 'text/plain', buffer: Buffer.from(text('math')) });
  await until(async () => (await p.inputValue('#tk-text')).includes('שאלה 3'), 'the text of the file');
  await p.click('#tk-add .btn.primary');
  await p.locator('.tk-questions').waitFor();
  assert.equal(await p.locator('.tk-questions input').count(), 8);
  assert.match(await say(p, 'h1'), /גיליון/);
  assert.match(plain(await say(p, '.tk-lack')), /בזוגות/);
  assert.match(await say(p, '#tk-where'), /תמלולים/); // nothing to look in yet
  await p.click('.heading .btn[aria-pressed]');
  await p.click('.tk-back');
  await until(async () => /הוגשו או הסתיימו/.test(await say(p, 'main')), 'in the finished group');
  // Dangerous and empty text is only text.
  await p.click('#tk-add > summary');
  await p.fill('#tk-text', '<img src=x onerror="document.title=1"> הסבירו מהו <b>אנטרופיה</b> ולמה היא גדלה תמיד?');
  await p.click('#tk-add .btn.primary');
  await p.locator('.tk-questions').waitFor();
  assert.match(await say(p, '.tk-questions'), /<img src=x/);
  await p.click('.heading .btn.icon');
  await p.locator('#tk-add').waitFor();
  assert.equal((await p.evaluate(() => MH.idb.all('notes'))).length, 1);
  // A broken file and one of a kind that cannot be read.
  await p.click('#tk-add > summary');
  await p.setInputFiles('#tk-file', { name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') });
  await until(async () => /לא הצלחתי לקרוא/.test(await say(p, '#tk-add [role=status]')), 'a word about the broken file');
}));

test('the local assistant reads an assignment', async () => {
  let broken = false;
  const o = await startOllama({ answer: (body) => {
    const keys = Object.keys(body.format?.properties || {});
    if (broken && !keys.includes('steps')) return 'no form at all';
    if (keys.includes('steps')) return {  ask: 'צריך להשוות בין שני הוגים ולהראות שהבנתם את שניהם. כותבים 99 עמודים.', steps: ['medium: לקרוא שוב את ההרצאה על דורקהיים וובר', 'small: לבחור תופעה חברתית מהשנים האחרונות', 'large: לכתוב 4000 מילים', 'small: לבחור תופעה חברתית מהשנים האחרונות'] };
    if (keys.includes('pitfalls')) return { first: ['עובדה חברתית: שאלה 1 נשענת עליו', '社会: x'], pitfalls: ['לתאר את התופעה בלי לנתח אותה'], lecturer: ['מה האורך של העבודה?', 'האם התופעה חייבת להיות מישראל בלבד?'], checks: ['האם ניתחתם את התופעה גם לפי דורקהיים וגם לפי ובר?', 'האם צורף אישור של ועדת האתיקה?'] };
    return { questions: ['1: עובדה חברתית, דורקהיים, התאבדות', '2: ובר, ביורוקרטיה'] };
  } });
  try {
    await withBrowser(async (b) => {
      await b.evalSw(async (u) => { await updateSetting('aiUrl', u); await updateSetting('aiEnabled', true); }, o.url);
      const soc = recs().find((r) => /סוציולוגיה/.test(r.topic));
      const p = await open(b, 'tasks', { lectures: [soc], files: [] });
      await p.click('#tk-add > summary');
      await p.fill('#tk-text', text('essay'));
      assert.notEqual(await p.inputValue('#tk-course'), '', 'the only course is chosen');
      await p.click('#tk-add .btn.primary');
      await p.locator('.tk-invite .btn.primary').waitFor();
      assert.match(await say(p, '.tk-note'), /עריכה לשונית/); // the rule about AI tools, before the button
      await p.locator('.tk-questions input').first().check();
      await p.click('.tk-invite .btn.primary');
      await until(async () => (await p.evaluate(() => MH.idb.all('notes'))).some((n) => n.kind === 'task' && n.data.ai && !n.data.ai.partial), 'the whole analysis');
      await p.locator('.tk-ai', { hasText: 'איפה קל לטעות' }).waitFor();
      const all = plain(await p.locator('.tk-ai').innerText());
      assert.match(all, /להשוות בין שני הוגים/); assert.doesNotMatch(all, /99|4000|社会/, 'numbers that are not in the assignment are dropped');
      assert.equal(await p.locator('.tk-ai .tk-checks input').count(), 2, 'the same step once');
      assert.doesNotMatch(all, /מה האורך/, 'no question about what is written'); assert.match(all, /חייבת להיות מישראל/);
      const checks = plain(await p.locator('.tk-sec', { hasText: 'לבדוק לפני ההגשה' }).innerText());
      assert.match(checks, /גם לפי ובר/); assert.doesNotMatch(checks, /ועדת האתיקה/);
      assert.equal(await p.locator('.tk-questions input').first().isChecked(), true, 'ticks outlive the analysis');
      assert.match(plain(await say(p, '#tk-progress')), /1 מתוך 5/);
      // The model is told to help, and not to answer.
      assert.match(o.state.requests.chat[0].messages[0].content, /אסור לך לפתור/);
      const kept = await note(p, (await p.evaluate(() => MH.idb.all('notes'))).find((n) => n.kind === 'task').id);
      assert.ok(kept.data.ai.places['1'].length >= 1);
      // Again: what was ticked stays ticked where the step is the same.
      await p.locator('.tk-ai .tk-checks input').nth(1).check();
      const made = kept.data.ai.at;
      await until(async () => (await note(p, kept.id)).data.ticks.s2, 'the tick of a step');
      await p.click('.tk-ai .tk-head .btn');
      await until(async () => (await note(p, kept.id)).data.ai.at > made, 'a second analysis');
      assert.ok((await note(p, kept.id)).data.ticks.s2);
      // The model fails after its first answer: that one is still shown.
      broken = true;
      await p.click('.tk-back');
      await p.click('#tk-add > summary');
      await p.fill('#tk-text', text('vague').padEnd(60, ' .'));
      await p.click('#tk-add .btn.primary');
      await p.click('.tk-invite .btn.primary');
      await p.locator('.tk-ask').waitFor();
      await until(async () => (await b.store('mhJob_ai')).mhJob_ai.state === 'done', 'the job ends');
      assert.equal((await p.evaluate(() => MH.idb.all('notes'))).filter((n) => n.kind === 'task' && n.data.ai && !n.data.ai.partial).length, 2);
    }, { grant: ['http://127.0.0.1/*'] });
  } finally { await o.close?.(); }
});

test('a study plan: made, ticked, missed, made again, exported', () => withBrowser(async (b) => {
  const soc = recs().find((r) => /סוציולוגיה/.test(r.topic)), stat = recs().find((r) => /סטטיסטיקה/.test(r.topic));
  const long = (r, id, topic, date) => ({ ...r, id, topic, date, text: `${r.text}\n\n01:19:00.000 --> 01:20:00.000\nתודה רבה\n` });
  const lectures = [1, 2, 3, 4, 5].flatMap((n) => [long(soc, `s${n}`, SOC[1], `2026-11-0${n}`), long(stat, `t${n}`, STAT[1], `2026-11-0${n}`)]);
  const p = await open(b, 'plan', { lectures, files: [] });
  await p.click('.empty .btn.primary');
  assert.equal(await p.locator('#pl-go').isDisabled(), true, 'not without a date');
  const dates = await p.evaluate(() => [16, 20].map((n) => MH.days.add(MH.days.of(Date.now()), n)));
  for (const [name, d] of [[SOC[1], dates[0]], [STAT[1], dates[1]]]) await p.locator('.pl-course', { hasText: name }).locator('input[type=date]').fill(d);
  await p.locator('.pl-week input[data-day="1"]').fill('0');
  assert.match(plain(await say(p, '#pl-sum')), /צריך בערך/);
  // The form stays as it is when the page looks for news.
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await sleep(200);
  assert.equal(await p.locator('.pl-week input[data-day="1"]').inputValue(), '0');
  await p.click('#pl-go');
  await p.locator('.pl-today').waitFor();
  const days = await p.locator('.pl-day').evaluateAll((l) => l.map((x) => ({ day: x.dataset.day, text: x.innerText, n: x.querySelectorAll('.pl-s').length })));
  for (const d of days) if ([1, 6].includes(new Date(`${d.day}T00:00Z`).getUTCDay())) assert.equal(d.n, 0, `${d.day} is free`);
  assert.match(plain(days.find((d) => d.day === dates[0]).text), /מבחן: מבוא לסוציולוגיה/);
  const planned = await p.evaluate(async () => (await MH.idb.get('notes', 'plan|main')).data.days.flatMap((d) => d.sessions).length);
  assert.ok(planned > 10);

  // One day has other hours than usual, and the others take over.
  const free = days.find((d) => d.n && d.day < dates[0]).day, dayBox = p.locator(`.pl-day[data-day="${free}"]`);
  await dayBox.locator('.pl-hours').click();
  await dayBox.locator('input[type=number]').fill('0');
  await dayBox.locator('.pl-min .btn').click();
  await until(async () => (await dayBox.locator('.pl-s').count()) === 0, 'that day is free now');
  assert.equal(await p.evaluate(async () => (await MH.idb.get('notes', 'plan|main')).data.missing), 0);

  // Three days later nothing was done.
  await p.evaluate(async () => {
    const n = await MH.idb.get('notes', 'plan|main'), back = (d) => MH.days.add(d, -3);
    n.data.days = n.data.days.map((d) => ({ ...d, day: back(d.day), sessions: d.sessions.map((s) => ({ ...s, id: s.id.replace(/^[\d-]+/, back) })) }));
    n.data.courses.forEach((c) => { c.exams = c.exams.map(back); });
    await MH.idb.put('notes', n);
  });
  await p.reload();
  await p.locator('#pl-missed').waitFor();
  await p.locator('#pl-missed .btn').first().click();
  await until(async () => !(await p.locator('#pl-missed').count()), 'the missed days are planned again');
  const first = p.locator('main .pl-s input').first();
  await first.check();
  await until(async () => Object.keys((await note(p, 'plan|main')).data.ticks).length === 1, 'the tick is kept');
  await p.reload();
  await p.locator('.pl-today').waitFor();
  assert.equal(await p.locator('main .pl-s input').first().isChecked(), true);

  // Only one course.
  await p.selectOption('#course', { label: STAT[1] });
  await until(async () => /מוצג רק/.test(await say(p, 'main')), 'one course');
  assert.equal(await p.locator('.pl-exam', { hasText: 'סוציולוגיה' }).count(), 0);
  await p.selectOption('#course', '');
  await until(async () => await p.locator('.pl-exam', { hasText: 'סוציולוגיה' }).count(), 'all courses');

  await p.locator('.heading .btn', { hasText: 'קובץ ליומן' }).click();
  const ics = (await b.file(/study-plan.*\.ics$/)).data.toString('utf8').replace(/\r\n /g, '');
  const blocks = ics.split('BEGIN:VEVENT').slice(1);
  assert.ok(blocks.length > 8); assert.doesNotMatch(ics, /VALARM/);
  const stamps = blocks.map((x) => [x.match(/DTSTART:(\S+)/)[1], x.match(/DTEND:(\S+)/)[1]]);
  for (const [s, e] of stamps) { assert.ok(e > s); assert.equal(s.slice(0, 8), e.slice(0, 8)); }
  for (let i = 1; i < stamps.length; i++) assert.ok(stamps[i][0] >= stamps[i - 1][1], 'sessions do not overlap');
  assert.equal(new Set(blocks.map((x) => x.match(/UID:(\S+)/)[1])).size, blocks.length);
}));

test('exams from the Moodle calendar, a new assignment, too little time', () => withBrowser(async (b) => {
  const at = (n, h = 9) => israel(n, h, 0) / 1000;
  b.state.ajax = (method, { year, month }) => (method === 'core_calendar_get_calendar_monthly_view' ? { weeks: [{ days: [{ events: [{ name: 'מבחן מועד א', timestart: at(6), course: { id: 201, fullname: SOC[1] } }, { name: 'שיעור רגיל', timestart: at(5), course: { id: 201, fullname: SOC[1] } }, { name: 'מבחן ישן', timestart: at(-5), course: { id: 201, fullname: SOC[1] } }].filter((e) => { const [y, m] = new Date(e.timestart * 1000).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' }).split('-'); return +y === year && +m === month; }) }] }] } : { events: [] });
  const soc = recs().find((r) => /סוציולוגיה/.test(r.topic)), lectures = Array.from({ length: 12 }, (_, i) => ({ ...soc, id: `s${i}`, topic: SOC[1], date: `2026-11-${10 + i}`, text: `${soc.text}\n\n01:29:00.000 --> 01:30:00.000\nתודה\n` }));
  const p = await open(b, 'plan', { lectures, files: [] });
  await p.click('.empty .btn.primary');
  await p.locator('.pl-line .btn', { hasText: 'ביומן של המודל' }).click();
  await p.locator('.pl-found li').waitFor();
  assert.equal(await p.locator('.pl-found li').count(), 1);
  await p.locator('.pl-found .btn').click();
  await p.locator('.pl-found .btn[disabled]').waitFor();
  assert.equal(await p.locator('.pl-course').count(), 1);
  assert.match(plain(await say(p, '#pl-sum')), /רק/);
  await p.click('#pl-go');
  await p.locator('.pl-note.bad').waitFor();
  assert.match(plain(await say(p, '.pl-note.bad')), /מה שחסר/);
  // Something new turns up afterwards.
  await p.evaluate(async (due) => { const c = (await MH.library.courses())[0]; await MH.idb.put('notes', { id: 'task|own:1', ref: 'task|own:1', kind: 'task', course: c.key, courseName: c.name, title: 'סיכום מאמר', at: 1, data: { text: 'סכמו את המאמר בעמוד אחד.', due } }); }, israel(4));
  await p.reload();
  await p.locator('#pl-fresh').waitFor();
  await p.locator('#pl-fresh .btn').click();
  await until(async () => /סיכום מאמר/.test(await say(p, 'main')) && !(await p.locator('#pl-fresh').count()), 'the assignment is in the plan');
  // Then it is handed in: the plan offers to let go of it.
  await p.evaluate(async () => { const n = await MH.idb.get('notes', 'task|own:1'); await MH.idb.put('notes', { ...n, data: { ...n.data, finished: true } }); });
  await p.reload();
  await p.locator('#pl-changed .btn').click();
  await until(async () => !/סיכום מאמר/.test(await say(p, 'main')), 'the finished one is out of the plan');
  await p.evaluate(async () => { const n = await MH.idb.get('notes', 'task|own:1'); await MH.idb.put('notes', { ...n, data: { ...n.data, finished: false } }); });
  await p.reload();
  await p.locator('#pl-fresh .btn').click();
  await p.locator('.pl-s.task a').first().click();
  await p.locator('h1', { hasText: 'סיכום מאמר' }).waitFor();
}));

test('two windows, and a course that is connected to another: no tick is lost', () => withBrowser(async (b) => {
  const soc = recs().find((r) => /סוציולוגיה/.test(r.topic)), stat = recs().find((r) => /סטטיסטיקה/.test(r.topic));
  const lectures = [1, 2, 3].flatMap((n) => [{ ...soc, id: `s${n}`, topic: SOC[1], date: `2026-11-0${n}` }, { ...stat, id: `t${n}`, topic: STAT[1], date: `2026-11-0${n}` }]);
  const own = { id: 'task|own:a', ref: 'task|own:a', kind: 'task', course: SOC[1], courseName: SOC[1], title: 'עבודה', at: 1, data: { text: '1. הסבירו את המושג "עובדה חברתית".\n2. תארו את שיטת המחקר.\n3. השוו בין שני ההוגים.', due: null } };
  const p = await open(b, 'tasks?task=own:a', { lectures, files: [], notes: [own] });
  const q = await open(b, 'tasks?task=own:a', { lectures: [], files: [] }), ticks = async (id) => Object.keys((await note(p, id)).data.ticks || {});
  // Both pages were drawn before either of them ticked.
  await p.locator('.tk-item input').first().waitFor(); await q.locator('.tk-item input').first().waitFor();
  await p.locator('.tk-item input').nth(0).check(); await q.locator('.tk-item input').nth(1).check();
  await p.evaluate(() => { const all = document.querySelectorAll('.tk-item input'); for (const i of [2, 3]) all[i]?.click(); }); // two in one breath
  await until(async () => (await ticks('task|own:a')).length >= 3, 'the ticks of both');

  // The plan: ticks in one window while the other one has the form open.
  await p.goto(`chrome-extension://${b.id}/study.html#plan`); await p.reload(); await p.click('.empty .btn.primary');
  const dates = await p.evaluate(() => [16, 20].map((n) => MH.days.add(MH.days.of(Date.now()), n)));
  for (const [name, d] of [[SOC[1], dates[0]], [STAT[1], dates[1]]]) await p.locator('.pl-course', { hasText: name }).locator('input[type=date]').fill(d);
  for (let i = 0; i < 7; i++) await p.locator(`.pl-week input[data-day="${i}"]`).fill('2');
  await p.click('#pl-go'); await p.locator('.pl-today').waitFor();
  await q.goto(`chrome-extension://${b.id}/study.html#plan`); await q.reload(); await q.locator('.pl-today').waitFor();
  await p.locator('main .pl-s input').nth(0).check(); await q.locator('main .pl-s input').nth(1).check();
  await until(async () => (await ticks('plan|main')).length === 2, 'the ticks of both windows');
  await p.locator('.heading .btn', { hasText: 'עריכת' }).click(); await p.locator('#pl-go').waitFor();
  await q.locator('main .pl-s input').nth(2).check(); await until(async () => (await ticks('plan|main')).length === 3, 'ticked while the form is open');
  await p.click('#pl-go'); await p.locator('.pl-today').waitFor();
  assert.equal((await ticks('plan|main')).length, 3, 'the new plan knows it');
  // The window that still shows the old plan does not write it back.
  const made = (await note(p, 'plan|main')).data.days.length;
  await q.locator('main .pl-s input').nth(0).uncheck().catch(() => {}); await sleep(300);
  assert.equal((await note(p, 'plan|main')).data.days.length, made);

  // Its course goes on under another name: the lectures stay in the plan.
  const learned = () => note(p, 'plan|main').then((n) => new Set(n.data.days.flatMap((d) => d.sessions).filter((s) => s.type === 'learn').map((s) => s.unit)).size);
  assert.equal(await learned(), 6);
  await p.evaluate(({ from, to }) => chrome.storage.local.set({ mhCourseLinks: { [MH.library.courseKey(from)]: MH.library.courseKey(to) } }), { from: SOC[1], to: STAT[1] });
  await p.reload(); await p.locator('.pl-today').waitFor();
  await p.locator('.heading .btn', { hasText: 'עריכת' }).click(); await p.click('#pl-go'); await p.locator('.pl-today').waitFor();
  assert.equal(await learned(), 6, 'all six lectures');
}));
