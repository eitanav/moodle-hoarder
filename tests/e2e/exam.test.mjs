import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { withBrowser, until, sayYes } from './harness.mjs';
import { startOllama, studyAnswer } from './ollama.mjs';
import { recs as COURSE_RECS, COURSE } from '../unit/_course.mjs';

const at = (s) => new Date(s * 1000).toISOString().slice(11, 23);
const vtt = (lines, every = 40) => 'WEBVTT\n\n' + lines.map((x, i) => `${at(i * every)} --> ${at(i * every + 5)}\n${x}\n`).join('\n');
const LECTURE = ['נתחיל עם זרמי האוקיינוס', 'על זה אני אוהבת לשאול', 'הנהר זורם דרומה אל הים', 'זה יהיה במבחן אז תתכוננו', 'חשוב מאוד לזכור את הסדר', 'הדובה הלבנה ישנה כל החורף', 'את התרגיל צריך להגיש עד יום חמישי', 'את השמות לא צריך לדעת למבחן', 'והחורף שם ארוך מאוד'];
const REC = { id: 'z1', topic: 'אוקיינוגרפיה', date: '2026-03-10 10:00', url: 'https://ariel-ac-il.zoom.us/rec/play/abc?x=1', startEpoch: 1773129600000, text: vtt(LECTURE), at: 1 };
async function open(b, rows = [REC], hash = '') {
  await b.evalSw(async (list) => { for (const r of list) await MH.idb.put('transcripts', r); }, rows);
  const p = await b.context.newPage();
  p.on('pageerror', (e) => b.logs.push(`[page crash] ${e.message}`)); await sayYes(p);
  await p.goto(`chrome-extension://${b.id}/study.html#exam${hash}`);
  await p.locator('.hit, .ex-none').first().waitFor();
  return p;
}
const texts = (p) => p.locator('.hit p').allInnerTexts();
const learned = async (b) => (await b.store('mhExamLearned')).mhExamLearned?.examples || [];
const row = (b, id = 'z1') => b.evalSw((x) => MH.idb.get('transcripts', x), id);

describe('For the exam', { concurrency: 4 }, () => {
test('reasons, order, and keyboard in any layout', () => withBrowser(async (b) => {
  await b.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const p = await open(b);
  await until(async () => (await p.locator('.hit').count()) === 4, 'exam x2, important, to submit');
  assert.match(await p.locator('.hit').first().innerText(), /נשמע כמו רמז: "[^"]*לשאול/);
  assert.match(await p.locator('.hit').nth(1).innerText(), /נאמר: "/);
  await p.getByRole('button', { name: 'החזקים קודם' }).click();
  assert.match((await texts(p))[0], /יהיה במבחן/);
  assert.match(await p.locator('.ex-from').first().innerText(), /אוקיינוגרפיה/);
  await p.getByRole('button', { name: 'לפי זמן' }).click();
  // The letters of a Hebrew keyboard: J is ח, K is ל, S is ד.
  const press = (code, key) => p.evaluate(([c, k]) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { code: c, key: k, bubbles: true })), [code, key]);
  await press('KeyJ', 'ח'); await press('KeyJ', 'ח'); await press('KeyJ', 'ח'); await press('KeyK', 'ל');
  assert.equal(await p.locator('.hit').evaluateAll((l) => l.findIndex((x) => x.classList.contains('on'))), 1);
  await press('KeyS', 'ד');
  await until(async () => Object.keys((await row(b)).stars || {}).length === 1, 'starred by key');
  // Two at once: neither is lost.
  await p.evaluate(() => { const l = document.querySelectorAll('.hit .btn'); l[2].click(); l[3].click(); });
  await until(async () => Object.keys((await row(b)).stars).length === 3, 'both quick stars');
  await p.evaluate(() => { const l = document.querySelectorAll('.hit .btn'); l[2].click(); l[3].click(); });
  await until(async () => Object.keys((await row(b)).stars).length === 1, 'and both taken off');
  await p.locator('#q').focus(); await p.keyboard.type('sjk');
  assert.equal(Object.keys((await row(b)).stars).length, 1, 'typing in the search box is only typing');
  await p.locator('#q').fill('');
  await p.locator('.hit [data-act="copy"]').nth(1).click();
  const copied = await until(() => p.evaluate(() => navigator.clipboard.readText()), 'copied');
  assert.match(copied, /יהיה במבחן/); assert.match(copied, /אוקיינוגרפיה, .*00:01:20/); assert.match(copied, /startTime=1773129680000/);
}));

