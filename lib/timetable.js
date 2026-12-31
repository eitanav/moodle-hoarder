// Weekly timetable and exam dates: which days a lesson falls on, what changed
// since the last import, which exams collide, and the calendar file (.ics).
// Days are 'YYYY-MM-DD' and hours 'HH:MM', as a clock in Israel shows them
// (MH.days in lib/planner.js); nothing here touches the computer's own zone.
//   lesson { id, name, code, kind, group, lecturer, day: 0-6, from, to, place }
//   term   { start, end, breaks: [{ from, to, name }], moves: [{ lesson, date, off? , to?, from?, until?, place? }] }
//   exam   { id, name, code, sitting, date, time, end, place, off }
(function (MH) {
  'use strict';
  const { pad2 } = MH;
  const D = MH.days;
  const minutes = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
  const isTime = (t) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t || '');

  // ----- Lessons in a semester -----
  const inBreak = (term, d) => (term.breaks || []).find((b) => b.from && d >= b.from && d <= (b.to || b.from));
  // All days of the lesson between the start and the end of the semester, and
  // the ones a break takes out.
  function daysOf(lesson, term) {
    const on = [], out = [];
    if (!D.valid(term.start) || !D.valid(term.end) || term.end < term.start || D.diff(term.start, term.end) > 400) return { on, out };
    for (let d = D.add(term.start, (lesson.day - D.weekday(term.start) + 7) % 7); d <= term.end; d = D.add(d, 7)) (inBreak(term, d) ? out : on).push(d);
    return { on, out };
  }
  // The same lesson hour in both lists at once: two lessons that collide.
  function clashes(lessons) {
    const out = [];
    lessons.forEach((a, i) => { for (const b of lessons.slice(i + 1)) if (a.day === b.day && a.from < b.to && b.from < a.to) out.push([a, b]); });
    return out;
  }

  // ----- Calendar events -----
  // { uid, summary, place, text, date, from, to, until, except: [], moves: [], alarm }
  const title = (x, ...more) => [x.name || x.code, ...more].filter(Boolean).join(', ');
  function lessonEvents(lessons, term, alarm = 0) {
    return lessons.map((l) => {
      const { on, out } = daysOf(l, term);
      if (!on.length || !isTime(l.from) || !isTime(l.to)) return null;
      const mine = (term.moves || []).filter((m) => m.lesson === l.id && on.includes(m.date)), gone = mine.filter((m) => m.off).map((m) => m.date), left = on.filter((d) => !gone.includes(d));
      if (!left.length) return null;
      const except = [...out, ...gone].filter((d) => d > left[0] && d < left.at(-1)).sort();
      return {
        uid: `lesson-${l.id}@moodle-hoarder`, summary: title(l, l.kind), place: l.place || '', text: [l.code, l.lecturer, l.group].filter(Boolean).join('\n'), date: left[0], from: l.from, to: l.to, until: left.at(-1), except, alarm,
        moves: mine.filter((m) => !m.off).map((m) => ({ date: m.date, to: D.valid(m.to) ? m.to : m.date, from: isTime(m.from) ? m.from : l.from, until: isTime(m.until) ? m.until : l.to, place: m.place || l.place || '' })).sort((a, b) => a.date.localeCompare(b.date)),
      };
    }).filter(Boolean);
  }
  // An exam without an hour is a day; one without an end has none. Nothing is guessed.
  const examEvents = (exams, words, alarm = 0) => exams.filter((x) => D.valid(x.date)).map((x) => ({
    uid: `exam-${x.id}@moodle-hoarder`, summary: MH.stripBidi(words.title({ name: x.name || x.code, sitting: x.sitting })), place: x.place || '', text: [x.code, !isTime(x.time) ? words.noTime : !isTime(x.end) ? words.noEnd : '', x.note].filter(Boolean).join('\n'),
    date: x.date, from: isTime(x.time) ? x.time : '', to: isTime(x.time) && isTime(x.end) && x.end > x.time ? x.end : '', until: '', except: [], moves: [], alarm, ...(x.off ? { off: true } : {}),
  }));

  // Compares with what was written before. `log` = { uid: { seq, sign, event } }.
  // Returns the events with their number and state, and the next log. An event
  // that was in a file and is gone now goes into the next one as cancelled.
  function against(log, events, prefix) {
    const next = { ...log }, list = [];
    for (const e of events) {
      const old = log[e.uid], sign = JSON.stringify(e);
      if (e.off && !old) continue;
      const state = !old ? 'new' : e.off ? 'cancelled' : old.sign === sign ? 'same' : old.event.off ? 'new' : 'changed', seq = !old ? 0 : old.sign === sign ? old.seq : old.seq + 1;
      next[e.uid] = { seq, sign, event: e };
      list.push({ ...e, seq, state });
    }
    for (const [uid, old] of Object.entries(log)) {
      if (!uid.startsWith(prefix) || events.some((e) => e.uid === uid)) continue;
      if ((old.event.until || old.event.date) < D.of(Date.now())) continue; // over: nothing to cancel
      const event = old.event.off ? old.event : { ...old.event, off: true }, seq = old.event.off ? old.seq : old.seq + 1;
      next[uid] = { seq, sign: JSON.stringify(event), event };
      list.push({ ...event, seq, state: 'cancelled' });
    }
    return { list, log: next };
  }

  // Israel changes the clock on the Friday before the last Sunday of March and
  // on the last Sunday of October, at 02:00.
  const ZONE = ['BEGIN:VTIMEZONE', 'TZID:Asia/Jerusalem', 'X-LIC-LOCATION:Asia/Jerusalem',
    'BEGIN:DAYLIGHT', 'TZNAME:IDT', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0300', 'DTSTART:20130329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=23,24,25,26,27,28,29;BYDAY=FR', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZNAME:IST', 'TZOFFSETFROM:+0300', 'TZOFFSETTO:+0200', 'DTSTART:20131027T020000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD', 'END:VTIMEZONE'];
  const stamp = (d, t) => `${d.replace(/-/g, '')}T${t.replace(':', '')}00`;
  const local = (d, t) => `;TZID=Asia/Jerusalem:${stamp(d, t)}`;
  function write(events, { name, now = new Date() }) {
    const { escape, fold, utc } = MH.ics, L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Moodle Hoarder//Personal//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${escape(name)}`, 'X-WR-TIMEZONE:Asia/Jerusalem', ...ZONE];
    const one = (e, when) => {
      L.push('BEGIN:VEVENT', `UID:${e.uid.replace(/[^\w@.-]/g, '-')}`, `DTSTAMP:${utc(now)}`, `SEQUENCE:${e.seq || 0}`, ...when, `SUMMARY:${escape(e.summary)}`);
      if (e.place) L.push(`LOCATION:${escape(e.place)}`);
      if (e.text) L.push(`DESCRIPTION:${escape(e.text)}`);
      L.push(`STATUS:${e.off ? 'CANCELLED' : 'CONFIRMED'}`);
      if (e.alarm && !e.off) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escape(e.summary)}`, `TRIGGER:-PT${e.alarm}M`, 'END:VALARM');
      L.push('END:VEVENT');
    };
    for (const e of events) {
      const when = !e.from ? [`DTSTART;VALUE=DATE:${e.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${D.add(e.date, 1).replace(/-/g, '')}`] : [`DTSTART${local(e.date, e.from)}`, ...(e.to ? [`DTEND${local(e.date, e.to)}`] : [])];
      if (e.until && e.until > e.date) {
        when.push(`RRULE:FREQ=WEEKLY;UNTIL=${utc(new Date(D.at(e.until, minutes(e.from))))}`);
        if (e.except.length) when.push(`EXDATE${`;TZID=Asia/Jerusalem:${e.except.map((d) => stamp(d, e.from)).join(',')}`}`);
      }
      const series = e.until > e.date;
      if (series || e.off || !e.moves.length) one(e, when);
      // In a series, one moved lesson is a second entry with the same UID; a
      // lesson that happens only once simply moves.
      if (!e.off) for (const m of e.moves) one({ ...e, place: m.place }, [...(series ? [`RECURRENCE-ID${local(m.date, e.from)}`] : []), `DTSTART${local(m.to, m.from)}`, `DTEND${local(m.to, m.until)}`]);
    }
    L.push('END:VCALENDAR');
    return L.map(fold).join('\r\n') + '\r\n';
  }

  // ----- Holidays -----
  // From the Hebrew calendar, so the dates are certain. Whether there are
  // lessons is up to the institution: these are only offered.
  const hebrew = new Intl.DateTimeFormat('en-u-ca-hebrew', { timeZone: 'UTC', month: 'long', day: 'numeric' });
  function hebrewDay(d) {
    const p = Object.fromEntries(hebrew.formatToParts(new Date(`${d}T12:00:00Z`)).map((x) => [x.type, x.value]));
    return `${p.month} ${p.day}`;
  }
  const FEASTS = [['rosh', 'Elul 29', 3], ['kippur', 'Tishri 9', 2], ['sukkot', 'Tishri 14', 9], ['hanukkah', 'Kislev 25', 8], ['purim', 'Adar 14', 2], ['purim', 'Adar II 14', 2], ['pesach', 'Nisan 14', 8], ['shavuot', 'Sivan 5', 2]];
  function holidays(from, to) {
    const out = [];
    if (!D.valid(from) || !D.valid(to) || D.diff(from, to) > 400) return out;
    for (let d = D.add(from, -9); d <= to; d = D.add(d, 1)) {
      const day = hebrewDay(d), hit = FEASTS.find(([, start]) => start === day);
      if (hit) out.push({ id: hit[0], from: d, to: D.add(d, hit[2] - 1) });
      // Independence Day moves away from the Sabbath, together with the day before it.
      if (day === 'Iyar 5') { const shift = { 5: -1, 6: -2, 1: 1 }[D.weekday(d)] || 0; out.push({ id: 'independence', from: D.add(d, shift - 1), to: D.add(d, shift) }); }
    }
    return out.filter((x) => x.to >= from && x.from <= to);
  }

  // ----- Exams -----
  // Two exams of different courses on one day, within 24 hours or within 48.
  function conflicts(exams) {
    const list = exams.filter((x) => !x.off && !x.gone && D.valid(x.date)).sort((a, b) => `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`)), out = [];
    const same = (a, b) => (a.code && b.code ? a.code === b.code : MH.grades.nameKey(a.name) === MH.grades.nameKey(b.name));
    list.forEach((a, i) => {
      for (const b of list.slice(i + 1)) {
        const days = D.diff(a.date, b.date);
        if (days > 2) break;
        if (same(a, b)) continue;
        const hours = isTime(a.time) && isTime(b.time) ? (D.at(b.date, minutes(b.time)) - D.at(a.date, minutes(a.time))) / 36e5 : null;
        const level = days === 0 ? 'day' : hours != null ? (hours <= 24 ? 'h24' : hours <= 48 ? 'h48' : '') : days === 1 ? 'h48' : '';
        if (level) out.push({ a, b, level, hours });
      }
    });
    return out;
  }

  // ----- A second import -----
  // Finds for every new row the old one it belongs to, from the strictest key
  // to the loosest, so that nothing is doubled and ids (and with them the
  // calendar entries) stay. A key '' = not usable for this row.
  const N = (s) => MH.grades.nameKey(s), who = (x) => (x.code ? `c:${x.code}` : `n:${N(x.name)}`);
  const KEYS = {
    grades: [(x) => [who(x), N(x.kind), x.year, x.term, x.sitting].join('|'), (x) => [who(x), N(x.kind), x.year, x.term].join('|'), (x) => (x.name ? [N(x.name), N(x.kind), x.year, x.term].join('|') : ''), (x, other) => (!x.year || !other.year ? (x.name ? N(x.name) : who(x)) : '')],
    timetable: [(x) => [who(x), N(x.kind), x.group, x.year, x.term, x.day, x.from].join('|'), (x) => [who(x), N(x.kind), x.group, x.year, x.term, x.day].join('|'), (x) => [who(x), N(x.kind), x.group, x.year, x.term].join('|')],
    exams: [(x) => [who(x), N(x.kind), x.sitting, x.date, x.time].join('|'), (x) => [who(x), N(x.kind), x.sitting, x.date].join('|'), (x, other) => (Math.abs(D.diff(x.date, other.date)) < 150 ? [who(x), N(x.kind), x.sitting].join('|') : ''), (x, other) => (x.name && Math.abs(D.diff(x.date, other.date)) < 150 && !(x.code && other.code) ? [N(x.name), x.sitting].join('|') : '')],
  };
  const FIELDS = { grades: ['name', 'code', 'kind', 'credits', 'status', 'grade', 'year', 'term'], timetable: ['name', 'code', 'kind', 'group', 'lecturer', 'day', 'from', 'to', 'place'], exams: ['name', 'code', 'sitting', 'date', 'time', 'end', 'place', 'off'] };
  // -> { rows: [{ rec, old, state: 'new' | 'changed' | 'same', diff: [{ field, was }] }], left: [old rows that are not in the new list] }
  function match(kind, old, fresh) {
    const free = new Set(old), found = new Map(), index = (keys) => { const m = new Map(); for (const x of old) for (const k of keys(x)) if (k) m.set(k, [...(m.get(k) || []), x]); return m; };
    // A faculty's list of exams has thousands of rows, so no comparing all with all.
    const near = index((x) => [who(x), `n:${N(x.name)}`]);
    for (const key of KEYS[kind]) {
      const same = key.length === 1 && index((x) => [key(x)]);
      for (const rec of fresh) {
        if (found.has(rec)) continue;
        const hit = same ? (same.get(key(rec)) || []).find((x) => free.has(x)) : [...(near.get(who(rec)) || []), ...(near.get(`n:${N(rec.name)}`) || [])].find((x) => { const a = free.has(x) && key(rec, x); return a && a === key(x, rec); });
        if (hit) { found.set(rec, hit); free.delete(hit); }
      }
    }
    const rows = fresh.map((rec) => {
      const was = found.get(rec);
      if (!was) return { rec, old: null, state: 'new', diff: [] };
      const diff = FIELDS[kind].filter((f) => rec[f] !== undefined && (rec[f] !== '' || ['grade', 'time', 'end'].includes(f)) && String(rec[f] ?? '') !== String(was[f] ?? '')).filter((f) => !(f === 'off' && !rec.off && !was.off)).map((field) => ({ field, was: was[field] ?? '' }));
      return { rec, old: was, state: diff.length ? 'changed' : 'same', diff };
    });
    return { rows, left: [...free] };
  }

  MH.timetable = { minutes, isTime, inBreak, daysOf, clashes, lessonEvents, examEvents, against, write, holidays, conflicts, match, clock: (m) => `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}` };
})(self.MH = self.MH || {});
