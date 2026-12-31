import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
const { anki } = loadMH('lib/util.js', 'lib/anki.js');

const CARDS = [
  { id: 'card|1', front: 'מה זה "GFR"?', back: 'קצב הסינון\nבכליה\t<120 מ"ל & יותר>', deck: 'פיזיולוגיה::ב\'', tags: ['הרצאה 3'], source: 'הרצאה 3, 00:12:03', url: 'https://ariel-ac-il.zoom.us/rec/play/a?x=1&startTime=5' },
  { id: 'card|2', front: '#include <stdio.h>', back: '- a header\n\n=1+1', deck: 'C', tags: [] },
  { id: 'card|3', front: 'tombstone הוא סימון של מחיקה', back: "x < y && y > 'z'", deck: 'C', source: 'evil', url: 'javascript:alert(1)' },
];
const both = (r) => r.map((c) => [c.front, c.back]);

test('to Anki and back', () => {
  const text = anki.toAnki(CARDS), lines = text.trimEnd().split('\n');
  assert.deepEqual(lines.slice(0, 6), ['#separator:tab', '#html:true', '#notetype:Basic', '#guid column:1', '#deck column:2', '#tags column:5']);
  assert.equal(lines.length, 9, 'one line for each card');
  for (const l of lines.slice(6)) assert.equal(l.split('\t').length, 5);
  assert.match(lines[6], /<div dir="rtl">מה זה &quot;GFR&quot;\?<\/div>/);
  assert.match(lines[6], /href="https:\/\/ariel-ac-il\.zoom\.us\/rec\/play\/a\?x=1&amp;startTime=5"/);
  assert.match(lines[6], /\tmoodle-hoarder הרצאה_3$/);
  assert.match(lines[8], /<div dir="rtl">tombstone/);
  assert.doesNotMatch(text, /javascript:/);
  const back = anki.parse(text);
  assert.deepEqual(both(back.rows), [['מה זה "GFR"?', 'קצב הסינון\nבכליה <120 מ"ל & יותר>'], ['#include <stdio.h>', '- a header\n\n=1+1'], ['tombstone הוא סימון של מחיקה', "x < y && y > 'z'"]]);
  assert.deepEqual(back.rows.map((r) => [r.id, r.deck, r.tags.join()]), [['card|1', 'פיזיולוגיה:ב\'', 'הרצאה_3'], ['card|2', 'C', ''], ['card|3', 'C', '']]);
  assert.equal(anki.fresh(back.rows, CARDS).length, 0, 'nothing twice');
});
test('CSV and back, without formulas', () => {
  const text = anki.toCsv(CARDS);
  assert.ok(text.startsWith('\ufefffront,back,deck,source,url\r\n'));
  assert.doesNotMatch(text, /(?:^|,)"?=1/);
  assert.match(anki.toCsv([{ front: '=HYPERLINK("http://x")', back: '-5' }]), /"'=HYPERLINK/);
  const { rows } = anki.parse(text);
  assert.deepEqual(both(rows), both(CARDS).map(([f, b]) => [f, b.replace(/\t/g, ' ')]));
  assert.deepEqual(anki.parse(anki.toCsv([{ front: '=a', back: '-5' }])).rows.map((r) => r.back), ['-5']);
});
test('files from Anki, Quizlet and Excel', () => {
  // "Notes in plain text" of Anki, with a deck, a type and tags.
  const notes = '#separator:tab\n#html:true\n#guid column:1\n#notetype column:2\n#deck column:3\n#tags column:6\nabc\tBasic\tUni::Bio\tWhat is <b>ATP</b>?\t"energy<br>of the ""cell"""\ttag1 tag2\nd#f\tCloze\tUni::Bio\tThe {{c1::mitochondria::organelle}} makes {{c2::ATP}}\t\t\nimg\tBasic\tUni\t<img src="x.png">\t[sound:a.mp3]\t\n';
  const a = anki.parse(notes);
  assert.deepEqual(both(a.rows), [['What is ATP?', 'energy\nof the "cell"'], ['The [organelle] makes [...]', 'The mitochondria makes ATP']]);
  assert.deepEqual([a.empty, a.rows[0].deck, a.rows[0].tags], [1, 'Bio', ['tag1', 'tag2']]);
  assert.deepEqual(both(anki.parse('כליה\tאיבר, מסנן דם\nלב\tמשאבה; 5 ל"ד\n').rows), [['כליה', 'איבר, מסנן דם'], ['לב', 'משאבה; 5 ל"ד']]);
  assert.deepEqual(both(anki.parse('שאלה;תשובה\r\nמה?;"כי; ""ככה""\nוזהו"\r\n').rows), [['מה?', 'כי; "ככה"\nוזהו']]);
  assert.deepEqual(both(anki.parse('a|b\nc|d').rows), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(both(anki.parse('<p>x</p><p>y</p>,"<ul><li>1</li><li>2</li></ul>"').rows), [['x\ny', '• 1\n• 2']]);
  assert.deepEqual(both(anki.parse('if (a<b && c>d) x\tless & more').rows), [['if (a<b && c>d) x', 'less & more']], 'not HTML');
});
test('code pages of Hebrew Excel', () => {
  assert.equal(anki.decode(new Uint8Array([0xf9, 0xec, 0xe5, 0xed, 0x2c, 0x61])), 'שלום,a');
  assert.equal(anki.decode(new Uint8Array([0xff, 0xfe, 0xe9, 0x05, 0x09, 0x00])).replace('\ufeff', ''), 'ש\t');
  assert.equal(anki.decode(new TextEncoder().encode('שלום')), 'שלום');
});
test('strange files give nothing and do not hang', () => {
  for (const x of ['', '\n\n', 'just a line', '#separator:tab\n', 'PK\u0003\u0004', '"', '"a', '"a"b\t"c']) assert.ok(anki.parse(x).rows.length <= 1, JSON.stringify(x));
  const big = Array.from({ length: 20000 }, (_, i) => `שאלה מספר ${i}\tתשובה "${i}" ארוכה יותר, עם פסיק`).join('\n');
  const from = performance.now(), { rows } = anki.parse(big);
  assert.equal(rows.length, 20000);
  assert.equal(anki.fresh(rows, rows.slice(0, 5000)).length, 15000);
  assert.ok(performance.now() - from < 3000, `${performance.now() - from} ms`);
});
test('the same card with other spaces and marks is the same card', () => {
  const have = [{ id: 'x', front: 'מה זה  ATP?', back: 'אנרגיה.' }];
  assert.equal(anki.fresh([{ front: 'מה זה ATP', back: 'אנרגיה' }, { front: 'מה זה ADP', back: 'אנרגיה' }, { front: 'מה זה ADP?', back: 'אנרגיה' }], have).length, 1);
  assert.equal(anki.fresh([{ front: 'a+b', back: '1' }, { front: 'a-b', back: '1' }], []).length, 2);
});
