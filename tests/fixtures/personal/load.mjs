// The exam page is made here, because its dates have to lie ahead of today.
import { readFileSync } from 'node:fs';
export const page = (name) => readFileSync(new URL(`${name}.html`, import.meta.url), 'utf8');
export const day = (n, from = Date.now()) => new Date(from + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
const he = (iso) => iso.split('-').reverse().join('/');
// All sittings of a course in one row, under a two-line heading.
export const exams = (rows) => `<!doctype html><html dir="rtl" lang="he"><head><meta charset="utf-8"><title>לוח בחינות</title></head><body><h2>לוח בחינות</h2><table border="1">
<tr><th rowspan="2">מספר קורס</th><th rowspan="2">שם קורס</th><th colspan="3">מועד א'</th><th colspan="2">מועד ב'</th><th rowspan="2">הערות</th></tr><tr><th>תאריך</th><th>שעה</th><th>חדר</th><th>תאריך</th><th>שעה</th></tr>
${rows.map((r) => `<tr><td>${r.code}</td><td>${r.name}</td><td>${r.a ? he(r.a) : 'טרם נקבע'}</td><td>${r.at || ''}</td><td>${r.room || ''}</td><td>${r.b ? he(r.b) : ''}</td><td>${r.bt || ''}</td><td>${r.note || ''}</td></tr>`).join('\n')}</table></body></html>`;
