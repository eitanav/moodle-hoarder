// Turns fetched results into the list of files that goes in the ZIP:
// folder layout, link lists, calendar, summary, course.json and index.html.
(function (MH) {
  'use strict';
  const { sanitizeFilename, uniquePath, pad2, formatSize, escapeHtml, SUBMISSION_DIR } = MH;

  const textBlob = (s, type = 'text/plain;charset=utf-8') => new Blob(['\ufeff' + s], { type }); // BOM: Notepad and Excel need it for Hebrew
  const FLAT_DIR = '00 - כל הקבצים';

  function linkList(list, title) {
    return [title, '='.repeat(title.length), '', ...list.flatMap((l) => [`[${l.type || 'url'}] ${l.name}`, l.url, ''])].join('\r\n');
  }

  // Explorer cannot extract paths over 260 characters, and the folder the ZIP
  // is extracted to takes its part. An activity's folder is shortened for all
  // of its files at once, or they would end up in two folders.
  const PATH_LIMIT = 165, SECTION_NAME = 45, SHORT_FOLDER = 45;
  function fitter(dir, paths) {
    const long = paths.some((p) => `${dir}/${p}`.length > PATH_LIMIT);
    return (path) => {
      if (!long || !path.includes('/')) return `${dir}/${path}`;
      const [folder, ...rest] = path.split('/'), name = rest.pop();
      const head = [dir, sanitizeFilename(folder, SHORT_FOLDER), ...rest].join('/');
      return `${head}/${sanitizeFilename(name, Math.max(40, PATH_LIMIT - head.length - 1))}`;
    };
  }

  // results[i] belongs to items[i]; null means the item failed.
  function packCourse({ courseName, courseId, courseUrl, items, sections, results, errors, gradesCsv, urlTraces = [], options = {}, version, now = new Date() }) {
    const layout = options.zipLayout || 'both';
    const used = new Set();
    const files = [], links = [], recordings = [], events = [], problems = [];
    const byItem = new Map(); // item -> paths in the archive, for index.html
    let fileCount = 0;

    items.forEach((item, i) => {
      const dir = `${pad2((item.sectionIdx ?? 0) + 1)} - ${sanitizeFilename(item.section || '', SECTION_NAME) || 'כללי'}`;
      const fit = fitter(dir, (results[i] || []).filter((r) => r.blob).map((r) => r.path));
      for (const r of results[i] || []) {
        if (r.kind === 'print') continue;
        if (r.kind === 'recording') recordings.push(r);
        else if (r.kind === 'link') links.push(r);
        else if (r.kind === 'event') events.push(r.event);
        else if (r.kind === 'problem') problems.push({ item, name: r.name, message: r.message });
        else {
          fileCount++;
          const paths = [];
          if (layout !== 'flat') paths.push(uniquePath(used, fit(r.path)));
          if (layout !== 'sections') {
            const base = r.path.split('/').pop();
            paths.push(uniquePath(used, `${FLAT_DIR}/${r.path.includes(`/${SUBMISSION_DIR}/`) ? `${SUBMISSION_DIR}/` : ''}${base}`));
          }
          for (const path of paths) files.push({ path, blob: r.blob });
          if (!byItem.has(item)) byItem.set(item, []);
          byItem.get(item).push({ path: paths[0], size: r.blob.size });
        }
      }
    });

    const add = (path, blob) => files.push({ path: uniquePath(used, path), blob });
    if (links.length) add('links.txt', textBlob(linkList(links, 'קישורים')));
    if (recordings.length) add('recordings.txt', textBlob(linkList(recordings, 'הקלטות וסרטונים')));
    if (events.length) add('deadlines.ics', new Blob([MH.buildICS(events, courseName, now)], { type: 'text/calendar;charset=utf-8' }));
    if (gradesCsv) add('ציונים.csv', textBlob(gradesCsv, 'text/csv;charset=utf-8'));

    const data = { courseName, courseId, courseUrl, items, sections, links, recordings, events, errors, problems, byItem, fileCount, version, now };
    add('info.txt', textBlob(infoText(data)));
    if (options.includeJson !== false) add('course.json', new Blob([courseJson(data)], { type: 'application/json;charset=utf-8' }));
    if (options.includeIndex !== false) add('index.html', new Blob([indexHtml(data)], { type: 'text/html;charset=utf-8' }));
    if (urlTraces.length && !options.shareMode) {
      add('_url-debug.json', new Blob([JSON.stringify({ schema: 'moodle-hoarder.url-debug.v2', version, courseId, capturedAt: now.toISOString(), note: 'Links that could not be turned into files.', traces: urlTraces }, null, 2)], { type: 'application/json' }));
    }
    return { files, fileCount, links: links.length, recordings: recordings.length, events: events.length, problems };
  }

  function infoText(d) {
    const L = ['Moodle Hoarder', '==============', `קורס: ${d.courseName}`, `כתובת: ${d.courseUrl}`, `תאריך הורדה: ${d.now.toLocaleString('he-IL')}`,
      `קבצים: ${d.fileCount}`, `קישורים: ${d.links.length}`, `הקלטות: ${d.recordings.length}`, `מועדי הגשה: ${d.events.length}`, `שגיאות: ${d.errors.length + d.problems.length}`, ''];
    if (d.errors.length || d.problems.length) {
      L.push('-- לא ירד --');
      for (const e of d.errors) L.push(`✗ [${e.item.type}] ${e.item.name}: ${moodleReason('he', e.message)}`);
      for (const p of d.problems) L.push(`✗ [${p.item.type}] ${p.item.name} / ${p.name}: ${moodleReason('he', p.message)}`);
      L.push('');
    }
    L.push('-- פריטים שנבחרו --', ...d.items.map((it) => `[${it.type}] ${it.name}`));
    return L.join('\r\n');
  }

  function groupBySection(d) {
    const map = new Map();
    for (const it of d.items) {
      const i = it.sectionIdx ?? 0;
      if (!map.has(i)) map.set(i, { index: i, name: d.sections?.[i]?.name || it.section || '', items: [] });
      map.get(i).items.push(it);
    }
    return [...map.values()].sort((a, b) => a.index - b.index);
  }

  function courseJson(d) {
    return JSON.stringify({
      schema: 'moodle-hoarder.course.v1', generator: 'Moodle Hoarder', generatorVersion: d.version || null, scannedAt: d.now.toISOString(),
      course: { id: d.courseId || null, name: d.courseName, url: d.courseUrl },
      counts: { items: d.items.length, files: d.fileCount, links: d.links.length, recordings: d.recordings.length, events: d.events.length, errors: d.errors.length + d.problems.length },
      sections: groupBySection(d).map((s) => ({
        index: s.index, name: s.name, itemCount: s.items.length,
        items: s.items.map((it) => {
          const files = d.byItem.get(it) || [];
          return { id: it.id, type: it.type, name: it.name, url: it.url, sizeBytes: files.length ? files.reduce((n, f) => n + f.size, 0) : it.estimatedSize ?? null, files: files.map((f) => f.path) };
        }),
      })),
      links: d.links.map((l) => ({ name: l.name, type: l.type || 'url', url: l.url })),
      recordings: d.recordings.map((r) => ({ name: r.name, type: 'recording', url: r.url })),
      events: d.events.map((e) => ({ title: e.summary, start: new Date(e.start).toISOString(), url: e.url || null })),
      errors: [...d.errors.map((e) => ({ type: e.item.type, id: e.item.id, name: e.item.name, message: e.message })), ...d.problems.map((p) => ({ type: p.item.type, id: p.item.id, name: `${p.item.name} / ${p.name}`, message: p.message }))],
    }, null, 2);
  }

  const safeHref = (u) => (/^https?:\/\//i.test(u || '') ? escapeHtml(u) : '#');
  const fileHref = (p) => escapeHtml(p.split('/').map(encodeURIComponent).join('/'));

  // Opens straight from the extracted folder: search box, sections, links.
  function indexHtml(d) {
    const li = (inner, search) => `<li data-s="${escapeHtml(search.toLowerCase())}">${inner}</li>`;
    const sections = groupBySection(d).map((s) => {
      const rows = s.items.map((it) => {
        const files = d.byItem.get(it) || [];
        const err = d.errors.find((e) => e.item === it);
        const src = `<a class="src" href="${safeHref(it.url)}">במודל</a>`;
        if (!files.length) return li(`<span class="t">${escapeHtml(it.name)}</span>${err ? `<em class="err">לא ירד: ${escapeHtml(moodleReason('he', err.message))}</em>` : ''}${src}`, it.name);
        return files.map((f) => {
          const base = f.path.split('/').pop();
          return li(`<a class="t" href="${fileHref(f.path)}"><bdi>${escapeHtml(base)}</bdi></a><span class="m">${files.length > 1 || base !== it.name ? `<bdi>${escapeHtml(it.name)}</bdi> · ` : ''}<bdi>${formatSize(f.size)}</bdi></span>${src}`, `${base} ${it.name}`);
        }).join('');
      }).join('');
      return `<section><h2>${escapeHtml(s.name || 'כללי')}</h2><ul>${rows}</ul></section>`;
    }).join('');
    const list = (title, arr, row) => (arr.length ? `<section><h2>${title}</h2><ul>${arr.map(row).join('')}</ul></section>` : '');
    const extra = list('מועדי הגשה', [...d.events].sort((a, b) => a.start - b.start), (e) => li(`<a class="t" href="${safeHref(e.url)}">${escapeHtml(e.summary)}</a><span class="m">${escapeHtml(new Date(e.start).toLocaleString('he-IL', { dateStyle: 'medium', timeStyle: 'short' }))}</span>`, e.summary))
      + list('הקלטות', d.recordings, (r) => li(`<a class="t" href="${safeHref(r.url)}">${escapeHtml(r.name)}</a>`, r.name))
      + list('קישורים', d.links, (r) => li(`<a class="t" href="${safeHref(r.url)}">${escapeHtml(r.name)}</a>`, r.name));
    return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(d.courseName)}</title><style>
:root{color-scheme:light dark;--bg:#fbfaf8;--fg:#221e2b;--mut:#6d6678;--line:#e7e2ec;--ac:#c2264b;--card:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#17141d;--fg:#eeeaf4;--mut:#a59db3;--line:#322c3d;--ac:#ff8a7a;--card:#201c28}}
*{box-sizing:border-box}body{margin:0 auto;max-width:880px;padding:32px 20px 80px;background:var(--bg);color:var(--fg);font:16px/1.55 "Segoe UI",Arial,sans-serif}
h1{margin:0 0 4px;font-size:26px}.sum{margin:0 0 20px;color:var(--mut)}input{width:100%;padding:11px 14px;font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:10px;position:sticky;top:10px}
input:focus-visible,a:focus-visible{outline:2px solid var(--ac);outline-offset:2px}h2{margin:28px 0 8px;font-size:17px}ul{list-style:none;margin:0;padding:0;border-top:1px solid var(--line)}
li{display:flex;gap:12px;align-items:baseline;padding:9px 2px;border-bottom:1px solid var(--line)}a{color:inherit}.t{flex:1;min-width:0;overflow-wrap:anywhere;text-decoration-color:var(--ac);text-underline-offset:3px}
.m{color:var(--mut);font-size:13px;overflow-wrap:anywhere}.src{color:var(--mut);font-size:13px;white-space:nowrap}.err{color:var(--ac);font-size:13px;font-style:normal}[hidden]{display:none!important}</style></head><body>
<h1>${escapeHtml(d.courseName)}</h1><p class="sum">${d.fileCount} קבצים · ירד ב־${escapeHtml(d.now.toLocaleDateString('he-IL'))} · <a href="${safeHref(d.courseUrl)}">הקורס במודל</a></p>
<input type="search" id="q" placeholder="חיפוש קובץ, מטלה או קישור" aria-label="חיפוש"><main>${sections}${extra}</main>
<script>document.getElementById("q").addEventListener("input",function(e){var q=e.target.value.trim().toLowerCase();document.querySelectorAll("section").forEach(function(s){var any=false;s.querySelectorAll("li").forEach(function(l){var on=l.dataset.s.indexOf(q)>-1;l.hidden=!on;any=any||on});s.hidden=!any})})</script></body></html>`;
  }

  Object.assign(MH, { packCourse, textBlob });
})(self.MH = self.MH || {});
