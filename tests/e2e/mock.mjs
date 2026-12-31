// A stand-in for Moodle (Ariel's theme markup) and for Zoom (recordings list,
// player, player API and video servers), on one local HTTPS port. Behaviour that
// has broken the extension before is built in: slow page changes, a list that
// dies on a real page load, videos that need a Referer, dropped connections.
process.env.TZ = 'Asia/Jerusalem'; // same clock as the test browser
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activity, ACTIVITIES } from './mock-activities.mjs';

export function certificate() {
  const dir = mkdtempSync(join(tmpdir(), 'mh-cert-'));
  const key = join(dir, 'k.pem'), crt = join(dir, 'c.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=mh-mock', '-addext', 'subjectAltName=DNS:*.ariel.ac.il,DNS:*.example.ac.il,DNS:*.zoom.us,DNS:zoom.us', '-keyout', key, '-out', crt], { stdio: 'ignore' });
  const cert = readFileSync(crt);
  const spki = crypto.createHash('sha256').update(new crypto.X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  const pair = { key: readFileSync(key), cert, spki };
  rmSync(dir, { recursive: true, force: true });
  return pair;
}

const newState = () => ({ loggedIn: true, zoom: {}, hits: [], replaced: false, slowFile: 0, zoomLoads: 0, videoCuts: 1, listDelay: 250 });
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(3000, 'x')]);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const ZIP = Buffer.from('504b0506000000000000000000000000000000000000', 'hex');
const LOGIN = '<!doctype html><html lang="he"><body id="page-login-index"><form action="https://moodlearn.ariel.ac.il/login/index.php"><input type="password"></form></body></html>';

const moodlePage = (title, main, { cls = '', lang = 'he' } = {}) => `<!doctype html><html lang="${lang}" dir="${lang === 'he' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${title}</title><style>body{font:16px Arial;margin:0}#page{padding:24px}nav{padding:12px 24px;background:#1b3a5c;color:#fff}.sr-only,.accesshide{position:absolute;width:1px;height:1px;overflow:hidden}</style><script>var M = {}; M.yui = {};
M.cfg = {"wwwroot":"https:\\/\\/moodlearn.ariel.ac.il","sesskey":"mockkey","sessiontimeout":"7200","userId":4};var yui1ConfigFn = 1;
</script></head><body id="page" class="${cls}"><nav>Moodle <a href="https://moodlearn.ariel.ac.il/course/view.php?id=1">דף הבית</a> <a href="https://moodlearn.ariel.ac.il/login/logout.php?sesskey=mockkey">יציאה</a></nav><div id="page-content"><header id="page-header"><div class="page-header-headings"><h1>${title}</h1></div></header><section id="region-main"><div role="main">${main}</div></section></div></body></html>`;

const act = (type, id, name) => `<li class="activity ${type} modtype_${type}" id="module-${id}"><div class="activity-item"><div class="activityname"><a href="https://moodlearn.ariel.ac.il/mod/${type}/view.php?id=${id}" class="aalink stretched-link"><span class="instancename">${name} <span class="accesshide"> ${type}</span></span></a></div></div></li>`;
const section = (n, name, items) => `<li id="section-${n}" class="section course-section main" data-region="course-section"><div class="course-section-header"><h3 class="sectionname" data-region="section-title"><a href="#s${n}">${name}</a></h3><button class="btn">Expand</button></div><ul class="section">${items.join('')}</ul></li>`;

// Named by Moodle but closed for this student: no link, only the reason.
const locked = (id, name) => `<li class="activity resource modtype_resource hasinfo" id="module-${id}" data-for="cmitem" data-id="${id}"><div class="activity-item" data-activityname="${name}"><div class="activityname"><span class="instancename">${name}</span></div><div class="availabilityinfo isrestricted" data-region="availabilityinfo">לא זמין אלא אם: אחרי 1 בינואר 2030</div></div></li>`;

