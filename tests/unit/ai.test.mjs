import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { loadMH } from './_load.mjs';
import { startOllama, MODELS } from '../e2e/ollama.mjs';

const MH = loadMH('i18n.js', 'strings/summary.js', 'lib/util.js', 'lib/net.js', 'lib/dates.js', 'lib/transcript.js', 'lib/highlights.js', 'lib/search.js', 'lib/library.js', 'lib/outline.js', 'lib/ai.js', 'ai/summary.js');
let o;
before(async () => { o = await startOllama(); });
after(() => o.close());
beforeEach(() => { Object.assign(o.state, { mode: '', answer: undefined, load: 0, chunk: 0, models: [MODELS.chat, MODELS.embed] }); MH.ai.configure({ url: o.url, model: 'gemma3:4b', embedModel: 'embeddinggemma' }); });
const LIST = { type: 'object', properties: { a: { type: 'array', items: { type: 'string' } } }, required: ['a'] };
const code = (p) => p.then(() => 'no error', (e) => e.code);

test('only addresses on this computer', () => {
  for (const url of ['http://example.com', 'https://127.0.0.1:11434', 'http://127.0.0.1.evil.com', 'http://127.0.0.1:11434@evil.com', 'http://10.0.0.2:11434', 'file:///etc/passwd']) assert.throws(() => MH.ai.configure({ url }), { code: 'ai-url' }, url);
  MH.ai.configure({ url: 'http://localhost:11434/' });
  assert.equal(MH.ai.config.url, 'http://localhost:11434');
});

test('status picks a model that is there', async () => {
  MH.ai.configure({ model: 'gone:7b', embedModel: '' });
  let s = await MH.ai.status();
  assert.deepEqual([s.state, s.model, s.embedModel], ['ready', 'gemma3:4b', 'embeddinggemma']);
  o.state.models = [MODELS.small, MODELS.embed];
  MH.ai.configure({ model: '' });
  assert.equal((await MH.ai.status()).model, 'gemma3:1b');
  o.state.models = [MODELS.embed];
  assert.equal((await MH.ai.status()).state, 'no-model');
  o.state.mode = 'forbidden';
  s = await MH.ai.status();
  assert.equal(s.state, 'blocked');
  await o.stop();
  assert.equal((await MH.ai.status()).state, 'no-server');
  await o.start();
});

test('a tab that is opened while a question is on its way does not take the model away', async () => {
  const same = { url: o.url, model: '', embedModel: '' };
  MH.ai.configure(same); assert.equal((await MH.ai.status()).model, 'gemma3:4b');
  MH.ai.configure(same); // the other tab, before its own status()
  const answer = MH.ai.chat({ prompt: 'p' });
  MH.ai.configure({ ...same, model: 'other:1b' }); // and another choice in the middle
  assert.equal(await code(answer), 'no error'); assert.equal(o.state.requests.chat.at(-1).model, 'gemma3:4b');
  assert.equal(MH.ai.config.model, 'other:1b');
  MH.ai.configure(same); assert.equal(MH.ai.config.model, '', 'a new choice is looked for again');
});
test('models that run in the cloud do not exist for us, under any name', async () => {
  const { chat, embed } = o.state.requests, before = [chat.length, embed.length, o.state.requests.pull.length];
  const copy = { ...MODELS.cloud, name: 'my-model:latest', model: 'my-model' }, copyEmbed = { ...copy, name: 'my-embed:latest', model: 'my-embed', capabilities: ['embedding'] }, bare = { ...MODELS.chat, name: 'glm-4.6:cloud', model: 'glm-4.6:cloud' };
  o.state.models = [MODELS.cloud, copy, copyEmbed, bare];
  MH.ai.configure({ model: '', embedModel: '' });
  let s = await MH.ai.status();
  assert.deepEqual([s.state, s.model, s.embedModel, s.models.length, s.cloud.length], ['no-model', '', '', 0, 4]);
  assert.equal(await code(MH.ai.chat({ prompt: 'p' })), 'ai-model');
  // Chosen before, or written into the settings by hand; also when nobody asked for the status first.
  for (const model of ['gpt-oss:120b-cloud', 'my-model', 'my-model:latest', 'glm-4.6:cloud']) { MH.ai.configure({ model, embedModel: 'my-embed' }); assert.equal(await code(MH.ai.chat({ prompt: 'secret' })), 'ai-cloud', model); }
  assert.equal(await code(MH.ai.embed(['secret'])), 'ai-cloud');
  assert.equal(await code(MH.ai.pull('gpt-oss:120b-cloud')), 'ai-cloud');
  assert.deepEqual([chat.length, embed.length, o.state.requests.pull.length], before, 'nothing was sent');
  // With a local one beside them that one is taken, whatever was chosen.
  o.state.models = [MODELS.cloud, copy, copyEmbed, MODELS.small, MODELS.embed];
  MH.ai.configure({ model: 'my-model', embedModel: 'my-embed' });
  s = await MH.ai.status();
  assert.deepEqual([s.state, s.model, s.embedModel, s.models.map((m) => m.name)], ['ready', 'gemma3:1b', 'embeddinggemma', ['gemma3:1b', 'embeddinggemma']]);
  assert.equal(await code(MH.ai.chat({ prompt: 'p' })), 'no error'); assert.equal(chat.at(-1).model, 'gemma3:1b');
  // A local model with "cloud" inside its name is a local model.
  o.state.models = [{ ...MODELS.chat, name: 'cloudy:7b', model: 'cloudy:7b' }];
  assert.equal((await MH.ai.status()).model, 'cloudy:7b');
});

