// The "ask the course" tab in Chromium: search, answers with checked sources,
// search by meaning, history, and connecting a recording to its course.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withBrowser, until, sleep, sayYes } from './harness.mjs';
import { startOllama } from './ollama.mjs';
import { recordings, documents } from '../fixtures/ask/load.mjs';

const recs = () => recordings().map((r) => ({ ...r, url: `https://zoom.us/rec/play/${r.id}`, startEpoch: 1.7e12, stars: {} }));
async function open(b, { hash = 'ask', lectures = recs(), files = documents() } = {}) {
  const p = await b.context.newPage();
  p.on('pageerror', (e) => b.logs.push(`[study crash] ${e.stack}`));
  await p.goto(`chrome-extension://${b.id}/study.html`);
  await p.evaluate(async ({ lectures, files }) => { for (const r of lectures) await MH.idb.put('transcripts', r); for (const d of files) await MH.idb.put('docs', d); }, { lectures, files });
  await p.goto(`chrome-extension://${b.id}/study.html#${hash}`);
  await p.reload();
  return p;
}
const useAi = (b, url) => b.evalSw(async (u) => { await updateSetting('aiUrl', u); await updateSetting('aiEnabled', true); }, url);
const grant = ['http://127.0.0.1/*'];
const hits = (p) => p.locator('.ask-hit');
async function ask(p, q) { await p.fill('#ask-q', q); await p.keyboard.press('Enter'); }
const answered = (p, n = 1) => until(async () => (await p.locator('.ask-turn').count()) === n && (await p.locator('.ask-turn[aria-busy="true"]').count()) === 0, 'an answer');
const text = (p, sel) => p.locator(sel).first().innerText();
const vectors = (p) => p.evaluate(() => MH.idb.all('vectors'));

