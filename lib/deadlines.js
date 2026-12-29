// Deadlines on the Moodle dashboard. The content script (hide buttons) and the
// popup (list, calendar export) both use this, so they agree on what a row is
// and what its id is. They used to compute ids differently, and a row hidden
// on the page could still appear in the popup.
(function (MH) {
  'use strict';
  const EVENT_SEL = '[data-region="event-list-item"], [data-region="dashboard-timeline-event"], [data-region="upcoming-event-list-item"], .event-list-item, .timeline-event-list-item';
  const TIMELINE_SEL = '[data-block="timeline"], .block_timeline, [data-region="timeline-events"], [data-region="event-list-content"]';
  // Best first. Moodle's "event-name-container" also holds the course name, so
  // a single selector list (first in the page wins) glued the two together.
  const TITLES = ['.event-name', 'h6 a, h5 a, h4 a, h3 a', 'h3, h4, h5, h6', '[class*="event-title"]', '[class*="event-name"]:not([class*="container"])'];
  const titleEl = (row) => { for (const s of TITLES) { const el = row.querySelector(s); if (el) return el; } return null; };
  const DATE_RE = /\d{1,2}\/\d{1,2}\/\d{4}/;

  function text(el) {
    if (!el) return '';
    const c = el.cloneNode(true);
    c.querySelectorAll('.mh-row-controls, .sr-only, .visually-hidden, .accesshide, script, style').forEach((n) => n.remove());
    return MH.squash(c.textContent);
  }

  // Skips a row nested inside another matching row.
  const findRows = (root = document) => [...root.querySelectorAll(EVENT_SEL)].filter((r) => !r.parentElement?.closest(EVENT_SEL));

  function rowId(row) {
    const link = row.querySelector('a[href*="/mod/"]');
    if (link) {
      const m = link.href.match(/\/mod\/([a-z0-9_-]+)\/view\.php\?(?:[^#]*&)?id=(\d+)/i);
      return m ? `${m[1]}:${m[2]}` : link.href.split('#')[0];
    }
    return 'text:' + (text(titleEl(row)) || text(row)).slice(0, 80);
  }

  // The biggest wrapper that holds this row and no other event.
  function rowContainer(row) {
    let cur = row;
    while (cur.parentElement && cur.parentElement !== document.body) {
      const parent = cur.parentElement;
      if (parent.matches(TIMELINE_SEL) || findRows(parent).some((r) => r !== row)) break;
      cur = parent;
    }
    return cur;
  }

  // The heading with the day sits before the row, maybe a few events up when
  // several are due the same day.
  function dayLabel(container) {
    for (let el = container, up = 0; el && up < 4; el = el.parentElement, up++) {
      for (let sib = el.previousElementSibling, i = 0; sib && i < 30; sib = sib.previousElementSibling, i++) {
        if (sib.matches(EVENT_SEL) || sib.querySelector(EVENT_SEL)) continue;
        const s = text(sib);
        if (s && s.length < 120 && (DATE_RE.test(s) || sib.querySelector('[data-timestamp]') || MH.parseDate(s))) return sib;
      }
      if (el.matches(TIMELINE_SEL)) break;
    }
    return null;
  }

  function stamp(scope) {
    const el = scope?.matches?.('[data-timestamp]') ? scope : scope?.querySelector?.('[data-timestamp], [data-due], [data-event-time], [data-start-timestamp]');
    const v = el && Number(el.dataset.timestamp || el.dataset.due || el.dataset.eventTime || el.dataset.startTimestamp);
    return v > 0 ? (v < 1e12 ? v * 1000 : v) : 0;
  }

  function rowDue(row, container) {
    const label = dayLabel(container);
    const own = stamp(container);
    if (own) return withTime(own, container);
    const iso = container.querySelector('time[datetime]');
    if (iso) { const d = new Date(iso.getAttribute('datetime')); if (!isNaN(d)) return d.getTime(); }
    const direct = MH.parseDate(text(container));
    if (direct) return direct.getTime();
    if (label) {
      const day = stamp(label) || MH.parseDate(text(label))?.getTime();
      if (day) return withTime(day, container);
    }
    return null;
  }
  // Moodle's day headings are midnight; the hour is written on the row.
  function withTime(ts, container) {
    const d = new Date(ts);
    if (d.getHours() || d.getMinutes()) return ts;
    const m = text(container).match(/(?:^|[^\d:])(\d{1,2}):(\d{2})(?:\s*([AaPp])[Mm])?(?![\d:])/);
    if (!m) { d.setHours(23, 59); return d.getTime(); }
    let h = +m[1];
    if (m[3]) h = (h % 12) + (/p/i.test(m[3]) ? 12 : 0);
    if (h < 24 && +m[2] < 60) d.setHours(h, +m[2]);
    return d.getTime();
  }

  function readDeadlines(root = document) {
    const out = new Map();
    for (const row of findRows(root)) {
      const id = rowId(row);
      if (out.has(id)) continue;
      const link = row.querySelector('a[href*="/mod/"]');
      const container = rowContainer(row);
      out.set(id, {
        id, title: text(titleEl(row)) || text(link) || text(row).slice(0, 120),
        course: text(row.querySelector('[data-region="event-list-content-course"], .course-name, .event-course, [class*="course-name"], [class*="course-title"]')),
        due: rowDue(row, container),
        late: /באיחור|\boverdue\b|\blate\b/i.test(text(row)),
        url: link?.href || '',
      });
    }
    return [...out.values()];
  }

  // kind: late | thisWeek | future | unknown; change: new | updated | ''
  function annotate(list, { hidden = [], prev = null, now = Date.now() } = {}) {
    const hide = new Set(hidden), before = new Map((prev || []).map((d) => [d.id, d]));
    return list.filter((d) => !hide.has(d.id)).map((d) => ({
      ...d,
      kind: !d.due ? 'unknown' : d.late || d.due < now ? 'late' : d.due <= now + 7 * 864e5 ? 'thisWeek' : 'future',
      change: !before.size ? '' : !before.has(d.id) ? 'new' : before.get(d.id).due !== d.due ? 'updated' : '',
    })).sort((a, b) => (a.due || Infinity) - (b.due || Infinity));
  }

  MH.deadlines = { EVENT_SEL, TIMELINE_SEL, titleEl, findRows, rowId, rowContainer, dayLabel, readDeadlines, annotate, text };
})(self.MH = self.MH || {});