test('chat: text, pieces, structured answers', async () => {
  const seen = [];
  o.state.answer = 'שלום לכולם, זו תשובה.';
  const r = await MH.ai.chat({ system: 's', prompt: 'p', onText: (x) => seen.push(x) });
  assert.equal(r.text, 'שלום לכולם, זו תשובה.');
  assert.ok(seen.length > 3 && !r.cut && r.tokensOut > 0);
  assert.deepEqual(o.state.requests.chat.at(-1).messages, [{ role: 'system', content: 's' }, { role: 'user', content: 'p' }]);
  assert.equal(o.state.requests.chat.at(-1).think, false);
  o.state.answer = { a: ['אחת', 'שתיים'] };
  assert.deepEqual((await MH.ai.chat({ prompt: 'p', schema: LIST })).data, { a: ['אחת', 'שתיים'] });
  o.state.answer = '```json\n{"a":["x"]}\n```';
  assert.deepEqual((await MH.ai.chat({ prompt: 'p', schema: LIST })).data, { a: ['x'] });
});

test('chat: an answer that was cut keeps its whole parts', async () => {
  o.state.answer = { cut: '{"a":["אחת","שתיים","של' };
  const r = await MH.ai.chat({ prompt: 'p', schema: LIST });
  assert.deepEqual(r.data, { a: ['אחת', 'שתיים'] });
  assert.equal(r.cut, true);
  o.state.answer = { cut: 'אני לא יודע' };
  assert.equal(await code(MH.ai.chat({ prompt: 'p', schema: LIST })), 'ai-answer');
});

test('salvage closes at the last whole value', () => {
  const cases = [
    ['{"a":1,"b":{"c":[1,2,{"d":"x"', { a: 1, b: { c: [1, 2, {}] } }],
    ['{"a":"with \\" quote, and ] }","b":"half', { a: 'with " quote, and ] }' }],
    ['{"a":["x"]} and then some words', { a: ['x'] }],
    ['[{"q":"1"},{"q":', [{ q: '1' }, {}]],
    ['{"a":"half', {}], ['no json', undefined], ['', undefined],
  ];
  for (const [text, want] of cases) assert.deepEqual(MH.ai.salvage(text), want, text);
});

