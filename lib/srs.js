// When a flashcard is due. The algorithm is FSRS-6 with its published default
// weights (github.com/open-spaced-repetition, MIT): every card has a stability
// (days until the chance to remember it drops to 90%) and a difficulty (1-10),
// and each answer moves both. tests/unit/srs.test.mjs compares it with values
// from the reference implementation.
//   card: { state, step, s, d, due, last, log, off?, ok? }
//     state  0 or nothing = new, 1 = learning, 2 = review, 3 = learning again
//     log    [[time, grade], ...], every answer. The rest follows from it, so
//            the answers of two copies of a card can be put together (replay)
//     off    set aside by the user;  ok: a card from the model that was approved
//   grade: 1 again, 2 hard, 3 good, 4 easy
(function (MH) {
  'use strict';
  const W = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542];
  const FACTOR = Math.pow(0.9, -1 / W[20]) - 1; // so that after `s` days the chance is 90%
  const MINUTE = 60000, DAY = 864e5, NIGHT = 4; // a day ends at four in the morning
  const LEARN = [1, 10], AGAIN = [10];           // minutes between the first answers
  const PER_DAY = 15, AHEAD = 20 * MINUTE;       // see plan() and next()

  const fit = (x, min, max) => Math.min(max, Math.max(min, x));
  const r8 = (x) => Math.round(x * 1e8) / 1e8;
  const strong = (s) => r8(fit(s, 0.001, 36500));

  // ----- Days, in the user's time zone -----
  function dayOf(ts) {
    const d = new Date(ts);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY - (d.getHours() < NIGHT ? 1 : 0);
  }
  function dayStart(day) {
    const u = new Date(day * DAY);
    return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), NIGHT).getTime();
  }

  // ----- FSRS -----
  // The chance to remember a card `days` after the last answer.
  const recall = (days, s) => Math.pow(1 + FACTOR * days / s, -W[20]);
  const firstDifficulty = (g) => r8(W[4] - Math.exp((g - 1) * W[5]) + 1);
  function memory({ s, d }, g, days) {
    if (!(s > 0 && d > 0)) return { s: Math.max(W[g - 1], 0.1), d: fit(firstDifficulty(g), 1, 10) };
    const R = r8(recall(days, s));
    let next;
    if (!days) next = s * (g > 1 ? Math.max(1, quick(s, g)) : quick(s, g)); // a second answer on the same day
    else if (g === 1) next = Math.min(strong(W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - R) * W[14])), r8(s / Math.exp(W[17] * W[18])));
    else next = s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - R) * W[10]) - 1) * (g === 2 ? W[15] : 1) * (g === 4 ? W[16] : 1));
    const moved = d + r8(-W[6] * (g - 3) * (10 - d) / 9);
    return { s: strong(next), d: fit(r8(W[7] * firstDifficulty(4) + (1 - W[7]) * moved), 1, 10) };
  }
  const quick = (s, g) => Math.pow(s, -W[19]) * Math.exp(W[17] * (g - 3 + W[18]));
  const daysFor = (s) => fit(Math.round(s), 1, 36500);

  // -> the fields of the card after this answer
  function answer(card, g, now = Date.now()) {
    const old = { state: card.state || 0, step: card.step || 0, s: card.s, d: card.d };
    const today = dayOf(now), days = card.last ? Math.max(0, today - dayOf(card.last)) : 0;
    const next = memory(old, g, days);
    const out = { ...next, step: 0, last: now, log: [...(card.log || []), [now, g]] };
    const inMinutes = (state, step, minutes) => Object.assign(out, { state, step, due: now + minutes * MINUTE });
    const inDays = (n) => Object.assign(out, { state: 2, due: dayStart(today + n) });
    if (old.state === 2) {
      if (g === 1) return inMinutes(3, 0, AGAIN[0]);
      const by = (k) => daysFor((k === g ? next : memory(old, k, days)).s);
      // The four answers never lead to the same day in the wrong order.
      const hard = Math.min(by(2), by(3)), good = Math.max(by(3), hard + 1);
      return inDays(g === 2 ? hard : g === 3 ? good : Math.max(by(4), good + 1));
    }
    const state = old.state || 1, steps = state === 3 ? AGAIN : LEARN, at = steps[old.step];
    if (at && g === 1) return inMinutes(state, 0, steps[0]);
    if (at && g === 2) return inMinutes(state, old.step, Math.round(steps.length > 1 ? (steps[0] + steps[1]) / 2 : steps[0] * 1.5));
    if (at && g === 3 && steps[old.step + 1]) return inMinutes(state, old.step + 1, steps[old.step + 1]);
    return inDays(daysFor(next.s));
  }
  // Where each of the four answers leads: [{ due, minutes } | { due, days }]
  function preview(card, now = Date.now()) {
    return [1, 2, 3, 4].map((g) => { const x = answer(card, g, now); return x.state === 2 ? { due: x.due, days: dayOf(x.due) - dayOf(now) } : { due: x.due, minutes: Math.round((x.due - now) / MINUTE) }; });
  }
  const FIELDS = ['state', 'step', 's', 'd', 'due', 'last', 'log'];
  const progressOf = (card) => Object.fromEntries(FIELDS.filter((k) => card[k] !== undefined).map((k) => [k, card[k]]));
  const withoutProgress = (card) => Object.fromEntries(Object.entries(card).filter(([k]) => !FIELDS.includes(k)));
  const clean = (log) => (Array.isArray(log) ? log : []).filter((x) => Array.isArray(x) && x[0] > 0 && [1, 2, 3, 4].includes(x[1]));
  // The same answers give the same state.
  const replay = (log) => clean(log).sort((a, b) => a[0] - b[0]).reduce((c, [at, g]) => answer(c, g, at), {});
  function joinLogs(a, b) {
    const all = new Map([...clean(a), ...clean(b)].map((x) => [x.join(), x]));
    return [...all.values()].sort((x, y) => x[0] - y[0]);
  }

  // ----- What to learn today -----
  const waiting = (c) => c.origin === 'ai' && !c.ok; // made by the model, nobody has looked at it yet
  const live = (c) => !c.off && !waiting(c);
  const order = (id) => { let x = 0x811c9dc5; for (let i = 0; i < id.length; i++) x = Math.imul(x ^ id.charCodeAt(i), 0x01000193); return x >>> 0; };
  // The cards of one course -> what is due now. New ones come in the order in
  // which they were made, up to `perDay`, less those that began today. Reviews:
  // the longest due first, and within a day mixed, so that cards of one lecture
  // do not come in a row and give each other away.
  function plan(cards, { now = Date.now(), perDay = PER_DAY } = {}) {
    const today = dayOf(now), out = { learning: [], review: [], fresh: [], left: 0, began: 0, answered: 0 };
    for (const c of cards) {
      const log = c.log || [];
      if (log.length && dayOf(log[0][0]) === today) out.began++;
      for (let i = log.length; i-- && dayOf(log[i][0]) === today;) out.answered++;
      if (!live(c)) continue;
      if (!c.state) out.fresh.push(c);
      else if (c.state === 2) { if (c.due <= now) out.review.push(c); } else if (dayOf(c.due) <= today) out.learning.push(c);
    }
    out.fresh.sort((a, b) => (a.at || 0) - (b.at || 0) || (a.n || 0) - (b.n || 0));
    out.left = out.fresh.length;
    out.fresh = out.fresh.slice(0, Math.max(0, perDay - out.began));
    out.left -= out.fresh.length;
    out.learning.sort((a, b) => a.due - b.due);
    out.review.sort(byDay);
    return out;
  }
  const byDay = (a, b) => dayOf(a.due) - dayOf(b.due) || order(a.id) - order(b.id);
  // The plans of several courses as one sitting.
  function sitting(plans) {
    return { learning: plans.flatMap((p) => p.learning), list: mix(plans.flatMap((p) => p.review).sort(byDay), plans.flatMap((p) => p.fresh)) };
  }
  // What comes next: an answer from a few minutes ago whose time has come, then
  // the list, and at the end what is still due within minutes. Takes it out.
  function next(sit, now = Date.now()) {
    sit.learning.sort((a, b) => a.due - b.due);
    if (sit.learning[0]?.due <= now) return sit.learning.shift();
    return sit.list.shift() || (sit.learning[0]?.due <= now + AHEAD ? sit.learning.shift() : null);
  }
  // b spread evenly among a.
  function mix(a, b) {
    const out = [];
    let k = 0;
    a.forEach((x, i) => { out.push(x); while (k < b.length && (k + 1) * a.length <= (i + 1) * (b.length + 1)) out.push(b[k++]); });
    return out.concat(b.slice(k));
  }

  // ----- Looking back and ahead -----
  // Cards due on each of the next days; the first number is today with all that
  // is late.
  function forecast(cards, { now = Date.now(), days = 14 } = {}) {
    const today = dayOf(now), out = new Array(days).fill(0);
    for (const c of cards) if (live(c) && c.state) { const i = Math.max(0, dayOf(c.due) - today); if (i < days) out[i]++; }
    return out;
  }
  // Of the cards that came back after a day or more: how many were remembered.
  function retention(cards, { now = Date.now(), days = 30 } = {}) {
    const from = dayOf(now) - days;
    let seen = 0, right = 0;
    for (const { log = [] } of cards) for (let i = 1; i < log.length; i++) if (dayOf(log[i][0]) > from && dayOf(log[i][0]) > dayOf(log[i - 1][0])) { seen++; if (log[i][1] > 1) right++; }
    return { seen, right };
  }
  // Answers on each of the last days, today last.
  function activity(cards, { now = Date.now(), days = 14 } = {}) {
    const today = dayOf(now), out = new Array(days).fill(0);
    for (const { log = [] } of cards) for (const [at] of log) { const i = days - 1 - (today - dayOf(at)); if (i >= 0 && i < days) out[i]++; }
    return out;
  }

  MH.srs = { PER_DAY, dayOf, dayStart, recall, answer, preview, progressOf, withoutProgress, replay, joinLogs, waiting, live, plan, sitting, next, mix, forecast, retention, activity };
})(self.MH = self.MH || {});
