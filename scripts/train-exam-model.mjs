// Trains the exam model and writes lib/exam-model.js:
//   node scripts/train-exam-model.mjs            train, measure, write
//   node scripts/train-exam-model.mjs --dry      train and measure only
//   node scripts/train-exam-model.mjs --measure  only measure the model that is there
//   ... --errors                                 also list what the final choice gets wrong
// No dependencies; the same input always gives the same file. All of the
// training data is invented for this purpose (see training/README.md).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';
import { checkFrozen, measure, read, table } from '../training/eval.mjs';

const root = new URL('..', import.meta.url), data = new URL('training/data/', root), testDir = new URL('training/test/', root);
const flag = (x) => process.argv.includes(x);
globalThis.self = globalThis; globalThis.MH = {};
for (const f of ['lib/util.js', 'lib/transcript.js', 'lib/classify.js', 'lib/highlights.js']) vm.runInThisContext(readFileSync(new URL(f, root), 'utf8'), { filename: f });
const { units, features, wordsOf, CLASSES } = MH.examFeatures, K = CLASSES.length;
const SIZE = 1 << 15;

// ----- Chance, always the same -----
let seed = 20261;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (list) => list[Math.floor(rnd() * list.length)];
const shuffle = (list) => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };

// ----- Sentences from the pattern files: {a|b|} picks one, <t> is a topic -----
const lines = (f) => readFileSync(new URL(f, data), 'utf8').split('\n').map((x) => x.trim()).filter((x) => x && !x.startsWith('#'));
const bank = (f) => lines(f).join('; ').split(';').map((x) => x.trim()).filter(Boolean);
const FIELDS = lines('topics.txt').map((l) => l.replace(/^[^:]+:/, '').split(';').map((x) => x.trim()));
const SLOT = { et: bank('topics-en.txt'), do: bank('do.txt'), d: bank('dates.txt'), n: ['לוי', 'גולן', 'סמית', 'בן ארי', 'Miller', 'פרידלנד', 'רוזן'] };
function expand(line, field) {
  let s = line;
  while (/\{[^{}]*\}/.test(s)) s = s.replace(/\{([^{}]*)\}/g, (_, body) => pick(body.split('|')));
  for (let i = 0; i < 3; i++) s = s.replace(/<(t|et|do|d|n)>/g, (_, k) => (k === 't' ? pick(field) : pick(SLOT[k])));
  return s.replace(/(^|\s)([בלמהוש]|של)־/g, '$1$2').replace(/\s+/g, ' ').trim();
}

// ----- What automatic captions do to speech -----
const FILLERS = ['אה', 'אמ', 'כאילו', 'אז', 'אוקיי', 'בעצם', 'נגיד', 'כן', 'טוב', 'רגע', 'זאת אומרת', 'תראו', 'אז אה', 'עכשיו', 'באמת'];
const FILLERS_EN = ['um', 'uh', 'so', 'okay', 'you know', 'like', 'right'];
const SWAP = { 'ט': 'ת', 'ת': 'ט', 'כ': 'ק', 'ק': 'כ', 'ח': 'כ', 'א': 'ע', 'ע': 'א', 'ס': 'ש', 'ש': 'ס', 'ב': 'ו', 'ו': 'ב', 'ה': 'א' };
function spoil(text, strength = 1) {
  const latin = /[a-z]{3}/i.test(text) && !/[א-ת]/.test(text);
  let w = text.split(' ');
  if (rnd() < 0.3 * strength) w.splice(Math.floor(rnd() * w.length), 0, pick(latin ? FILLERS_EN : FILLERS));
  if (rnd() < 0.15 * strength) w.splice(Math.floor(rnd() * w.length), 0, pick(latin ? FILLERS_EN : FILLERS));
  if (rnd() < 0.12 * strength && w.length > 4) w.splice(Math.floor(rnd() * w.length), 1);
  if (rnd() < 0.08 * strength) { const i = Math.floor(rnd() * w.length); w.splice(i, 0, w[i]); }
  w = w.map((x) => {
    if (rnd() > 0.025 * strength || x.length < 4) return x;
    const i = 1 + Math.floor(rnd() * (x.length - 1)), c = x[i];
    return rnd() < 0.5 ? x.slice(0, i) + x.slice(i + 1) : x.slice(0, i) + (SWAP[c] || c) + x.slice(i + 1);
  });
  return w.join(' ') + (rnd() < 0.2 ? pick(['.', ',', '?', '.']) : '');
}