test('chat: a model that thinks aloud, and one stuck in a loop', async () => {
  o.state.answer = '<think>hmm, let me see</think>\nהתשובה היא 4.';
  assert.equal((await MH.ai.chat({ prompt: 'p' })).text, 'התשובה היא 4.');
  o.state.answer = { thinking: 'hmm', text: '{"a":["4"]}' };
  assert.deepEqual((await MH.ai.chat({ prompt: 'p', schema: LIST })).data, { a: ['4'] });
  o.state.answer = '{"a":["טוב",' + '\n '.repeat(4000);
  const before = o.state.dropped;
  const r = await MH.ai.chat({ prompt: 'p', schema: LIST });
  assert.ok(r.cut); assert.deepEqual(r.data, { a: ['טוב'] });
  assert.ok(!MH.ai.looping(Array.from({ length: 60 }, (_, i) => `{"term":"מושג ${i}","text":"הגדרה של הדבר ה${i * 7}"}`).join(',')), 'a long list is no loop');
  assert.ok(!MH.ai.looping(Array.from({ length: 12 }, (_, i) => `{"step":"צעד ${'אבגדהוזחטיכל'[i]} שונה מהקודם","effort":"medium","concepts":[]}`).join(',')), 'objects that end alike are no loop');
  assert.ok(MH.ai.looping('פתיחה. ' + 'המרצה אמר שזה חשוב מאוד לזכור את זה למבחן. '.repeat(30)));
  assert.ok(MH.ai.looping('פתיחה. ' + 'ראה את התשובות המלאות בטקסט. '.repeat(6)), 'stopped early, a small model writes slowly');
  assert.ok(!MH.ai.looping('הכליה מסננת את הדם, הכליה מפרישה הורמונים, הכליה שומרת על לחץ הדם, הכליה מאזנת מלחים, הכליה מאזנת חומצות, הכליה מפנה פסולת.'));
  assert.ok(o.state.dropped >= before);
});

test('every failure has its own code', async () => {
  const ask = () => code(MH.ai.chat({ prompt: 'p' }));
  for (const [mode, want] of [['forbidden', 'ai-blocked'], ['memory', 'ai-memory'], ['crash', 'ai-memory'], ['cut', 'ai-server'], ['silent', 'ai-server'], ['garbage', 'ai-server']]) { o.state.mode = mode; assert.equal(await ask(), want, mode); }
  o.state.mode = '';
  MH.ai.configure({ model: 'gone' });
  assert.equal(await ask(), 'ai-model');
  MH.ai.configure({ model: '' });
  assert.equal(await ask(), 'ai-model');
  MH.ai.configure({ model: 'gemma3:4b' });
  o.state.answer = '';
  assert.equal(await ask(), 'ai-answer');
  await o.stop();
  assert.equal(await ask(), 'ai-server');
  await o.start();
});

test('stopping closes the connection, so the model stops too', async () => {
  const ctl = new AbortController(), before = o.state.dropped;
  Object.assign(o.state, { answer: 'מילה '.repeat(500), pieces: 200, chunk: 10 });
  assert.equal(await code(MH.ai.chat({ prompt: 'p', signal: ctl.signal, onText: () => ctl.abort() })), 'cancelled');
  for (let i = 0; i < 50 && o.state.dropped === before; i++) await MH.sleep(20);
  assert.equal(o.state.dropped, before + 1);
  assert.equal(await code(MH.ai.chat({ prompt: 'p', signal: ctl.signal })), 'cancelled', 'before it began');
  Object.assign(o.state, { load: 5000 });
  const late = new AbortController(); setTimeout(() => late.abort(), 50);
  assert.equal(await code(MH.ai.chat({ prompt: 'p', signal: late.signal })), 'cancelled', 'while the model loads');
  o.state.pieces = 12;
});

test('embed: unit vectors, near for the same words', async () => {
  const d = await MH.ai.embed(Array.from({ length: 20 }, (_, i) => (i === 7 ? 'זיכרון העבודה שומר מידע' : `משפט אחר ${i}`)));
  assert.equal(d.length, 20);
  assert.ok(Math.abs(Math.hypot(...d[7]) - 1) < 1e-5);
  assert.match(o.state.requests.embed.at(-1).input[0], /^title: none \| text: /);
  const [q] = await MH.ai.embed(['מה שומר זיכרון העבודה?'], { query: true });
  const dot = (a, b) => a.reduce((n, x, i) => n + x * b[i], 0);
  assert.equal(d.map((v) => dot(q, v)).reduce((best, x, i, all) => (x > all[best] ? i : best), 0), 7);
  MH.ai.configure({ embedModel: 'gone' });
  assert.equal(await code(MH.ai.embed(['x'])), 'ai-model');
});