const COURSE = (state) => moodlePage('מבוא למדעי הקוגניציה', `<ul class="topics">${[
  section(0, 'כללי', [act('forum', 11, 'לוח הודעות'), act('resource', 12, 'סילבוס הקורס'), act('url', 13, 'סרטון פתיחה')]),
  section(1, 'שבוע 1: מהי קוגניציה?', [act('resource', 21, 'הרצאה 1 - מבוא'), act('resource', 22, 'מאמר: Marr 1982'), act('url', 23, 'קישור לסילבוס'), act('page', 24, 'רשימת קריאה')]),
  section(2, 'שבוע 2: תפיסה ותשומת לב', [act('folder', 31, 'מצגות השבוע'), act('folder', 32, 'קבצי עזר'), act('assign', 33, 'מטלה 1: ניתוח ניסוי'), act('quiz', 34, 'בוחן קצר')]),
  section(3, 'שבוע 3: זיכרון', [act('book', 41, 'חוברת הקורס'), act('resource', 42, 'קובץ שבור'), act('url', 43, 'הקלטת שיעור'), act('resource', 44, 'הרצאה 3 - זיכרון עבודה'), locked(45, 'פתרון מטלה 1')]),
  ...(state.replaced ? [section(4, 'שבוע 4: שפה', [act('resource', 51, 'הרצאה 4 - שפה')])] : []),
].join('')}</ul>`, { cls: 'course-101' });

const SMALL_COURSE = moodlePage('קורס קטן', `<ul class="topics">${section(0, 'כללי', [act('resource', 82, 'קובץ')])}${section(1, 'יחידה 1', [act('url', 81, 'הקלטה שדורשת כניסה')])}</ul>`, { cls: 'course-106' });
// Things lecturers do that once lost files without a word.
const label = (id, body) => `<li class="activity label modtype_label" id="module-${id}"><div class="contentwithoutlink">${body}</div></li>`;
const ODD_COURSE = moodlePage('קורס מוזר', `<ul class="topics"><li id="section-0" class="section course-section main"><h3 class="sectionname">כללי</h3><p>ברוכים הבאים</p></li>${section(1, 'שבוע 1', [
  act('url', 91, 'אתר הקורס'), label(90, 'המצגת: <a href="https://moodlearn.ariel.ac.il/pluginfile.php/90/mod_label/intro/0/slides-week1.pdf">מצגת פתיחה</a>'), act('url', 92, 'אתר עם כניסה'),
  act('page', 93, 'מאמרים'), act('assign', 94, 'תרגיל קצר'), act('page', 95, 'דף עם איורים'), act('url', 96, 'לבוחן'), act('url', 97, 'אתר המעבדה'), act('folder', 98, 'מצגות')])}</ul>`, { cls: 'course-107' });
const ACTIVITY_COURSE = moodlePage('קורס פעילויות', `<ul class="topics">${section(1, 'פעילויות', ACTIVITIES.map((a) => act(...a)))}</ul>`, { cls: 'course-108' });
const EMPTY_COURSE = moodlePage('סמינר מחקר', '<ul class="topics"><li id="section-0" class="section course-section main"><h3 class="sectionname">כללי</h3></li></ul>', { cls: 'course-105' });
// One section per page: the front page holds only links to the sections.
const SPLIT = moodlePage('סטטיסטיקה ב', `<ul class="topics">${[1, 2, 3].map((n) => `<li id="section-${n}" class="section course-section main"><h3 class="sectionname"><a href="https://moodlearn.ariel.ac.il/course/section.php?id=90${n}">יחידה ${n}</a></h3></li>`).join('')}</ul>`, { cls: 'course-104' });

