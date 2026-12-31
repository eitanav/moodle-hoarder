import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
import { checkFrozen, measure, read } from '../../training/eval.mjs';
import * as sure from '../../training/certainty/eval.mjs';
const MH = loadMH('lib/util.js', 'lib/transcript.js', 'lib/exam-model.js', 'lib/classify.js', 'lib/highlights.js');
const cue = (text, i = 0) => ({ start: i * 5, end: i * 5 + 4, speaker: '', text });
const cats = (text, o) => MH.findHighlights([cue(text)], { smart: true, ...o }).map((x) => x.category).join('+');
const frozen = new URL('../../training/test/', import.meta.url);

test('hints without the usual words are found, everyday talk is not', () => {
  const cases = {
    'על זה אני אוהבת לשאול': 'exam', 'מי שלא יודע את זה בעל פה יהיה לו קשה בסוף הסמסטר': 'exam', 'אל תשכחו להעלות את הקובץ עד חצות': 'task',
    'הבחינה של התופעה': '', 'זה לא עומד במבחן המציאות': '', 'קיבלתי הרבה שאלות על המבחן בשנה שעברה, לא ניכנס לזה': '', 'בחורף יורד שלג בהרים': '', 'the water boils at a hundred degrees': '',
  };
  for (const [text, want] of Object.entries(cases)) assert.equal(cats(text), want, text);
});
test('without `smart` only the phrase rules speak', () => {
  assert.equal(cats('על זה אני אוהבת לשאול', { smart: false }), '');
  assert.equal(cats('זה יהיה במבחן', { smart: false }), 'exam');
});
test('shape: score, who found it, and why', () => {
  const list = ['נתחיל בשיעור', 'על זה אני אוהבת לשאול', 'ועכשיו הלאה', ...Array(20).fill('הנהר זורם דרומה'), 'זה יהיה במבחן', 'טוב'].map(cue);
  const [a, b] = MH.findHighlights(list, { smart: true });
  assert.deepEqual([a.by, b.by], ['model', 'rule']);
  for (const x of [a, b]) {
    assert.ok(x.score >= 4 && x.phrases.length && !x.untimed);
    assert.ok(x.phrases.every((p) => x.text.toLowerCase().includes(p.toLowerCase())), 'the reason is quoted from the text');
  }
  assert.equal(a.start, 5); assert.equal(a.contextStart, 0); assert.equal(a.end, 14);
});
test('long imported paragraphs are quoted, not shown whole', () => {
  const talk = Array(30).fill('הנהר זורם דרומה ומגיע אל הים אחרי שלושה ימים').join('. ');
  const [x] = MH.findHighlights([{ start: 0, end: 300, speaker: '', text: `${talk}. על זה אני אוהבת לשאול. ${talk}` }], { smart: true });
  assert.equal(x.category, 'exam');
  assert.ok(x.text.length < 500, String(x.text.length)); assert.match(x.text, /אוהבת לשאול/);
});
test('strange input', () => {
  for (const cues of [null, [], [cue('')], [cue('...')], [cue('12:30 !!')], [cue('א'.repeat(5000))], [cue('\u200f\u202b זה יהיה במבחן \u202c')]]) assert.ok(Array.isArray(MH.findHighlights(cues, { smart: true })));
});
// The frozen test set (training/README.md). The numbers are a floor, a little
// under what was measured, so that a change that loses quality is noticed.
test('better than the rules alone on the frozen test set', () => {
  checkFrozen(frozen);
  const score = (name, smart) => measure(read(new URL(name, frozen)), (c) => MH.findHighlights(c, { gap: -1, context: 0, smart }));
  const hard = score('segments.txt', true), plain = score('plain.txt', true), talks = score('lectures.txt', true);
  assert.ok(hard.all.p > 0.7 && hard.all.r > 0.3, JSON.stringify(hard.all));
  assert.ok(hard.all.f1 > score('segments.txt', false).all.f1 + 0.3);
  assert.ok(plain.all.f1 >= score('plain.txt', false).all.f1, JSON.stringify(plain.all));
  assert.ok(talks.noisePerHour < 15, String(talks.noisePerHour));
});
test('three hours in under 300 ms', () => {
  const lines = ['segments.txt', 'lectures.txt'].flatMap((f) => read(new URL(f, frozen)).flatMap((p) => p.cues.map((c) => c.text)));
  const cues = Array.from({ length: 2700 }, (_, i) => ({ start: i * 4, end: i * 4 + 3.9, speaker: '', text: lines[(i * 7) % lines.length] }));
  let best = Infinity;
  for (let i = 0; i < 4; i++) { const t = performance.now(); MH.findHighlights(cues, { smart: true }); best = Math.min(best, performance.now() - t); }
  assert.ok(best < 300, `${best.toFixed(0)} ms`);
});

