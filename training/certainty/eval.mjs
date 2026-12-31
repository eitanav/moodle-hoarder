// Measures hit.certainty (lib/highlights.js) against labelled snippets.
//   node training/certainty/eval.mjs [dev|heldout] [--errors]
// A snippet: "# <certainty> <category>", then one subtitle per line. ">" marks
// where the exam is talked about, "@Name: " a speaker. Lines are 4 seconds.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function read(url) {
  return readFileSync(url, 'utf8').trim().split(/\n\n+/).map((block) => {
    const [head, ...lines] = block.split('\n'), [, certainty, category] = head.match(/^# (\w+) (\w+)$/);
    const cues = lines.map((line, i) => {
      const [, speaker = '', mark, text] = line.match(/^(?:@([^:]+): )?(> )?(.+)$/);
      return { start: i * 4, end: i * 4 + 3.9, speaker, text, marked: !!mark };
    });
    return { certainty, category, cues };
  });
}
export function measure(list, find) {
  const table = {}, wrong = [];
  let right = 0, missed = 0, category = 0;
  for (const x of list) {
    const marks = x.cues.filter((c) => c.marked), all = find(x.cues);
    const hit = all.filter((y) => y.start <= marks.at(-1).end && y.end >= marks[0].start && y.category !== 'task').sort((a, b) => (b.category === x.category) - (a.category === x.category) || b.score - a.score)[0];
    const got = hit ? hit.certainty : 'missed';
    ((table[x.certainty] ??= {})[got] ??= 0); table[x.certainty][got]++;
    if (!hit) missed++; else { if (got === x.certainty) right++; if (hit.category === x.category) category++; }
    if (got !== x.certainty || hit.category !== x.category) wrong.push(`${x.certainty} ${x.category} -> ${got} ${hit?.category || ''}: ${x.cues.map((c) => c.text).join(' / ')}`);
  }
  return { n: list.length, right, missed, category, table, wrong };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { loadMH } = await import('../../tests/unit/_load.mjs');
  const MH = loadMH('lib/util.js', 'lib/transcript.js', 'lib/exam-model.js', 'lib/classify.js', 'lib/highlights.js');
  const name = process.argv[2] || 'dev';
  for (const smart of [false, true]) {
    const m = measure(read(new URL(`${name}.txt`, import.meta.url)), (c) => MH.findHighlights(c, { smart }));
    console.log(`${name}, ${smart ? 'rules and model' : 'rules only'}: ${m.right} of ${m.n} right, ${m.missed} not found at all, category right ${m.category}`);
    for (const [k, v] of Object.entries(m.table)) console.log(`  ${k.padEnd(11)}${Object.entries(v).map(([a, n]) => `${a} ${n}`).join(', ')}`);
    if (process.argv.includes('--errors')) console.log(m.wrong.map((x) => `  - ${x}`).join('\n'));
  }
}