test('search without the assistant', () => withBrowser(async (b) => {
  const p = await open(b, { lectures: [...recs(), { ...recs()[0], id: 'long', topic: 'מבוא לסוציולוגיה קבוצה 02 - ובר ודורקהיים, הרצאה שמשלימה את המפגש שבוטל', date: '2026-11-18 10:00', url: 'https://zoom.us/rec/play/long' }] });
  // The hint of an empty field runs in the direction of the page, and what is
  // typed in its own.
  const way = () => p.evaluate(() => getComputedStyle(document.getElementById('ask-q')).direction);
  await p.locator('#ask-q').waitFor();
  assert.equal(await way(), 'rtl');
  await p.fill('#ask-q', 'plastic'); assert.equal(await way(), 'ltr');
  await p.fill('#ask-q', 'בהתנגשות פלסטית');
  await hits(p).first().waitFor();
  const size = p.viewportSize();
  await p.setViewportSize({ width: 380, height: 700 });
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 380, 'a long name of a lecture does not widen the page');
  await p.setViewportSize(size);
  assert.match(await text(p, '.ask-hit .ask-text'), /התנגשות פלסטית, הגופים נדבקים/);
  assert.ok((await p.locator('.ask-hit').first().locator('mark').allInnerTexts()).includes('פלסטית'));
  // The link goes to the sentence itself, not to the start of the passage.
  const { start, url } = await p.evaluate(async () => {
    const r = await MH.idb.get('transcripts', 'physics'), cue = MH.parseTranscript(r.text).find((c) => /התנגשות פלסטית/.test(c.text));
    return { start: cue.start, url: MH.momentUrl(r, cue.start) };
  });
  const link = await p.locator('.ask-hit .ask-acts a').first().getAttribute('href');
  assert.ok(Math.abs(Number(new URL(link).searchParams.get('startTime')) - Number(new URL(url).searchParams.get('startTime'))) <= 8000, `${link} is near ${start}`);

  // Lectures or files only.
  await p.fill('#ask-q', 'סאתרלנד');
  await until(async () => /מצגת 2/.test(await text(p, '.ask-hit')), 'the file');
  await p.click('.ask-row .chip:nth-child(2)');
  await p.locator('.ask-none').waitFor();
  await p.click('.ask-row .chip:nth-child(3)');
  await hits(p).first().waitFor();
  assert.match(await text(p, '.ask-hit .num'), /6/);
  await p.click('.ask-row .chip:nth-child(1)');

  // What came before and after, and the keyboard.
  await p.fill('#ask-q', 'גמישות צולבת');
  await until(async () => /צולבת/.test(await text(p, '.ask-hit mark:nth-of-type(2)').catch(() => '')) || /צולבת/.test(await text(p, '.ask-hit')), 'results');
  await p.focus('#ask-q');
  await p.keyboard.press('ArrowDown');
  assert.equal(await p.evaluate(() => document.activeElement.closest('.ask-hit') === document.querySelector('.ask-hit')), true);
  await p.keyboard.press('Enter');
  const before = (await p.locator('.ask-hit').first().locator('.ask-text p').count());
  await p.locator('.ask-hit').first().locator('.ask-acts button').first().click();
  assert.equal(await p.locator('.ask-hit').first().locator('.ask-text p').count(), before + 1);
  await p.keyboard.press('ArrowDown');
  assert.equal(await p.evaluate(() => [...document.querySelectorAll('.ask-hit')].indexOf(document.activeElement.closest('.ask-hit'))), 1);
  await p.keyboard.press('/');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'ask-q');

  // Nothing found, blanks, and characters that mean something elsewhere.
  for (const q of ['שלוםעולםבלבל', '((*[+?', '<img src=x onerror=alert(1)>', '"']) { await p.fill('#ask-q', q); await sleep(60); }
  await p.fill('#ask-q', 'קסילופון');
  await p.locator('.ask-none').waitFor();
  await p.fill('#ask-q', '');
  await p.locator('.ask-start').waitFor();

  // To the transcript in the exam tab.
  await p.fill('#ask-q', 'מטוטלת בליסטית');
  await until(async () => /בליסטית/.test(await text(p, '.ask-hit')), 'results');
  await p.locator('.ask-hit').first().locator('.ask-acts a').nth(1).click();
  await p.locator('.hit').first().waitFor();
  assert.match(p.url(), /#exam\?.*rec=physics/);
}));

test('an empty library explains itself', () => withBrowser(async (b) => {
  const p = await open(b, { lectures: [], files: [] });
  await p.locator('.empty ol li').first().waitFor();
  assert.equal(await p.locator('#ask-q').count(), 0);
}));

