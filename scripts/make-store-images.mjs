// Store screenshots (1280x800) and promo tiles, taken from the store package
// itself running against the mock sites, so they show only what it can do:
//   node scripts/make-store-images.mjs [he|en]
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync } from 'node:fs';
import { launch, sleep } from '../tests/e2e/harness.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const lang = process.argv[2] === 'en' ? 'en' : 'he', he = lang === 'he';
const out = `${root}store/images/${lang}/`;
mkdirSync(out, { recursive: true });
const TEXT = {
  course: ['כל הקורס בקובץ אחד', 'בוחרים מה להוריד, וההורדה ממשיכה גם אחרי שסוגרים את החלון.', 'The whole course in one file', 'Pick what you want. The download goes on after you close the window.'],
  zoom: ['התמלולים מ־Zoom', 'כל הקלטות הקורס ברשימה אחת. לוחצים, והתמלולים יורדים ברקע.', 'Transcripts from Zoom', 'Every recording of the course in one list. Click, and the transcripts download in the background.'],
  exam: ['מה נאמר על המבחן, ומתי', '', 'What was said about the exam, and when', ''],
  task: ['מה המטלה מבקשת, ואיפה זה בחומר', '', 'What an assignment asks for, and where to find it', ''],
  dates: ['מועדי ההגשה ביומן שלך', 'קובץ אחד עם כל המועדים. הוא נפתח ב־Google Calendar, ב־Outlook וב־Apple Calendar.', 'Deadlines in your own calendar', 'One file with every date. It opens in Google Calendar, Outlook and Apple Calendar.'],
  tile: ['מהמודל אל המבחן', '', 'From Moodle to the exam', ''],
};
const say = (k) => (he ? TEXT[k].slice(0, 2) : TEXT[k].slice(2));

// ----- Capture the real screens at double density -----
const LECTURES = [
  ['שיעור 3: זיכרון עבודה', 'Mar 15, 2026 10:05 AM', [[754, 'שימו לב, זה מאוד חשוב.'], [760, 'ההבדל בין זיכרון לטווח קצר לזיכרון עבודה הוא העיבוד, לא רק האחסון.'], [1932, 'המודל של באדלי יופיע במבחן.'], [1939, 'תדעו להסביר כל אחד מארבעת הרכיבים ולתת דוגמה.'], [3110, 'את התאריכים של הניסויים לא צריך לזכור.']]],
  ['שיעור 2: תשומת לב', 'Mar 8, 2026 10:05 AM', [[1210, 'טעות נפוצה: אפקט סטרופ הוא לא עניין של ראייה.'], [1218, 'הוא נובע מכך שקריאה היא תהליך אוטומטי.'], [2895, 'תגישו את מטלה 1 עד יום חמישי הבא.'], [2902, 'שני עמודים, לא יותר.']]],
  ['שיעור 1: מהי קוגניציה?', 'Mar 1, 2026 10:05 AM', [[2480, 'שלוש הרמות של מאר: חייבים לזכור אותן בעל פה.'], [2489, 'בשנה שעברה הייתה על זה שאלה במבחן.']]],
];
const vtt = (cues) => 'WEBVTT\n\n' + cues.map(([s, x]) => { const c = (n) => new Date(n * 1000).toISOString().slice(11, 23); return `${c(s)} --> ${c(s + 6)}\n${x}\n`; }).join('\n');

execFileSync('node', ['scripts/build-store.mjs'], { cwd: root });
const b = await launch({ scale: 2, dir: `${root}dist/store/` });
const img = {};
const png = async (k, target, opts) => { img[k] = `data:image/png;base64,${(await target.screenshot(opts)).toString('base64')}`; };
await b.evalSw((l) => chrome.storage.local.set({ settings: { uiLanguage: l, zipLayout: 'sections', campusAuto: false } }), lang);
const PRIMARY = '#actions .btn.primary:not([disabled])';

let p = await b.popup(await b.open('https://moodlearn.ariel.ac.il/course/view.php?id=101'));
await p.locator(PRIMARY).waitFor(); await sleep(900);
await png('course', p);
await p.close();

await b.evalSw((l) => chrome.storage.local.set({ settings: { uiLanguage: l, theme: 'dark', campusAuto: false } }), lang);
p = await b.popup(await b.open('https://applications.zoom.us/lti/rich?launch=1'));
await p.locator('#zoomCount').waitFor({ timeout: 40000 });
await p.getByRole('button', { name: he ? 'תמלולים' : 'Transcripts', exact: true }).click();
await b.evalSw(async () => { for (;;) { const j = (await chrome.storage.local.get('mhJob_transcripts')).mhJob_transcripts; if (j?.done >= 6) return; await new Promise((r) => setTimeout(r, 100)); } });
await p.mouse.move(5, 5);
await png('zoom', p);
await p.locator('.job').getByRole('button', { name: he ? 'ביטול' : 'Cancel', exact: true }).click(); await b.job('transcripts', ['cancelled', 'done']);
await p.close();

await b.evalSw((l) => chrome.storage.local.set({ settings: { uiLanguage: l, theme: 'light', campusAuto: false }, deadlinesSnapshot: null }), lang);
p = await b.popup(await b.open('https://moodlearn.ariel.ac.il/my/'));
await p.locator(PRIMARY).waitFor(); await sleep(300);
await png('dates', p);
await p.close();

