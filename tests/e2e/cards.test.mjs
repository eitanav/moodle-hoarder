import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { withBrowser, readZip, until, sayYes, sleep } from './harness.mjs';
import { startOllama, studyAnswer } from './ollama.mjs';
import { recordings } from '../fixtures/ask/load.mjs';

const at = (s) => new Date(s * 1000).toISOString().slice(11, 23);
const vtt = (lines, every = 40) => 'WEBVTT\n\n' + lines.map((x, i) => `${at(i * every)} --> ${at(i * every + 8)}\n${x}\n`).join('\n');
const SAID = ['בשיעור הקודם דיברנו על הכליה', 'קצב הסינון הוא נפח הנוזל שהכליה מסננת בדקה', 'אצל אדם בריא מדובר במאה עשרים וחמישה מיליליטר', 'רנין מופרש כשלחץ הדם יורד'];
const REC = { id: 'r1', topic: 'פיזיולוגיה של הכליה', date: '2026-11-10 10:00', url: 'https://ariel-ac-il.zoom.us/rec/play/abc?x=1', startEpoch: 1.79e12, text: vtt(SAID), at: 1, stars: { 400: { start: 40, end: 48, text: SAID[1] }, 1200: { start: 120, end: 128, text: SAID[3] } } };
const src = (start) => ({ kind: 'rec', id: 'r1', start, end: start + 8 });

async function open(b, { cards = [], notes = [], docs = [], view = '', recs = [REC], name = 'page' } = {}) {
  const p = await b.context.newPage();
  p.on('pageerror', (e) => b.logs.push(`[${name} crash] ${e.message}`));
  await p.goto(`chrome-extension://${b.id}/study.html`);
  await p.evaluate(async (d) => {
    for (const r of d.recs) await MH.idb.put('transcripts', r);
    for (const x of d.docs) await MH.idb.put('docs', x);
    const c = (await MH.library.courses())[0];
    for (const x of d.cards) await MH.idb.put('cards', { course: c?.key, courseName: c?.name, origin: 'manual', at: 1, ...x });
    for (const x of d.notes) await MH.idb.put('notes', { course: c?.key, courseName: c?.name, at: 1, ...x });
  }, { cards, notes, docs, recs });
  await go(p, view);
  return p;
}
async function go(p, view = '', course) {
  const id = new URL(p.url()).host;
  await p.goto('about:blank');
  await p.goto(`chrome-extension://${id}/study.html#cards?${new URLSearchParams({ ...(course ? { course } : {}), ...(view ? { view } : {}) })}`);
  await p.locator('#main > *').first().waitFor();
}
const row = (p, id) => p.evaluate((x) => MH.idb.get('cards', x), id);
const all = (p) => p.evaluate(() => MH.idb.all('cards'));
const front = (p) => p.locator('#cd-sit .cd-q').innerText();
// By place on the keyboard, with the letters of a Hebrew one.
const HE = { KeyZ: 'ז', KeyE: 'ק', KeyA: 'ש', KeyX: 'ס', KeyJ: 'ח', KeyK: 'ל' };
const key = (p, code) => p.evaluate(([code, key]) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true })), [code, HE[code] || code.slice(-1)]);
const few = (n, x) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, front: `שאלה ${i}`, back: `תשובה ${i}`, n: i, ...x }));

