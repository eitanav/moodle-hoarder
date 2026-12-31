import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
import { recordings, documents, questions } from '../fixtures/ask/load.mjs';
const MH = loadMH('lib/util.js', 'lib/dates.js', 'lib/transcript.js', 'lib/search.js', 'lib/library.js', 'lib/answer.js');
const index = (...texts) => MH.buildIndex(texts.map((text, i) => ({ id: String(i), text })));
const first = (q, ...texts) => index(...texts, 'משפט אחר לגמרי על מזג האוויר', 'another sentence about the weather').query(q)[0]?.passage.id;

test('a word is found in its other forms', () => {
  for (const [q, text] of [
    ['התנגשות', 'ובהתנגשויות כאלה האנרגיה הולכת לאיבוד'], ['תא', 'התאים מתחלקים'], ['לב', 'הדם חוזר אל הלב'],
    ['תיאוריה', 'תאוריות של עבריינות'], ['תוכנית', 'התכניות החדשות'], ['כוח', 'שני כחות פועלים'], ['סטודנט', 'וכשהסטודנטים הגיעו'],
    ['חישוב', 'צריך לחשב את השטח'], ['תכונה', 'תכונותיו של החומר'], ['מטרה', 'מטרתו של החוק'], ['סטטיסטיקה', 'מבחן סטטיסטי'],
    ['חברתית', 'שינויים חברתיים'], ['סוכנויות', 'הסוכנות היהודית'], ['ביקוש', 'שֶׁל הַבִּיקּוּשׁ'],
    ['caching', 'the cache is small'], ['memory', 'two memories'], ['API', 'לקרוא ל-API של השרת'], ['python', 'כותבים בpython'],
    ['מח"ש', 'הגישו תלונה למחש'], ['מחש', 'המקרה עבר למח״ש'], ['ג\'ירפה', 'ראינו ג׳ירפה'],
    ['1,000', 'בערך 1000 איש'], ['3 חלקים', 'יש שלושה חלקים'],
  ]) assert.equal(first(q, text), '0', `${q} -> ${text}`);
});
test('acronyms, the other alphabet and typing mistakes', () => {
  for (const [q, text] of [
    ['תוכנית בניין עיר', 'התב"ע אושרה בוועדה'], ['רגרסיה', 'a linear regression'], ['psychology', 'מבוא לפסיכולוגיה'], ['וירטואלי', 'virtual memory'],
    ['סינפסא', 'בסוף האקסון נמצאת הסינפסה'], ['פוטנצאיל', 'פוטנציאל פעולה'], ['membrnae', 'the cell membrane'],
  ]) assert.equal(first(q, text), '0', `${q} -> ${text}`);
});
test('a different word is not found', () => {
  for (const [q, text] of [['שלום', 'לום ברזל כבד'], ['מים', 'הלכנו אל הים'], ['בנק', 'נקה את השולחן'], ['zebra', 'הכלב נבח']]) assert.equal(index(text).query(q).length, 0, `${q} -> ${text}`);
});
test('the exact word comes first, and question words do not count', () => {
  assert.equal(first('מה זה מספר', 'קראתי ספר טוב', 'כל מספר ראשוני'), '1');
  assert.equal(first('מה ההבדל בין הלב לכליה', 'מה ההבדל בין זה לבין זה ומה עושים', 'הלב מזרים דם והכליה מסננת אותו'), '1');
  assert.equal(index('שלום').query('').length, 0);
  assert.equal(index().query('שלום').length, 0);
});
test('found words are marked, whatever stands around them', () => {
  const ix = index('בהתנגשות פלסטית, הגופים "נדבקים". <b>');
  const parts = ix.marks('בהתנגשות פלסטית, הגופים "נדבקים". <b>', 'התנגשויות פלסטיות');
  assert.deepEqual(parts.filter((x) => x.hit).map((x) => x.text), ['בהתנגשות', 'פלסטית']);
  assert.equal(parts.map((x) => x.text).join(''), 'בהתנגשות פלסטית, הגופים "נדבקים". <b>');
});
test('vectors bring a passage that shares no word, in both number formats', () => {
  const list = [{ id: 'a', text: 'חתול' }, { id: 'b', text: 'כלב' }, { id: 'c', text: 'מכונית' }];
  const ix = MH.buildIndex(list);
  for (const make of [(x) => Float32Array.from(x), (x) => Int8Array.from(x, (v) => v * 127)]) {
    const r = ix.query('חתול', { vectors: [make([1, 0]), make([0.9, 0.436]), null], queryVector: Float32Array.from([1, 0]) });
    assert.deepEqual(r.map((x) => x.passage.id), ['a', 'b']);
    assert.ok(Math.abs(r[1].near - 0.9) < 0.02);
  }
});
test('60 lectures of an hour are indexed quickly', () => {
  const words = questions().flatMap((q) => q.q.split(' ')), text = Array.from({ length: 150 }, (_, i) => words[(i * 7) % words.length]).join(' ');
  const t = performance.now();
  const ix = MH.buildIndex(Array.from({ length: 3600 }, (_, i) => ({ id: String(i), text: `${text} ${i}` })));
  ix.query('גמישות הביקוש');
  assert.ok(performance.now() - t < 5000);
});

// The questions of the evaluation set that a word search can answer. The
// numbers are a little under what was measured, so that a change that makes the
// search worse is noticed.
test('lecture questions find their passage', () => {
  const passages = MH.library.passages({ recs: recordings(), docs: documents() }), ix = MH.buildIndex(passages);
  const plain = (s) => MH.searchWords(s).join(' '), texts = passages.map((p) => plain(p.text));
  const rate = (list) => {
    let one = 0, five = 0;
    for (const q of list) {
      const good = passages.filter((p, i) => p.src.id === q.file && q.right.some((s) => texts[i].includes(plain(s)) || texts[i].endsWith(plain(s).split(' ').slice(0, 3).join(' '))));
      const at = ix.query(q.q, { limit: 5 }).findIndex((x) => good.includes(x.passage));
      one += at === 0; five += at >= 0;
    }
    return [one / list.length, five / list.length];
  };
  const [one, five] = rate(questions().filter((q) => !'pn'.includes(q.kind)));
  assert.ok(one >= 0.8 && five >= 0.9, `first ${one.toFixed(2)}, in five ${five.toFixed(2)}`);
});