test('an answer: only what the material says, with its place', async () => {
  const o = await startOllama({ chunk: 25 });
  try {
    await withBrowser(async (b) => {
      await useAi(b, o.url);
      const p = await open(b);
      await p.locator('.ask-seg').waitFor();
      o.state.answer = 'גמישות הביקוש היא אחוז השינוי בכמות המבוקשת חלקי אחוז השינוי במחיר [1]. הגמישות הומצאה בשנת 1890 על ידי אלפרד מרשל מקיימברידג\' [2]. ככל שיש יותר תחליפים הביקוש יותר גמיש [9].';
      await ask(p, 'מה זה גמישות הביקוש?');
      await p.locator('#ask-stop').waitFor();
      await answered(p);
      const body = await text(p, '.ask-answer');
      assert.match(body, /אחוז השינוי בכמות/);
      assert.match(body, /תחליפים/);              // [9] does not exist: the right source was found
      assert.doesNotMatch(body, /1890|מרשל/);      // not in the lecture
      assert.match(await text(p, '.ask-turn'), /משפט אחד הוסר/);
      assert.match(await text(p, '.ask-turn'), /והוא יכול לטעות/);
      const sent = o.state.requests.chat[0].messages.at(-1).content;
      assert.match(sent, /<<<\n\[1\] /);
      assert.ok(sent.length < 6500, `prompt of ${sent.length} characters`);

      // A number opens the words it stands for, with a link to the moment.
      await p.locator('.ask-cite').last().click();
      await p.locator('.ask-quote').waitFor();
      assert.match(await text(p, '.ask-quote'), /תחליפים קרובים/);
      assert.match(await p.locator('.ask-quote a').first().getAttribute('href'), /zoom\.us\/rec\/play\/micro\?startTime=17000/);

      // An answer becomes a flashcard that knows where it is from.
      await p.locator('.ask-turn .ask-acts button', { hasText: 'כרטיסייה' }).first().click();
      await p.locator('dialog[open] textarea').first().waitFor();
      assert.match(await p.locator('dialog[open] textarea').first().inputValue(), /מה זה גמישות הביקוש/);
      await p.locator('dialog[open] button[type="submit"], dialog[open] .btn.primary').last().click();
      const card = await until(() => p.evaluate(async () => (await MH.idb.all('cards'))[0]), 'the card');
      assert.equal(card.src.kind, 'rec');
      assert.match(card.back, /אחוז השינוי בכמות/);
      assert.doesNotMatch(card.back, /\[1\]/);

      // A follow-up knows what it is about.
      o.state.answer = 'בטווח הארוך הביקוש גמיש יותר מאשר בטווח הקצר [1].';
      await ask(p, 'ומה קורה לזה בטווח הארוך?');
      await answered(p, 2);
      const second = o.state.requests.chat[1].messages.at(-1).content;
      assert.match(second, /השאלה הקודמת: מה זה גמישות הביקוש\?/);
      assert.match(second, /בטווח הארוך הביקוש תמיד גמיש יותר/);
      assert.match(await text(p, '.ask-turn h2'), /ומה קורה/);

      // Not in the material, in the model's words or because nothing matches.
      o.state.answer = 'לא נמצא.';
      await p.click('.ask-row > .btn');
      await ask(p, 'מה התפקיד של הביורוקרטיה בעיר העתיקה?');
      await answered(p);
      assert.match(await text(p, '.ask-turn'), /לא מצאתי את זה בחומר/);
      const asked = o.state.requests.chat.length;
      await p.click('.ask-row > .btn').catch(() => {});
      await ask(p, 'קסילופון');
      await until(async () => /לא מצאתי/.test(await text(p, '.ask-turn')) && /קסילופון/.test(await text(p, '.ask-turn h2')), 'not found');
      assert.equal(o.state.requests.chat.length, asked, 'the model was not bothered');

      // Kept, and still there after a reload; deleted when asked.
      await p.reload();
      await p.locator('.ask-past button').first().waitFor();
      const past = p.locator('.ask-past button', { hasText: 'גמישות' });
      await past.click();
      assert.equal(await p.locator('.ask-turn').count(), 2);
      await p.locator('.ask-turn').first().locator('.ask-acts button').last().click();
      await until(async () => (await p.locator('.ask-turn').count()) === 1, 'one turn less');
      await sayYes(p);
      await p.locator('#side > .btn').click();
      await until(async () => (await p.evaluate(() => MH.idb.get('notes', 'ask|'))) === undefined, 'history gone');
    }, { grant });
  } finally { await o.close(); }
});