// ----- How sure -----
const talk = (...lines) => lines.map((x, i) => { const m = x.match(/^@([^:]+): (.*)$/); return { start: i * 4, end: i * 4 + 3.9, speaker: m?.[1] || '', text: m ? m[2] : x }; });
const how = (...lines) => MH.findHighlights(talk(...lines), { smart: true }).map((x) => `${x.category} ${x.certainty}`).join(' + ');
test('definite, reserved, question, negative: the labelled snippets', () => {
  const dir = new URL('../../training/certainty/', import.meta.url);
  checkFrozen(dir);
  let falselySure = 0;
  for (const [name, least] of [['dev', 0.97], ['heldout', 0.97], ['second', 0.95], ['third', 0.86]]) for (const smart of [false, true]) {
    const m = sure.measure(sure.read(new URL(`${name}.txt`, dir)), (c) => MH.findHighlights(c, { smart }));
    assert.ok(m.right / m.n >= least - (smart ? 0 : 0.04), `${name}: ${m.right} of ${m.n}\n${m.wrong.join('\n')}`);
    for (const k of ['reserved', 'question', 'negative']) falselySure += m.table[k].definite || 0;
  }
  assert.equal(falselySure, 0, 'nothing is called definite that was not');
});
test('certainty: the answer decides, and is part of the quote', () => {
  const [x] = MH.findHighlights(talk('נתחיל', 'זה יהיה במבחן?', 'שאלה טובה', 'אממ', 'לא, רק המשפט עצמו', 'נמשיך'));
  assert.deepEqual([x.category, x.certainty, x.start], ['skip', 'negative', 4]);
  assert.match(x.text, /רק המשפט עצמו/);
  assert.equal(how('זה יהיה במבחן?', 'כן? מה השאלה'), 'exam question', '"yes?" is not an answer');
  assert.equal(how('זה יהיה במבחן?', 'לא שמעתי'), 'exam question');
});
test('certainty: names are used where there are names', () => {
  const lecture = Array(6).fill('@דנה לוי: אנחנו ממשיכים להסתכל על הגרף הזה ורואים איך הוא עולה לאט ואז יורד בחזרה');
  assert.equal(how(...lecture, '@רון כהן: זה יהיה במבחן', '@נועה בר: כן, בטוח', ...lecture), 'exam question', 'students telling each other');
  const [x] = MH.findHighlights(talk(...lecture, '@רון כהן: זה יהיה במבחן', '@דנה לוי: כן, נכון', ...lecture));
  assert.deepEqual([x.certainty, x.guest], ['definite', true]);
  assert.equal(how(...lecture, '@דנה לוי: זה יהיה במבחן'), 'exam definite');
});
test('the same hint within a minute is one, another one is not', () => {
  const at = (...list) => MH.findHighlights(list.map(([start, text]) => ({ start, end: start + 4, speaker: '', text })));
  const names = (list) => list.map((x) => `${x.category} ${x.start}`);
  assert.deepEqual(names(at([0, 'הדיפוזיה תהיה במבחן'], [45, 'אז שוב, הדיפוזיה תהיה במבחן'])), ['exam 0']);
  assert.deepEqual(names(at([0, 'הדיפוזיה תהיה במבחן'], [45, 'כמו שאמרתי, זה יהיה במבחן'])), ['exam 0']);
  assert.deepEqual(names(at([0, 'הדיפוזיה תהיה במבחן'], [45, 'האוסמוזה תהיה במבחן'])), ['exam 0', 'exam 45']);
  assert.deepEqual(names(at([0, 'הדיפוזיה תהיה במבחן'], [90, 'שוב, הדיפוזיה תהיה במבחן'])), ['exam 0', 'exam 90']);
  assert.deepEqual(names(at([0, 'חשוב מאוד לזכור את זה'], [5, 'זה יהיה במבחן'])), ['exam 5'], 'one breath, one hint; its place in the list stays');
});
test('certainty: turns of phrase that were read wrongly once', () => {
  const cases = {
    'זה לא רק למבחן, זה לחיים': 'exam reserved', 'this is not only on the exam but also in the project': 'exam definite', 'מה שלא יהיה במבחן זה ההוכחות': 'skip reserved', 'הלוואי שזה לא יהיה במבחן': 'skip reserved',
    'זה יהיה במבחן, אלא אם כן נשנה את הסילבוס': 'exam reserved', 'זה עמד במבחן הזמן': '', 'לא אמרתי שזה לא יהיה במבחן': 'skip reserved', 'אל תדאגו זה לא יהיה במבחן': 'skip negative',
    'תמיד שואלת על זה במבחן, מה ההבדל בין השניים?': 'exam reserved', 'האם הפונקציה רציפה? זה יהיה במבחן': 'exam definite', 'שאלות כאלה לא יהיו במבחן אבל הרעיון כן יהיה במבחן': 'skip negative + exam definite',
  };
  for (const [text, want] of Object.entries(cases)) assert.equal(how(text), want, text);
});

test('certainty: a question about one thing next to a promise about another', () => {
  const list = MH.findHighlights(talk('האם פרק 5 יהיה במבחן?', 'עוד לא החלטתי. אבל פרק 3 בטוח יהיה במבחן.'), { smart: true });
  const sure = list.filter((x) => x.certainty === 'definite');
  assert.equal(sure.length, 1); assert.doesNotMatch(sure[0].text, /פרק 5/); assert.match(sure[0].text, /פרק 3/);
  assert.ok(list.some((x) => x.certainty !== 'definite' && /פרק 5/.test(x.text)));
  assert.equal(how('נתחיל', 'זה יהיה במבחן, אז אל תוותרו על התרגיל'), 'exam definite');
});

test('one line of an hour does not hang the page', () => {
  const at = performance.now();
  const r = MH.findHighlights([{ start: 1, end: 2, text: `${'מילה בסוף הזה '.repeat(20000)} הנושא הזה יהיה במבחן` }], { smart: true });
  assert.ok(performance.now() - at < 4000, `${Math.round(performance.now() - at)} ms`);
  assert.equal(r.length, 1);
  assert.ok(r[0].text.length < 1500);
});