// ----- Samples -----
const HOLD = 5;
const source = (f, label, share) => lines(f).map((line) => ({ line, label, share, kind: f }));
const SOURCES = [
  ...source('exam.txt', 1, 46), ...source('key.txt', 2, 46), ...source('task.txt', 3, 50), ...source('skip.txt', 4, 60),
  ...source('none-hard.txt', 0, 130), ...source('none-lecture.txt', 0, 14), ...source('none-frames.txt', 0, 420), ...source('none-books.txt', 0, 4).filter((x) => !MH.findHighlights([{ start: 0, end: 3, text: x.line }]).length),
];
const PLAIN = SOURCES.filter((x) => x.kind === 'none-lecture.txt' || x.kind === 'none-frames.txt');
const variety = (line) => Math.min(1, 0.25 + (line.match(/[|]/g)?.length || 0) / 12 + (/<t>|<et>/.test(line) ? 0.25 : 0));

// Sentences that share five words in a row with the test set are left out.
const grams = (s, n = 5) => { const w = wordsOf(s).map((x) => x.w); return w.slice(0, Math.max(0, w.length - n + 1)).map((_, i) => w.slice(i, i + n).join(' ')); };
const TEST = ['plain.txt', 'segments.txt', 'lectures.txt'].map((f) => ({ name: f, parts: read(new URL(f, testDir)) }));
checkFrozen(testDir);
const seen = new Set(TEST.flatMap((x) => x.parts.flatMap((p) => p.cues.flatMap((c) => grams(c.text)))));
let leaked = 0;

function samples(from) {
  const out = [];
  for (const s of from) {
    for (let i = Math.round(s.share * (s.label ? variety(s.line) : /[|<]/.test(s.line) ? 1 : 1)); i > 0; i--) {
      const field = pick(FIELDS);
      const text = expand(s.line, field);
      if (grams(text).some((g) => seen.has(g))) { leaked++; continue; }
      const other = () => spoil(expand(pick(PLAIN).line, field));
      const cues = [other(), spoil(text), other()];
      let mid = [1];
      const w = cues[1].split(' ');
      if (w.length >= 7 && rnd() < 0.35) { // cut between two subtitles
        const at = 3 + Math.floor(rnd() * (w.length - 5));
        cues.splice(1, 1, w.slice(0, at).join(' '), w.slice(at).join(' '));
        mid = at / w.length > 0.65 ? [1] : at / w.length < 0.35 ? [2] : [1, 2];
      } else if (rnd() < 0.25) cues[1] = rnd() < 0.5 ? `${cues[1]} ${other().split(' ').slice(0, 6).join(' ')}` : `${other().split(' ').slice(-6).join(' ')} ${cues[1]}`; // two sentences in one subtitle
      const made = units(cues.map((x, k) => ({ start: k * 4, end: k * 4 + 4, text: x })));
      for (const u of made) if (mid.includes(u.cue)) out.push(sample(u, s));
    }
  }
  return shuffle(out);
}
function sample(u, s) { const h = []; features(u, (x) => h.push(x & (SIZE - 1))); return { h: Int32Array.from(h), y: s.label, line: s.line, kind: s.kind }; }

// ----- Softmax regression, AdaGrad, with weight decay -----
function train(set, { epochs = 5, rate = 0.35, decay = 1e-4 } = {}) {
  const W = new Float32Array(SIZE * K), G = new Float32Array(SIZE * K).fill(1e-2), B = new Float64Array(K), z = new Float64Array(K);
  const count = new Float64Array(K); for (const s of set) count[s.y]++;
  const weight = count.map((c) => Math.sqrt(set.length / K / c));
  for (let e = 0; e < epochs; e++) {
    for (const s of shuffle(set)) {
      const n = 1 / Math.sqrt(s.h.length);
      z.set(B);
      for (const i of s.h) for (let k = 0; k < K; k++) z[k] += W[i * K + k] * n;
      soft(z);
      for (let k = 0; k < K; k++) {
        const g = (z[k] - (k === s.y ? 1 : 0)) * weight[s.y];
        B[k] -= 0.01 * g;
        const gn = g * n;
        for (const i of s.h) { const j = i * K + k, d = gn + decay * W[j]; G[j] += d * d; W[j] -= (rate * d) / Math.sqrt(G[j]); }
      }
    }
  }
  return { W, B };
}
const soft = (z) => { let top = -Infinity; for (const x of z) top = Math.max(top, x); let sum = 0; for (let k = 0; k < K; k++) sum += z[k] = Math.exp(z[k] - top); for (let k = 0; k < K; k++) z[k] /= sum; return z; };
function logits(m, s) { const z = Float64Array.from(m.B), n = 1 / Math.sqrt(s.h.length); for (const i of s.h) for (let k = 0; k < K; k++) z[k] += m.W[i * K + k] * n; return z; }