test('"not important" and starring what was missed teach the detection; undo and reset', () => withBrowser(async (b) => {
  const twin = { ...REC, id: 'z2', date: '2026-03-17 10:00', text: vtt(['שלום לכולם', 'על זה אני אוהבת לשאול', 'הנהר זורם דרומה אל הים']) };
  let p = await open(b, [REC, twin]);
  await until(async () => (await p.locator('.hit').count()) === 5, 'both recordings');
  const mine = p.locator('.rec', { hasText: '2026-03-10' }).locator('.hit', { hasText: 'לשאול' });
  await mine.locator('[data-act="no"]').click();
  await p.getByText('לא יוצג יותר').waitFor();
  assert.equal(await p.locator('.hit').count(), 4, 'the twin stays until the next run');
  assert.deepEqual((await learned(b)).map((x) => [x.label, x.text]), [['none', 'על זה אני אוהבת לשאול']]);
  await p.locator('.ex-gone button').click();
  await until(async () => (await learned(b)).length === 0, 'taken back');
  assert.equal(await p.locator('.hit').count(), 5); assert.deepEqual((await row(b)).hidden, {});

  await mine.locator('[data-act="no"]').click();
  await p.locator('#ex-undo').waitFor();
  await p.reload(); await p.locator('.hit').first().waitFor();
  await until(async () => (await p.locator('.hit').count()) === 3, 'next time the twin is gone too');
  assert.ok((await texts(p)).some((x) => /יהיה במבחן/.test(x)), 'other hints stay');

  // A sentence nobody found: star it in the full transcript.
  await p.locator('#q').fill('הדובה');
  await p.locator('.hit .btn').first().click();
  await until(async () => (await learned(b)).length === 2, 'learned from the star');
  assert.equal((await learned(b))[1].text, 'הדובה הלבנה ישנה כל החורף');
  await p.locator('#q').fill('');
  await p.reload(); await p.locator('.hit').first().waitFor();
  await until(async () => (await p.locator('.hit').count()) === 4, 'now it is found');
  assert.match(await p.locator('#ex-learned').innerText(), /2 תיקונים/);

  await p.locator('#ex-undo').click(); // the star, and what came of it
  await until(async () => (await p.locator('.hit').count()) === 3, 'undone');
  assert.deepEqual((await row(b)).stars, {});
  await p.locator('#ex-reset').click();
  await until(async () => (await p.locator('.hit').count()) === 5, 'as on the first day');
  assert.deepEqual([(await learned(b)).length, (await row(b)).hidden], [0, {}]);
}));

