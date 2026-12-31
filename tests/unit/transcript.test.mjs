import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH, ALL } from './_load.mjs';
const MH = loadMH(...ALL);

const VTT = `WEBVTT

1
00:00:16.239 --> 00:00:27.079
דנה לוי: שלום לכולם, היום נדבר על גבולות.

2
00:00:27.500 --> 00:00:31.000
דנה לוי: שימו לב, זה חשוב:

3
00:00:31.100 --> 00:00:35.000
דנה לוי: הנושא הזה יהיה

4
00:00:35.100 --> 00:00:39.000
דנה לוי: בטוח במבחן, אז תתכוננו.

5
01:10:00.000 --> 01:10:05.500
יוסי כהן: האם ההוכחה למבחן?

6
01:10:06.000 --> 01:10:09.000
דנה לוי: לא, ההוכחה לא תהיה במבחן.
`;

test('parse VTT with speakers', () => {
  const cues = MH.parseTranscript(VTT);
  assert.equal(cues.length, 6);
  assert.deepEqual([cues[0].speaker, cues[0].start, cues[0].end], ['דנה לוי', 16.239, 27.079]);
  assert.equal(cues[4].start, 4200);
});
test('CRLF, BOM, mm:ss times, cue ids and voice tags', () => {
  const cues = MH.parseTranscript('\ufeffWEBVTT\r\n\r\nNOTE hi\r\n\r\n00:01.000 --> 00:02.000 align:start\r\n<v Dana>Hello &amp; <b>bye</b>\r\n');
  assert.deepEqual(cues, [{ start: 1, end: 2, speaker: 'Dana', text: 'Hello & bye' }]);
});
test('a line of digits inside a cue is kept', () => {
  const cues = MH.parseTranscript('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n2026\n');
  assert.equal(cues[0].text, '2026');
});
test('SRT and exported TXT round trip', () => {
  const cues = MH.parseTranscript(VTT);
  assert.equal(MH.parseTranscript(MH.toSRT(cues)).length, 6);
  const back = MH.parseTranscript('\ufeff' + MH.toReadableText(cues));
  assert.equal(back[0].start, 16);
  assert.ok(back.map((c) => c.text).join(' ').includes('יהיה בטוח במבחן'));
});
test('SRT milliseconds do not roll over badly', () => {
  assert.match(MH.toSRT([{ start: 59.9996, end: 61, text: 'x' }]), /00:01:00,000 --> 00:01:01,000/);
});