const soon = (days, h = 23, m = 59) => { const d = new Date(Date.now() + days * 864e5); d.setHours(h, m, 0, 0); return d; };
const DASH = () => {
  const day = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime() / 1000; };
  const ev = (mod, id, title, course, d, extra = '') => `<div class="list-group-item timeline-event-list-item flex-column pt-2 pb-0 border-0 px-2" data-region="event-list-item"><div class="d-flex"><small class="text-right">${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}</small><div class="event-name-container"><h6 class="event-name mb-0 pb-1 text-truncate"><a href="https://moodlearn.ariel.ac.il/mod/${mod}/view.php?id=${id}" title="${title}" aria-label="${title}">${title}</a></h6><small class="mb-0 course-name">${course}</small>${extra}</div></div></div>`;
  const group = (d, evs) => `<div class="border-bottom pb-2"><div class="mt-3" data-region="event-list-content-date" data-timestamp="${day(d)}"><h5 class="h6 d-inline font-weight-bold px-2">${d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h5></div><div class="list-group list-group-flush">${evs.join('')}</div></div>`;
  const a = soon(-1), b = soon(2, 12, 0), c = soon(12, 23, 59);
  return moodlePage('לוח בקרה', `<script>var M = { cfg: {"wwwroot":"https:\\/\\/moodlearn.ariel.ac.il","sesskey":"mockkey"} };</script><section class="block_timeline block" data-block="timeline"><h5>ציר זמן</h5><div data-region="event-list-content">${group(a, [ev('assign', 71, 'תרגיל 3 להגשה', 'סטטיסטיקה ב', a, '<span class="badge badge-danger">באיחור</span>')])}${group(b, [ev('assign', 33, 'מטלה 1: ניתוח ניסוי', 'מבוא למדעי הקוגניציה', b), ev('quiz', 34, 'בוחן קצר נסגר', 'מבוא למדעי הקוגניציה', b)])}<div id="later"></div></div><div data-region="view-more"><button class="btn" onclick="setTimeout(()=>{document.getElementById('later').innerHTML=document.getElementById('t').innerHTML;this.remove()},400)">הצגת פעילויות נוספות</button></div><template id="t">${group(c, [ev('assign', 73, 'עבודת סיכום', 'סמינר מחקר', c)])}</template></section>`, { cls: 'pagelayout-mydashboard' });
};
const COURSES = moodlePage('הקורסים שלי', `<div data-region="courses-view" id="cv">טוען…</div><script>setTimeout(()=>{document.getElementById('cv').innerHTML=[[101,'מבוא למדעי הקוגניציה'],[104,'סטטיסטיקה ב'],[105,'סמינר מחקר']].map(([i,n])=>'<div class="card course-card" data-region="course-content" data-course-id="'+i+'"><a href="https://moodlearn.ariel.ac.il/course/view.php?id='+i+'" tabindex="-1"><div class="card-img"></div><span class="sr-only">'+n+'</span></a><div class="card-body"><a href="https://moodlearn.ariel.ac.il/course/view.php?id='+i+'" class="aalink coursename"><span class="sr-only">שם הקורס</span><span class="multiline"><span aria-hidden="true">'+n+'</span></span></a></div></div>').join('')},500)</script>`);

