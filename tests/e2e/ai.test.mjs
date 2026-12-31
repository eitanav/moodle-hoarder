import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, withBrowser, until, sleep, killWorker, sayYes } from './harness.mjs';
import { startOllama, studyAnswer, MODELS } from './ollama.mjs';

const GRANT = { grant: ['http://127.0.0.1/*'] };
// Three topics with their own words, about 12 minutes of talking.
const TOPICS = {
  זיכרון: ['המודל הרב מאגרי של אטקינסון ושיפרין מחלק את הזיכרון לשלושה מאגרים.', 'הזיכרון החושי שומר מידע חזותי בערך חצי שנייה ואחר כך הוא דועך.', 'הזיכרון לטווח קצר מחזיק בערך שבע יחידות מידע לפי ג\'ורג\' מילר.', 'שינון של המידע שומר אותו בזיכרון לטווח קצר ומעביר אותו הלאה.'],
  כליה: ['הכליה מסננת את הדם בפקעית ומחזירה את רוב המים אל הגוף.', 'קצב הסינון אצל מבוגר בריא הוא מאה עשרים וחמישה מיליליטר בדקה.', 'חלבון בשתן הוא סימן לפגיעה בקרום הסינון של הפקעית.', 'זה יהיה במבחן, תזכרו את שלושת התהליכים של הנפרון.'],
  גיבוב: ['טבלת גיבוב ממפה כל מפתח לתא במערך בעזרת פונקציית גיבוב.', 'התנגשות קורית כששני מפתחות מגיעים לאותו תא בטבלה.', 'בשיטת השרשור כל תא מחזיק רשימה מקושרת של איברים.', 'מיעון פתוח שומר את כל האיברים בתוך המערך עצמו.'],
};
const clock = (s) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.000`;
function lecture(minutes = 12, words = Object.values(TOPICS)) {
  let out = 'WEBVTT\n', at = 0;
  for (const [k, lines] of words.entries()) for (let i = 0; at < (k + 1) * minutes * 60 / words.length; i++, at += 8) out += `\n${clock(at)} --> ${clock(at + 7)}\n${lines[i % lines.length]} ${['לכן', 'בנוסף', 'מצד שני', 'למשל'][i % 4]} ${lines[(i * 3 + 1) % lines.length].replace(/\.$/, '')} בחלק ${i}.\n`;
  return out;
}
const rec = (id, topic = 'מבוא למדעים', more = {}) => ({ id, topic, date: `0${id.length % 9 + 1}/11/2026`, url: 'https://ariel-ac-il.zoom.us/rec/play/abc', startEpoch: 1.79e12, text: lecture(), at: 1, ...more });

// An assistant that is on, with the lectures already in the library.
async function ready(b, o, recs = [rec('r1')]) {
  await b.evalSw(async ({ url, recs }) => {
    await updateSetting('aiUrl', url); await updateSetting('aiEnabled', true);
    for (const r of recs) await MH.idb.put('transcripts', r);
  }, { url: o.url, recs });
}
const study = async (b, hash) => {
  const p = await b.context.newPage();
  p.on('pageerror', (e) => b.logs.push(`[page crash] ${e.message}`)); await sayYes(p);
  await p.goto(`chrome-extension://${b.id}/study.html${hash}`);
  return p;
};
const add = (p, kind, ref, params, title = 'הרצאה') => p.evaluate((x) => MH.send({ type: 'mh-ai-add', tasks: [x] }), { kind, ref, title, course: 'מבוא למדעימ', courseName: 'מבוא למדעים', params });
const note = (b, id) => b.evalSw((x) => MH.idb.get('notes', x), id);
const parts = (o) => o.state.requests.chat.filter((x) => x.format?.properties.points && x.format.properties.title && !x.format.properties.questions).length;
async function withAi(options, fn, recs) {
  const o = await startOllama({ answer: studyAnswer, ...options });
  try { await withBrowser(async (b) => { await ready(b, o, recs); await fn(b, o); }, GRANT); } finally { await o.close(); }
}

