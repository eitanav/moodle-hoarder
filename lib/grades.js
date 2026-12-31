// Averages, what-if grades and "which grade do I need", for the personal area.
// Exact: grades and credits are whole thousandths (BigInt) and an average stays
// a fraction { n, d } until it is shown, so there is no 84.99999.
//   course { id, code, name, kind, credits, grade, status, year, term, sitting,
//            degrees, planned, group, order }
//   status 'graded' | 'pass' | 'fail' | 'exempt' | 'open'
//   opts   { rule: 'last' | 'best' | 'all', values: { id: 'what-if grade' } }
(function (MH) {
  'use strict';
  const MAX = 100000n; // 100, the only scale there is here

  // "3.5", "3,5" or 3.5 -> 3500n. Anything else -> null.
  function dec(x) {
    const m = String(x ?? '').trim().match(/^(\d{1,6})(?:[.,](\d{1,12}))?$/);
    if (!m) return null;
    const part = (m[2] || '').padEnd(4, '0');
    return BigInt(m[1]) * 1000n + BigInt(part.slice(0, 3)) + (part[3] >= '5' ? 1n : 0n);
  }
  const gradeValue = (x) => { const g = dec(x); return g == null || g > MAX ? null : g; };

  // ----- Fractions -----
  const ratio = (n, d) => (d < 0n ? { n: -n, d: -d } : { n, d });
  const compare = (a, b) => { const x = a.n * b.d - b.n * a.d; return x < 0n ? -1 : x > 0n ? 1 : 0; };
  const minus = (a, b) => ratio(a.n * b.d - b.n * a.d, a.d * b.d);
  const of = (thousandths) => ({ n: thousandths, d: 1000n });
  // Rounded half away from zero, only for display.
  function show(r, places = 2, { sign = false } = {}) {
    if (!r) return '';
    const scale = 10n ** BigInt(places), neg = r.n < 0n, n = neg ? -r.n : r.n;
    const v = (n * scale * 2n + r.d) / (r.d * 2n);
    const s = places ? `${v / scale}.${String(v % scale).padStart(places, '0')}` : String(v);
    return v === 0n ? (sign ? `+${s}` : s) : `${neg ? '\u2212' : sign ? '+' : ''}${s}`;
  }
  // 3500n -> "3.5"
  const showDec = (x) => (x == null ? '' : `${x / 1000n}${x % 1000n ? `.${String(x % 1000n).padStart(3, '0').replace(/0+$/, '')}` : ''}`);

  // ----- Order in time -----
  const HEB = { א: 1, ב: 2, ג: 3, ד: 4, ה: 5, ו: 6, ז: 7, ח: 8, ט: 9, י: 10, כ: 20, ך: 20, ל: 30, מ: 40, ם: 40, נ: 50, ן: 50, ס: 60, ע: 70, פ: 80, ף: 80, צ: 90, ץ: 90, ק: 100, ר: 200, ש: 300, ת: 400 };
  const letters = (s) => [...s].reduce((n, c) => n + (HEB[c] || 0), 0);
  // תשפ"ז -> 2027, the year it ends in. 2026 stays 2026: whether an institution
  // means the first or the second half by it is not ours to guess.
  function yearRank(year) {
    const s = String(year || '').replace(/["'״׳\s]/g, '');
    const heb = s.match(/ת[שת][א-ת]{1,3}/);
    if (heb) return letters(heb[0]) + 1240;
    const num = s.match(/\d{4}/);
    if (num) return +num[0];
    const nth = s.match(/^שנה([א-ז])/);
    return nth ? HEB[nth[1]] : 0;
  }
  const termRank = (term) => ({ א: 1, ב: 2, קיץ: 3, שנתי: 2 }[term] || 0);
  // A course without a grade yet comes after every finished attempt.
  const when = (c) => [c.status === 'open' ? 1 : 0, yearRank(c.year), termRank(c.term), HEB[c.sitting] || (c.sitting ? 9 : 0), c.order || 0];
  function later(a, b) {
    const x = when(a), y = when(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i];
    return false;
  }

  // ----- What counts -----
  // The same course taken again. By number; a course without a number by name.
  // `group` is the user's own decision and wins.
  const nameKey = (s) => String(s || '').toLowerCase().replace(/["'״׳.,()\-־–]/g, ' ').replace(/\s+/g, ' ').trim();
  const groupOf = (c) => c.group || `${c.code ? `c:${String(c.code).replace(/\s/g, '')}` : `n:${nameKey(c.name)}`}|${nameKey(c.kind)}`;

  // id -> { g, c, why }: why '' = counts, else 'pass' | 'fail' | 'exempt' |
  // 'open' | 'credits' | 'replaced' (then `by` = the attempt that counts)
  function rowsOf(courses, { rule = 'last', values = {} } = {}) {
    const rows = new Map(), groups = new Map();
    for (const course of courses) {
      const sim = ['graded', 'open'].includes(course.status) ? gradeValue(values[course.id]) : null;
      const g = sim ?? (course.status === 'graded' ? gradeValue(course.grade) : null), c = dec(course.credits);
      const why = g == null ? (['pass', 'fail', 'exempt'].includes(course.status) ? course.status : 'open') : c ? '' : 'credits';
      rows.set(course.id, { course, g, c: c || 0n, why });
      if (why || rule === 'all') continue;
      const key = groupOf(course), best = groups.get(key), row = rows.get(course.id);
      if (!best) { groups.set(key, row); continue; }
      const wins = rule === 'best' ? row.g > best.g || (row.g === best.g && later(course, best.course)) : later(course, best.course) || !later(best.course, course);
      const [on, off] = wins ? [row, best] : [best, row];
      off.why = 'replaced';
      groups.set(key, on);
    }
    for (const row of rows.values()) if (row.why === 'replaced') row.by = groups.get(groupOf(row.course)).course.id;
    return rows;
  }
  function averageOf(rows, test) {
    let n = 0n, credits = 0n;
    for (const r of rows.values()) if (!r.why && (!test || test(r.course))) { n += r.g * r.c; credits += r.c; }
    return { avg: credits ? ratio(n, credits * 1000n) : null, credits };
  }

  // A scope is what an average is taken over: everything, a year, a semester
  // of a year, or a degree.
  const inScope = (s) => (c) => (!s || s.all || ((s.year == null || (c.year || '') === s.year) && (s.term == null || (c.term || '') === s.term) && (!s.degree || (c.degrees || []).includes(s.degree))));
  const average = (courses, opts, scope) => averageOf(rowsOf(courses, opts), inScope(scope));

  // Every average at once: { rows, all, years: [{ year, avg, credits, terms }], degrees: [{ id, avg, credits }] }
  function summary(courses, { degrees = [], ...opts } = {}) {
    const rows = rowsOf(courses, opts), at = (scope) => ({ ...scope, ...averageOf(rows, inScope(scope)) });
    const uniq = (list) => [...new Set(list)];
    const years = uniq(courses.map((c) => c.year || '')).sort((a, b) => yearRank(a) - yearRank(b) || a.localeCompare(b)).map((year) => ({
      ...at({ year }),
      terms: uniq(courses.filter((c) => (c.year || '') === year).map((c) => c.term || '')).sort((a, b) => termRank(a) - termRank(b)).map((term) => at({ year, term })),
    }));
    return { rows, all: at({ all: true }), years, degrees: degrees.map((d) => ({ id: d.id, ...at({ degree: d.id }) })) };
  }

  // What one more point in this course adds to the average of a scope. Also for
  // an open course: what a point of its future grade is worth.
  function perPoint(courses, id, opts = {}, scope) {
    const row = rowsOf(courses, opts).get(id);
    if (!row?.c || !['', 'open'].includes(row.why) || !inScope(scope)(row.course)) return null;
    const values = row.why ? { ...opts.values, [id]: '100' } : opts.values;
    const { credits } = averageOf(rowsOf(courses, { ...opts, values }), inScope(scope));
    return credits ? ratio(row.c, credits) : null;
  }
  // What only this course's what-if grade changes.
  function effect(courses, id, opts = {}, scope) {
    const before = average(courses, { ...opts, values: {} }, scope).avg, after = average(courses, { ...opts, values: { [id]: opts.values?.[id] } }, scope).avg;
    return before && after ? minus(after, before) : null;
  }

  // ----- Target -----
  // The lowest whole grade that brings the average of the scope to the target:
  // the same one in all open courses, and in each of them alone. Tried out
  // against the real calculation, so it is right for every rule.
  function needed(courses, target, opts = {}, scope) {
    const goal = gradeValue(target), test = inScope(scope), values = { ...opts.values };
    const open = courses.filter((c) => c.status === 'open' && dec(c.credits) && test(c));
    const avgWith = (ids, g, rest) => average(courses, { ...opts, values: { ...rest, ...Object.fromEntries(ids.map((id) => [id, g])) } }, scope).avg;
    const reach = (ids, rest) => {
      const ok = (g) => { const a = avgWith(ids, String(g), rest); return a && compare(a, of(goal)) >= 0; };
      const top = avgWith(ids, '100', rest);
      if (!ok(100)) return { min: null, top };
      if (opts.rule === 'best') { for (let g = 0; ; g++) if (ok(g)) return { min: g, top }; }
      let lo = 0, hi = 100;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (ok(mid)) hi = mid; else lo = mid + 1; }
      return { min: lo, top };
    };
    if (goal == null) return null;
    const without = Object.fromEntries(Object.entries(values).filter(([id]) => !open.some((c) => c.id === id)));
    const now = average(courses, { ...opts, values: without }, scope).avg;
    const together = open.length ? reach(open.map((c) => c.id), without) : null;
    return { goal: of(goal), now, reached: !!now && compare(now, of(goal)) >= 0, open, together, each: open.map((c) => ({ id: c.id, ...reach([c.id], values) })) };
  }

  // Two courses with one name and different numbers may be one course taken
  // twice, or two seminars. Only the student knows, so it is a question.
  function sameName(courses) {
    const byName = new Map();
    for (const c of courses) if (c.code && !c.group && dec(c.credits) && ['graded', 'open'].includes(c.status)) { const k = `${nameKey(c.name)}|${nameKey(c.kind)}`; byName.set(k, [...(byName.get(k) || []), c]); }
    return [...byName.values()].filter((l) => l.length > 1 && new Set(l.map(groupOf)).size > 1);
  }

  MH.grades = { dec, gradeValue, showDec, show, compare, minus, of, yearRank, termRank, later, groupOf, nameKey, rowsOf, average, summary, perPoint, effect, needed, sameName };
})(self.MH = self.MH || {});