function moodle(state, req, res, u) {
  const html = (s, code = 200) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' }); res.end(s); };
  const file = (buf, name, type = 'application/pdf') => { res.writeHead(200, { 'content-type': type, 'content-length': buf.length, 'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(name)}` }); res.end(req.method === 'HEAD' ? undefined : buf); };
  const go = (to) => { res.writeHead(303, { location: to }); res.end(); };
  const id = +u.searchParams.get('id'), p = u.pathname;
  const F = 'https://moodlearn.ariel.ac.il/pluginfile.php';
  if (!state.loggedIn && !p.startsWith('/login')) return go('https://moodlearn.ariel.ac.il/login/index.php');
  if (p.startsWith('/login')) return html(LOGIN);
  if (p === '/course/view.php') return html(id === 101 ? COURSE(state) : id === 104 ? SPLIT : id === 105 ? EMPTY_COURSE : id === 106 ? SMALL_COURSE : id === 107 ? ODD_COURSE : id === 108 ? ACTIVITY_COURSE : moodlePage('?', '', {}), 200);
  if (p === '/course/section.php') { const n = id - 900; if (state.brokenSection === n) return html('error', 500); return html(moodlePage(`יחידה ${n}`, `<ul>${section(n, `יחידה ${n}`, [act('resource', 60 + n, `שיעור ${n}`)])}</ul>`, { cls: 'course-104' })); }
  if (p === '/my/courses.php') return html(COURSES);
  // Pages and answers of Moodle's web service that a test decides on.
  if (state.pages?.[p + u.search]) return html(moodlePage(...state.pages[p + u.search]));
  if (p === '/lib/ajax/service.php') {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      const json = (x) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
      if (u.searchParams.get('sesskey') !== 'mockkey') return json([{ error: true, exception: { errorcode: 'invalidsesskey', message: 'Your session has most likely timed out' } }]);
      json(JSON.parse(body).map(({ methodname, args }) => { const data = state.ajax?.(methodname, args); return data ? { error: false, data } : { error: true, exception: { errorcode: 'servicenotavailable', message: methodname } }; }));
    });
    return;
  }
  if (p === '/my/') return html(DASH());
  if (p === '/mod/resource/view.php') {
    if (id === 42) return html('error', 500);
    if (id === 22) return html(moodlePage('מאמר', `<div class="resourcecontent"><object id="resourceobject" data="${F}/22/mod_resource/content/1/marr1982.pdf" type="application/pdf"></object></div>`));
    return go(`${F}/${id}/mod_resource/content/1/${id === 21 ? '1.pdf' : id === 12 ? encodeURIComponent('סילבוס תשפ"ז.pdf') : id === 44 ? 'big.pdf' : `lecture${id}.pdf`}`);
  }
  // A test's own files: state.files[activity id] = { name, data, type }
  const own = state.files?.[id || p.match(/^\/pluginfile\.php\/(\d+)/)?.[1]];
  if (own && /^\/(?:pluginfile|mod\/folder\/download)/.test(p)) return file(own.data, own.name, own.type);
  if (p.startsWith('/pluginfile.php/')) {
    const name = decodeURIComponent(p.split('/').pop());
    if (/\.png$/.test(name)) return file(/\/95\//.test(p) ? Buffer.concat([PNG, Buffer.from(name)]) : PNG, name, 'image/png');
    if (name === 'old-course.pdf') return go('https://moodlearn.ariel.ac.il/enrol/index.php?id=7');
    if (name === 'missing.pdf') return html('gone', 404);
    if (name === 'big.pdf' && state.slowFile) {
      res.writeHead(200, { 'content-type': 'application/pdf', 'content-length': PDF.length });
      if (req.method === 'HEAD') return res.end();
      res.write(PDF.subarray(0, 100)); const t = setTimeout(() => res.end(PDF.subarray(100)), state.slowFile); req.on('close', () => clearTimeout(t)); return;
    }
    return file(state.replaced && p.includes('/21/') ? Buffer.concat([PDF, PDF]) : PDF, name);
  }
  if (p === '/mod/folder/download_folder.php') return id === 31 ? file(ZIP, 'מצגות השבוע-20260301.zip', 'application/zip') : html(moodlePage('שגיאה', 'אין הרשאה'));
  const made = activity(state, p, u);
  if (made?.status) return html(moodlePage('שגיאה', 'שגיאה'), made.status);
  if (made !== undefined) return html(moodlePage('פעילות', made));
  if (p === '/enrol/index.php') return html(moodlePage('אפשרויות רישום', 'ישראל ישראלי, אי אפשר להירשם לקורס'));
  if (p === '/mod/quiz/view.php') return html(moodlePage('בוחן', '<p>לפני הבוחן: <a href="https://www.youtube.com/watch?v=zzz">סרטון</a></p>'));
  if (p === '/mod/folder/view.php' && id === 98) return html(moodlePage('מצגות', `<div class="foldertree">${['week1.pdf', ...(state.grown ? ['week2.pdf'] : [])].map((n) => `<a href="${F}/98/mod_folder/content/0/${n}?forcedownload=1">${n}</a>`).join('')}</div>`));
  if (p === '/mod/folder/view.php') return html(moodlePage('קבצי עזר', `<div class="foldertree"><ul><li><a href="${F}/32/mod_folder/content/0/a.pdf?forcedownload=1">a.pdf</a></li><li><a href="${F}/32/mod_folder/content/0/sub/a.pdf?forcedownload=1">a.pdf</a></li><li><a href="${F}/32/mod_folder/content/0/missing.pdf?forcedownload=1">missing.pdf</a></li></ul></div>`));
  if (p === '/mod/assign/view.php' && id === 94) return html(moodlePage('תרגיל קצר', '<div class="activity-description" id="intro">שאלות 1-4 בעמוד 27.</div>'));
  if (p === '/mod/assign/view.php') return html(moodlePage('מטלה 1', `<div data-region="activity-dates" class="activity-dates"><div><strong>נפתח:</strong> יום ראשון, 1 מרץ 2026, 00:00</div><div><strong>תאריך הגשה:</strong> יום ראשון, 15 מרץ 2026, 12:00</div></div><div class="activity-description" id="intro">יש לנתח את הניסוי של סטרופ בעזרת שלוש הרמות של Marr ולהגיש עד שני עמודים.<ul><li><a href="${F}/33/mod_assign/introattachment/0/instructions.pdf?forcedownload=1">instructions.pdf</a></li></ul></div><div class="submissionstatustable"><a href="${F}/33/assignsubmission_file/submission_files/9/my-answer.pdf?forcedownload=1">my-answer.pdf</a><a href="${F}/33/assignfeedback_file/feedback_files/9/feedback.pdf?forcedownload=1">feedback.pdf</a></div>`));
  if (p === '/mod/url/view.php') {
    if (id === 13) return u.searchParams.get('forceview') ? html(moodlePage('סרטון', `<div class="urlworkaround">לחצו על <a href="https://www.youtube.com/watch?v=abc">https://www.youtube.com/watch?v=abc</a></div>`)) : go('https://www.youtube.com/watch?v=abc');
    // The server goes on to Zoom, and Zoom to its sign-in page.
    if (id === 81 && !u.searchParams.get('forceview')) return go('https://ariel-ac-il.zoom.us/signin');
    if (id === 91) return html(moodlePage('קישור', '<div class="urlworkaround"><a href="https://course.example/">אתר</a></div>'));
    if (id === 92) return u.searchParams.get('forceview') ? html(moodlePage('קישור', '<div class="urlworkaround"><a href="https://old.ariel.ac.il/area">אתר</a></div>')) : go('https://old.ariel.ac.il/area');
    if (id === 96) return go('https://moodlearn.ariel.ac.il/mod/quiz/view.php?id=34');
    if (id === 97) return html(moodlePage('קישור', '<div class="urlworkaround"><a href="https://lab.ariel.ac.il/home">המעבדה</a></div>'));
    if (id === 43 || id === 81) return html(moodlePage('הקלטה', '<div class="urlworkaround">לחצו על <a href="https://ariel-ac-il.zoom.us/rec/share/lesson">הקישור</a></div>'));
    return html(moodlePage('קישור', '<div class="urlworkaround"><a href="https://syllabus.ariel.ac.il/view?c=1">סילבוס</a></div>'));
  }
  if (p === '/mod/page/view.php' && id === 93) return html(moodlePage('מאמרים', `<div class="box generalbox"><a href="https://old.ariel.ac.il/pluginfile.php/5/mod_page/content/1/old-site.pdf">מאמר א</a> <a href="${F}/7/mod_page/content/1/old-course.pdf">מאמר ב</a></div>`));
  if (p === '/mod/page/view.php' && id === 95) return html(moodlePage('דף עם איורים', `<div class="box generalbox"><form><img src="${F}/95/mod_page/content/1/a.png"></form>${['b', 'c'].map((n) => `<img alt="${n}" src="${F}/95/mod_page/content/1/${n}.png">`).join('')}</div>`));
  if (p === '/mod/page/view.php') return html(moodlePage('רשימת קריאה', `<div class="box generalbox"><h3>לקרוא לפני השיעור</h3><p onclick="alert(1)">פרק 2 בספר.</p><img src="${F}/24/mod_page/content/1/fig.png"><script>alert(1)</script></div>`));
  if (p === '/mod/book/tool/print/index.php') return html(moodlePage('חוברת', '<table class="book_info"><tr><td>הודפס על ידי:</td><td>ישראל ישראלי</td></tr></table><div class="book"><div class="book_chapter"><h2>פרק א</h2><p>תוכן א</p></div><div class="book_chapter"><h2>פרק ב</h2><p>תוכן ב</p></div></div>'));
  if (p.startsWith('/grade/report/user')) return html(moodlePage('ציונים', '<table class="user-grade"><tr><th>פריט ציון</th><th>ציון</th></tr><tr><th>מטלה 1</th><td>95</td></tr><tr><th>=HYPERLINK("x")</th><td>-</td></tr></table>'));
  if (p === '/mod/lti/view.php') return html(moodlePage('הקלטות זום', '<ul><li><a href="https://moodlearn.ariel.ac.il/course/view.php?id=101#section-3">הקלטות</a></li></ul>' + `<iframe src="https://applications.zoom.us/lti/rich?launch=${id === 901 ? 2 : 1}" style="width:100%;height:700px;border:0"></iframe>`, { cls: 'course-101' }));
  html(moodlePage('404', ''), 404);
}

// ----- Zoom -----
export const LESSONS = Array.from({ length: 23 }, (_, i) => {
  const d = new Date(2026, 2, 1 + Math.floor(i / 2) * 7, i % 2 ? 14 : 10, 5);
  // Rows 4 and 5 are two takes of one meeting: same id, topic and time.
  return { n: i + 1, topic: 'מבוא למדעי הקוגניציה', id: '843 9429 3109', date: `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()}, ${d.getFullYear()} ${String((d.getHours() + 11) % 12 + 1).padStart(2, '0')}:05 ${d.getHours() >= 12 ? 'PM' : 'AM'}`, dur: `01:2${i % 10}:00` };
});
LESSONS[4].date = LESSONS[3].date;

const LTI = ({ listDelay: delay, ownPlayer, parts, deadPage }) => `<!doctype html><html><head><title>Zoom</title><style>body{font:14px Arial;margin:20px}td,th{padding:6px 12px;border-bottom:1px solid #ddd}li{display:inline-block;margin:0 5px;cursor:pointer}</style></head><body><div id="app"></div><script>
const L=${JSON.stringify(LESSONS)};const app=document.getElementById('app');let page=1,tab='up',open=null;const D=${delay},OWN=${!!ownPlayer},PARTS=${parts || 0},DEAD=${deadPage || 0};
const el=(t,p={},...k)=>{const e=document.createElement(t);for(const [a,b] of Object.entries(p))a.startsWith('on')?e.addEventListener(a.slice(2),b):e.setAttribute(a,b);e.append(...k);return e};
function draw(){app.replaceChildren();
 if(open){const o=open;app.append(el('nav',{class:'ant-breadcrumb'},el('span',{},el('span',{class:'ant-breadcrumb-link',onclick:()=>{open=null;later(draw)}},'Cloud Recordings')),el('span',{},' / '+o.topic)));
  setTimeout(()=>{if(open!==o)return;app.append(el('h2',{},o.topic),el('button',{'aria-label':'Playback speed'},'1x'),...(OWN?[el('button',{title:'Play'},'player')]:[]));for(const k of o.n===PARTS?[0,100]:[0])app.append(el('div',{class:'lti-recording-item-play-media',role:'button',title:'Play',onclick:async()=>{const r=await(await fetch('/api/v1/lti/rich/recording/play?n='+(k+o.n))).json();window.open(r.result.playUrl,'_blank')}},'▶'))},D);return}
 app.append(el('div',{class:'ant-tabs'},...[['up','Upcoming Meetings'],['cloud','Cloud Recordings']].map(([k,n])=>el('div',{role:'tab',class:'ant-tabs-tab',onclick:()=>{tab=k;later(draw)}},n))));
 if(tab==='up'){app.append(el('p',{},'No data'));return}
 const rows=L.slice((page-1)*10,page*10);
 app.append(el('table',{},el('thead',{},el('tr',{},...['Topic','Meeting ID','Start Time','Duration'].map(x=>el('th',{},x)))),el('tbody',{class:'ant-table-tbody'},...rows.map(o=>el('tr',{class:'ant-table-row'},el('td',{},el('a',{onclick:()=>{open=o;later(draw)}},o.topic)),el('td',{},o.id),el('td',{},o.date),el('td',{},o.dur))))));
 const pages=Math.ceil(L.length/10);const go=n=>()=>{if(n<1||n>pages||n===DEAD)return;page=n;later(draw)};
 app.append(el('ul',{class:'ant-pagination'},el('li',{class:'ant-pagination-prev'+(page===1?' ant-pagination-disabled':''),'aria-disabled':page===1},el('button',page===1?{disabled:''}:{onclick:go(page-1)},'‹')),...Array.from({length:pages},(_,i)=>el('li',{class:'ant-pagination-item ant-pagination-item-'+(i+1)+(page===i+1?' ant-pagination-item-active':''),onclick:go(i+1)},el('a',{},String(i+1)))),el('li',{class:'ant-pagination-next'+(page===pages?' ant-pagination-disabled':''),'aria-disabled':page===pages},el('button',page===pages?{disabled:''}:{onclick:go(page+1)},'›'))))}
let q=0;const later=f=>{const n=++q;setTimeout(()=>{if(n===q)f()},D)};later(draw);
</script></body></html>`;

export const vttFor = (n) => `WEBVTT\n\n1\n00:00:01.000 --> 00:00:05.000\nד"ר לוי: שלום לכולם, זה שיעור ${n}.\n\n2\n00:00:06.000 --> 00:00:11.000\nד"ר לוי: היום נדבר על זיכרון עבודה.\n\n3\n00:12:30.000 --> 00:12:36.000\nד"ר לוי: שימו לב, זה מאוד חשוב.\n\n4\n00:12:37.000 --> 00:12:43.000\nד"ר לוי: המודל של באדלי יופיע במבחן.\n\n5\n00:40:00.000 --> 00:40:05.000\nד"ר לוי: את התאריכים לא צריך לזכור.\n`;
export const VIDEO = (n) => Buffer.concat([Buffer.from(`video-${n}|`), Buffer.alloc(900000, n)]);
const nOf = (u) => { const m = decodeURIComponent(u.pathname + u.search).match(/(?:lesson|file|meet)[-=]?(\d+)/); return m ? +m[1] : 1; };

function zoom(state, req, res, u) {
  const send = (s, type = 'text/html; charset=utf-8', code = 200, h = {}) => { res.writeHead(code, { 'content-type': type, ...h }); res.end(s); };
  const json = (o) => send(JSON.stringify(o), 'application/json');
  const host = u.hostname, p = u.pathname, n = nOf(u), mode = state.zoom[n] || state.zoom.all || '';
  if (host === 'applications.zoom.us') {
    if (p === '/lti/rich') { state.zoomLoads++; return u.searchParams.get('launch') ? send(u.searchParams.get('launch') === '2' ? LTI(state).replaceAll('מבוא למדעי הקוגניציה', 'סטטיסטיקה ב').replaceAll('843 9429 3109', '911 2233 4455') : LTI(state)) : send('Unauthorized', 'text/plain', 401); }
    if (p.includes('/recording/play') && state.playDelay?.[u.searchParams.get('n')]) { const wait = state.playDelay[u.searchParams.get('n')]; return setTimeout(() => json({ status: true, result: { playUrl: `https://ariel-ac-il.zoom.us/rec/share/lesson-${u.searchParams.get('n')}?startTime=1` } }), wait); }
    if (p.includes('/recording/play')) return json({ status: true, result: { playUrl: `https://ariel-ac-il.zoom.us/rec/share/lesson-${u.searchParams.get('n')}?startTime=1` } });
  }
  if (host === 'ssrweb.zoom.us') {
    const buf = state.recording || VIDEO(n); // recording: a real one, for the transcriber
    if (req.headers.referer !== 'https://ariel-ac-il.zoom.us/') return send('<html>denied', 'text/html', 403);
    const from = +(req.headers.range?.match(/bytes=(\d+)-/)?.[1] || 0);
    res.writeHead(206, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${buf.length - 1}/${buf.length}`, 'content-length': buf.length - from });
    if (state.videoCuts > 0 && !from) { state.videoCuts--; res.write(buf.subarray(0, 400000), () => setTimeout(() => req.socket.destroy(), 200)); return; }
    if (mode === 'slow') { res.write(buf.subarray(from, from + 200000)); return; }
    return res.end(buf.subarray(from));
  }
  if (p.startsWith('/rec/share/') || p.startsWith('/rec/play/')) {
    if (mode === 'passcode') return send('<form id="password_form"><input type="password" id="passcode" name="recording_passcode"></form>');
    if (mode === 'gone') return send('<p>This recording does not exist.</p>');
    if (mode === 'signin') { res.writeHead(302, { location: 'https://ariel-ac-il.zoom.us/signin' }); return res.end(); }
    const share = p.startsWith('/rec/share/');
    // "moved": Zoom renamed everything the direct way relies on.
    if (mode === 'stalled' && req.headers['sec-fetch-dest'] === 'document') { // the page never finishes loading
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.write(`<html><body><video></video><script>fetch('/nws/v9/media?file=lesson-${n}').then(r=>r.json()).then(()=>{})</script>${' '.repeat(4000)}`);
    }
    if (mode === 'moved' || mode === 'button' || mode === 'stalled') return send(`<html><body><video></video><button aria-label="Accessibility">Accessibility</button><button class="zm-btn" aria-label="Audio Transcript">CC</button><script>window.__boot__={x:1};
      ${mode === 'moved' ? `fetch('/nws/v9/media?file=lesson-${n}').then(r=>r.json()).then(()=>{})` : ''}
      document.querySelector('.zm-btn').onclick=()=>{const x=new XMLHttpRequest();x.open('GET','/rec/v9/subs?lesson=${n}');x.send()}</script></body></html>`);
    return send(`<html><head><script>window.__data__ = { ${share ? `meetingId: "meet-${n}"` : `fileId: 'file-${n}'`}, topic: "x" }</script></head><body><video></video>${mode === 'renamed' ? `<script>fetch('/nws/v9/media?file=lesson-${n}').then(r=>r.json()).then(()=>{})</script>` : ''}</body></html>`);
  }
  if (p.startsWith('/nws/recording/1.0/play/share-info/')) return json({ status: true, result: { redirectUrl: `/rec/play/lesson-${n}?canPlayFromShare=true` } });
  const media = { viewMp4Url: `https://ssrweb.zoom.us/replay/lesson-${n}_640x360.mp4?sig=1`, shareMp4Url: `https://ssrweb.zoom.us/replay/lesson-${n}_1280x720.mp4?sig=1`, viewResolvtions: [640, 360], shareResolvtions: [1280, 720], fileStartTime: +new Date(LESSONS[((mode === 'wrong-day' ? n + 1 : mode === 'odd-day' ? n + 12 : n) % 100 - 1) % LESSONS.length]?.date) || 0 };
  if (p.startsWith('/nws/recording/1.0/play/info/') && mode === 'renamed') return json({ status: true, result: { ...media, speechTextAddress: 'x' } });
  if (p.startsWith('/nws/recording/1.0/play/info/')) return json({ status: true, result: { ...media, transcriptUrl: mode === 'none' ? '' : `/rec/play/vtt?type=transcript&file=lesson-${n}`.replace('/rec/play', '/nws/recording'), ccUrl: '' } });
  if (p === '/nws/v9/media') return json({ data: { list: [{ deep: { ...media, audioTranscriptPath: `/nws/recording/vtt?type=transcript&file=lesson-${n}` } }] } });
  if (p === '/nws/recording/vtt' || p === '/rec/v9/subs') return send(vttFor(n), 'text/vtt');
  if (p === '/signin') return send('<input type="password">');
  send('not found', 'text/plain', 404);
}

// `moodle`: address of a real Moodle (tests/real), which then answers in place
// of the imitation. Zoom stays imitated.
function passOn(moodle, req, res) {
  const to = new URL(moodle);
  const up = http.request({ host: to.hostname, port: to.port, path: req.url, method: req.method, headers: { ...req.headers, 'x-forwarded-proto': 'https' } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on('error', () => { res.writeHead(502); res.end('moodle is down'); });
  res.on('close', () => up.destroy());
  req.pipe(up);
}

// A second university: the same pages and the same course numbers at another
// address, in a subfolder. state.other is its state (what is not set there is
// as in the first one).
const OTHER = 'https://moodle.example.ac.il/moodle';
function elsewhere(res) {
  const to = (s) => s.replaceAll('https://moodlearn.ariel.ac.il', OTHER).replaceAll('https:\\/\\/moodlearn.ariel.ac.il', OTHER.replaceAll('/', '\\/')).replaceAll('מבוא למדעי הקוגניציה', 'מבוא לפיזיקה');
  return Object.assign(Object.create(res), {
    writeHead: (code, headers) => { const h = { ...headers }; if (h.location) h.location = to(h.location); return res.writeHead(code, h); },
    end: (body) => res.end(typeof body === 'string' ? to(body) : body),
  });
}

export function startMock({ moodle: real = '' } = {}) {
  const { key, cert, spki } = certificate();
  const state = newState();
  state.other = Object.create(state);
  const server = https.createServer({ key, cert }, (req, res) => {
    const u = new URL(req.url, `https://${req.headers.host}`);
    state.trap?.(u);
    state.hits.push(`${req.method} ${u.hostname}${u.pathname}${u.search}`);
    if (real && u.hostname === 'moodlearn.ariel.ac.il') return passOn(real, req, res);
    if (u.hostname === 'moodle.example.ac.il') {
      if (state.other.sso) { res.writeHead(303, { location: 'https://login.example.org/saml' }); return res.end(); }
      if (!u.pathname.startsWith('/moodle/') || state.other.notMoodle) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('<h1>Not found</h1>'); }
      return moodle(state.other, req, elsewhere(res), new URL(u.href.replace('/moodle/', '/')));
    }
    if (u.hostname === 'syllabus.ariel.ac.il') {
      const pdf = u.pathname === '/file/download.pdf';
      res.writeHead(200, { 'content-type': pdf ? 'application/pdf' : 'text/html; charset=utf-8' });
      return res.end(pdf ? PDF : '<a href="/file/download.pdf">הורדה</a>');
    }
    if (u.hostname === 'old.ariel.ac.il' && !u.pathname.startsWith('/login')) { res.writeHead(303, { location: 'https://old.ariel.ac.il/login/index.php' }); return res.end(); }
    if (u.hostname === 'lab.ariel.ac.il') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end('<a href="/docs/accessibility-statement.pdf">הצהרת נגישות</a><p>המעבדה</p>'); }
    return u.hostname.endsWith('zoom.us') ? zoom(state, req, res, u) : moodle(state, req, res, u);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ state, port: server.address().port, spki, close: () => { server.closeAllConnections(); server.close(); } })));
}