test('installing and removing a model', async () => {
  o.state.models = [];
  const seen = [];
  await MH.ai.pull('gemma3:1b', (p) => seen.push(p));
  assert.equal(o.state.models.length, 1);
  const parts = seen.filter((p) => p.total).map((p) => p.done / p.total);
  assert.ok(parts.every((x, i) => !i || x >= parts[i - 1] - 0.001) && parts.at(-1) > 0.99, 'only forward');
  await MH.ai.remove('gemma3:1b');
  assert.equal(o.state.models.length, 0);
  o.state.mode = 'pull-fail';
  assert.equal(await code(MH.ai.pull('nothing:1b')), 'ai-model');
});

// ----- What comes back from the model is checked against the source -----
const C = () => MH.aiCheck;
const cue = (at, text) => `[00:${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}] ${text}`;
const piece = (start, text) => ({ text, src: { kind: 'rec', id: 'r', start, end: start + 20 } });
const LECTURE = [
  piece(0, 'המודל של אטקינסון ושיפרין מאלף תשע מאות שישים ושמונה מתאר שלושה מאגרים של זיכרון.'),
  piece(20, 'פיטרסון ופיטרסון ביקשו מהנבדקים לספור אחורה, ואחרי שמונה עשרה שניות כמעט לא נשאר כלום, עשרה אחוז.'),
  piece(40, 'הכליה מסננת מאה ושמונים ליטר ביום ומחזירה תשעים ותשעה אחוז מהם.'),
];

test('numbers: spoken in the lecture, written in the summary', () => {
  const known = C().numbersIn(LECTURE.map((p) => p.text).join(' '));
  for (const ok of ['בשנת 1968', '18 שניות', 'שמונה עשרה שניות', '10%', '180 ליטר ביום', '99 אחוז', 'שלושה סוגים', '3 מאגרים', 'בלי מספר']) assert.ok(!C().wrongNumber(ok, known), ok);
  for (const bad of ['בשנת 1986', '13 שניות', 'שלוש עשרה שניות', '90%', 'מאתיים ליטר', '1,800 ליטר']) assert.ok(C().wrongNumber(bad, known), bad);
  const en = C().numbersIn('in nineteen sixty eight, about twenty five percent of 1,500 people');
  for (const ok of ['1968', '25%', '1,500', '1500']) assert.ok(!C().wrongNumber(ok, en), ok);
});

test('every sentence gets its own place, and invented ones go', () => {
  const find = C().finder(LECTURE);
  const out = C().located([
    'המודל של אטקינסון ושיפרין כולל שלושה מאגרים. הכליה מסננת 180 ליטר ביום ומחזירה 99 אחוז.', // two in one string
    'אחרי שלוש עשרה שניות כמעט לא נשאר כלום אצל פיטרסון.', // a wrong number
    'שלושה מאגרים של זיכרון, וכל אחד מהם 70 ק', // cut off at the quote mark of an abbreviation
    'קאנט טען שהתודעה מארגנת את החוויה בקטגוריות.', // not in the lecture
    'terms: [זיכרון, מודל, מאגרים של זיכרון]', 'ההרצאה עוסקת בשלושה מאגרים של זיכרון.', 'מהם שלושה מאגרים של זיכרון אצל שיפרין?',
    'הכליה מסננת מאה ושמונים ליטר ביום, ומחזירה אחוז גדול מהם.', // the same again
    '**אחרי 18 שניות** כמעט לא נשאר כלום, לפי פיטרסון ופיטרסון.', null, 7, { a: 1 },
  ], find);
  assert.deepEqual(out.map((x) => [x.text.split(' ')[0], x.src.start]), [['המודל', 0], ['הכליה', 40], ['אחרי', 20]]);
  assert.equal(C().tidy('תפוקת השתן היא חצי מיליליטר לקילוגרם לשעה, למטופל ששוקל 70 ק'), 'תפוקת השתן היא חצי מיליליטר לקילוגרם לשעה.');
  assert.deepEqual(C().located('not a list', find), []);
  assert.deepEqual(C().termsOf([{ term: 'מאגרים של זיכרון', meaning: 'שלושה לפי המודל של אטקינסון' }, { term: 'היפוקמפוס', meaning: 'מאגרים של זיכרון במודל' }, { term: 'x' }, null], find).map((x) => x.term), ['מאגרים של זיכרון']);
});

