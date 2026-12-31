// Reads the labelled transcripts and measures a detector against them.
// A line is one subtitle: a label, an optional "+" (the same moment goes on)
// and the text. Labels: E exam, K key, T task, S skip, "." nothing, "?" either
// answer is fine (a student asking whether something is on the exam).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const CAT = { E: 'exam', K: 'key', T: 'task', S: 'skip', '.': 'none', '?': 'any' };
const WORDS_PER_SECOND = 130 / 60; // ordinary lecturing speed

export function read(url) {
  const parts = [];
  for (const line of readFileSync(url, 'utf8').split('\n')) {
    if (line.startsWith('# ')) { parts.push({ name: line.slice(2), cues: [], moments: [], clock: 0 }); continue; }
    const m = line.match(/^([EKTS.?])(\+?) (\S.*)$/);
    if (!m) { if (line.trim()) throw new Error(`bad line: ${line}`); continue; }
    const p = parts.at(-1), n = p.cues.length, seconds = Math.max(1.2, m[3].split(' ').length / WORDS_PER_SECOND);
    p.cues.push({ start: p.clock, end: p.clock + seconds - 0.1, speaker: '', text: m[3], label: CAT[m[1]] });
    p.clock += seconds;
    if (m[2]) p.moments.at(-1).last = n;
    else if (m[1] !== '.') p.moments.push({ cat: CAT[m[1]], first: n, last: n });
  }
  return parts;
}
export function checkFrozen(dir) {
  for (const line of readFileSync(new URL('FROZEN.sha256', dir), 'utf8').trim().split('\n')) {
    const [sum, name] = line.split(/\s+/);
    if (createHash('sha256').update(readFileSync(new URL(name, dir))).digest('hex') !== sum) throw new Error(`${name} was changed after it was frozen`);
  }
}

// find(cues) -> highlights. With gap -1 every subtitle stands alone, which
// gives precision and recall per sentence; without it, what the user sees.
export function measure(parts, find) {
  const cats = Object.fromEntries(['exam', 'key', 'task', 'skip'].map((c) => [c, { gold: 0, found: 0, right: 0, wrong: 0 }]));
  let seconds = 0, noise = 0;
  const any = { gold: 0, found: 0, right: 0, wrong: 0 }; // "worth a look": exam or key, whichever
  const errors = [];
  for (const p of parts) {
    seconds += p.clock;
    const at = (t) => p.cues.findIndex((c) => c.start === t);
    const hits = find(p.cues).map((x) => { const first = at(x.start); let last = first; while (p.cues[last + 1] && p.cues[last + 1].start < x.end) last++; return { ...x, first, last }; });
    const over = (a, b) => a.first <= b.last && b.first <= a.last;
    const worth = (c) => c === 'exam' || c === 'key';
    for (const m of p.moments) {
      if (m.cat === 'any') continue;
      const ok = hits.some((x) => x.category === m.cat && over(x, m));
      cats[m.cat].gold++; if (ok) cats[m.cat].found++; else errors.push(`missed ${m.cat}: ${p.cues.slice(m.first, m.last + 1).map((c) => c.text).join(' ')}`);
      if (worth(m.cat)) { any.gold++; if (hits.some((x) => worth(x.category) && over(x, m))) any.found++; }
    }
    for (const x of hits) {
      const near = p.moments.filter((m) => over(x, m));
      if (near.some((m) => m.cat === 'any')) continue;
      const ok = near.some((m) => m.cat === x.category);
      cats[x.category][ok ? 'right' : 'wrong']++;
      if (worth(x.category)) any[near.some((m) => worth(m.cat)) ? 'right' : 'wrong']++;
      if (!near.length) noise++;
      if (!ok) errors.push(`wrong ${x.category} (${x.by || 'rule'} ${(+x.score).toFixed(2)}): ${p.cues.slice(x.first, x.last + 1).map((c) => c.text).join(' ')}`);
    }
  }
  const prf = (c) => { const p = c.right / (c.right + c.wrong) || 0, r = c.found / c.gold || 0; return { p, r, f1: 2 * p * r / (p + r) || 0, gold: c.gold, hits: c.right + c.wrong }; };
  const all = Object.values(cats).reduce((a, c) => { for (const k in a) a[k] += c[k]; return a; }, { gold: 0, found: 0, right: 0, wrong: 0 });
  return { ...Object.fromEntries(Object.entries(cats).map(([k, c]) => [k, prf(c)])), worth: prf(any), all: prf(all), hours: seconds / 3600, noisePerHour: noise / (seconds / 3600), errors };
}
export function table(rows) {
  const pct = (x) => String(Math.round(x * 100)).padStart(3);
  const cols = ['exam', 'key', 'task', 'skip', 'worth', 'all'];
  const out = [`${''.padEnd(26)}${cols.map((c) => c.padEnd(13)).join('')}false/hour`, `${''.padEnd(26)}${cols.map(() => '  P   R  F1  ').join('')}`];
  for (const [name, m] of rows) out.push(name.padEnd(26) + cols.map((c) => `${pct(m[c].p)} ${pct(m[c].r)} ${pct(m[c].f1)}  `).join('') + m.noisePerHour.toFixed(1));
  return out.join('\n');
}
