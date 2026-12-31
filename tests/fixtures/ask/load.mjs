// The lectures and questions that the search is measured on. The lectures were
// written for this test, in the style of Zoom's automatic captions.
import { readFileSync, readdirSync } from 'node:fs';
const dir = new URL('./', import.meta.url);
const read = (f) => readFileSync(new URL(f, dir), 'utf8').trim();
const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23);

// Text -> captions of up to nine words, two and a half words a second.
export function captions(text) {
  let at = 4, n = 0, out = 'WEBVTT\n\n';
  for (const para of text.split('\n')) {
    const w = para.split(' ');
    for (let i = 0; i < w.length; i += 9) {
      const part = w.slice(i, i + 9), long = part.length / 2.5;
      out += `${++n}\n${stamp(at)} --> ${stamp(at + long)}\n${part.join(' ')}\n\n`;
      at += long;
    }
    at += 0.6;
  }
  return out;
}
export function recordings(names) {
  return readdirSync(dir).filter((f) => f.endsWith('.txt') && !f.endsWith('.doc.txt') && f !== 'questions.txt' && (!names || names.includes(f.slice(0, -4)))).sort().map((f) => {
    const [head, ...rest] = read(f).split('\n'), [topic, date] = head.replace(/^# /, '').split(' | ');
    return { id: f.slice(0, -4), topic, date, text: captions(rest.join('\n')), at: 1 };
  });
}
export function documents() {
  return readdirSync(dir).filter((f) => f.endsWith('.doc.txt')).sort().map((f, i) => {
    const [head, ...rest] = read(f).split('\n'), [name, courseName, cmid] = head.replace(/^# /, '').split(' | ');
    return { id: f.slice(0, -4), courseId: String(900 + i), courseName, section: '', name, type: name.split('.').pop(), url: `https://moodlearn.ariel.ac.il/mod/resource/view.php?id=${cmid}`, kind: 'file', at: 1, pages: rest.join('\n').split('\n---\n').map((text, k) => ({ n: k + 1, text })) };
  });
}
export const questions = () => read('questions.txt').split('\n').filter((l) => l && l[0] !== '#').map((l) => {
  const [set, file, kind, q, right] = l.split('|');
  return { set, file, kind, q, right: right.split(' // ').filter(Boolean) };
});