test('cards and quiz questions: one right answer, no giveaways, no repeats', () => {
  const find = C().finder(LECTURE);
  const cards = C().cardsOf([{ front: 'כמה ליטר מסננת הכליה ביום?', back: '180 ליטר' }, { front: 'כמה ליטר ביום מסננת הכליה?', back: 'מאה ושמונים' }, { front: 'מה נאמר בקטע על הכליה?', back: 'מסננת 180 ליטר ביום' }, { front: 'מי גילה את הפניצילין?', back: 'פלמינג' }, { front: '', back: 'x' }], find);
  assert.deepEqual(cards.map((c) => [c.back, c.src.start]), [['180 ליטר', 40]]);
  const q = (over) => ({ q: 'כמה ליטר מסננת הכליה ביום?', right: '180 ליטר ביום', wrong: ['20 ליטר ביום', '1.5 ליטר ביום', '50 ליטר ביום'], why: 'הכליה מסננת מאה ושמונים ליטר ביום.', ...over });
  const good = C().quizOf([q()], find);
  assert.equal(good.length, 1);
  assert.equal(good[0].options[good[0].answer], '180 ליטר ביום');
  assert.equal(good[0].src.start, 40);
  assert.match(good[0].why, /מסננת/);
  for (const [name, bad] of Object.entries({
    'two the same': q({ wrong: ['20 ליטר ביום', '20 ליטר ביום.', '50 ליטר ביום'] }), 'only two wrong': q({ wrong: ['20 ליטר', '30 ליטר'] }), 'all of the above': q({ wrong: ['20 ליטר ביום', '30 ליטר ביום', 'כל התשובות נכונות'] }),
    'the long one is right': q({ right: '180 ליטר ביום, ומתוכם היא מחזירה תשעים ותשעה אחוז אל הדם בכל יום מחדש', wrong: ['20 ליטר', '30 ליטר', '40 ליטר'] }), 'not from here': q({ q: 'מי כתב את המלך ליר?', right: 'שייקספיר הגדול' }),
    'about the text': q({ q: 'מה המרצה אמר בטקסט על הכליה והדם ביום?' }), 'no options': { q: 'מה?' }, nothing: null,
  })) assert.equal(C().quizOf([bad], find).length, 0, name);
  assert.equal(C().qaOf([{ q: 'כמה ליטר מסננת הכליה ביום, לפי הטקסט?', a: 'הכליה מסננת מאה ושמונים ליטר ביום.' }, { q: 'כמה ליטר דם מסננת הכליה בכל יום?', a: 'ראה את התשובות המלאות בטקסט.' }], find).map((x) => x.q).join('|'), 'כמה ליטר מסננת הכליה ביום?');
  assert.equal(C().quizOf([q({ q: 'כמה ליטר מסננת הכליה ביום, לפי הקטע?', why: 'הקטע מציין כי הכליה מסננת מאה ושמונים ליטר ביום.' })], find)[0].q, 'כמה ליטר מסננת הכליה ביום?');
  // The right answer is not always in the same place.
  const at = new Set(Array.from({ length: 12 }, (_, i) => C().quizOf([q({ q: `כמה ליטר מסננת הכליה ביום ${'א'.repeat(i + 1)}?` })], find)[0].answer));
  assert.ok(at.size > 2);
});