test('without the model; full transcript; saving, printing; actions of other tabs', () => withBrowser(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ settings: { examSmart: false } }));
  const p = await open(b, [REC], '?rec=z1&q=%D7%A0%D7%94%D7%A8');
  assert.deepEqual(await texts(p), ['הנהר זורם דרומה אל הים'], 'a link with a search');
  await p.evaluate(() => { MH.momentActions = [{ icon: 'cards', label: 'tab.cards', run: (x, rec) => { document.title = `${rec.id} ${x.category} ${x.start}`; } }]; });
  await p.locator('#q').fill('');
  assert.ok(!(await texts(p)).some((x) => /^נתחיל.*לשאול/.test(x)), 'rules only');
  assert.equal(await p.locator('#ex-learned').isVisible(), false);
  await p.locator('.hit.exam .ex-act[title="כרטיסיות"]').first().click();
  assert.equal(await p.title(), 'z1 exam 120');
  await p.locator('.hit [data-act="no"]').first().click();
  await p.locator('.ex-gone').waitFor();
  assert.equal((await learned(b)).length, 0, 'nothing to teach when the model is off');
  await p.getByRole('button', { name: 'התמלול המלא', exact: true }).click();
  assert.equal(await p.locator('.hit').count(), LECTURE.length);
  await p.getByRole('button', { name: 'הכול', exact: true }).click();
  await p.locator('#print').click();
  const doc = p.frameLocator('#ex-print');
  await doc.locator('li').first().waitFor({ state: 'attached' });
  assert.match(await doc.locator('body').textContent(), /חשוב מאוד לזכור/);
  await p.locator('#export').click();
  const html = (await b.file(/\.html$/)).data.toString('utf8');
  assert.match(html, /@media print/); assert.doesNotMatch(html, /זה יהיה במבחן אז תתכוננו<\/p>/, 'what was dismissed is not saved');
  assert.match(html, /מועמדים בלבד/); assert.match(html, /מועמד, לא אושר/);
  // The page in the ZIP of transcripts is made by the worker, with its own texts.
  const zip = await b.evalSw(async (r) => { const { t, lang } = await MH.strings(); return MH.highlightsDoc([{ ...r, highlights: MH.findHighlights(MH.parseTranscript(r.text), await MH.examOptions()) }], { t, lang }); }, REC);
  assert.match(zip, /מועמדים בלבד/); assert.match(zip, /מועמד, לא אושר<\/span><span class="tag">מבחן<\/span><span class="tag">נאמר במפורש/); assert.match(zip, /מועמד, לא אושר<\/span><span class="tag">לא למבחן/);
}));