// ----- From weights to the file -----
function pack({ W, B }, { heat, shift }, at) {
  const scale = [], q = new Int8Array(SIZE * K);
  for (let k = 0; k < K; k++) {
    let top = 0; for (let i = k; i < W.length; i += K) top = Math.max(top, Math.abs(W[i]));
    const cut = top * 0.7; // the few largest are clipped, the rest get a finer scale
    for (let i = k; i < W.length; i += K) q[i] = Math.max(-127, Math.min(127, Math.round((W[i] / cut) * 127)));
    scale.push(+((cut / 127) * heat).toPrecision(6));
  }
  return { size: SIZE, scale, bias: [...B].map((b, k) => +(b * heat + shift[k]).toFixed(4)), at, data: Buffer.from(q.buffer).toString('base64') };
}

// The training mix has far more hints than a lecture. `shift` moves the
// probabilities to what a real lecture looks like, `heat` corrects how sure
// the model is; both are fitted on lines the model has not seen.
const RATE = [0.9, 0.03, 0.035, 0.015, 0.02]; // how often each kind of sentence comes up
function calibrate(all) {
  const count = new Float64Array(K); for (const s of all) count[s.y]++;
  const weight = RATE.map((r, k) => (r * all.length) / count[k]);
  const loss = (heat, shift) => all.reduce((a, s) => { const p = soft(s.z.map((z, k) => z * heat + shift[k])); return a - weight[s.y] * Math.log(Math.max(1e-9, p[s.y])); }, 0) / all.length;
  let best = { heat: 1, shift: RATE.map((r, k) => Math.log(r / (count[k] / all.length))) }, low = loss(best.heat, best.shift);
  for (let step = 0.5; step > 0.03; step /= 1.6) for (let turn = 0; turn < 3; turn++) {
    const tries = [{ ...best, heat: best.heat * (1 + step / 2) }, { ...best, heat: best.heat / (1 + step / 2) }];
    for (let k = 1; k < K; k++) for (const d of [step, -step]) tries.push({ ...best, shift: best.shift.map((x, j) => (j === k ? x + d : x)) });
    for (const x of tries) { const l = loss(x.heat, x.shift); if (l < low) { low = l; best = x; } }
  }
  // How well "80%" means 80%: expected calibration error.
  const bins = Array.from({ length: 10 }, () => [0, 0, 0]);
  for (const s of all) { const p = soft(s.z.map((z, k) => z * best.heat + best.shift[k])), hint = 1 - p[0], b = bins[Math.min(9, Math.floor(hint * 10))]; b[0] += weight[s.y]; b[1] += weight[s.y] * hint; b[2] += weight[s.y] * (s.y ? 1 : 0); }
  const total = bins.reduce((a, b) => a + b[0], 0);
  return { ...best, loss: low, ece: bins.reduce((a, b) => a + Math.abs(b[1] - b[2]), 0) / total };
}

