// Date parsing (Hebrew + English Moodle formats) and iCalendar output.
(function (MH) {
  'use strict';
  const { pad2, stripBidi } = MH;

  const HE_MONTHS = { 'ינואר': 0, 'פברואר': 1, 'מרץ': 2, 'מרס': 2, 'אפריל': 3, 'מאי': 4, 'יוני': 5, 'יולי': 6, 'אוגוסט': 7, 'ספטמבר': 8, 'אוקטובר': 9, 'נובמבר': 10, 'דצמבר': 11 };
  const EN_MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const TIME = '(?:[,\\s]+(?:ב-?|בשעה\\s+|at\\s+)?(\\d{1,2}):(\\d{2})(?::\\d{2})?\\s*(am|pm)?)?';

  // A date without a time means "by the end of that day".
  // `+m || 59` used to turn a 12:00 deadline into 12:59 and 00:00 into 23:59.
  function build(y, mo, d, hh, mm, ampm) {
    let h = 23, mi = 59;
    if (hh != null) {
      h = +hh; mi = +mm;
      if (ampm) { h %= 12; if (/pm/i.test(ampm)) h += 12; }
    }
    if (mo < 0 || mo > 11 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
    const out = new Date(+y, mo, +d, h, mi);
    return out.getMonth() === mo && !isNaN(out) ? out : null;
  }

  function parseDate(text) {
    if (!text) return null;
    text = stripBidi(text).replace(/\s+/g, ' ').trim();
    let m = text.match(new RegExp(`(\\d{1,2})\\s+(?:ב-?)?([א-ת]+)\\s+(\\d{4})${TIME}`, 'i'));
    if (m) {
      const name = m[2] in HE_MONTHS ? m[2] : m[2].replace(/^ב/, '');
      if (name in HE_MONTHS) return build(m[3], HE_MONTHS[name], m[1], m[4], m[5], m[6]);
    }
    m = text.match(new RegExp(`(\\d{4})-(\\d{1,2})-(\\d{1,2})(?:T(\\d{1,2}):(\\d{2}))`));
    if (m) return build(m[1], +m[2] - 1, m[3], m[4], m[5]);
    m = text.match(new RegExp(`(\\d{4})-(\\d{1,2})-(\\d{1,2})${TIME}`, 'i'));
    if (m) return build(m[1], +m[2] - 1, m[3], m[4], m[5], m[6]);
    m = text.match(new RegExp(`(\\d{1,2})[/.](\\d{1,2})[/.](\\d{4})${TIME}`, 'i'));
    if (m) return build(m[3], +m[2] - 1, m[1], m[4], m[5], m[6]);
    m = text.match(new RegExp(`(\\d{1,2})\\s+([A-Za-z]{3,})\\s+(\\d{4})${TIME}`, 'i'));
    if (m && m[2].slice(0, 3).toLowerCase() in EN_MONTHS) return build(m[3], EN_MONTHS[m[2].slice(0, 3).toLowerCase()], m[1], m[4], m[5], m[6]);
    m = text.match(new RegExp(`([A-Za-z]{3,})\\s+(\\d{1,2}),?\\s+(\\d{4})${TIME}`, 'i'));
    if (m && m[1].slice(0, 3).toLowerCase() in EN_MONTHS) return build(m[3], EN_MONTHS[m[1].slice(0, 3).toLowerCase()], m[2], m[4], m[5], m[6]);
    return null;
  }

  // "topic_2026-05-19_08-42" for a recording. Falls back to the raw text.
  function dateStamp(raw) {
    if (!raw) return '';
    const d = parseDate(raw) || new Date(raw);
    if (isNaN(d)) return String(raw).replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
    const hasTime = /\d{1,2}:\d{2}/.test(raw);
    return MH.isoDate(d) + (hasTime ? `_${pad2(d.getHours())}-${pad2(d.getMinutes())}` : '');
  }

  // ----- iCalendar -----
  const icsEsc = (s) => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/[,;]/g, '\\$&').replace(/\r\n?|\n/g, '\\n').replace(/[\x00-\x08\x0b-\x1f\x7f\u2028\u2029]/g, ' ');
  // Floating time (no Z / TZID): shows the same wall-clock hour as in Moodle.
  const icsLocal = (d) => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}T${pad2(d.getHours())}${pad2(d.getMinutes())}00`;
  const icsUtc = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

  // RFC 5545: lines are at most 75 octets. Hebrew titles are 2 bytes a letter,
  // and unfolded long lines are rejected by strict calendar apps.
  function foldLine(line) {
    const enc = new TextEncoder();
    if (enc.encode(line).length <= 75) return line;
    const parts = [];
    let cur = '', size = 0, limit = 75;
    for (const ch of line) {
      const n = enc.encode(ch).length;
      if (size + n > limit) { parts.push(cur); cur = ''; size = 0; limit = 74; }
      cur += ch; size += n;
    }
    parts.push(cur);
    return parts.join('\r\n ');
  }

  function buildICS(events, calendarName, now = new Date()) {
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Moodle Hoarder//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      `X-WR-CALNAME:${icsEsc(calendarName || 'Moodle')}`];
    for (const e of events) {
      const start = e.start instanceof Date ? e.start : new Date(e.start);
      if (isNaN(start)) continue;
      L.push('BEGIN:VEVENT', `UID:${String(e.uid).replace(/\s+/g, '-')}`, `DTSTAMP:${icsUtc(now)}`,
        `SUMMARY:${icsEsc(e.summary)}`, `DTSTART:${icsLocal(start)}`, `DTEND:${icsLocal(new Date(start.getTime() + 30 * 60000))}`);
      if (e.url) L.push(`URL:${e.url}`);
      if (e.description) L.push(`DESCRIPTION:${icsEsc(e.description)}`);
      L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(e.summary)}`, 'TRIGGER:-P1D', 'END:VALARM', 'END:VEVENT');
    }
    L.push('END:VCALENDAR');
    return L.map(foldLine).join('\r\n') + '\r\n';
  }

  Object.assign(MH, { parseDate, dateStamp, buildICS, ics: { escape: icsEsc, fold: foldLine, utc: icsUtc } });
})(self.MH = self.MH || {});