describe('Flashcards', { concurrency: 3 }, () => {
test('a sitting with the keyboard: answers, undo, edit, set aside, delete', () => withBrowser(async (b) => {
  const p = await open(b, { cards: few(5, { src: src(40) }) });
  assert.match(await p.locator('.cd-today').innerText(), /5 כרטיסיות להיום[\s\S]*5 חדשות · בערך 3 דקות/);
  await p.click('#cd-start');
  await p.locator('#cd-show').waitFor();
  assert.equal(await p.locator('h1').count(), 1, 'a screen reader finds where it is');
  assert.equal(await front(p), 'שאלה 0');
  assert.equal(await p.locator('.cd-a').count(), 0, 'the answer is not in the page before it is asked for');
  await p.keyboard.press('Space');
  assert.match(await p.locator('.cd-grades').innerText(), /שוב\s+1 דק'[\s\S]*קשה\s+6 דק'[\s\S]*טוב\s+10 דק'[\s\S]*קל\s+8 ימים/);
  await p.locator('.cd-src summary').click();
  assert.match(await p.locator('.cd-quote').innerText(), /קצב הסינון הוא נפח/);
  assert.match(await p.locator('.cd-quote a').first().getAttribute('href'), /startTime=1790000040000/);
  await key(p, 'Digit4');
  await until(async () => (await front(p)) === 'שאלה 1', 'the next card');
  const first = await row(p, 'c0');
  assert.deepEqual([first.state, first.log.length, first.log[0][1]], [2, 1, 4]);
  assert.equal(new Date(first.due).getHours(), 4);
  await key(p, 'KeyZ');
  await until(async () => (await front(p)) === 'שאלה 0', 'back to the first card');
  assert.equal(await p.locator('.cd-a').count(), 1, 'with its answer');
  const undone = await row(p, 'c0');
  assert.deepEqual([undone.state, undone.due, undone.log], [undefined, undefined, undefined]);
  await key(p, 'Digit1');
  await until(async () => (await front(p)) === 'שאלה 1', 'on again');
  // Holding a key down, or a double click, answers nothing.
  await p.evaluate(() => { for (let i = 0; i < 20; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', repeat: true, bubbles: true, cancelable: true })); });
  await p.locator('#cd-show').dblclick();
  await sleep(150);
  assert.equal(await front(p), 'שאלה 1');
  await key(p, 'KeyE');
  await p.locator('#cd-back').fill('תשובה טובה יותר');
  await p.keyboard.press('Control+Enter');
  await until(async () => /טובה יותר/.test(await p.locator('.cd-a').innerText()), 'the new words');
  await p.locator('[data-act="pause"]').click();
  await until(async () => (await front(p)) === 'שאלה 2', 'the third card');
  await p.locator('[data-act="trash"]').click();
  await until(async () => (await front(p)) === 'שאלה 3', 'the fourth card');
  assert.equal(await row(p, 'c2'), undefined);
  await key(p, 'KeyZ');
  await until(async () => (await front(p)) === 'שאלה 2', 'the deleted card is back');
  assert.equal((await row(p, 'c2')).back, 'תשובה 2');
  for (const want of ['שאלה 3', 'שאלה 4', 'שאלה 0']) { await key(p, 'Digit4'); await until(async () => (await front(p)) === want, want); await p.keyboard.press('Space'); }
  await key(p, 'Digit3'); // learning again: the second step, still today
  await until(async () => (await row(p, 'c0')).log.length === 2, 'saved'); await p.locator('#cd-show').click(); await key(p, 'Digit3');
  await p.locator('.cd-today.done').waitFor();
  assert.match(await p.locator('.cd-today').innerText(), /סיימת להיום\s+6 תשובות היום/);
  const end = await all(p);
  assert.equal(end.length, 5); assert.ok(end.find((c) => c.id === 'c1').off);
  // The numbers on the other pages follow without a reload.
  await p.locator('[data-view="list"]').click();
  await p.locator('[data-f="off"]').click();
  assert.match(await p.locator('.cd-row').innerText(), /תשובה טובה יותר[\s\S]*מושהית/);
  await p.locator('[data-act="play"]').click();
  await until(async () => !(await row(p, 'c1')).off, 'back in study');
}));

test('two tabs, a closed tab and a failed write lose nothing', () => withBrowser(async (b) => {
  const p = await open(b, { cards: few(4), view: 'learn' }), q = await open(b, { recs: [], view: 'learn', name: 'second' });
  await p.locator('#cd-show').click(); await q.locator('#cd-show').click();
  assert.equal(await front(q), 'שאלה 0');
  await p.locator('.cd-grade.g3').click();
  await until(async () => (await front(p)) === 'שאלה 1', 'answered in the first tab');
  await q.locator('.cd-grade.g1').click();
  await until(async () => (await front(q)) === 'שאלה 1', 'the second tab goes on');
  assert.deepEqual((await row(p, 'c0')).log.map((x) => x[1]), [3], 'one answer, not two');
  // Undo in one tab does not take back what the other did after it.
  await q.locator('#cd-show').click(); await q.locator('.cd-grade.g4').click();
  await until(async () => (await row(q, 'c1')).log, 'saved');
  await p.evaluate(() => MH.deck.change('c0', (r) => ({ ...r, ...MH.srs.answer(r, 4) })));
  await key(p, 'KeyZ');
  await p.getByText('אי אפשר לבטל').waitFor();
  assert.equal((await row(p, 'c0')).log.length, 2);
  // The disk is full: the card stays, a message says so, and it works later.
  await go(p, 'learn');
  await p.locator('#cd-show').click();
  const now = await front(p), id = `c${now.slice(-1)}`;
  await p.evaluate(() => { self.realPut = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...a) { const r = self.realPut.apply(this, a); this.transaction.abort(); return r; }; });
  await p.locator('.cd-grade.g3').click();
  await p.getByText('השמירה לא הצליחה').waitFor();
  assert.equal(await front(p), now); assert.equal((await row(p, id)).log, undefined);
  await p.evaluate(() => { IDBObjectStore.prototype.put = self.realPut; });
  await p.locator('.cd-grade.g3').click();
  await until(async () => (await row(q, id)).log?.length === 1, 'the second try');
  await p.close(); // in the middle
  const r = await open(b, { recs: [], name: 'third' });
  assert.equal((await all(r)).filter((c) => c.log).length, 3);
}));

test('cards of the model wait for approval, and a second run cannot overwrite them', () => withBrowser(async (b) => {
  const ai = few(4).map((c, i) => ({ ...c, id: `ai|rec|r1|${i}`, origin: 'ai', src: src(40 * i), due: 1 }));
  const p = await open(b, { cards: ai });
  assert.equal(await p.locator('#cd-start').count(), 0, 'nothing to study yet');
  await p.click('#cd-go-wait');
  await p.locator('.cd-row.on').waitFor();
  await key(p, 'KeyJ'); await key(p, 'KeyX');
  await until(async () => (await all(p)).length === 3, 'dropped');
  await key(p, 'KeyZ');
  await until(async () => (await all(p)).length === 4, 'and back');
  await p.locator('.cd-row').first().locator('[data-act="edit"]').click();
  await p.locator('#cd-front').fill('שאלה טובה יותר'); await p.click('#cd-save');
  await until(async () => (await p.locator('.cd-row').count()) === 3, 'approved');
  const mine = (await all(p)).find((c) => c.ok);
  assert.match(mine.id, /^card\|/); assert.equal(mine.front, 'שאלה טובה יותר');
  await p.evaluate((x) => MH.idb.put('cards', x), { ...ai[0], course: mine.course }); // what ai/summary.js does in a second run
  assert.equal((await row(p, mine.id)).front, 'שאלה טובה יותר');
  await go(p, 'waiting');
  assert.equal(await p.locator('.cd-row').count(), 3, 'the approved one does not come back');
  await p.click('#cd-accept-all');
  await p.getByText('אין כרטיסיות שמחכות').waitFor();
  assert.equal((await all(p)).filter((c) => c.ok).length, 4);
  await p.locator('[data-act="undo"]').click();
  await until(async () => (await p.locator('.cd-row').count()) === 3, 'the three wait again');
  assert.equal((await all(p)).length, 5);
}));

test('by hand, from stars, from the glossary, from a file, and out again', () => withBrowser(async (b) => {
  const doc = { id: '7|5|מילון', courseId: '7', courseName: 'פיזיולוגיה של הכליה', name: 'מילון', type: 'html', url: 'https://moodlearn.ariel.ac.il/mod/glossary/view.php?id=5', kind: 'glossary', at: 1, pages: [{ n: 1, text: 'נפרון\nיחידת הסינון' }, { n: 2, text: 'אוסמוזה\nמעבר של מים\nדרך קרום' }, { n: 3, text: 'ריק' }] };
  const p = await open(b, { docs: [doc] });
  await p.getByText('עוד אין כרטיסיות').first().waitFor();
  await p.click('#cd-first');
  await p.locator('#cd-front').fill('מהי הכליה?');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#cd-front').inputValue(), 'מהי הכליה?', 'typed text is not lost to Escape');
  await p.click('#cd-save');
  assert.match(await p.locator('.cd-bad').innerText(), /גם תשובה|וגם תשובה/);
  await p.locator('#cd-back').fill('איבר'); await p.locator('#cd-course').fill('קורס אחר'); await p.click('#cd-save');
  await until(async () => (await all(p)).length === 1, 'saved');
  assert.equal((await all(p))[0].courseName, 'קורס אחר');
  const course = await p.evaluate(async () => (await MH.library.courses()).find((c) => c.recs.length).key);
  await go(p, '', course);
  await p.click('#cd-glossary');
  await p.locator('.cd-notice').waitFor();
  assert.match(await p.locator('.cd-notice').innerText(), /נוספו 2 כרטיסיות/);
  const term = (await all(p)).find((c) => c.front === 'אוסמוזה');
  assert.deepEqual([term.back, term.origin, term.src], ['מעבר של מים\nדרך קרום', 'glossary', { kind: 'doc', id: doc.id, page: 2 }]);
  assert.equal(await p.locator('#cd-glossary').count(), 0);
  await p.click('#cd-notice-undo');
  await until(async () => (await all(p)).length === 1, 'undone');
  await p.click('#cd-glossary'); await until(async () => (await all(p)).length === 3, 'again');
  // A question for each star.
  await p.click('#cd-stars');
  await p.keyboard.type('מהו קצב הסינון?'); await p.keyboard.press('Enter');
  await until(async () => (await all(p)).some((c) => c.origin === 'star'), 'from a star');
  await until(() => p.evaluate(() => document.activeElement.id === 'q1'), 'on to the next star');
  // From the exam tab.
  await p.goto(p.url().replace(/#.*/, '#exam')); await p.locator('.chip', { hasText: 'הכוכבים' }).or(p.locator('.chip').nth(5)).first().click();
  await p.locator('.hit').first().locator('[title="יצירת כרטיסייה"]').click();
  assert.equal(await p.locator('#cd-back').inputValue(), SAID[1]);
  await p.locator('#cd-front').fill('עוד שאלה'); await p.click('#cd-save');
  await until(async () => (await all(p)).length === 5, 'from a moment');
  // A file: twice adds nothing.
  await go(p, '', course);
  const text = 'שאלה חדשה\tתשובה חדשה\nנפרון\tיחידת הסינון\nרק צד אחד\t\n';
  for (const want of [/נוספה כרטיסייה אחת\. אחת כבר הייתה כאן\. שורה אחת/, /2 כבר היו כאן/]) {
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click('#cd-import')]);
    await chooser.setFiles({ name: 'quizlet.txt', mimeType: 'text/plain', buffer: Buffer.from(text) });
    await until(async () => want.test(await p.locator('.cd-notice').innerText().catch(() => '')), String(want));
  }
  assert.equal((await all(p)).length, 6);
  const save = async (label, file) => { await p.click('#cd-export'); await p.getByRole('menuitem', { name: label }).click(); return (await b.file(file)).data.toString('utf8'); };
  const anki = await save('כקובץ טקסט', /^כרטיסיות.*\.txt$/);
  assert.equal(anki.trim().split('\n').length, 6 + 5, 'the cards of this course');
  assert.match(anki, /startTime=1790000040000/); assert.match(anki, /mod\/glossary\/view\.php\?id=5/);
  await save('חפיסה ל־Anki', /^כרטיסיות.*\.apkg$/);
  const pack = readZip((await b.file(/\.apkg$/)).path);
  assert.deepEqual(Object.keys(pack).sort(), ['collection.anki2', 'media']);
  assert.equal(pack['collection.anki2'].subarray(0, 15).toString(), 'SQLite format 3');
  assert.match(await save('הרגעים המסומנים', /^רגעים.*\.csv$/), /00:00:40,קצב הסינון[^\n]*,https:/);
}));

const Q = (n, answer, why = '') => ({ q: `שאלה ${n}?`, options: ['א1', 'ב2', 'ג3', 'ד4'], answer, why, src: src(40 * n) });
test('a quiz: goes on after closing, score, mistakes become cards, history', () => withBrowser(async (b) => {
  const quiz = { id: 'quiz|rec|r1', ref: 'rec|r1', kind: 'quiz', title: 'הכליה', model: 'm', data: { of: 1, questions: [Q(0, 0, 'כי כך'), Q(1, 2), Q(2, 1), { q: 'שבורה' }] } };
  const p = await open(b, { notes: [quiz], view: 'quiz' });
  await sayYes(p);
  await p.locator('.cd-deck').click();
  await p.click('#qz-start');
  await key(p, 'Digit1');
  await p.locator('.qz-why .good').waitFor();
  assert.match(await p.locator('.qz-why').innerText(), /נכון כי כך/);
  assert.equal(await p.locator('h1').count(), 1);
  await key(p, 'Digit2'); // an answer that shows does not change
  await p.click('#qz-next'); await key(p, 'Digit4');
  await p.locator('.qz-option.wrong').waitFor();
  await p.reload();
  assert.match(await p.locator('.cd-today').innerText(), /באמצע: 2 מתוך 3/);
  await p.click('#qz-start');
  await p.locator('.qz-option.wrong').waitFor();
  await p.click('#qz-next'); await p.click('#qz-next'); // the last one stays empty
  await p.locator('#qz-score').waitFor();
  assert.equal(await p.locator('#qz-score').innerText(), '1 מתוך 3');
  const done = p.locator('.cd-today [data-act="cards"]');
  assert.match(await done.innerText(), /2 הטעויות/);
  await done.click();
  await until(async () => (await all(p)).length === 2, 'two cards');
  assert.deepEqual((await all(p)).map((c) => [c.front, c.back, c.origin]).sort(), [['שאלה 1?', 'ג3', 'quiz'], ['שאלה 2?', 'ב2', 'quiz']]);
  await p.click('#qz-wrong');
  await p.locator('.qz-options').waitFor();
  assert.match(await p.locator('.cd-left').innerText(), /1 מתוך 2/);
  await key(p, 'Digit1'); await p.getByText('השאלה שגויה, להסיר').click();
  await until(async () => (await p.evaluate(() => MH.idb.get('notes', 'quiz|rec|r1'))).data.questions.length === 3, 'removed');
  await key(p, 'Digit2'); await p.click('#qz-next');
  await p.getByText('הכול נכון').waitFor();
  const log = await p.evaluate(() => MH.idb.get('notes', 'quizlog|quiz|rec|r1'));
  assert.deepEqual(log.data.runs.map((r) => [r.right, r.n]), [[1, 3], [1, 1]]); assert.equal(log.data.open, null);
  // At the end only: nothing is told on the way, and an answer can change.
  await go(p, 'quiz'); await p.locator('.cd-deck').click(); await p.locator('.qz-runs li').first().waitFor();
  await p.locator('[data-mode="end"]').click(); await p.click('#qz-start');
  await key(p, 'Digit3'); await until(() => p.locator('[data-o="2"][aria-pressed="true"]').count(), 'chosen'); await key(p, 'Digit1');
  await until(() => p.locator('[data-o="0"][aria-pressed="true"]').count(), 'changed');
  assert.equal(await p.locator('.qz-why, .qz-option.right').count(), 0);
}));

test('the assistant writes cards and a quiz while a sitting goes on', async () => {
  const o = await startOllama({ answer: studyAnswer });
  try {
    await withBrowser(async (b) => {
      await b.evalSw(async (url) => { await updateSetting('aiUrl', url); await updateSetting('aiEnabled', true); }, o.url);
      const long = { ...REC, stars: {}, text: recordings()[0].text };
      const p = await open(b, { cards: few(3), recs: [long] }), course = await p.evaluate(async () => (await MH.library.courses())[0].key);
      await go(p, '', course);
      await p.click('#cd-ai');
      await p.getByText('נוסף לתור').waitFor();
      await p.click('#cd-start'); await p.locator('#cd-show').click();
      const was = await front(p);
      await b.job('ai', ['done']);
      await until(async () => /[1-9]/.test(await p.locator('[data-view="waiting"]').innerText().catch(() => '')), 'they wait for approval');
      assert.deepEqual([await front(p), await p.locator('.cd-a').count()], [was, 1], 'the open card stayed as it was');
      assert.ok((await all(p)).filter((c) => c.origin === 'ai').every((c) => !c.ok && c.src && c.course === course));
      // They were answered, the lecture moved to another course, and the
      // assistant is asked again: the same cards are not made anew over them.
      const mine = await p.evaluate(async () => { const list = (await MH.idb.all('cards')).filter((c) => c.origin === 'ai'); for (const c of list) await MH.idb.put('cards', { ...c, course: 'קורס ישן', back: `${c.back} (שלי)`, ok: 1, log: [[1, 3]] }); return list.length; });
      await p.evaluate((c) => MH.send({ type: 'mh-ai-add', tasks: [{ kind: 'cards', ref: 'rec|r1', title: 'x', course: c, courseName: c }] }), course);
      await until(async () => (await b.store('mhJob_ai')).mhJob_ai?.state === 'running', 'the second run').catch(() => {}); await b.job('ai', ['done']);
      assert.equal((await all(p)).filter((c) => /\(שלי\)$/.test(c.back) && c.log?.length === 1).length, mine);
      await p.locator('[data-view="quiz"]').click();
      await p.locator('#qz-count').fill('4'); await p.click('#qz-make');
      await b.job('ai', ['running']).catch(() => {}); await b.job('ai', ['done']);
      await p.locator('.cd-deck').waitFor();
      assert.ok(o.state.requests.chat.length > 2);
      o.state.mode = 'forbidden';
      await go(p, '', course); await p.click('#cd-ai');
      await p.locator('.toast.bad').waitFor();
    }, { grant: ['http://127.0.0.1/*'] });
  } finally { await o.close(); }
});

test('five thousand cards stay fast', () => withBrowser(async (b) => {
  const p = await open(b, { cards: [] });
  await p.evaluate(async () => {
    const c = (await MH.library.courses())[0], S = MH.srs, now = Date.now();
    await MH.deck.add(Array.from({ length: 5000 }, (_, i) => { let x = {}; if (i % 4) for (let k = 0; k < 6; k++) x = S.answer(x, k % 5 ? 3 : 1, x.due || now - 60 * 864e5); return { id: `m${i}`, course: c.key, courseName: c.name, front: `שאלה מספר ${i} על נושא ${i % 90}`, back: `תשובה ארוכה מספר ${i} `.repeat(4), origin: 'manual', at: i, ...x }; }));
  });
  const time = async (what, fn, limit) => { const from = Date.now(); await fn(); const ms = Date.now() - from; b.logs.push(`${what}: ${ms} ms`); assert.ok(ms < limit, `${what}: ${ms} ms`); };
  await time('open', async () => { await go(p); await p.locator('#cd-start').waitFor(); }, 6000);
  await time('start', async () => { await p.click('#cd-start'); await p.locator('#cd-show').waitFor(); }, 2500);
  await time('ten answers', async () => { for (let i = 0; i < 10; i++) { const was = await front(p); await p.keyboard.press('Space'); await p.keyboard.press('4'); await until(async () => (await front(p)) !== was, 'the next card'); } }, 5000);
  await go(p, 'list');
  await time('search', async () => { await p.locator('#cd-q').fill('מספר 4321 '); await until(async () => (await p.locator('.cd-row').count()) === 1, 'one card'); }, 2500);
  await time('progress', async () => { await p.locator('[data-view="stats"]').click(); await p.locator('.cd-chart').waitFor(); }, 2500);
  if (process.env.SHOW) console.log(b.logs.filter((l) => / ms$/.test(l)).join('\n'));
}));
});