describe('Local AI', { concurrency: 3 }, () => {
test('a summary from the button to the saved file', () => withAi({ chunk: 20 }, async (b, o) => {
  const p = await study(b, '#summary?item=rec|r1');
  await p.locator('#sm-make').waitFor();
  assert.ok(await p.locator('.sm-outline').count() >= 3, 'an outline before anything ran');
  await p.locator('#sm-make').click();
  await p.locator('.sm-bar[role=status]').waitFor();
  await until(async () => (await p.locator('.sm-sec:not(.sm-outline)').count()) > 0, 'the first part, while it runs');
  assert.equal((await b.store('mhJob_ai')).mhJob_ai.state, 'running');
  await b.job('ai', ['done']);
  const n = await note(b, 'summary|rec|r1');
  assert.ok(n.data.sections.length >= 3 && n.data.sections.every((x) => x.points.length >= 2 && x.points.every((k) => k.src.end > k.src.start && k.src.end <= 730)));
  assert.match(JSON.stringify(n.data.sections.flatMap((x) => x.exam)), /זה יהיה במבחן/);
  assert.equal(await note(b, 'draft|summary|rec|r1'), undefined);
  assert.equal(await b.evalSw(async () => (await MH.idb.all('notes')).filter((x) => x.kind === 'step').length), 0, 'no leftovers');
  const talks = o.state.requests.chat.filter((x) => x.messages.length <= 2).length;
  assert.equal(o.state.requests.unload.length, Math.floor((talks - 1) / 3), 'the memory of finished conversations is given back');
  assert.ok(o.state.requests.unload.every((x) => x.keep_alive === 0 && !x.prompt));
  await p.locator('.sm-made').waitFor();

  // Every sentence leads to the words it came from.
  const line = p.locator('.sm-points .sm-item').first(), text = await line.locator('.sm-body').innerText();
  await line.locator('.sm-at').click();
  assert.ok((await line.locator('.sm-quote').innerText()).includes(text.split(' ').slice(0, 5).join(' ')));
  assert.match(await line.locator('.sm-quote a').getAttribute('href'), /startTime=179\d+/);

  // Edits stay, also after a reload.
  await p.locator('#sm-edit').click();
  await line.locator('[data-path]').fill('שורה שכתבתי בעצמי <b>עם</b> סימנים');
  const before = await p.locator('.sm-points .sm-item').count();
  await p.locator('.sm-points .sm-item').nth(1).locator('.sm-x').click();
  await p.locator('.sm-add').first().click();
  await p.keyboard.type('שורה חדשה שהוספתי');
  await p.locator('#sm-edit').click();
  await until(async () => (await p.locator('.sm-editing').count()) === 0, 'editing ended');
  await p.reload(); await p.locator('.sm-made').waitFor();
  const all = await p.locator('.sm-points .sm-item').allInnerTexts();
  assert.equal(all.length, before);
  assert.ok(all.some((x) => x.includes('שורה שכתבתי בעצמי <b>עם</b> סימנים')) && all.some((x) => x.includes('שורה חדשה שהוספתי')));

  await p.locator('#sm-save').click();
  await p.getByRole('menuitem', { name: 'דף HTML' }).click();
  const html = (await b.file(/\.html$/)).data.toString('utf8');
  assert.match(html, /&lt;b&gt;עם&lt;\/b&gt;/); assert.match(html, /dir="rtl"/); assert.match(html, /startTime=179/);
  await p.locator('#sm-save').click();
  await p.getByRole('menuitem', { name: 'Markdown' }).click();
  assert.match((await b.file(/\.md$/)).data.toString('utf8'), /^# מבוא למדעים[\s\S]*\n## [\s\S]*\[\d\d:\d\d\]\(https:/);
  await p.getByRole('button', { name: 'מחיקת הסיכום' }).click();
  await p.locator('#sm-make').waitFor();
  assert.equal(await note(b, 'summary|rec|r1'), undefined);
}));

test('goes on after Chrome stopped the worker, without doing anything twice', () => withAi({ chunk: 25 }, async (b, o) => {
  const p = await study(b, '#summary?item=rec|r1');
  await add(p, 'summary', 'rec|r1');
  await until(() => parts(o) >= 1, 'work began');
  await killWorker(b); await sleep(200); await killWorker(b);
  // Read through the page: a question to a worker that was just stopped can
  // stay without an answer for ever.
  // A finished job is shown once, so a page opened after that (killWorker opens
  // one) clears its record: nothing there and nothing waiting is done as well.
  const state = () => p.evaluate(async () => { const { mhJob_ai: j, mhAiQueue: q } = await chrome.storage.local.get(['mhJob_ai', 'mhAiQueue']); return j?.state || (q ? 'waiting' : 'done'); });
  const finished = (what) => until(async () => { const x = await state(); assert.ok(!['error', 'cancelled'].includes(x), `${what}: ${x}`); return x === 'done'; }, what, 60000);
  await finished('after the worker was stopped twice');
  const total = await p.evaluate(async () => (await MH.idb.get('notes', 'summary|rec|r1')).data.sections.length);
  assert.equal(parts(o), total, 'every part was asked for once');
  // The worker dies in the very moment the task ends.
  await p.evaluate(() => chrome.storage.local.remove('mhJob_ai'));
  o.state.chunk = 0;
  await add(p, 'summary', 'rec|r1');
  for (let i = 0; i < 6; i++) { await killWorker(b); if (await state() === 'done') break; }
  await finished('stopped at the end');
  assert.equal(parts(o), total * 2);
}));

test('the page that does the work disappears: the task goes on in a new one, but not for ever', () => withAi({ chunk: 40 }, async (b, o) => {
  const p = await study(b, '#summary?item=rec|r1');
  await add(p, 'summary', 'rec|r1'); await add(p, 'summary', 'rec|r2', undefined, 'אחרת');
  const lose = () => b.evalSw(async () => { await chrome.offscreen.closeDocument(); await MH.checkAi(); return (await chrome.storage.local.get('mhAiQueue')).mhAiQueue.tasks[0].ref; });
  await until(() => parts(o) >= 1, 'work began');
  assert.deepEqual([await lose(), await lose(), await lose()], ['rec|r1', 'rec|r1', 'rec|r2']);
  const j = await b.job('ai', ['running']);
  assert.deepEqual([j.done, j.failed], [1, 1]);
}));

test('goes on after the browser was closed, from the same part', async () => {
  const o = await startOllama({ answer: studyAnswer, chunk: 30 });
  let b = await launch(GRANT);
  try {
    await ready(b, o);
    let p = await study(b, '#summary?item=rec|r1');
    await add(p, 'summary', 'rec|r1', undefined, 'השיעור על הזיכרון');
    await until(async () => (await note(b, 'draft|summary|rec|r1'))?.data.sections.length >= 2, 'two parts');
    const again = await b.close({ keep: true }), asked = parts(o);
    b = await launch({ again, ...GRANT });
    p = await study(b, '#summary?item=rec|r1');
    assert.equal((await b.job('ai', ['interrupted'])).state, 'interrupted');
    assert.match(await p.locator('.job').innerText(), /אפשר להמשיך מאותו מקום/);
    await until(async () => (await p.locator('.sm-sec').count()) >= 2, 'what was written is there');
    await p.locator('.job').getByRole('button', { name: 'המשך' }).click();
    await b.job('ai', ['done']);
    const total = (await note(b, 'summary|rec|r1')).data.sections.length;
    assert.ok(parts(o) - asked <= total - 2 + 1, `asked ${parts(o) - asked} of ${total} again`);
  } finally { await b.close(); await o.close(); }
});

test('cancel in the middle, and new work right after it', () => withAi({ chunk: 60, pieces: 40 }, async (b, o) => {
  const p = await study(b, '#summary?item=rec|r1');
  await add(p, 'summary', 'rec|r1'); await add(p, 'summary', 'rec|r2');
  await until(async () => (await note(b, 'draft|summary|rec|r1'))?.data.sections.length >= 1, 'one part');
  await until(() => o.state.requests.chat.length >= 3, 'the next one is being written');
  await p.locator('.job').getByRole('button', { name: 'ביטול' }).click();
  await b.job('ai', ['cancelled']);
  o.state.chunk = 0;
  assert.deepEqual(await add(p, 'summary', 'rec|r2'), { ok: true });
  await b.job('ai', ['done']);
  assert.ok(o.state.dropped >= 1, 'the model was told to stop');
  assert.ok(await note(b, 'summary|rec|r2'));
  assert.equal(await note(b, 'summary|rec|r1'), undefined);
  // The half that was written is still offered, and going on does not repeat it.
  await p.goto(`chrome-extension://${b.id}/study.html#summary?item=rec|r1`); await p.reload();
  const first = (await note(b, 'draft|summary|rec|r1')).data.sections[0], before = o.state.requests.chat.length;
  await p.locator('.sm-bar').getByRole('button', { name: 'המשך' }).click();
  const whole = (await until(async () => note(b, 'summary|rec|r1'), 'the summary', 20000)).data;
  assert.deepEqual(whole.sections[0], first);
  assert.ok(!o.state.requests.chat.slice(before).some((r) => r.messages[1].content === o.state.requests.chat[0].messages[1].content), 'the first part was not read again');
  await b.job('ai', ['done']);
  assert.equal(await b.evalSw(async () => (await MH.idb.all('notes')).filter((x) => x.kind === 'step').length), 0);
}, [rec('r1'), rec('r2', 'קורס אחר לגמרי')]));

test('two tabs add work together', () => withAi({ chunk: 5 }, async (b, o) => {
  const p = await study(b, '#summary'), q = await study(b, '#summary');
  await Promise.all([add(p, 'summary', 'rec|r1'), add(q, 'summary', 'rec|r2'), add(p, 'cards', 'rec|r1'), add(q, 'summary', 'rec|r1')]);
  const j = await b.job('ai', ['done', 'error'], 90000);
  assert.deepEqual([j.state, j.done, j.failed], ['done', 3, 0]);
  assert.ok(await note(b, 'summary|rec|r1') && await note(b, 'summary|rec|r2'));
  const cards = await b.evalSw(() => MH.idb.all('cards'));
  assert.ok(cards.length >= 5);
  assert.ok(cards.every((c) => c.front && c.back && c.src.kind === 'rec' && c.origin === 'ai' && c.due && c.course));
}, [rec('r1'), rec('r2', 'קורס אחר לגמרי')]));

test('Ollama closes in the middle, and everything that can be wrong with it', () => withAi({ chunk: 40 }, async (b, o) => {
  const p = await study(b, '#summary?item=rec|r1');
  const bar = () => p.locator('.job').innerText();
  await add(p, 'summary', 'rec|r1');
  await until(async () => (await note(b, 'draft|summary|rec|r1'))?.data.sections.length >= 1, 'one part');
  await o.stop();
  assert.equal((await b.job('ai', ['error'])).message, 'ai-server');
  await until(async () => /Ollama לא עונה/.test(await bar()), 'says what to do');
  await o.start(); o.state.chunk = 0;
  const resume = () => p.locator('.job').getByRole('button', { name: 'המשך' }).click();
  for (const [change, back, code, text] of [
    [() => { o.state.models = [MODELS.embed]; }, () => { o.state.models = [MODELS.chat, MODELS.embed]; }, 'ai-model', /לא מותקן מודל/],
    [() => { o.state.mode = 'memory'; }, () => { o.state.mode = ''; }, 'ai-memory', /אין מספיק זיכרון/],
    [() => { o.state.mode = 'forbidden'; }, () => { o.state.mode = ''; }, 'ai-blocked', /חסם/],
  ]) {
    change(); await resume();
    await until(async () => { const j = (await b.store('mhJob_ai')).mhJob_ai; return j.state === 'error' && j.message === code; }, code);
    await until(async () => text.test(await bar()), `${code} explained`);
    back();
  }
  // The system killed the model process once: nobody has to know.
  o.state.answer = (body) => { o.state.mode = o.state.crashed ? '' : 'crash'; return studyAnswer(body); };
  await resume();
  await b.job('ai', ['done']);
  assert.equal(o.state.crashed, 1);
  assert.ok((await note(b, 'summary|rec|r1')).data.sections.length >= 3);

  // Nothing usable: this one fails, the next still runs.
  o.state.answer = (body) => (JSON.stringify(body.messages).includes('קורס אחר') ? studyAnswer(body) : { cut: 'סליחה, אני לא' });
  await Promise.all([add(p, 'cards', 'rec|r1', undefined, 'כרטיסיות'), add(p, 'summary', 'rec|r2')]);
  const j = await b.job('ai', ['done']);
  assert.deepEqual([j.failed, j.done, j.failures[0].message], [1, 2, 'ai-answer']);
  assert.ok(await note(b, 'summary|rec|r2'));
  assert.deepEqual(await p.evaluate(() => MH.send({ type: 'mh-ai-add', tasks: [{ kind: 'summary', ref: 'rec|gone', title: 'x' }] })), { ok: true });
  assert.equal((await b.job('ai', ['done'])).failures[0].message, 'ai-source');
}, [rec('r1'), rec('r2', 'קורס אחר לגמרי')]));

test('what the student corrected is not replaced without asking', () => withAi({ chunk: 2 }, async (b) => {
  const p = await study(b, '#summary?item=rec|r1');
  await p.locator('#sm-make').click(); await b.job('ai', ['done']); await p.locator('.sm-made').waitFor();
  const first = p.locator('.sm-points .sm-item [data-path]').first(), mine = async () => JSON.stringify((await note(b, 'summary|rec|r1')).data).includes('התיקון שלי');
  // Opening and closing the editor alone changes nothing.
  await p.locator('#sm-edit').click(); await p.locator('#sm-edit').click(); await until(async () => (await p.locator('.sm-editing').count()) === 0, 'editing ended');
  assert.equal((await note(b, 'summary|rec|r1')).data.edited, undefined);
  // "Again" in the middle of typing: the page asks, and "no" keeps the text.
  await p.evaluate(() => { self.asked = 0; MH.ask = async () => { self.asked++; return false; }; });
  await p.locator('#sm-edit').click(); await first.fill('התיקון שלי');
  await p.locator('.study-head button, button').filter({ hasText: 'סיכום מחדש' }).first().click();
  await until(() => p.evaluate(() => self.asked === 1), 'the question');
  assert.ok(await mine());
  // The lecture was downloaded again and is a little different; the exam sheet
  // reads it again and leaves the corrected summary alone.
  await b.evalSw(async () => { const r = await MH.idb.get('transcripts', 'r1'); await MH.idb.put('transcripts', { ...r, text: r.text.replace('הכליה מסננת', 'הכליה תמיד מסננת') }); });
  await add(p, 'sheet', 'course|מבוא למדעים', { recs: ['r1'], docs: [] }); await b.job('ai', ['done']);
  assert.ok((await note(b, 'sheet|course|מבוא למדעים')).data.topics.length); assert.ok(await mine(), 'after the exam sheet');
  // Asked for a new one, then went on correcting the old one: the correction stays.
  await b.evalSw(async () => { const n = await MH.idb.get('notes', 'summary|rec|r1'); await MH.idb.put('notes', { ...n, data: { ...n.data, edited: Date.now() + 1000 } }); });
  await p.evaluate(() => MH.send({ type: 'mh-ai-add', tasks: [{ kind: 'summary', ref: 'rec|r1', title: 'x', course: 'מבוא למדעים', courseName: 'מבוא למדעים', asked: Date.now() }] })); await b.job('ai', ['done']);
  assert.ok(await mine(), 'after a run that began before the correction');
}));

test('the exam sheet comes along when its lectures move to another course', () => withBrowser(async (b) => {
  const p = await study(b, '');
  await p.evaluate(async (r) => {
    const topic = (x) => ({ of: 1, topics: [{ title: x, points: [{ text: `נקודה של ${x}` }], terms: [], examples: [], exam: [], questions: [] }], sources: [], skipped: 0 });
    await MH.idb.put('transcripts', { ...r, id: 'a1', topic: 'סטטיסטיקה למדעי החברה' }); await MH.idb.put('transcripts', { ...r, id: 'b1', topic: 'נוירוביולוגיה' });
    const [from, to] = ['סטטיסטיקה למדעי החברה', 'נוירוביולוגיה'].map(MH.library.courseKey);
    await MH.idb.put('notes', { id: `sheet|course|${from}`, ref: `course|${from}`, kind: 'sheet', course: from, courseName: 'סטטיסטיקה למדעי החברה', title: 'סטטיסטיקה למדעי החברה', at: 1, model: 'm', data: topic('שונות') });
    await chrome.storage.local.set({ mhCourseLinks: { [from]: to } });
  }, rec('x'));
  await p.goto(`chrome-extension://${b.id}/study.html#summary?course=${encodeURIComponent('נוירוביולוגיה')}&item=sheet`); await p.reload();
  await p.locator('.sm-made').waitFor(); assert.match(await p.locator('main').first().innerText(), /נקודה של שונות/);
  // With a sheet of its own both can be opened.
  await p.evaluate(async () => { const to = MH.library.courseKey('נוירוביולוגיה'), all = await MH.idb.all('notes'), n = all.find((x) => x.kind === 'sheet'); await MH.idb.put('notes', { ...n, id: `sheet|course|${to}`, ref: `course|${to}`, course: to, title: 'נוירוביולוגיה', at: 2, data: { ...n.data, topics: [{ ...n.data.topics[0], title: 'סינפסה', points: [{ text: 'נקודה של סינפסה' }] }] } }); });
  await p.reload(); await p.locator('.sm-made').waitFor(); assert.match(await p.locator('main').first().innerText(), /נקודה של סינפסה/);
  await p.locator('.recs button').filter({ hasText: 'דף למבחן:' }).click();
  await until(async () => /נקודה של שונות/.test(await p.locator('main').first().innerText()), 'the sheet it came with');
}));

test('exam sheet and quiz of a course', () => withAi({}, async (b, o) => {
  const p = await study(b, '#summary');
  await p.locator('.recs button').first().click();
  await p.locator('#sm-sheet').click();
  await b.job('ai', ['done'], 90000);
  await p.locator('.sm-made').waitFor();
  const sheet = (await b.evalSw(() => MH.idb.all('notes'))).find((n) => n.kind === 'sheet');
  assert.ok(sheet.data.topics.length >= 3, `topics: ${sheet.data.topics.length}`);
  assert.ok(sheet.data.topics.some((x) => new Set(x.from.map((k) => k.ref)).size === 2), 'the same topic from two lectures is one topic');
  assert.ok(sheet.data.topics.some((x) => x.exam.length) && sheet.data.topics.some((x) => x.questions.length));
  assert.ok(await note(b, 'summary|rec|r1') && await note(b, 'summary|rec|r22'), 'every lecture got its summary on the way');
  const asked = parts(o);
  assert.ok(await p.locator('.sm-sec').count() === sheet.data.topics.length);
  await p.locator('.sm-choose summary').click(); await p.locator('#sm-sheet').click();
  await b.job('ai', ['done']);
  assert.ok(parts(o) - asked <= sheet.data.topics.length, 'summaries are used again');

  await add(p, 'quiz', 'rec|r1', { count: 6 });
  await until(async () => (await note(b, 'quiz|rec|r1'))?.data.questions.length, 'a quiz');
  const { questions } = (await note(b, 'quiz|rec|r1')).data;
  assert.ok(questions.length <= 6 && questions.every((q) => q.options.length === 4 && new Set(q.options).size === 4 && !/תשובה אחרת/.test(q.options[q.answer]) && q.src.id === 'r1'));
}, [rec('r1'), rec('r22')]));

test('a file of the course: pages instead of times', () => withAi({}, async (b, o) => {
  const id = '77|1204|מצגת 3 | כליות.pdf', ref = `doc|${id}`;
  await b.evalSw((d) => MH.idb.put('docs', d), { id, courseId: '77', courseName: 'מבוא למדעים', section: 'שבוע 3', name: 'מצגת 3 | כליות.pdf', type: 'pdf', kind: 'file', url: '', at: 1, pages: Array.from({ length: 30 }, (_, i) => ({ n: i + 1, text: `${TOPICS.כליה[i % 4]} ${TOPICS.גיבוב[(i + 1) % 4]} שקף מספר ${i + 1} בנושא.` })) });
  const p = await study(b, `#summary?item=${encodeURIComponent(ref)}`);
  await p.locator('#sm-make').click();
  await b.job('ai', ['done']);
  const n = await note(b, `summary|${ref}`);
  assert.ok(n.data.sections.every((x) => x.points.every((k) => k.src.kind === 'doc' && k.src.id === id && k.src.page >= 1 && k.src.page <= 30)));
  await p.locator('.sm-made').waitFor();
  const chip = p.locator('.sm-points .sm-at').last();
  assert.match(await chip.innerText(), /^עמ' \d+$/);
  await chip.click();
  assert.match(await p.locator('.sm-quote').innerText(), new RegExp(`שקף מספר ${(await chip.innerText()).match(/\d+/)[0]} `));
  await p.locator('.sm-next button').first().click();
  await until(async () => (await b.evalSw(() => MH.idb.all('cards'))).some((c) => c.src.kind === 'doc'), 'cards from the file');
}));

test('text from a model or a transcript stays text, on the page and in the files', () => withBrowser(async (b) => {
  const bad = '<img src=x onerror="document.title=1"></title><script>document.title=2</script>[x](javascript:alert(1)) &amp; "';
  await b.evalSw(async ({ bad, r }) => {
    const src = { kind: 'rec', id: 'r1', start: 8, end: 16 }, x = { text: bad, src };
    const sec = { title: bad, src, points: [x], terms: [{ term: bad, ...x }], examples: [x], questions: [x], exam: [{ category: 'exam', ...x }, { category: 'skip', certainty: 'negative', ...x }, { category: 'skip', certainty: 'reserved', ...x }, { category: 'exam', certainty: 'question', ...x }] };
    await MH.idb.put('transcripts', r);
    const row = { ref: 'rec|r1', course: 'c', courseName: bad, title: bad, at: 1, model: bad };
    await MH.idb.put('notes', { ...row, id: 'summary|rec|r1', kind: 'summary', data: { of: 1, brief: bad, sections: [sec] } });
  }, { bad, r: rec('r1', bad) });
  const p = await study(b, '#summary?item=rec|r1');
  await p.locator('.sm-made').waitFor();
  await p.locator('.sm-at').first().click(); await p.locator('.sm-quote').waitFor();
  assert.equal(await p.locator('main img, main script, main a[href^="javascript:"]').count(), 0);
  assert.ok((await p.locator('.sm-points').innerText()).includes(bad.trim()));
  assert.deepEqual(await p.locator('.sm-exam .tag').allInnerTexts(), ['לא למבחן', 'נאמר שאולי לא במבחן', 'שאלה, בלי תשובה ברורה'], '"probably not" is not shown as "not"');
  await p.locator('#sm-save').click(); await p.getByRole('menuitem', { name: 'HTML' }).click();
  const html = (await b.file(/\.html$/)).data.toString('utf8');
  const q = await b.context.newPage(); await q.setContent(html); await sleep(200);
  assert.equal(await q.locator('img, script, a[href^="javascript:"], [onerror]').count(), 0);
  assert.ok(!/^[12]$/.test(await q.title()) && !/^[12]$/.test(await p.title()));
  await p.locator('#sm-save').click(); await p.getByRole('menuitem', { name: 'Markdown' }).click();
  const text = (await b.file(/\.md$/)).data.toString('utf8');
  assert.ok(!/(^|[^\\])<(?:img|script)/.test(text) && !/[^\\]\]\(javascript:/.test(text), 'nothing in the Markdown is a tag or a link');
}));

test('without the assistant: an outline, the exam moments and the way in', () => withBrowser(async (b) => {
  let p = await study(b, '#summary');
  assert.match(await p.locator('.empty').innerText(), /תמלול/);
  await b.evalSw(async (r) => { for (const x of r) await MH.idb.put('transcripts', x); }, [rec('r1'), rec('r9', 'שקט', { text: 'שלום' })]);
  await p.reload(); await p.close();
  p = await study(b, '#summary?item=rec|r1');
  await p.locator('.sm-outline').first().waitFor();
  assert.match(await p.locator('main').innerText(), /זיכרון[\s\S]*מפתח/);
  assert.match(await p.locator('.sm-exam').first().innerText(), /זה יהיה במבחן/);
  assert.match(await p.locator('.sm-invite a').getAttribute('href'), /options\.html#ai/);
  assert.equal(await p.locator('#sm-make').count(), 0);
  await p.goto(`chrome-extension://${b.id}/study.html#summary?item=rec|r9`);
  await until(async () => /קצר מדי/.test(await p.locator('main').innerText()), 'a very short transcript');
  // Turned on, but Chrome was not asked yet: the settings lead to that step,
  // and a click on the button says what is missing instead of doing nothing.
  await p.goto(`chrome-extension://${b.id}/options.html#ai`);
  await p.locator('#s-aiEnabled').click();
  await p.locator('#ai-allow').waitFor();
  assert.match(await p.locator('.ai-step.now').last().innerText(), /127\.0\.0\.1/);
  await p.goto(`chrome-extension://${b.id}/study.html#summary?item=rec|r1`);
  await p.locator('#sm-make').click();
  await until(async () => /מפעילים אותו בהגדרות/.test(await p.locator('.sm-bad').innerText().catch(() => '')), 'the reason');
  assert.equal(await p.locator('#sm-make').isEnabled(), true);
}));

test('only cloud models: the settings say so, and no word leaves the computer', () => withAi({ models: [MODELS.cloud] }, async (b, o) => {
  await b.evalSw(() => updateSetting('aiModel', 'gpt-oss:120b-cloud'));
  const p = await b.context.newPage(); p.on('pageerror', (e) => b.logs.push(`[page crash] ${e.message}`));
  await p.goto(`chrome-extension://${b.id}/options.html#ai`);
  await p.locator('#ai-cloud').waitFor();
  assert.match(await p.locator('#ai-cloud').innerText(), /בענן[\s\S]*gpt-oss:120b-cloud[\s\S]*לא משתמש/);
  assert.equal(await p.locator('[data-model^="gpt-oss"]').count(), 0); assert.equal(await p.locator('#ai-test').count(), 0);
  await p.locator('#ai-get').waitFor();
  // Straight to the queue, past every page: the work stops before anything is sent.
  const s = await study(b, '#summary?item=rec|r1');
  await add(s, 'summary', 'rec|r1'); await b.job('ai', ['done', 'error', 'failed', 'stopped'], 20000).catch(() => {});
  assert.deepEqual([o.state.requests.chat.length, o.state.requests.embed.length], [0, 0]);
  // A local model beside it is used, although the other one was chosen.
  o.state.models.push(MODELS.chat, MODELS.embed);
  await add(s, 'summary', 'rec|r1'); await until(async () => !!(await note(b, 'summary|rec|r1')), 'a summary', 40000);
  assert.ok(o.state.requests.chat.length > 0 && o.state.requests.chat.every((x) => x.model === 'gemma3:4b'));
}));

test('settings: from nothing to a model that answers', async () => {
  const o = await startOllama({ models: [], chunk: 60, answer: 'סינון מעביר מים מהדם לצינורית. ספיגה חוזרת מחזירה אותם לדם.' });
  try {
    await withBrowser(async (b) => {
      await o.stop();
      await b.evalSw((url) => updateSetting('aiUrl', url), o.url);
      const p = await b.context.newPage(); p.on('pageerror', (e) => b.logs.push(`[page crash] ${e.message}`)); await sayYes(p);
      await p.goto(`chrome-extension://${b.id}/options.html#ai`);
      await p.locator('.ai-cost').waitFor();
      await p.locator('#s-aiEnabled').click();
      await until(async () => /לא עונה/.test(await p.locator('#ai-body').innerText()), 'Ollama is not running');
      await o.start();
      await p.locator('#ai-get').waitFor({ timeout: 10000 }); // noticed by itself
      await p.locator('#ai-get').click();
      await until(async () => /מתוך/.test(await p.locator('#ai').innerText()), 'progress');
      await p.locator('[data-model="gemma3:4b"]').getByRole('button', { name: 'עצירה' }).click();
      await until(async () => /ממשיכה מאותו מקום/.test(await p.locator('[data-model="gemma3:4b"]').innerText()), 'stopped');
      assert.ok(o.state.dropped >= 1);
      await until(() => o.state.models.some((m) => m.name.startsWith('embeddinggemma')), 'the other one goes on');
      await p.locator('[data-model="gemma3:4b"]').getByRole('button', { name: 'הורדה' }).click();
      await p.locator('#ai-test:not([disabled])').waitFor();
      await p.locator('#ai-test').click();
      await until(async () => /בערך \S+ דק/.test(await p.locator('.ai-speed').innerText().catch(() => '')), 'an estimate');
      assert.match(await p.locator('.ai-answer').innerText(), /ספיגה חוזרת/);
      assert.ok((await b.store('mhAiSpeed')).mhAiSpeed.out > 0);
      await p.locator('.ai-ready button').waitFor();
      o.state.mode = 'memory'; await p.locator('#ai-test').click();
      await until(async () => /אין מספיק זיכרון/.test(await p.locator('.ai-test').innerText()), 'memory');
      o.state.mode = '';
      await p.locator('[data-model="gemma3:4b"] .btn.icon').click();
      await until(async () => o.state.models.length === 1 && (await p.locator('#ai-get').count()) === 1, 'removed');
      assert.doesNotMatch(await p.locator('#ai').innerText(), /opt\.ai|undefined|NaN/);
    }, GRANT);
  } finally { await o.close(); }
});
});