// How sure the model has to be, chosen on lines it had not seen so that about
// one ordinary sentence in 150 is flagged. "Not on the exam" said wrongly does
// the most harm, so it takes more.
const AT = { add: { exam: 0.45, key: 0.6, task: 0.4, skip: 0.55 }, veto: 0.95, turn: 0.8 };
const use = (m) => { MH.examModel = m; };
const only = (cues) => MH.classify(cues).flatMap((x) => { // the model without the rules
  const k = 1 + x.p.slice(1).indexOf(Math.max(...x.p.slice(1)));
  return x.p[k] >= AT.add[CLASSES[k]] ? [{ category: CLASSES[k], start: cues[x.cue].start, end: cues[x.cue].end, score: x.p[k], by: 'model', text: cues[x.cue].text }] : [];
});
function report(name) {
  for (const t of TEST) console.log(`\n${name}, ${t.name}\n` + table([
    ['rules', measure(t.parts, (c) => MH.findHighlights(c, { gap: -1, context: 0 }))],
    ['model', measure(t.parts, only)],
    ['both', measure(t.parts, (c) => MH.findHighlights(c, { gap: -1, context: 0, smart: true }))],
    ['rules, as shown', measure(t.parts, (c) => MH.findHighlights(c, { context: 0 }))],
    ['both, as shown', measure(t.parts, (c) => MH.findHighlights(c, { context: 0, smart: true }))],
  ]));
}
// Real speech, if it was fetched (see training/README.md): 13 hours of
// parliament, where hardly anything should be found.
const speech = process.env.MH_SPEECH && existsSync(process.env.MH_SPEECH) ? readFileSync(process.env.MH_SPEECH, 'utf8').split('\n').filter((l) => l.startsWith('# text = ')).map((l) => l.slice(9)).filter((_, i, a) => !flag('--dev') || i < a.length / 2) : [];
function falseAlarms(name) {
  if (!speech.length) return;
  let clock = 0;
  const cues = speech.map((text) => { const s = Math.max(1.2, text.split(' ').length / 2.17), c = { start: clock, end: clock + s - 0.1, speaker: '', text }; clock += s; return c; });
  const hours = clock / 3600, count = (list) => CLASSES.slice(1).map((c) => `${c} ${(list.filter((x) => x.category === c).length / hours).toFixed(1)}`).join('  ');
  const show = { rules: MH.findHighlights(cues, { gap: -1, context: 0 }), model: only(cues), both: MH.findHighlights(cues, { gap: -1, context: 0, smart: true }) };
  console.log(`\n${name}, ${hours.toFixed(1)} hours of real parliament speech, found per hour`);
  for (const [k, v] of Object.entries(show)) console.log(k.padEnd(8), count(v));
  if (flag('--dev')) { const all = MH.classify(cues); for (const at of [0.2, 0.3, 0.4, 0.5, 0.6]) console.log(`model at ${at}`, CLASSES.slice(1).map((c, i) => `${c} ${(all.filter((x) => x.p[i + 1] >= at && x.p[i + 1] === Math.max(...x.p.slice(1))).length / hours).toFixed(1)}`).join('  ')); }
  if (flag('--errors')) for (const x of shuffle([...show.both]).slice(0, 40)) console.log(`  ${x.category} ${x.by} ${(+x.score).toFixed(2)}: ${x.text}`);
}

if (flag('--measure')) {
  vm.runInThisContext(readFileSync(new URL('lib/exam-model.js', root), 'utf8'));
  report('the model in lib/'); falseAlarms('the model in lib/'); process.exit();
}

const t0 = Date.now(), spent = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
// Five models, each tested on the fifth of the lines it has not seen.
const folds = Array.from({ length: HOLD }, (_, f) => {
  const m = train(samples(SOURCES.filter((_, i) => i % HOLD !== f)));
  return { m, held: samples(SOURCES.filter((_, i) => i % HOLD === f)) };
});
const guesses = folds.flatMap((f) => f.held.map((s) => ({ z: logits(f.m, s), y: s.y, line: s.line, kind: s.kind })));
const fit = calibrate(guesses);
for (const x of guesses) x.p = soft(x.z.map((z, k) => z * fit.heat + fit.shift[k]));
console.log(`${SOURCES.length} lines, ${guesses.length} sentences, ${leaked} left out for sharing five words with the test set (${spent()})`);
console.log(`lines not seen in training: ${(100 * guesses.filter((x) => x.z.indexOf(Math.max(...x.z)) === x.y).length / guesses.length).toFixed(1)}% right, calibration error ${(100 * fit.ece).toFixed(1)}%, heat ${fit.heat.toFixed(2)}, shift ${fit.shift.map((x) => x.toFixed(1))}`);
const first = folds[0].m;

