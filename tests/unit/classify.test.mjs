import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMH } from './_load.mjs';
const MH = loadMH('lib/util.js', 'lib/transcript.js', 'lib/exam-model.js', 'lib/classify.js', 'lib/highlights.js');
const cue = (text, i = 0) => ({ start: i * 5, end: i * 5 + 4, speaker: '', text });
const p = (text, learned) => MH.classify([cue(text)], learned)[0].p;
const [NONE, EXAM, KEY] = [0, 1, 2];

test('the weights file is small, plain data', () => {
  const src = readFileSync(new URL('../../lib/exam-model.js', import.meta.url), 'utf8');
  assert.ok(src.length < 400 * 1024, `${src.length}`);
  assert.doesNotMatch(src, /eval|Function|import/);
  assert.equal(atob(MH.examModel.data).length, MH.examModel.size * MH.examFeatures.CLASSES.length);
});
test('probabilities add up', () => {
  for (const t of ['שלום', 'על זה אני אוהבת לשאול', 'hello there', '12']) assert.ok(Math.abs([...p(t)].reduce((a, b) => a + b) - 1) < 1e-9);
});
test('a phrase cut between two subtitles still counts', () => {
  const whole = MH.classify([cue('על זה אני תמיד אוהבת לשאול')])[0].p[EXAM];
  const cut = MH.classify([cue('על זה אני תמיד', 0), cue('אוהבת לשאול', 1)]);
  assert.ok(whole > 0.8); assert.ok(Math.max(...cut.map((x) => x.p[EXAM])) > 0.45);
});
test('a long cue is read in parts, and every part knows its cue', () => {
  const units = MH.examFeatures.units([cue('הנהר זורם. '.repeat(40)), cue('כן', 1)]);
  assert.ok(units.length > 4 && units.at(-1).cue === 1);
  assert.equal(units.slice(0, -1).reduce((n, u) => n + u.words.length, 0), 80);
});

const T = 'אצל המשפחה הזאת תמיד יש שאלה בסוף הארוחה';
test('learning: a correction holds for that sentence and what is like it, and only that', () => {
  const said = 'על זה אני אוהבת לשאול', like = 'על זה אני מאוד אוהבת לשאול', other = 'זה יהיה במבחן אני מבטיחה לכם';
  const no = { examples: [{ text: said, label: 'none' }] };
  assert.ok(p(said, no)[NONE] > 0.85); assert.ok(p(like, no)[NONE] > p(like)[NONE] + 0.3);
  assert.ok(p(other, no)[EXAM] > 0.6, 'an ordinary exam sentence is still found');
  assert.equal(MH.findHighlights([cue(said)], { smart: true, learned: no }).length, 0);
  const yes = { examples: [{ text: T, label: 'key' }] };
  assert.ok(p(T)[KEY] < 0.45 && p(T, yes)[KEY] > 0.85);
  assert.equal(MH.findHighlights([cue(T)], { smart: true, learned: yes })[0].category, 'key');
  assert.deepEqual([...p(T, { examples: [] })], [...p(T)], 'undone means exactly as before');
});
test('learning: two hundred corrections do not turn the model over', () => {
  const words = ['נהר', 'מלך', 'תא', 'שוק', 'שיר', 'כוכב', 'חוק', 'גל', 'עץ', 'עיר'];
  const examples = Array.from({ length: 200 }, (_, i) => ({ text: `${words[i % 10]} ${words[(i * 3 + 1) % 10]} מספר ${words[(i * 7 + 2) % 10]} הוא חשוב מאוד בסיפור הזה`, label: 'none' }));
  const learned = { examples };
  const t = performance.now(); p('שלום', learned); const ms = performance.now() - t;
  assert.ok(ms < 400, `${ms.toFixed(0)} ms`);
  assert.ok(p('על זה אני אוהבת לשאול', learned)[EXAM] > 0.6);
});