test('stop, copy with sources, and a server that went away', async () => {
  const o = await startOllama({ chunk: 150, pieces: 30, answer: 'טעות מסוג ראשון היא לדחות את השערת האפס כשהיא נכונה [1]. טעות מסוג שני היא לא לדחות את השערת האפס כשהיא לא נכונה [1]. ההסתברות שלה נקראת בטא [1].' });
  try {
    await withBrowser(async (b) => {
      await useAi(b, o.url);
      const p = await open(b);
      await b.context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
      await p.locator('.ask-seg').waitFor();
      await ask(p, 'מה זה טעות מסוג ראשון?');
      await until(async () => (await p.locator('.ask-cite').count()) > 0, 'a first whole sentence');
      await p.click('#ask-stop');
      await answered(p);
      assert.match(await text(p, '.ask-turn'), /נעצר/);
      assert.match(await text(p, '.ask-answer'), /טעות מסוג ראשון/);
      assert.doesNotMatch(await text(p, '.ask-answer'), /בטא/);
      await until(() => o.state.dropped > 0, 'the server noticed');

      await p.bringToFront();
      await p.locator('.ask-turn .ask-acts button').first().click();
      const copied = await p.evaluate(() => navigator.clipboard.readText());
      assert.match(copied, /מה זה טעות מסוג ראשון\?\s+טעות מסוג ראשון[^]*\[1\][^]*מקורות\s+\[1\] סטטיסטיקה[^]*\d\d:\d\d\s+https:\/\/zoom\.us/);

      await o.stop();
      await ask(p, 'מה זה ערך p?');
      await p.locator('.ask-bad').waitFor();
      await p.reload();
      await until(async () => /כרגע רק חיפוש/.test(await text(p, '#ask-note').catch(() => '')), 'search only');
      await p.fill('#ask-q', 'השערת האפס');
      await hits(p).first().waitFor();
    }, { grant });
  } finally { await o.close(); }
});

test('an answer goes on while another tab is open, and strange sources do no harm', async () => {
  const o = await startOllama({ chunk: 80, pieces: 20, answer: 'קפיצה ארוכה היא תנועה של הגוף באוויר [1].' });
  try {
    await withBrowser(async (b) => {
      await useAi(b, o.url);
      const odd = [
        { id: 'file|a|b', topic: 'קפיצה <b>ארוכה</b>', date: '', url: 'javascript:alert(1)', text: 'קפיצה ארוכה היא תנועה של הגוף באוויר\nבלי זמנים', stars: {}, at: 1 },
        { id: 'empty', topic: '', date: '', text: '', stars: {}, at: 1 },
        { id: 'long', topic: 'ארוך', date: '', text: `[00:00:01] ${'מילה '.repeat(60000)}`, stars: {}, at: 1 },
      ];
      const files = [{ id: '1|2|x', courseId: '1', courseName: 'ספורט', name: 'x.pdf', type: 'pdf', url: '', at: 1, pages: [{ n: 1, text: '' }, { n: 2, text: `${'<img src=x onerror=alert(1)>'.repeat(50)} קפיצה` }] }, { id: '1|3|y', courseId: '1', courseName: 'ספורט', name: 'y', at: 1 }];
      const p = await open(b, { lectures: odd, files });
      p.on('dialog', (d) => b.logs.push(`[crash] ${d.message()}`));
      await p.locator('.ask-seg').waitFor();
      await ask(p, 'מהי קפיצה ארוכה?');
      await p.locator('#ask-stop').waitFor();
      await p.click('#tabs a[href^="#exam"]');
      await p.locator('#recs').waitFor();
      await until(() => p.evaluate(async () => (await MH.idb.get('notes', 'ask|'))?.data.threads[0].turns[0].found), 'the answer was kept');
      await p.click('#tabs a[href^="#ask"]');
      await answered(p);
      await p.locator('.ask-cite').first().click();
      assert.equal(await p.locator('.ask-quote a[target="_blank"]').count(), 0, 'no link to a strange address');
      await p.click('.ask-seg button:nth-child(2)');
      await p.fill('#ask-q', 'קפיצה');
      await until(async () => /x\.pdf/.test(await p.locator('.ask-hits').innerText().catch(() => '')) && /ארוכה/.test(await p.locator('.ask-hits').innerText()), 'both sources');
      assert.equal(await p.locator('.ask-hit img').count(), 0);
    }, { grant });
  } finally { await o.close(); }
});

