import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
import { recs, COURSE } from './_course.mjs';
const MH = loadMH('i18n.js', 'strings/exam.js', 'lib/util.js', 'lib/dates.js', 'lib/campus.js', 'lib/transcript.js', 'lib/exam-model.js', 'lib/classify.js', 'lib/highlights.js', 'lib/search.js', 'lib/library.js', 'lib/outline.js', 'lib/exam-topics.js');
const T = MH.examTopics, t = (k, v) => translate('he', k, v);
const listOf = (all) => all.map((rec) => { const cues = MH.parseTranscript(rec.text); return { rec, cues, hits: MH.findHighlights(cues, { smart: true }) }; });
const rec = (id, ...lines) => ({ id, topic: 'קורס', date: '', url: '', text: lines.join('\n') });
const topics = T.group(listOf(recs()));
const by = (name) => topics.find((x) => x.name.includes(name));

test('one topic for one subject, over several lectures; order and level', () => {
  assert.deepEqual([by('אפקט העיגון').lectures, by('אפקט העיגון').level, by('אפקט העיגון').mixed], [2, 'definite', true]);
  assert.equal(by('רמות העיבוד').level, 'reserved');
  assert.equal(by('האזנה דיכוטית').level, 'negative');
  assert.ok(topics.indexOf(by('אפקט העיגון')) < topics.indexOf(by('הלולאה הפונולוגית')), 'said in two lectures comes first');
  assert.ok(topics.indexOf(by('האזנה דיכוטית')) > topics.indexOf(by('רמות העיבוד')), 'not on the exam comes last');
  assert.ok(by('מסנן של טרייסמן') !== by('עקומת השכחה'), 'two subjects of one minute are two');
  assert.equal(topics.at(-1).kind, 'itself'); assert.match(topics.at(-1).items[0].x.text, /עשרים שאלות אמריקאיות/);
  const all = topics.flatMap((x) => x.items.map((i) => `${i.rec.id}|${i.x.start}`));
  assert.equal(new Set(all).size, all.length, 'every hint once');
  assert.equal(all.length, listOf(recs()).flatMap((l) => l.hits).filter((x) => x.category !== 'task').length);
});
test('"this is on the exam" is named by what was said around it, and says so', () => {
  const [x] = T.group(listOf([rec('a', ...['הפוטוסינתזה קורית בעלים', 'הפוטוסינתזה צריכה אור', 'בלי אור אין פוטוסינתזה'].map((s, i) => `[00:00:${10 + i * 5}] ${s}`), '[00:00:26] זה יהיה במבחן')]));
  assert.match(x.name, /פוטוסינתזה/); assert.equal(x.around, true);
});
test('strange input', () => {
  assert.deepEqual(T.group([]), []);
  assert.deepEqual(T.group(listOf([rec('a', ''), rec('b', '[00:00:01] שלום')])), []);
  assert.deepEqual(T.group(listOf([rec('a', 'זה יהיה במבחן')])).map((x) => [x.kind, x.items.length]), [['loose', 1]]);
  const untimed = T.group(listOf([rec('a', 'הדיפוזיה היא תנועה של חלקיקים', 'הדיפוזיה תהיה במבחן', 'נמשיך')]));
  assert.match(untimed[0].name, /דיפוזיה/); assert.ok(!/undefined|NaN/.test(T.toText(untimed, { name: 'x', t, done: () => false, markdown: true })));
});
test('files: say that nothing is confirmed, link to the moment, take speech literally', () => {
  const evil = T.group(listOf([{ id: 'e', topic: '<img src=x onerror=alert(1)>', date: '2026-01-01', url: 'https://x.zoom.us/rec/play/a', startEpoch: 1e12, text: '[00:00:05] הטנזור <b onclick=x> *a* [b](javascript:x) יהיה במבחן' }]));
  const o = { name: `${COURSE} <b>`, t, done: () => true, lang: 'he' };
  const md = T.toText(evil, { ...o, markdown: true }), text = T.toText(topics, o), html = T.toPage(evil, o);
  assert.ok(md.includes('\\[b\\](javascript:x)') && md.includes('\\<img') && md.includes('[00:00:05](https://x.zoom.us/rec/play/a?startTime=1000000005000)'), md);
  for (const x of [md, text, html]) assert.match(x, /מועמדים בלבד/);
  assert.match(text, /אפקט העיגון\n\nמועמד, לא אושר · נאמר במפורש · 2 הרצאות · נאמר גם שכן וגם שלא · נבדק/);
  assert.ok(!/<img|<b onclick/.test(html) && html.includes('&lt;img'));
});
test('the summary gets the same options and the certainty', () => {
  const r = rec('m', '[00:00:01] שלום', '[00:00:05] על זה אני אוהבת לשאול', '[00:00:09] ועוד משהו');
  assert.equal(MH.outline.moments(r).length, 0);
  assert.deepEqual(MH.outline.moments(r, { smart: true }).map((x) => [x.category, x.certainty]), [['exam', 'reserved']]);
});
test('English, and a text file that knows only when a line begins', () => {
  const list = T.group(listOf([rec('en', '[00:00:06] A hash table maps keys to buckets.', '[00:00:12] Two keys in the same bucket are a collision.', '[00:00:18] Collision resolution can use chaining.', '[00:00:24] Collision resolution will be on the exam, so practice both ways.', '[00:01:40] The load factor is keys divided by buckets.', '[00:01:55] The load factor might be on the exam.',
    '[00:03:10] Merge sort splits the array and merges the halves.', '[00:03:16] The recurrence of merge sort gives n log n.', '[00:03:22] Is that going to be on the exam?', '[00:03:25] No, just know the result.', '[00:04:40] So once more, collision resolution is on the exam.', '[00:05:50] The exam will include twenty multiple choice questions.')]));
  assert.deepEqual(list.map((x) => [x.kind, x.name.toLowerCase().split(',')[0], x.level, x.items.length]), [['topic', 'collision resolution', 'definite', 2], ['topic', 'load factor', 'reserved', 1], ['topic', 'merge sort', 'negative', 1], ['itself', '', 'definite', 1]]);
});
