import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH, ALL } from './_load.mjs';
const MH = loadMH(...ALL);

test('sanitizeFilename keeps the extension and Windows-safe names', () => {
  assert.equal(MH.sanitizeFilename('a/b:c?.pdf'), 'a_b_c_.pdf');
  const long = MH.sanitizeFilename('מ'.repeat(300) + '.pdf');
  assert.ok(long.length <= 120 && long.endsWith('.pdf'));
  assert.equal(MH.sanitizeFilename('CON.txt'), '_CON.txt');
  assert.equal(MH.sanitizeFilename('\u200fהרצאה 1\u200e. '), 'הרצאה 1');
  assert.equal(MH.sanitizeFilename('../../etc/passwd').includes('/'), false);
});
test('a cell of a table is never a formula, and a number stays a number', () => {
  for (const s of ['=1+1', '+cmd', '@SUM(A1)', '\t=1', '\r=1+1', "-2+3+cmd|' /C calc'!A0", '- a', '-5-3']) assert.match(MH.csvCell(s), /^"?'/, s);
  for (const s of ['-5', '-3.50', '+7', '-1,200', '-12.5 %', '-', '', 'מטלה - 1']) assert.equal(MH.csvCell(s).replace(/^"(.*)"$/, '$1'), s);
  assert.equal(MH.csvCell('a "b", c'), '"a ""b"", c"');
});
test('uniquePath is case-insensitive and keeps dots in folder names', () => {
  const used = new Set();
  assert.equal(MH.uniquePath(used, 'v1.2/A.pdf'), 'v1.2/A.pdf');
  assert.equal(MH.uniquePath(used, 'v1.2/a.pdf'), 'v1.2/a (2).pdf');
  assert.equal(MH.uniquePath(used, 'v1.2/readme'), 'v1.2/readme');
  assert.equal(MH.uniquePath(used, 'v1.2/readme'), 'v1.2/readme (2)');
});
test('Content-Disposition names', () => {
  const raw = Buffer.from('סילבוס.pdf', 'utf8').toString('latin1');
  assert.equal(MH.filenameFromDisposition(`attachment; filename="${raw}"`), 'סילבוס.pdf');
  assert.equal(MH.filenameFromDisposition("attachment; filename*=UTF-8''%D7%90.pdf; filename=\"x.pdf\""), 'א.pdf');
  assert.equal(MH.filenameFromDisposition('attachment; filename=plain.pdf'), 'plain.pdf');
  assert.equal(MH.filenameFromDisposition(null), '');
});
test('smart names replace generic file names only', () => {
  assert.equal(MH.smartFilename('1.pdf', 'הרצאה 3 - גבולות'), 'הרצאה 3 - גבולות.pdf');
  assert.equal(MH.smartFilename('Document (2).docx', 'סילבוס'), 'סילבוס.docx');
  assert.equal(MH.smartFilename('scan0004.pdf', 'תרגיל 5'), 'תרגיל 5.pdf');
  assert.equal(MH.smartFilename('Calculus_Notes.pdf', 'הרצאה 3'), 'Calculus_Notes.pdf');
  assert.equal(MH.smartFilename('Lecture 1.pdf', 'שיעור'), 'Lecture 1.pdf');
  assert.equal(MH.smartFilename('1.pdf', '1'), '1.pdf');
});
test('isFileResponse', () => {
  assert.equal(MH.isFileResponse('text/html', '', 'https://x/a.pdf'), false);
  assert.equal(MH.isFileResponse('text/plain; charset=utf-8', 'attachment; filename="notes.txt"', ''), true);
  assert.equal(MH.isFileResponse('application/pdf', '', ''), true);
});
test('withSubfolder strips traversal and drive letters', () => {
  assert.equal(MH.withSubfolder('../..//Moodle\\2026/', 'a.zip'), 'Moodle/2026/a.zip');
  assert.equal(MH.withSubfolder('', 'a.zip'), 'a.zip');
});
test('formatSize', () => {
  assert.equal(MH.formatSize(0), '0 B');
  assert.equal(MH.formatSize(1536), '1.5 KB');
  assert.equal(MH.formatSize(3 * 1024 ** 3), '3.0 GB');
});

test('parseDate: exact hours survive, including 00 and :00', () => {
  const at = (s) => { const d = MH.parseDate(s); return d && [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()].join(' '); };
  assert.equal(at('יום ראשון, 1 ביוני 2026, 14:00'), '2026 6 1 14 0');
  assert.equal(at('1 ביוני 2026, 00:00'), '2026 6 1 0 0');
  assert.equal(at('5 במרץ 2026'), '2026 3 5 23 59');
  assert.equal(at('01/06/2026 23:55'), '2026 6 1 23 55');
  assert.equal(at('2026-06-01T09:00'), '2026 6 1 9 0');
  assert.equal(at('1 June 2026, 2:05 PM'), '2026 6 1 14 5');
  assert.equal(at('May 19, 2025 8:42 AM'), '2025 5 19 8 42');
  assert.equal(at('May 19, 2025 12:10 AM'), '2025 5 19 0 10');
  assert.equal(at('אין תאריך'), null);
  assert.equal(at('45/13/2026'), null);
});
test('ICS: valid alarm trigger, folded lines, floating time', () => {
  const ics = MH.buildICS([{ uid: 'a b', summary: 'מטלה מאוד ארוכה '.repeat(10), start: new Date(2026, 5, 1, 14, 0), url: 'https://x/?a=1;b,c' }], 'קורס');
  assert.match(ics, /DTSTART:20260601T140000\r\n/);
  assert.match(ics, /TRIGGER:-P1D\r\n/);
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
  assert.ok(ics.replace(/\r\n /g, '').includes('URL:https://x/?a=1;b,c'));
});

test('looksLikeLogin', () => {
  assert.equal(MH.looksLikeLogin('https://m/login/index.php', ''), true);
  assert.equal(MH.looksLikeLogin('https://m/course/view.php?id=1', '<body id="page-course-view-topics">'), false);
  assert.equal(MH.looksLikeLogin('https://m/x', '<body id="page-login-index" class="a">'), true);
});