test('search by meaning: made once, kept up to date, removed with the lecture', async () => {
  const o = await startOllama();
  try {
    await withBrowser(async (b) => {
      await useAi(b, o.url);
      const lectures = recs().filter((r) => ['micro', 'neuro'].includes(r.id));
      const p = await open(b, { lectures, files: [] });
      await p.locator('.ask-learn button').click();
      await b.job('ai');
      const total = await p.evaluate(async () => MH.library.passages({ recs: await MH.idb.all('transcripts') }).length);
      const first = await vectors(p);
      assert.equal(first.length, total);
      assert.ok(await p.evaluate(async () => (await MH.idb.all('vectors'))[0].vec instanceof Int8Array));
      await until(async () => (await p.locator('.ask-learn').count()) === 0, 'nothing left to prepare');
      const embeds = o.state.requests.embed.reduce((n, r) => n + r.input.length, 0);
      assert.equal(embeds, total);

      // One lecture changed: only its passages again. One was deleted: gone.
      await p.evaluate(async () => { const r = await MH.idb.get('transcripts', 'micro'); await MH.idb.put('transcripts', { ...r, text: r.text.replace('אינסולין', 'תרופה') }); await MH.idb.del('transcripts', 'neuro'); });
      await p.reload();
      await p.locator('.ask-learn button').waitFor();
      await until(async () => (await vectors(p)).every((v) => v.id.startsWith('rec|micro|')), 'vectors of the deleted lecture');
      await p.locator('.ask-learn button').click();
      await until(async () => (await p.locator('.ask-learn').count()) === 0, 'up to date');
      assert.equal(o.state.requests.embed.reduce((n, r) => n + r.input.length, 0), embeds + 1);

      // The question goes along as a vector when searching.
      await p.click('.ask-seg button:nth-child(2)');
      await p.fill('#ask-q', 'מחיר מקסימום');
      await until(() => o.state.requests.embed.some((r) => /query: מחיר מקסימום/.test(r.input[0])), 'the question as a vector');
      await hits(p).first().waitFor();
    }, { grant });
  } finally { await o.close(); }
});

test('recordings are connected to a course by hand', () => withBrowser(async (b) => {
  await b.evalSw(() => chrome.storage.local.set({ seen_77: { courseName: 'מבוא לסטטיסטיקה יישומית', items: [] } }));
  const one = recs().find((r) => r.id === 'stats');
  const p = await open(b, { lectures: [{ ...one, topic: 'סטטיסטיקה יישומית אביבה לוי' }], files: [{ ...documents()[0], courseId: '77', courseName: 'מבוא לסטטיסטיקה יישומית' }] });
  await until(async () => (await p.locator('#course option').count()) === 3, 'two courses apart');
  await p.selectOption('#course', { label: 'סטטיסטיקה יישומית אביבה לוי' });
  await p.locator('div.belongs .btn').first().click();
  await until(async () => (await p.locator('#course option').count()) === 2, 'one course');
  assert.equal(await p.locator('#course option:checked').innerText(), 'מבוא לסטטיסטיקה יישומית');
  await p.click('details.belongs summary');
  await p.locator('.belongs li button').click();
  await until(async () => (await p.locator('#course option').count()) === 3, 'apart again');
}));

