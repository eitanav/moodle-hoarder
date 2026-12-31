// Days as "YYYY-MM-DD" in Israel, and the study planner that works on them.
// A day is never a number of milliseconds here: twice a year a day has 23 or
// 25 hours, and a computer abroad has another midnight than Moodle.
(function (MH) {
  'use strict';
  const { pad2 } = MH;
  const ZONE = 'Asia/Jerusalem';
  const wall = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

  // What a clock in Israel shows at this moment -> { day, minutes since midnight }
  function clockAt(ts) {
    const p = Object.fromEntries(wall.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, minutes: p.hour * 60 + +p.minute };
  }
  const utc = (day) => { const [y, m, d] = day.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const ofUtc = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; };
  const valid = (day) => /^\d{4}-\d{2}-\d{2}$/.test(day || '') && ofUtc(utc(day)) === day;
  const add = (day, n) => ofUtc(utc(day) + n * 864e5);
  const diff = (a, b) => Math.round((utc(b) - utc(a)) / 864e5); // days from a to b
  const weekday = (day) => new Date(utc(day)).getUTCDay(); // 0 = Sunday
  // The moment when a clock in Israel shows this. An hour that does not exist
  // (the night summer time starts) becomes the next one that does.
  function at(day, minutes = 0) {
    const want = utc(day) + minutes * 6e4, shown = (ts) => { const c = clockAt(ts); return utc(c.day) + c.minutes * 6e4; };
    let ts = want - 2 * 36e5;
    ts += want - shown(ts);
    return shown(ts) < want ? ts + 36e5 : ts;
  }
  // The last day on which there is still time to work on something due then:
  // Moodle writes "end of Sunday" as Monday 00:00, and a morning deadline
  // leaves no working day.
  function lastDay(due) {
    const c = clockAt(due);
    return c.minutes >= 18 * 60 ? c.day : add(c.day, -1);
  }
  MH.days = { ZONE, clockAt, of: (ts) => clockAt(ts).day, add, diff, weekday, at, valid, lastDay };

  // ----- The planner -----
  // Rules, not a model: the same input always gives the same plan.
  //   today     'YYYY-MM-DD'
  //   courses   [{ key, name, exams: ['YYYY-MM-DD'] }]
  //   units     [{ id, course, title, kind: 'learn' | 'practice' | 'task', minutes, until? }], in the order of study;
  //             until = the last day to work on it (a task), the others have to be ready for the course's next exam
  //   week      minutes for each weekday, Sunday first      off  days without study
  //   extra     { day: minutes } instead of the usual       spent  minutes already worked today
  //   seen      { unit id: { day, reviews } }: learned on that day, reviewed so many times
  // -> { days: [{ day, free, kind, sessions, exams, due }], level, depth, crunch, left, missing, problems }
  //    depth: below 1 everything that is due until the day `crunch` gets only that part of its time
  const LEVELS = [
    // What gives way first when time is short: free days, then the second and
    // the first review, and only then the depth: everything seen once in half
    // the time is worth more than half of it never seen.
    { name: 'calm', buffer: 6, reviews: [2, 7, 21], early: 1 },
    { name: 'steady', buffer: 12, reviews: [2, 7], early: 1 },
    { name: 'full', buffer: 0, reviews: [2, 7], early: 0 },
    { name: 'tight', buffer: 0, reviews: [2], early: 0 },
    { name: 'tight', buffer: 0, reviews: [], early: 0 },
    ...[0.85, 0.7, 0.6, 0.5].map((depth) => ({ name: 'short', buffer: 0, reviews: [], early: 0, depth })),
  ];
  const BLOCK = 60, LONGEST = 90, LEAST = 25, HORIZON = 400;
  const round5 = (n) => Math.max(5, Math.round(n / 5) * 5);
  const reviewTime = (minutes, round) => Math.min(30, Math.max(10, round5(minutes * (round ? 0.12 : 0.18))));

  function make(input) {
    const { today, courses = [], units = [], week = [], off = [], extra = {}, spent = 0, seen = {} } = input;
    const problems = [], exam = new Map(); // course -> its next exam
    for (const c of courses) {
      const all = (c.exams || []).filter(valid).sort(), next = all.find((d) => d >= today);
      if (next) exam.set(c.key, next);
      if (!next && all.length) problems.push({ code: 'past', course: c.key, day: all.at(-1) });
      if (!all.length && units.some((u) => u.course === c.key && u.kind !== 'task')) problems.push({ code: 'no-exam', course: c.key });
      if (next === today) problems.push({ code: 'today', course: c.key });
    }
    const work = [], left = [];
    for (const u of units) {
      if (!(u.minutes > 0)) continue;
      const minutes = round5(u.minutes);
      if (u.kind === 'task') {
        if (!valid(u.until) || u.until < today) { problems.push({ code: 'late', unit: u.id }); left.push({ unit: u, minutes }); } else work.push({ ...u, minutes, until: u.until });
      } else if (exam.get(u.course) > today) work.push({ ...u, minutes, until: add(exam.get(u.course), -1) });
    }
    const pending = Object.keys(seen).length > 0 && [...exam.values()].some((d) => d > today);
    const last = [...work.map((u) => u.until), ...exam.values()].filter((d) => diff(today, d) <= HORIZON).sort().at(-1);
    if (!last) return { days: [], level: '', left, missing: 0, problems };

    const examsOn = (day) => courses.filter((c) => (c.exams || []).includes(day)).map((c) => c.key);
    const base = [];
    for (let day = today; day <= last; day = add(day, 1)) {
      const taken = off.includes(day), usual = Number(extra[day] ?? week[weekday(day)]) || 0;
      const exams = examsOn(day);
      let free = taken ? 0 : Math.max(0, Math.min(16 * 60, Math.round(usual)));
      // On the day of an exam one studies only for another that is near.
      if (exams.length) free = [...exam.values()].some((d) => d > day && diff(day, d) <= 3) ? Math.floor(free / 2) : 0;
      if (day === today) free = Math.max(0, free - spent);
      base.push({ day, free, off: taken || (!exams.length && usual <= 0), exams });
    }
    if (!base.some((d) => d.free >= 10)) problems.push({ code: work.length ? 'no-time' : 'nothing' });
    else if (!work.length && !pending) problems.push({ code: 'nothing' });

    let plan = null, crunch = '';
    for (const level of LEVELS) {
      // Up to the last date that cannot be met in full. An exam tomorrow takes
      // nothing from the time for another one in two weeks.
      if (level.depth && !crunch) crunch = plan.left.map((x) => x.unit.until).sort().at(-1);
      plan = simulate({ level, base, work, exam, seen, today, crunch });
      if (!plan.missing) break;
    }
    if (crunch && last > crunch) for (const after of LEVELS.slice(2, 4)) {
      const more = simulate({ level: LEVELS.find((x) => (x.depth || 1) === plan.depth && !x.reviews.length), base, work, exam, seen, today, crunch, after });
      if (more.missing <= plan.missing) { plan = more; break; }
    }
    // Still too much: the plan holds what fits, and says what does not.
    return { ...plan, left: [...left, ...plan.left], problems };
  }

  function simulate({ level, base, work, exam, seen, today, crunch = '', after = LEVELS[4] }) {
    const levelAt = (until) => (crunch && until > crunch ? after : level), readyBy = (course) => add(exam.get(course), -1);
    const at = new Map(base.map((d, i) => [d.day, i])), days = base.map((d) => ({ ...d, room: d.free, sessions: [], kind: d.exams.length ? 'exam' : d.off ? 'off' : 'study' }));
    const usable = (d) => d.room >= 10;
    // The last day before an exam is for going over everything once more.
    for (const [course, day] of exam) {
      const mine = work.filter((u) => u.course === course && u.kind !== 'task'), before = days.filter((d) => d.day < day && usable(d)).at(-1);
      const size = mine.reduce((n, u) => n + u.minutes, 0) + Object.keys(seen).filter((id) => seen[id].course === course).length * 40;
      if (!before || !size || diff(before.day, day) > 4) continue;
      const ahead = days.filter((d) => d.day < before.day && usable(d)).length;
      const minutes = Math.min(before.room, ahead ? Math.min(180, Math.max(45, round5(size * 0.12)), levelAt(add(day, -1)).depth ? 60 : 999) : round5(before.room * 0.3));
      if (minutes < 10) continue;
      before.sessions.push({ type: 'final', course, minutes }); before.room -= minutes;
    }
    // Free days: every so many days of study, and one just before the last review.
    if (level.buffer) {
      let n = 0;
      const ends = new Set([...exam.values()].map((day) => days.filter((d) => d.day < day && d.sessions.some((s) => s.type === 'final')).at(-1)?.day).filter(Boolean));
      for (const d of days) {
        if (!usable(d) || d.sessions.length || d.day === today) continue;
        const next = days.slice(at.get(d.day) + 1).find((k) => k.free >= 10);
        n++;
        // Not next to a day off, so that nobody loses the thread for two days.
        const alone = days[at.get(d.day) - 1]?.free > 0 && days[at.get(d.day) + 1]?.free > 0;
        if (n > 1 && ((n >= level.buffer - 2 && alone) || n >= level.buffer + 3 || (next && ends.has(next.day) && n > 2 && level.buffer < 9))) { d.kind = 'buffer'; d.kept = d.room; d.room = 0; n = 0; }
      }
    }
    const rest = work.map((u, order) => ({ ...u, order, todo: u.kind === 'task' || !levelAt(u.until).depth ? u.minutes : Math.min(u.minutes, Math.max(15, round5(u.minutes * levelAt(u.until).depth))), until: level.early && u.kind === 'task' ? earlier(u.until, days, today) : u.until }));
    const whole = new Map(rest.map((u) => [u.id, u.todo]));
    const reviews = []; // { unit, course, from, until, round, minutes }
    const later = (unit, course, minutes, day, round, title) => {
      if (!exam.get(course) || !(exam.get(course) > day) || round >= levelAt(readyBy(course)).reviews.length) return;
      const from = add(day, levelAt(readyBy(course)).reviews[round]);
      if (from < exam.get(course)) reviews.push({ unit, course, title, from: from < today ? today : from, until: add(exam.get(course), -1), round, minutes: reviewTime(minutes, round), size: minutes, day });
    };
    for (const [id, s] of Object.entries(seen)) if (exam.get(s.course) > today) later(id, s.course, s.minutes || 60, s.day, s.reviews || 0, s.title);

    let yesterday = new Set();
    days.forEach((d, i) => {
      if (!usable(d)) return;
      // ----- Reviews that are due, in one sitting for each course -----
      const due = reviews.filter((r) => !r.done && r.from <= d.day && d.day <= r.until).sort((a, b) => a.from.localeCompare(b.from));
      let allowed = Math.min(60, Math.floor(d.room * 0.5));
      for (const course of [...new Set(due.map((r) => r.course))]) {
        const list = [];
        let sum = 0;
        for (const r of due.filter((x) => x.course === course)) if (sum + r.minutes <= allowed) { sum += r.minutes; list.push(r); }
        if (!list.length) continue;
        allowed -= sum; d.room -= sum;
        d.sessions.push({ type: 'review', course, minutes: sum, units: list.map((r) => r.unit), titles: list.map((r) => r.title) });
        for (const r of list) { r.done = true; later(r.unit, r.course, r.size, d.day, r.round + 1, r.title); }
      }
      // ----- New work -----
      // For every date ahead: what has to be ready by then against the time
      // until then. Both what must be done today and an even pace come from it.
      const open = rest.filter((u) => u.todo > 0 && u.until >= d.day);
      if (!open.length) return;
      const future = (until) => days.slice(i + 1).filter((k) => k.day <= until).reduce((n, k) => n + k.room, 0);
      // Reviews that are still to come take their part of the future too.
      const promised = (until) => rest.filter((u) => u.kind === 'learn' && u.todo > 0 && u.until <= until).reduce((n, u) => n + levelAt(u.until).reviews.reduce((m, gap, r) => m + (add(d.day, gap) < u.until ? reviewTime(u.minutes, r) : 0), 0), 0) + reviews.filter((r) => !r.done && r.until <= until).reduce((n, r) => n + r.minutes, 0);
      let must = 0, pace = 0;
      for (const until of [...new Set(open.map((u) => u.until))]) {
        const need = open.filter((u) => u.until <= until).reduce((n, u) => n + u.todo, 0), ahead = Math.max(0, future(until) - promised(until));
        must = Math.max(must, need - ahead);
        pace = Math.max(pace, need / (ahead + d.room) * d.room);
      }
      let goal = Math.min(d.room, Math.max(must, pace, Math.min(BLOCK, d.room)));
      const used = new Map(), many = d.room >= 240 ? 3 : 2;
      let urgent = must;
      while (d.room >= 10 && (goal >= Math.min(LEAST, d.free) || (urgent > 0 && d.room >= 15))) {
        const choice = rest.filter((u) => u.todo > 0 && u.until >= d.day && !(used.size >= many && !used.has(u.course) && urgent <= 0));
        if (!choice.length) break;
        // The first unfinished thing of each course, and every task.
        const heads = choice.filter((u) => u.kind === 'task' || !choice.some((k) => k.course === u.course && k.kind !== 'task' && k.order < u.order));
        // How much of the time until its date a course, or a task, still needs.
        const press = (u) => (u.kind === 'task' ? u.todo : open.filter((k) => k.course === u.course && k.kind !== 'task').reduce((n, k) => n + k.todo, 0)) / (future(u.until) + d.room || 1);
        const tired = (u) => (used.get(u.course) || 0) >= LONGEST ? 0.5 : 0, again = (u) => (yesterday.has(u.course) && !used.has(u.course) ? 0.12 : 0);
        heads.sort(urgent > 0 ? (a, b) => a.until.localeCompare(b.until) || a.order - b.order : (a, b) => (press(b) - tired(b) - again(b)) - (press(a) - tired(a) - again(a)) || a.until.localeCompare(b.until) || a.order - b.order);
        const u = heads[0];
        // Not worth opening another lecture for the last minutes of a day.
        if (used.size && urgent <= 0 && u.todo === whole.get(u.id) && goal < 45 && u.todo > goal + 10) break;
        const size = chunk(u.todo, Math.min(d.room, Math.max(goal, Math.min(LEAST, d.room))), d.room);
        if (size < 5) break;
        const same = d.sessions.find((s) => s.unit === u.id);
        if (same) same.minutes += size; else d.sessions.push({ type: u.kind, course: u.course, unit: u.id, title: u.title, minutes: size });
        u.todo -= size; d.room -= size; goal -= size; urgent -= size;
        used.set(u.course, (used.get(u.course) || 0) + size);
        if (!u.todo && u.kind === 'learn') later(u.id, u.course, u.minutes, d.day, 0, u.title);
      }
      yesterday = new Set(used.keys());
    });

    // "Part 2 of 3", counted over the whole plan.
    const parts = new Map();
    for (const d of days) for (const s of d.sessions) if (s.unit) parts.set(s.unit, [...(parts.get(s.unit) || []), s]);
    for (const list of parts.values()) if (list.length > 1) list.forEach((s, k) => { s.part = k + 1; s.of = list.length; });
    const left = rest.filter((u) => u.todo > 0).map((u) => ({ unit: work[u.order], minutes: u.todo }));
    // A day kept free means something only while there is work after it.
    const end = days.findLastIndex((d) => d.sessions.some((s) => s.unit));
    days.forEach((d, i) => { if (d.kind === 'buffer' && i > end) d.kind = 'study'; });
    const order = { review: 0, task: 1, learn: 1, practice: 2, final: 3 };
    return {
      level: level.name, depth: level.depth || 1, crunch: level.depth ? crunch : '', left, missing: left.reduce((n, x) => n + x.minutes, 0),
      days: days.map(({ room, kept, off, ...d }) => ({ ...d, kind: d.kind === 'study' && !d.sessions.length ? 'free' : d.kind, sessions: d.sessions.sort((a, b) => order[a.type] - order[b.type]).map((s, k) => ({ id: `${d.day}|${s.type}|${s.unit || s.course}`, ...s })), due: rest.filter((u) => u.kind === 'task' && work[u.order].until === d.day).map((u) => u.id) })),
    };
  }
  // Done a day before the last moment, when there is such a day.
  function earlier(until, days, today) {
    const list = days.filter((d) => d.day < until && d.room >= LEAST && d.day >= today);
    return list.length > 2 ? list.at(-1).day : until;
  }
  // A sitting is 25 to 90 minutes and does not leave a crumb for another day.
  function chunk(todo, wanted, room) {
    let n = Math.min(todo, LONGEST, Math.max(wanted, Math.min(LEAST, room)));
    if (todo - n > 0 && todo - n < 40 && todo <= room && todo <= LONGEST + 20) n = todo;
    if (todo - n > 0 && todo - n < LEAST) n = Math.min(room, Math.max(Math.min(LEAST, todo), todo - LEAST));
    n = n === todo ? n : Math.min(room, round5(n));
    // Five minutes left over for tomorrow help nobody.
    return todo - n > 0 && todo - n < 15 ? Math.max(0, todo - 15) : n;
  }

  // How long something takes to study. known = going over what was learned
  // once, against learning it now for the first time.
  // The form asks this about every lecture again at each click, so of a subtitle
  // file only the last time is read.
  function endOf(text) {
    const at = text.lastIndexOf('-->'), m = at < 0 ? null : text.slice(at, at + 40).match(/^-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})/);
    return m ? (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3] : MH.parseTranscript(text).at(-1)?.end || 0;
  }
  function minutesOf({ rec, doc }, known) {
    if (rec) {
      const end = endOf(rec.text), words = end ? 0 : rec.text.split(/\s+/).length;
      const long = end ? end / 60 : words / 130;
      return Math.min(480, Math.max(10, round5(long * (known ? 0.5 : 1.15))));
    }
    const chars = (doc.pages || []).reduce((n, p) => n + p.text.length, 0), pages = (doc.pages || []).length;
    // Slides hold few words and still take their minute or two.
    return Math.min(480, Math.max(10, round5(Math.max(chars / 900, pages * (doc.type === 'pptx' ? 1.5 : 1)) * (known ? 0.6 : 1.3))));
  }

  // ----- A plan that is under way -----
  // days: what was planned, ticks: { session id: true }. What was done stays;
  // what was missed goes back into the pile.
  function progress(days, ticks = {}) {
    const spent = new Map(), learned = {}, reviews = new Map();
    for (const d of days) for (const s of d.sessions) {
      if (!ticks[s.id]) continue;
      if (s.unit) spent.set(s.unit, (spent.get(s.unit) || 0) + s.minutes);
      if (s.type === 'learn') learned[s.unit] = d.day;
      if (s.type === 'review') for (const u of s.units) { reviews.set(u, (reviews.get(u) || 0) + 1); learned[u] = d.day; }
    }
    return { spent, learned, reviews };
  }
  const missed = (days, ticks, today) => days.filter((d) => d.day < today).flatMap((d) => d.sessions).filter((s) => !(ticks || {})[s.id]);

  // The same input again from today on, less what was done.
  // left: what did not fit into the old plan, [{ id, minutes }] or as make() gives it
  function again(input, old, ticks = {}, today, left = []) {
    // Work that was done ahead of its day counts as done today.
    const kept = old.map((d) => ({ ...d, sessions: d.sessions.filter((s) => ticks[s.id]) })).filter((d) => d.sessions.length);
    const past = kept.filter((d) => d.day < today), now = kept.filter((d) => d.day >= today).flatMap((d) => d.sessions);
    const { spent, learned, reviews } = progress([...past, { day: today, sessions: now }], ticks), seen = {};
    // A lecture that was gone over in half the time, because there was no more, is done.
    const planned = new Map();
    for (const d of old) for (const s of d.sessions) if (s.unit && s.type !== 'task') planned.set(s.unit, (planned.get(s.unit) || 0) + s.minutes);
    for (const x of left) { const id = x.id || x.unit.id; planned.set(id, (planned.get(id) || 0) + x.minutes); }
    const units = input.units.map((u) => {
      const done = spent.get(u.id) || 0, rest = done && u.kind !== 'task' && done >= planned.get(u.id) ? 0 : u.minutes - done;
      if (u.kind === 'learn' && done && rest < 10) seen[u.id] = { course: u.course, title: u.title, minutes: u.minutes, day: learned[u.id], reviews: reviews.get(u.id) || 0 };
      return { ...u, minutes: rest < 10 && done ? 0 : rest };
    });
    const worked = now.reduce((n, s) => n + s.minutes, 0), plan = make({ ...input, units, today, seen, spent: worked });
    // Something done ahead keeps the name of its day. What is planned for that
    // day now is another sitting, and must not look done.
    const taken = new Set(kept.flatMap((d) => d.sessions.map((s) => s.id))), fresh = (s) => { let { id } = s; for (let k = 2; taken.has(id); k++) id = `${s.id}|${k}`; taken.add(id); return { ...s, id }; };
    for (const d of plan.days) d.sessions = d.sessions.map(fresh);
    if (now.length) {
      if (!plan.days.length || plan.days[0].day !== today) plan.days.unshift({ day: today, free: 0, kind: 'study', exams: [], due: [], sessions: [] });
      const first = plan.days[0];
      first.free += worked; // the hours of the whole day, not of what is left of it
      first.sessions = [...now, ...first.sessions];
      if (first.kind !== 'exam') first.kind = 'study';
    }
    return { ...plan, days: [...past, ...plan.days] };
  }

  MH.planner = { make, again, missed, progress, minutesOf };
})(self.MH = self.MH || {});