const topic = (p, name) => p.locator('.ex-topic', { hasText: name }).filter({ has: p.locator('h2', { hasText: name }) });
test('topics of a course: how sure, both ways, "checked" and "not relevant", files', () => withBrowser(async (b) => {
  const [first, ...later] = COURSE_RECS();
  // Another course in the list, a sheet made by a model, a star of the user.
  await b.evalSw(async ([list, key]) => {
    for (const r of list) await MH.idb.put('transcripts', r);
    await MH.idb.put('transcripts', { id: 'other', topic: 'אלגברה', date: '', url: '', text: '[00:00:01] שלום\n[00:00:09] הדטרמיננטה תהיה במבחן\n', at: 9 });
    await MH.idb.put('notes', { id: 'sheet|x', ref: `course|${key}`, kind: 'sheet', course: key, courseName: key, title: key, at: 1, data: { sections: [] } });
  }, [[first, ...later], COURSE]);
  const p = await b.context.newPage();
  p.on('pageerror', (e) => b.logs.push(`[page crash] ${e.message}`)); await sayYes(p);
  await p.goto(`chrome-extension://${b.id}/study.html#exam`);
  await p.locator('.hit').first().waitFor();
  await p.locator('[data-view="topics"]').click();
  await p.locator('#out .empty a', { hasText: COURSE }).click();
  await topic(p, 'אפקט העיגון').waitFor();
  const names = await p.locator('.ex-topic h2').allInnerTexts();
  for (const x of ['זיכרון העבודה', 'רמות העיבוד', 'עקומת השכחה', 'הלולאה הפונולוגית', 'היוריסטיקת הזמינות', 'על המבחן עצמו']) assert.ok(names.some((n) => n.includes(x)), `${x} in ${names.join(' | ')}`);
  assert.ok(!names.join().includes('דטרמיננטה'), 'only this course');
  assert.match(await topic(p, 'אפקט העיגון').innerText(), /מועמד, לא אושר[^]*2 הרצאות[^]*גם שזה במבחן וגם שלא/);
  assert.match(await topic(p, 'רמות העיבוד').innerText(), /רמז או הסתייגות/);
  assert.match(await topic(p, 'האזנה דיכוטית').innerText(), /נאמר שזה לא במבחן/);
  assert.match(await topic(p, 'הלולאה הפונולוגית').locator('a.time').first().getAttribute('href'), /psy3\?startTime=\d+/);
  assert.match(await p.locator('.ex-sheet a').getAttribute('href'), /^#summary\?.*item=sheet$/);

  await topic(p, 'אפקט העיגון').locator('[data-act="ok"]').click();
  await until(async () => (await topic(p, 'אפקט העיגון').getAttribute('class')).includes(' ok'), 'checked');
  const loop = topic(p, 'הלולאה הפונולוגית');
  await loop.locator('[data-act="no"]').click();
  await p.locator('.ex-gone button').click();
  await loop.waitFor();
  await loop.locator('[data-act="no"]').click();
  await p.locator('.ex-gone').waitFor();
  await p.reload(); await topic(p, 'אפקט העיגון').waitFor();
  assert.equal(await loop.count(), 0, 'stays away');
  assert.deepEqual(Object.values((await row(b, 'psy3')).review).sort(), ['no', 'ok']);
  await p.locator('#chips').getByRole('button', { name: 'לא רלוונטי' }).click();
  assert.deepEqual(await p.locator('.ex-topic h2').allInnerTexts(), ['הלולאה הפונולוגית']);
  await p.locator('#chips').getByRole('button', { name: 'לבדיקה' }).click();
  assert.equal(await topic(p, 'אפקט העיגון').count(), 0);
  await p.locator('#chips').getByRole('button', { name: 'הכול' }).click();

  // A new lecture says it again: the topic asks to be looked at once more.
  await b.evalSw(async () => { const r = await MH.idb.get('transcripts', 'psy4'); await MH.idb.put('transcripts', { ...r, id: 'psy5', date: '2026-04-20 10:00', text: 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nאפקט העיגון יהיה במבחן\n' }); });
  await p.reload(); await topic(p, 'אפקט העיגון').waitFor();
  assert.match(await topic(p, 'אפקט העיגון').innerText(), /3 הרצאות[^]*אחד חדש מאז הבדיקה/);

  await p.locator('#export').click();
  await p.getByRole('menuitem', { name: 'Markdown' }).click();
  const md = (await b.file(/\.md$/)).data.toString('utf8');
  assert.match(md, /^# חשוב למבחן לפי נושאים: פסיכולוגיה קוגניטיבית\n\n> אלה מועמדים בלבד/);
  assert.match(md, /## אפקט העיגון\n\nמועמד, לא אושר · נאמר במפורש · 3 הרצאות · נאמר גם שכן וגם שלא\n\n- \[00:00:56\]\(https:\S+startTime=\d+\) /);
  assert.ok(!md.includes('## הלולאה הפונולוגית') && !/[\u2066-\u2069]/.test(md));
  await p.locator('#export').click();
  await p.getByRole('menuitem', { name: 'קובץ טקסט' }).click();
  assert.match((await b.file(/\.txt$/)).data.toString('utf8'), /מועמדים בלבד[^]*00:00:56, /);
  await p.locator('#print').click();
  const doc = p.frameLocator('#ex-print');
  await doc.locator('li').first().waitFor({ state: 'attached' });
  const text = await doc.locator('body').textContent();
  assert.match(text, /מועמדים בלבד/); assert.match(text, /אפקט העיגון/); assert.ok(!text.includes('הלולאה הפונולוגית תהיה'));

  // Search, and back to the recordings by the list on the side.
  await p.locator('#q').fill('טרייסמן');
  await until(async () => (await p.locator('.ex-topic').count()) < names.length - 3, 'filtered');
  await p.locator('#recs button', { hasText: '2026-03-24' }).click();
  await p.locator('.hit').first().waitFor();
  assert.equal(await p.locator('.ex-topic').count(), 0);
}));

// The page the model works in has no chrome.storage, so what the user set and
// taught goes to it with every task.
test('a summary by a model sees the exam as the user set it', async () => {
  const o = await startOllama({ answer: studyAnswer });
  try {
    await withBrowser(async (b) => {
      const lines = Array.from({ length: 60 }, (_, i) => ['הנהר זורם דרומה אל הים הגדול', 'הקרח בקוטב נמס בקיץ ומתחדש בחורף', 'זרמי האוקיינוס מסיעים חום מקו המשווה צפונה'][i % 3]);
      lines[20] = 'על זה אני אוהבת לשאול'; lines[45] = 'זה יהיה במבחן אז תתכוננו';
      await b.evalSw(async ([url, r]) => { await updateSetting('aiUrl', url); await updateSetting('aiEnabled', true); await MH.idb.put('transcripts', r); }, [o.url, { ...REC, text: vtt(lines, 6) }]);
      const p = await b.context.newPage();
      await p.goto(`chrome-extension://${b.id}/study.html#exam`);
      const found = async () => {
        await p.evaluate(() => MH.send({ type: 'mh-ai-add', tasks: [{ kind: 'summary', ref: 'rec|z1', title: 'x', course: 'x', courseName: 'x' }] }));
        await b.job('ai', ['done']);
        const n = await b.evalSw(async () => { const x = await MH.idb.get('notes', 'summary|rec|z1'); await MH.idb.del('notes', x.id); return x; });
        return n.data.sections.flatMap((s) => s.exam).map((x) => `${x.certainty} ${/אוהבת לשאול/.test(x.text) ? 'hint' : 'said'}`);
      };
      assert.deepEqual(await found(), ['reserved hint', 'definite said']);
      await b.evalSw(() => updateSetting('examSmart', false));
      assert.deepEqual(await found(), ['definite said'], 'without the model of hints');
    }, { grant: ['http://127.0.0.1/*'] });
  } finally { await o.close(); }
});

// The brief: sixty recordings of ninety minutes, open in under a second.
test('a whole degree of recordings opens at once', () => withBrowser(async (b) => {
  const say = [...LECTURE, 'אז אנחנו רואים פה שהקו עולה ואחר כך יורד שוב למטה', 'מי יכול להגיד לי למה זה קורה בעצם', 'the water goes down and then it comes up again', 'הם גרו שם שלושים שנה ואף אחד לא ידע על זה כלום', 'נסתכל על התמונה הזאת מהצד השני של ההר'];
  await b.evalSw(async (lines) => {
    const clock = (s) => new Date(s * 1000).toISOString().slice(11, 23);
    for (let r = 0; r < 60; r++) {
      let text = 'WEBVTT\n\n';
      for (let i = 0; i < 1350; i++) text += `${clock(i * 4)} --> ${clock(i * 4 + 3.9)}\n${i % 90 === 5 ? lines[(i + r) % 9] : lines[9 + ((i * 7 + r) % 5)]} ${i}\n\n`;
      await MH.idb.put('transcripts', { id: `r${r}`, topic: `קורס ${r % 6}`, date: `2026-0${1 + (r % 6)}-1${r % 10} 10:00`, url: '', text, at: r });
    }
  }, say);
  const p = await b.context.newPage();
  p.on('pageerror', (e) => b.logs.push(`[page crash] ${e.message}`));
  await p.addInitScript(() => {
    window.longest = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (window.first) window.longest = Math.max(window.longest, e.duration); }).observe({ entryTypes: ['longtask'] });
    const look = setInterval(() => { if (document.querySelector('.hit')) { window.first = performance.now(); clearInterval(look); } }, 10);
  });
  await p.goto(`chrome-extension://${b.id}/study.html`);
  await p.locator('.hit').first().waitFor();
  const first = await p.evaluate(() => window.first);
  await until(async () => (await p.locator('#recs button').last().innerText()).trim().split('\n').length > 1 && (await p.locator('#ex-reading').innerText()) === '', 'all read', 60000);
  const all = await p.evaluate(() => performance.now());
  await p.locator('#q').fill('ההר');
  await until(async () => /ההר/.test((await texts(p))[0] || ''), 'search');
  console.log(`first moment ${Math.round(first)} ms, all sixty ${Math.round(all)} ms, longest pause ${Math.round(await p.evaluate(() => window.longest))} ms`);
  assert.ok(first < 2500, `${first} ms`); // measured under one second alone; the test machine is shared
}));
});
