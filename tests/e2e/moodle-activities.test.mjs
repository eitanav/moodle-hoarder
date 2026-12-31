import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { withBrowser, readZip, sleep, until } from './harness.mjs';

const M = 'https://moodlearn.ariel.ac.il';
const MAIN = '#actions .btn.primary';
const text = (z, k) => z[k]?.toString('utf8').replace(/^\ufeff/, '');
const ready = (p) => p.locator(`${MAIN}:not([disabled])`).waitFor();
const sections = (b) => b.evalSw(() => chrome.storage.local.set({ settings: { uiLanguage: 'he', zipLayout: 'sections' } }));
// What the extension may never ask for: see the top of lib/activities.js.
const FORBIDDEN = /POST|\/mod\/lesson\/view(?:\.|%2E)|\/mod\/scorm\/|startattempt|processattempt|\/mod\/wiki\/(?:edit|create)|post\.php|[?&](?:o|perpage)=|[?&]mode=(?!letter)/;

describe('Moodle: activities that are not files', { concurrency: 4 }, () => {
test('activities: saved as pages that read offline', () => withBrowser(async (b) => {
  await sections(b);
  const p = await b.popup(await b.open(`${M}/course/view.php?id=108`));
  await ready(p);
  assert.match(await p.locator(MAIN).innerText(), /הורדת 6 פריטים/); // quizzes, forums, glossary, wiki
  await p.getByRole('button', { name: 'הכול', exact: true }).click();
  assert.match(await p.locator(MAIN).innerText(), /הורדת 10 פריטים/); // and an unknown type is listed too
  const before = b.state.hits.length;
  await p.locator(MAIN).click();
  const job = await b.job('course');
  assert.equal(job.state, 'done'); assert.equal(job.failed, 0, JSON.stringify(job.failures));
  const hits = b.state.hits.slice(before);
  assert.deepEqual(hits.filter((h) => FORBIDDEN.test(h) || /Moodle\/POST/.test(h)), []);
  assert.equal(new Set(hits.filter((h) => /\/mod\//.test(h))).size, hits.filter((h) => /\/mod\//.test(h)).length, 'no page is read twice');
  const z = readZip((await b.file(/\.zip$/)).path), names = Object.keys(z);
  const find = (re) => { const n = names.find((x) => re.test(x)); assert.ok(n, `${re} not in\n${names.join('\n')}`); return text(z, n); };

  const first = find(/בוחן ישן\/ניסיון 1\.html$/), second = find(/בוחן ישן\/ניסיון 2\.html$/);
  assert.match(first, /<img src="data:image\/png/); assert.match(first, /◉[\s\S]*ראייה[\s\S]*✗/); assert.match(second, /◉[\s\S]*דיבור[\s\S]*✓/);
  assert.match(first, /באדלי<\/span>/); assert.match(first, /תשובה\nשלי/); assert.match(first, /התשובה הנכונה: דיבור/); assert.match(first, /50 מתוך 100/);
  assert.doesNotMatch(first + second, /secret|<form|<input|<select/);
  assert.ok(!names.some((n) => /בוחן שלא נפתר/.test(n)));

  const forum = find(/פורום הקורס\.html$/);
  for (const s of ['האם פרק 4 נכלל?', 'כן, חוץ מ־4.3.', 'תגובה שנראית רק בדף שלה.', 'דיון מהעמוד השני.', 'ד"ר לוי']) assert.ok(forum.includes(s), s);
  assert.doesNotMatch(forum, /alert\(1\)|post\.php/); assert.match(forum, /href="page\.pdf"/); assert.ok(names.some((n) => /פורום הקורס\/page\.pdf$/.test(n)));
  const glossary = find(/מילון\.html$/);
  assert.match(glossary, /קשב[\s\S]*ההסבר של קשב\.[\s\S]*הטרמה[\s\S]*ההסבר של הטרמה\./);
  const wiki = find(/ויקי\.html$/);
  assert.match(wiki, /href="#p52"/); assert.match(wiki, /תוכן הסיכום/); assert.doesNotMatch(wiki, /create\.php/);
  assert.match(find(/שיעור\.html$/), /מתחילה ניסיון/);
  assert.match(find(/סקר\.html$/), /<li>יום א<\/li><li>יום ב<\/li>/);
  const h5p = find(/תרגול H5P\.html$/);
  assert.match(h5p, /השלימו את החסר[\s\S]*המודל של \*באדלי\*/); assert.doesNotMatch(h5p, /Check|:num/);
  assert.match(text(z, 'links.txt'), /נוכחות[\s\S]*attendance/);
}));

test('activities: a version to share has no names and no attempts', () => withBrowser(async (b) => {
  await sections(b);
  b.state.wroteWiki = true;
  const p = await b.popup(await b.open(`${M}/course/view.php?id=108`));
  await ready(p);
  await p.locator('label', { hasText: 'גרסה לשיתוף' }).click();
  await p.locator(MAIN).click();
  assert.equal((await b.job('course')).state, 'done');
  const z = readZip((await b.file(/\.zip$/)).path), names = Object.keys(z);
  assert.ok(!names.some((n) => /ניסיון|ויקי/.test(n)), names.join('\n'));
  const forum = text(z, names.find((n) => /פורום הקורס\.html$/.test(n)));
  assert.match(forum, /האם פרק 4 נכלל/); assert.doesNotMatch(forum, /מאיה|לוי|רון/);
}));

test('activities: one attempt that cannot be read is named, the rest is saved', () => withBrowser(async (b) => {
  await sections(b);
  b.state.brokenAttempt = '71';
  const p = await b.popup(await b.open(`${M}/course/view.php?id=108`));
  await ready(p); await p.locator(MAIN).click();
  const job = await b.job('course');
  assert.equal(job.failed, 1);
  const z = readZip((await b.file(/\.zip$/)).path);
  assert.ok(Object.keys(z).some((n) => /ניסיון 2\.html$/.test(n)));
  assert.match(text(z, 'info.txt'), /ניסיון 1: .*HTTP 500/);
}));

test('activities: a new reply marks the forum as updated', () => withBrowser(async (b) => {
  await sections(b);
  const course = await b.open(`${M}/course/view.php?id=108`);
  let p = await b.popup(course);
  await ready(p); await p.locator(MAIN).click(); await b.job('course'); await b.file(/\.zip$/); await p.close();
  p = await b.popup(course); await ready(p); await sleep(1500);
  assert.equal(await p.locator('.tag.updated').count(), 0, 'nothing changed yet');
  await p.close(); b.state.replied = true;
  await b.evalSw(() => chrome.storage.session.remove(['mhSizes', 'mhSizesAt'])); // kept for ten minutes
  p = await b.popup(course); await ready(p);
  await until(() => p.locator('.tag.updated').count(), 'the forum is marked');
  assert.match(await p.locator('li', { has: p.locator('.tag.updated') }).last().innerText(), /פורום/);
}));

test('activities: an assignment for the study page', () => withBrowser(async (b) => {
  const p = await b.open(`chrome-extension://${b.id}/study.html`);
  const a = await p.evaluate((u) => MH.fetchAssignment(u), `${M}/mod/assign/view.php?id=33`);
  assert.equal(a.id, '33'); assert.equal(a.due, new Date(2026, 2, 15, 12).getTime()); assert.match(a.intro, /הניסוי של סטרופ/);
  assert.ok(a.attachments.some((f) => /instructions\.pdf/.test(f.url))); assert.ok(!a.attachments.some((f) => /my-answer|feedback/.test(f.url)));
  b.state.loggedIn = false;
  assert.equal(await p.evaluate((u) => MH.fetchAssignment(u).catch((e) => e.code), `${M}/mod/assign/view.php?id=33`), 'auth');
}));

// The markup of Moodle 4.4 and 4.5, where the page is easy to misread. The same
// courses are read from a real Moodle in tests/real.
test('scan: subsections, open folders, equal names, text between activities', () => withBrowser(async (b) => {
  const cm = (type, id, name, link = true) => `<li class="activity activity-wrapper ${type} modtype_${type}" id="module-${id}" data-for="cmitem" data-id="${id}"><div class="activity-item" data-activityname="${name}">${link ? `<div class="activityname"><a href="${M}/mod/${type}/view.php?id=${id}" class="aalink"><span class="instancename">${name}<span class="accesshide"> ${type}</span></span></a></div>` : ''}`;
  const li = (id, name, body, cls = '') => `<li id="section-${id}" class="section course-section main ${cls}" data-id="${id}" data-number="${id}" data-sectionname="${name}"><h3 class="sectionname"><a href="${M}/course/section.php?id=${id}">${name}</a></h3>${body}</li>`;
  const list = (...x) => `<ul data-for="cmlist">${x.map((s) => `${s}</div></li>`).join('')}</ul>`;
  const html = `<body class="course-9"><h1>קורס</h1><div id="region-main"><ul>${li(0, 'כללי', `<div class="summarytext">שעות קבלה: יום ב</div>${list()}`)}${li(1, 'שבוע 1', list(cm('resource', 11, 'מצגת'), cm('resource', 12, 'מצגת'), cm('folder', 13, 'חומרים', false) + `<a href="${M}/pluginfile.php/5/mod_folder/content/0/a.pdf">a.pdf</a>`,
    `${cm('subsection', 14, 'תרגול', false)}<ul>${li(5, 'תרגול', list(cm('assign', 15, 'תרגיל 1')), 'delegated-section')}</ul>`, cm('lti', 16, 'הקלטות זום'), cm('attendance', 17, 'נוכחות'), cm('page', 18, 'אחרי התת־נושא')))}${li(2, 'שבוע 2', list(cm('label', 21, 'תווית', false) + '<div class="activity-altcontent">להביא מחשבון</div>'))}</ul></div></body>`;
  const p = await b.open(`chrome-extension://${b.id}/offscreen.html`);
  const c = await p.evaluate(async ([html, url]) => { let n = 0; MH.fetchHtml = async (u) => { n++; return { html, url: u }; }; const c = await MH.scanCourse(url); return { n, sections: c.sections.map((s) => [s.name, ...s.items.map((i) => `${i.type} ${i.name}${i.dup ? ` #${i.dup}` : ''}`)]) }; }, [html, `${M}/course/view.php?id=9`]);
  assert.equal(c.n, 1, 'titles that are links are not a reason to read every section again');
  assert.deepEqual(c.sections, [['כללי', 'coursepage עמוד הקורס'], ['שבוע 1', 'resource מצגת', 'resource מצגת #2', 'folder חומרים', 'other נוכחות', 'page אחרי התת־נושא'], ['שבוע 1 / תרגול', 'assign תרגיל 1']]);
}));

test('activities: a right-clicked link gets its name from the page', () => withBrowser(async (b) => {
  const p = await b.open(`chrome-extension://${b.id}/offscreen.html`);
  const got = await p.evaluate(async (M) => {
    const out = {};
    for (const [type, id] of [['quiz', 601], ['forum', 603], ['glossary', 605], ['wiki', 606], ['choice', 608]]) out[type] = (await MH.fetchItem({ type, id: String(id), url: `${M}/mod/${type}/view.php?id=${id}`, name: '' }, { settings: {} })).filter((r) => r.blob && r.text).map((r) => r.path);
    return out;
  }, M);
  // The mock calls most of its pages "פעילות".
  assert.deepEqual(got, { quiz: ['בוחן ישן/ניסיון 1.html', 'בוחן ישן/ניסיון 2.html'], forum: ['פעילות/פעילות.html'], glossary: ['פעילות.html'], wiki: ['פעילות.html'], choice: ['פעילות.html'] });
}));
});