test('questions stay: two windows, a course that changes in the middle, a lecture that moves or is downloaded again', async () => {
  const o = await startOllama({ chunk: 25, answer: 'גמישות הביקוש היא אחוז השינוי בכמות המבוקשת חלקי אחוז השינוי במחיר [1].' });
  const words = (r) => ({ ...r, stars: {} }), lectures = recs().filter((r) => /^(?:micro|sociology)/.test(r.id)).map(words);
  try {
    await withBrowser(async (b) => {
      await useAi(b, o.url);
      const p = await open(b, { lectures, files: [] }), key = await p.evaluate(() => MH.library.courses().then((all) => Object.fromEntries(all.map((c) => [c.recs[0].id, c.key]))));
      const history = (k) => p.evaluate(async (x) => (await MH.idb.get('notes', `ask|${x}`))?.data.threads.map((y) => y.turns.map((z) => z.q)), k);
      const at = async (page, k) => { await page.goto(`chrome-extension://${b.id}/study.html#ask?course=${encodeURIComponent(k)}`); await page.reload(); await page.locator('.ask-seg').waitFor(); };
      await at(p, key.micro);
      await ask(p, 'מה זה גמישות הביקוש?'); await answered(p);
      await until(async () => (await history(key.micro))?.length === 1, 'the first is kept');
      // The same conversation in two windows, a question in each.
      const two = await b.context.newPage(); await at(two, key.micro);
      await two.locator('.ask-past button').first().click(); await answered(two);
      await ask(two, 'גמישות הביקוש בחלון השני?'); await answered(two, 2);
      await ask(p, 'גמישות הביקוש בחלון הראשון?'); await answered(p, 2);
      await until(async () => (await history(key.micro))[0].length === 3, 'both windows are kept');
      // Deleting one answer deletes that one only.
      await p.locator('.ask-turn').first().getByRole('button', { name: 'מחיקה' }).click();
      await until(async () => (await history(key.micro))[0].length === 2, 'one less');
      assert.deepEqual(await history(key.micro), [['מה זה גמישות הביקוש?', 'גמישות הביקוש בחלון השני?']]);

      // Another course is opened while the first one is searched.
      o.state.requests.chat.length = 0;
      await two.close(); await at(p, key.micro);
      await p.fill('#ask-q', 'איך מחשבים את גמישות הביקוש?');
      await p.evaluate((k) => { document.querySelector('.ask-form').requestSubmit(); location.hash = `ask?course=${encodeURIComponent(k)}`; }, key.sociology);
      await until(async () => (await history(key.micro)).flat().some((q) => /איך מחשבים/.test(q)), 'kept with its own course');
      const from = await p.evaluate(async (k) => (await MH.idb.get('notes', `ask|${k}`)).data.threads.flatMap((x) => x.turns).find((x) => /איך מחשבים/.test(x.q)).sources.map((s) => s.src.id), key.micro);
      assert.deepEqual([...new Set(from)], ['micro']);

      // The lecture was downloaded again with other words at its beginning: the
      // answer still leads to the words it was made of.
      await p.evaluate(async () => {
        const r = await MH.idb.get('transcripts', 'micro'), two = (n) => String(n).padStart(2, '0');
        const intro = Array.from({ length: 90 }, (_, i) => `00:${two(Math.floor(i / 15))}:${two(i % 15 * 4)}.000 --> 00:${two(Math.floor(i / 15))}:${two(i % 15 * 4 + 3)}.000\nהקדמה חדשה לגמרי על סדרי הקורס והספר\n`).join('\n');
        await MH.idb.put('transcripts', { ...r, text: `WEBVTT\n\n${intro}\n${r.text.replace(/^WEBVTT\s*/, '').replace(/\b00:(\d\d:\d\d\.\d{3})/g, '01:$1')}` });
      });
      await at(p, key.micro); await p.locator('.ask-past button').last().click(); await answered(p, 2);
      await p.locator('.ask-turn').last().locator('.ask-cite').first().click();
      assert.match(await text(p, '.ask-quote'), /אחוז השינוי בכמות/);
      assert.match(await p.locator('.ask-turn').last().locator('.ask-sources .num').last().innerText(), /^01:/, 'the time in the new recording');

      // Connected to another course: its questions come along.
      await p.evaluate(({ from, to }) => chrome.storage.local.set({ mhCourseLinks: { [from]: to } }), { from: key.micro, to: key.sociology });
      await at(p, key.sociology);
      await until(async () => (await p.locator('.ask-past li, .ask-past button').count()) >= 2, 'the list of questions');
      await ask(p, 'מהי גמישות הביקוש אחרי המעבר?'); await answered(p);
      await until(async () => (await history(key.sociology))?.flat().length === 4, 'all in one place');
      assert.equal(await history(key.micro), undefined);
    }, { grant });
  } finally { await o.close(); }
});