test('outline: parts by topic, terms without filler, exam moments word for word', () => {
  const say = (from, lines, n) => Array.from({ length: n }, (_, i) => cue(from + i * 12, `${lines[i % lines.length]} ${lines[(i + 1) % lines.length]}`));
  const text = [...say(0, ['אז הזיכרון החושי שומר תמונות לזמן קצר.', 'הזיכרון לטווח קצר מחזיק שבע יחידות.', 'שינון מעביר מידע לזיכרון ארוך.'], 25), ...say(300, ['עכשיו הכליה מסננת את הדם בפקעית.', 'חלבון בשתן הוא סימן לפגיעה בכליה.', 'קצב הסינון של הכליה יורד עם הגיל.'], 25), cue(600, 'זה יהיה במבחן, קצב הסינון של הכליה.')].join('\n');
  const parts = MH.outline.outline({ rec: { id: 'r', text } });
  const border = parts.find((x) => /כליה|סינון/.test(x.title));
  assert.ok(Math.abs(border.src.start - 300) <= 24, `the topic changes at 300, found ${border.src.start}`);
  assert.match(parts[0].title, /זיכרון/);
  assert.ok(!parts.some((x) => /(?:^|, )(?:אז|עכשיו|הוא)(?:,|$)/.test(x.title)));
  assert.match(JSON.stringify(parts.at(-1).exam), /זה יהיה במבחן/);
  assert.deepEqual(MH.outline.outline({ rec: { id: 'r', text: '' } }), []);
  assert.deepEqual(MH.outline.outline({ doc: { id: 'd' } }), []);
  // No times, no full stops, one endless line.
  const flat = MH.outline.outline({ rec: { id: 'r', text: text.replace(/\[[^\]]*\] |[.,]|\n/g, ' ') } });
  assert.ok(flat.length >= 2 && flat.every((x) => x.src.untimed));
  const doc = MH.outline.outline({ doc: { id: 'd', pages: [{ n: 1, text: LECTURE[0].text.repeat(12) }, { n: 2, text: LECTURE[2].text.repeat(20) }] } });
  assert.ok(doc[0].src.page === 1 && doc.at(-1).src.to === 2);
});

test('a term is shown once, whatever letters are stuck to it', () => {
  const text = 'המפתח נכנס לתא. בתא יש מפתח. כל תא מחזיק רשימה. תא ריק. תא מלא. הזיכרון של התא. מהזיכרון קוראים מפתח. הזיכרון מהיר, זיכרון איטי. מהזיכרון. מערך של תאים, מערך ארוך. ערך של מפתח. הערך.';
  const names = MH.outline.terms([text], { limit: 20 }).map((x) => x.name);
  assert.ok(names.includes('תא') && names.includes('זיכרון') && names.includes('מפתח'), names.join());
  assert.ok(!names.some((x) => /^(?:לתא|בתא|התא|מהזיכרון|הזיכרון|המפתח)$/.test(x)), names.join());
  assert.ok(names.includes('מערך') && names.includes('ערך'), 'two different words');
});

test('titles and the time a summary takes', () => {
  assert.equal(C().heading('נושאים למבחן - זיכרון'), 'זיכרון');
  assert.equal(C().heading('Summary: hash tables.'), 'hash tables');
  assert.equal(C().heading('סיכום ביניים של הסוציולוגיה'), 'סיכום ביניים של הסוציולוגיה');
  const cpu = { in: 118, out: 9.5 };
  assert.equal(MH.ai.minutes(2330, cpu), 2); // took 102 seconds in the real browser
  assert.equal(MH.ai.minutes(18386, cpu), 11); // 31 minutes of lecture, 7 parts
  assert.equal(MH.ai.minutes(52000, cpu), 29); // a lecture of an hour and a half
  assert.equal(MH.ai.minutes(52000, null), 0);
});

test('an open question is quoted only when the question itself is there', () => {
  const one = (text) => C().openQuestions({ pieces: [{ text, src: { kind: 'rec', id: 'x', start: 1, end: 9 } }] }).map((x) => x.text);
  assert.deepEqual(one('הכליה מסננת דם. שאלה למחשבה לשיעור הבא, איזה תפקיד של הכליה הדיאליזה לא מחליפה.'), ['שאלה למחשבה לשיעור הבא, איזה תפקיד של הכליה הדיאליזה לא מחליפה.']);
  assert.deepEqual(one('אז כן, ועל זה נדבר בשבוע הבא, על קידוד עמוק ועל חזרות מרווחות. זאת שאלה טובה שנשארת פתוחה.'), []);
});