test('highlights: found across cue boundary, negation is separate', () => {
  const hs = MH.findHighlights(MH.parseTranscript(VTT));
  const exam = hs.filter((h) => h.category === 'exam');
  const skip = hs.filter((h) => h.category === 'skip');
  assert.ok(exam.some((h) => h.start === 31.1), JSON.stringify(hs, null, 1));
  assert.ok(skip.some((h) => h.start === 4200 && h.certainty === 'negative'), 'the question and its answer');
  assert.ok(exam[0].phrases.includes('שימו לב') && !hs.some((h) => h.category === 'key'), 'said in one breath is one hint');
});
test('highlights: ordinary speech gives none', () => {
  const say = (...lines) => MH.findHighlights(lines.map((text, i) => ({ start: i * 100, end: i * 100 + 3, speaker: '', text })));
  assert.deepEqual(say('בואו נפתח את המצגת', 'הנגזרת של איקס בריבוע היא שני איקס', 'we will now look at the second slide', 'המבחן של ההשערה הזאת'), []);
  assert.deepEqual(say('This is a hypothesis testing example', 'latest results of the greatest contest'), []);
  assert.equal(say('זה לא יהיה במבחן')[0].category, 'skip');
  assert.equal(say('this will not be on the exam')[0].category, 'skip');
  assert.equal(say('this will be on the exam')[0].category, 'exam');
  assert.equal(say('אתם צריכים לדעת את זה בעל פה')[0].category, 'key');
  assert.equal(say('את המטלה צריך להגיש עד יום חמישי')[0].category, 'task');
});
test('momentUrl', () => {
  assert.equal(MH.momentUrl({ url: 'https://z.zoom.us/rec/play/a?x=1', startEpoch: 1000 }, 60), 'https://z.zoom.us/rec/play/a?x=1&startTime=61000');
  assert.equal(MH.momentUrl({ url: 'https://z.zoom.us/rec/play/a' }, 60), 'https://z.zoom.us/rec/play/a');
});
test('highlights: what a sentence says about the exam', () => {
  const cats = (text) => MH.findHighlights([{ start: 0, end: 3, speaker: '', text }]).map((h) => h.category).join('+');
  const cases = {
    // It is on the exam, in a sentence with a "no" in it.
    'לא לשכוח, זה במבחן': 'exam', 'זה לא סתם, זה במבחן': 'exam', 'אין ספק שזה במבחן': 'exam', 'אין ספק שזה יהיה במבחן': 'exam',
    'אם לא תבינו את זה, במבחן יהיה לכם קשה': 'exam', 'זה לא קשה אבל יהיה במבחן': 'exam', 'this is not only for fun, it will be on the exam': 'exam',
    // It is not.
    'זה לא במבחן': 'skip', 'זה לא יהיה במבחן': 'skip', 'את זה אין במבחן': 'skip', 'אין על זה שאלות במבחן': 'skip', 'לא יהיה הנושא הזה במבחן': 'skip', 'זה לא רלוונטי למבחן': 'skip',
    'לא יהיו שאלות כאלה במבחן': 'skip', 'לא ישאלו אתכם במבחן': 'skip', 'את זה לא אשאל במבחן': 'skip', 'זה לא חומר למבחן': 'skip', 'זה לא נכלל בחומר למבחן': 'skip',
    'לא צריך לזכור את זה': 'skip', 'על זה אני לא אשאל, לא אשאל על זה': 'skip', "this won't be on the exam": 'skip', "you don't need to know this": 'skip',
    // Everyday talk.
    'סליחה, אפשר לשאול?': '', 'אני שואל אתכם, מה קורה כאן': '', 'אני שואלת את עצמי למה זה עובד': '', 'נשאל את עצמנו מה קורה': '',
    'מבחינה מתמטית זה פשוט, אבל מבחינה פיזיקלית זה מורכב': '', 'מהבחינה הזאת אין הבדל': '', 'המחקר בוחן את ההשערה, והוא בוחן אותה שוב': '',
    'מבחן t למדגמים בלתי תלויים, ומבחן t לזוגות. עושים מבחן ועוד מבחן': '', 'in the test group we saw it, and in the final step too': '', "I'll ask you to open the book": '',
    // Asking about it.
    'אני אשאל על זה': 'exam', 'אני אוהב לשאול על זה': 'exam', 'תצפו לשאלה כזאת': 'exam', 'יכול לשאול אתכם את זה במבחן': 'exam', 'שאלה כזאת הייתה במבחן': 'exam', "I'll ask you about this": 'exam',
    'זה לא חשוב מאוד': '',
  };
  const wrong = Object.entries(cases).filter(([s, want]) => cats(s) !== want).map(([s, want]) => `${s} -> ${cats(s) || 'none'}, want ${want || 'none'}`);
  assert.deepEqual(wrong, []);
});
test('an error page with a comment is not a transcript', () => {
  assert.equal(MH.isVtt('<!doctype html><!-- build 5 --><p>expired'), false);
  assert.equal(MH.isVtt('\ufeffWEBVTT\n\n'), true);
  assert.equal(MH.isVtt('1\n00:00:01,000 --> 00:00:02,000\nx'), true);
});

test('a transcript as Markdown: speech stays text', () => {
  const md = MH.toMarkdownText([{ start: 65, end: 68, speaker: 'מרצה', text: '# 3*4*5 [קישור](javascript:x) <b>' }, { start: 200, end: 203, text: '1. ועוד_משהו' }], { title: 'שיעור #1', about: '1.3.2026 · 90 דק׳', url: 'https://x.zoom.us/rec/play/a' });
  assert.match(md, /^# שיעור \\#1\n\n1\.3\.2026 · 90 דק׳\n\n<https:\/\/x\.zoom\.us\/rec\/play\/a>\n\n\*\*[\d:]+\*\* מרצה: \\# 3\\\*4\\\*5 \\\[קישור\\\]\(javascript:x\) \\<b\\>/);
  assert.match(md, /\*\* 1\\\. ועוד\\_משהו/);
  assert.ok(!MH.toMarkdownText([], { title: 'x', url: 'javascript:alert(1)' }).includes('javascript'));
});