// For choosing settings: only the training lines and the first half of the speech.
if (flag('--dev')) {
  const all = guesses;
  const kinds = [...new Set(all.filter((x) => !x.y).map((x) => x.kind))];
  console.log('flagged at 0.5:', kinds.map((k) => { const a = all.filter((x) => x.kind === k); return `${k} ${(100 * a.filter((x) => Math.max(...x.p.slice(1)) >= 0.5).length / a.length).toFixed(1)}%`; }).join('  '));
  const count = new Float64Array(K); for (const s of all) count[s.y]++;
  const weight = RATE.map((r, k) => (r * 1000) / count[k]); // as if in 1000 sentences, about an hour and a half
  console.log('at    exam P R   key P R    task P R   skip P R   nothing flagged per 1000');
  for (const at of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7]) {
    const row = []; let noise = 0;
    const hit = (x) => { let k = 1; for (let i = 2; i < K; i++) if (x.p[i] > x.p[k]) k = i; return x.p[k] >= at ? k : 0; };
    for (const x of all) if (!x.y && hit(x)) noise += weight[0];
    for (let k = 1; k < K; k++) { let good = 0, bad = 0; for (const x of all) if (hit(x) === k) { if (x.y === k) good += weight[k]; else bad += weight[x.y]; } row.push(`${String(Math.round(100 * good / (good + bad))).padStart(3)} ${String(Math.round(good / RATE[k] / 10)).padStart(3)}    `); }
    console.log(at.toFixed(1), '  ', row.join(''), noise.toFixed(1));
  }
  if (flag('--errors')) {
    const by = new Map();
    for (const x of all) { const g = by.get(x.line) || { y: x.y, n: 0, ok: 0, as: {} }; const k = x.p.indexOf(Math.max(...x.p)); g.n++; if (k === x.y) g.ok++; else g.as[CLASSES[k]] = (g.as[CLASSES[k]] || 0) + 1; by.set(x.line, g); }
    for (const [line, g] of [...by].filter(([, g]) => g.ok / g.n < 0.5).sort((a, b) => a[1].y - b[1].y)) console.log(CLASSES[g.y], `${g.ok}/${g.n}`, JSON.stringify(g.as), line.slice(0, 110));
  }
  // Where should the model overrule a phrase rule? Lines the rules flag, by how
  // sure the model is that there is nothing in them.
  const rule = new Map(); // line -> what the rules say about one reading of it
  for (const x of all) if (!rule.has(x.line)) rule.set(x.line, MH.findHighlights([{ start: 0, end: 3, text: expand(x.line, pick(FIELDS)) }], { context: 0 })[0]?.category || '');
  const flagged = all.filter((x) => rule.get(x.line)), wrong = flagged.filter((x) => !x.y), fine = flagged.filter((x) => x.y);
  const gone = (list, at) => `${(100 * list.filter((x) => x.p[0] > at).length / list.length).toFixed(1)}%`;
  for (const at of [0.8, 0.9, 0.95, 0.97, 0.98, 0.99]) console.log(`veto above ${at}: drops ${gone(wrong, at)} of ${wrong.length} wrong, ${gone(fine, at)} of ${fine.length} right`);
  use(pack(first, fit, AT));
  const lessons = read(new URL('training/dev/lectures.txt', root)), m = measure(lessons, (c) => MH.findHighlights(c, { gap: -1, context: 0, smart: true }));
  console.log('\n' + table([['practice lectures', m]]) + '\n' + m.errors.join('\n'));
  falseAlarms('held-out model'); process.exit();
}
if (flag('--held')) { use(pack(first, fit, AT)); report('held-out model'); falseAlarms('held-out model'); }
// The mean of a few models, each from its own draw of sentences: the choice of
// sentences is chance, and this takes most of the chance out.
const runs = Array.from({ length: 4 }, () => train(samples(SOURCES)));
const final = { W: runs[0].W.map((_, i) => runs.reduce((a, r) => a + r.W[i], 0) / runs.length), B: runs[0].B.map((_, k) => runs.reduce((a, r) => a + r.B[k], 0) / runs.length) };
const model = pack(final, fit, AT);
use(model);
if (!flag('--held')) report('final model');
falseAlarms('final model');
if (flag('--errors')) for (const t of TEST) console.log(`\n${t.name}\n` + measure(t.parts, (c) => MH.findHighlights(c, { gap: -1, context: 0, smart: true })).errors.join('\n'));
const code = `// Weights of the exam model. Made by scripts/train-exam-model.mjs; do not edit.\n(self.MH = self.MH || {}).examModel = ${JSON.stringify(model)};\n`;
console.log(`\n${(code.length / 1024).toFixed(0)} KB (${spent()})`);
if (!flag('--dry')) writeFileSync(new URL('lib/exam-model.js', root), code);