test('the same topic in two lectures becomes one', () => {
  const items = ['זיכרון עבודה לולאה פונולוגית באדלי', 'כליה סינון פקעית נפרון', 'באדלי זיכרון עבודה מנהל מרכזי', 'טבלת גיבוב התנגשות שרשור', 'נפרון פקעית סינון דם'].map((words) => ({ words }));
  assert.deepEqual(C().cluster(items, null), [[0, 2], [1, 4], [3]]);
  const v = [[1, 0, 0], [0, 1, 0], [0.98, 0.2, 0], [0, 0, 1], [0, 1, 0]].map((x) => Float32Array.from(x));
  assert.deepEqual(C().cluster(items, v), [[0, 2], [1, 4], [3]]);
  assert.deepEqual(C().cluster([], null), []);
  // Two parts of one lecture are joined less easily than the same words in two.
  const two = (source) => ['לולאה פונולוגית באדלי מנהל', 'באדלי מנהל מרכזי קשב'].map((words, i) => ({ words, source: source[i] }));
  assert.equal(C().cluster(two(['a', 'b']), [[1, 0], [0.9, 0.44]]).length, 1);
  assert.equal(C().cluster(two(['a', 'a']), [[1, 0], [0.9, 0.44]]).length, 2);
  // A semester: 390 parts, 60 subjects. It ends quickly and in a readable number.
  const many = Array.from({ length: 390 }, (_, i) => ({ source: i % 13, words: `נושא${i % 60} מונח${i % 60} פרט${i} כללי` })), vec = many.map((_, i) => Float32Array.from({ length: 60 }, (_, k) => (k === i % 60 ? 0.6 : 0.103)));
  const t = Date.now(), groups = C().cluster(many, vec);
  assert.ok(Date.now() - t < 4000, `${Date.now() - t} ms`);
  assert.equal(groups.flat().length, 390); assert.equal(new Set(groups.flat()).size, 390);
  assert.ok(groups.every((g) => g.length <= 6 && new Set(g.map((k) => k % 60)).size === 1), 'only the same subject');
});

test('the end of a task is reported until the worker heard it', async () => {
  const told = [], timers = [];
  let listener, deaf = 2;
  const box = {
    console: { error() {} }, AbortController, IDBKeyRange: { bound: () => null }, setInterval: () => 0, clearInterval() {}, Promise, Date,
    chrome: { runtime: { onMessage: { addListener: (f) => { listener = f; } }, sendMessage: async (m) => {
      if (m.type !== 'off-ai-end') return undefined;
      told.push(m.id);
      if (deaf-- > 0) throw new Error('A listener indicated an asynchronous response, but the message channel closed');
      return { ok: true };
    } } },
  };
  box.self = box;
  box.MH = {
    MHError: MH.MHError, site: { fromUs: () => true }, aiTasks: { summary: async () => {} }, ai: { configure() {}, status: async () => ({ state: 'ready' }), config: {} },
    idb: { byIndex: async () => [], deleteByIndex: async () => {} },
    sleep: (ms) => (ms >= 20000 ? new Promise(() => {}) : (timers.push(ms), Promise.resolve())),
  };
  vm.runInNewContext(readFileSync(new URL('../../offscreen-ai.js', import.meta.url), 'utf8'), box);
  const send = (msg) => new Promise((done) => listener({ to: 'offscreen', ...msg }, null, done));
  assert.equal((await send({ type: 'ai-run', task: { id: 't1', kind: 'summary', ref: 'rec|1' }, lang: 'he', config: {} })).ok, true);
  for (let i = 0; i < 200 && told.length < 3; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(told, ['t1', 't1', 't1']);
  assert.deepEqual(timers, [500, 1000]);
  await new Promise((r) => setImmediate(r));
  const { busy, last } = await send({ type: 'ai-busy' });
  assert.equal(busy, false); assert.equal(last, null);
});