p = await b.context.newPage();
await p.setViewportSize({ width: 1120, height: 640 });
await p.goto(`chrome-extension://${b.id}/study.html`);
await p.evaluate(async (rows) => { await MH.idb.clear('transcripts'); for (const r of rows) await MH.idb.put('transcripts', r); }, LECTURES.map(([topic, date, cues], i) => ({ id: `s${i}`, topic: 'מבוא למדעי הקוגניציה', date: `${date}`, url: 'https://ariel-ac-il.zoom.us/rec/share/x', startEpoch: 1.77e12, text: vtt(cues), source: 'zoom', at: 100 - i, name: topic })));
await p.reload(); await p.locator('.hit').first().waitFor(); await sleep(200);
await p.locator('.hit .btn').nth(1).click(); await p.mouse.move(5, 5);
await png('exam', p);

// An assignment pasted as text, with the places in the lectures above.
await p.evaluate(async (text) => { await MH.idb.put('notes', { id: 'task|own:shot', ref: 'task|own:shot', kind: 'task', course: (await MH.library.courses())[0].key, courseName: 'מבוא למדעי הקוגניציה', title: 'מטלה 2: זיכרון עבודה', at: Date.now(), data: { text, due: new Date(new Date().setHours(23, 59, 0, 0)).getTime() + 9 * 864e5 } }); },
  'מטלה 2: זיכרון עבודה\nיש להגיש קובץ PDF אחד, עד 3 עמודים, גופן David 12, רווח 1.5.\nההגשה בזוגות, דרך המודל.\nמשקל המטלה: 15% מהציון הסופי.\n1. הסבירו את ההבדל בין זיכרון לטווח קצר לזיכרון עבודה.\n2. תארו את המודל של באדלי, ותנו דוגמה לכל אחד מארבעת הרכיבים.\n3. הסבירו את אפקט סטרופ, ומה הוא מלמד על תהליכים אוטומטיים.\nיש לצטט לפחות שני מקורות לפי כללי APA.');
await p.goto(`chrome-extension://${b.id}/study.html#tasks?task=own:shot`);
await p.reload(); await p.locator('main h1').waitFor(); await sleep(900);
await p.evaluate(() => scrollBy(0, 330)); await sleep(200);
await png('task', p);
await b.context.newPage();

// ----- Compose -----
const font = (n) => `data:font/woff2;base64,${readFileSync(`${root}ui/fonts/rubik-${n}.woff2`).toString('base64')}`;
const icon = readFileSync(`${root}icons/logo.svg`, 'utf8');
const CSS = `@font-face{font-family:Rubik;src:url(${font('hebrew')});font-weight:300 900;unicode-range:U+0590-05FF,U+200F,U+20AA}@font-face{font-family:Rubik;src:url(${font('latin')});font-weight:300 900}
*{box-sizing:border-box;margin:0}body{font-family:Rubik;overflow:hidden}.s{position:relative;width:100vw;height:100vh;display:flex;overflow:hidden}
.orange{background:#F98012;color:#1a1a1a}.black{background:#282828;color:#fff}.black h1::after{content:'';display:block;width:88px;height:6px;margin-top:26px;border-radius:3px;background:#F98012}.lite{background:#F5F7FA;color:#282828}.sand{background:#FFF1E4;color:#282828}
h1{font-size:60px;font-weight:700;line-height:1.12;letter-spacing:-.02em;text-wrap:balance}p{margin-top:22px;font-size:25px;line-height:1.45;text-wrap:pretty}
.side{align-items:center;gap:72px;padding:0 84px}.side>div{flex:1}.side img{height:720px;border-radius:20px;box-shadow:0 30px 70px #0006;flex:none}
.top{flex-direction:column;align-items:center;gap:40px;padding-top:58px}.top h1{font-size:50px;text-align:center}.top img{width:1080px;border-radius:18px 18px 0 0;box-shadow:0 20px 70px #0005}
.tile{align-items:center;justify-content:center;gap:24px}.tile svg{flex:none}`;
const compose = async (name, w, h, body, scale = 1) => {
  const c = await b.context.browser()?.newPage?.({ viewport: { width: w, height: h }, deviceScaleFactor: scale }).catch(() => null) || await b.context.newPage();
  await c.setViewportSize({ width: w, height: h });
  await c.setContent(`<!doctype html><html dir="${he ? 'rtl' : 'ltr'}"><style>${CSS}</style><body>${body}</body></html>`);
  await c.evaluate(() => document.fonts.ready); await sleep(150);
  await c.screenshot({ path: `${out}${name}.png`, scale: 'css' }); // exact pixel size, sharp source
  await c.close();
};
const side = (cls, k) => `<div class="s side ${cls}"><div><h1>${say(k)[0]}</h1><p>${say(k)[1]}</p></div><img src="${img[k]}"></div>`;
const top = (cls, k) => `<div class="s top ${cls}"><h1>${say(k)[0]}</h1><img src="${img[k]}"></div>`;
await compose('1-course', 1280, 800, side('orange', 'course'));
await compose('2-zoom', 1280, 800, side('black', 'zoom'));
await compose('3-exam', 1280, 800, top('sand', 'exam'));
await compose('4-assignment', 1280, 800, top('orange', 'task'));
await compose('5-deadlines', 1280, 800, side('lite', 'dates'));
const sized = (n) => icon.replace('<svg', `<svg style="width:${n}px;height:${n}px"`);
await compose('promo-small-440x280', 440, 280, `<div class="s tile lite" style="flex-direction:column;gap:14px;text-align:center">${sized(104)}<div><h1 style="font-size:32px" dir="ltr">Moodle Hoarder</h1><p style="font-size:19px;margin-top:6px">${say('tile')[0]}</p></div></div>`);
await compose('promo-marquee-1400x560', 1400, 560, `<div class="s tile lite" style="gap:64px">${sized(260)}<div><h1 style="font-size:88px" dir="ltr">Moodle Hoarder</h1><p style="font-size:36px">${say('tile')[0]}</p></div></div>`);
await b.close();
console.log(out);
