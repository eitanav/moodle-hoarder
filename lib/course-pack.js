// Turns fetched results into the list of files that goes in the ZIP:
// folder layout, link lists, calendar, summary, course.json and index.html.
(function (MH) {
  'use strict';
  const { sanitizeFilename, uniquePath, pad2, SUBMISSION_DIR } = MH;

  const textBlob = (s, type = 'text/plain;charset=utf-8') => new Blob(['\ufeff' + s], { type }); // BOM: Notepad and Excel need it for Hebrew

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

  // Moodle sends a folder as one ZIP. What the student wants is the files in
  // it; a ZIP that cannot be read, or not completely, stays as it came.
  const JUNK = /(?:^|\/)(?:__MACOSX(?:\/|$)|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;
  async function unpackFolder(results, item, { signal } = {}) {
    const zip = item.type === 'folder' && results?.find((r) => r.blob && /^[^/]+\.zip$/i.test(r.path));
    if (!zip) return results;
    const folder = sanitizeFilename(item.name) || `folder_${item.id}`, used = new Set(), files = [];
    try {
      for (const entry of await MH.unzip(zip.blob, { limitFiles: 5000, signal })) {
        if (JUNK.test(entry.path)) continue;
        const parts = entry.path.split('/').map((p, i, all) => sanitizeFilename(p, i < all.length - 1 ? 60 : 90) || '_');
        files.push({ path: uniquePath(used, [folder, ...parts].join('/')), blob: await entry.blob() });
      }
    } catch (e) {
      if (e.code === 'cancelled') throw e;
      return results;
    }
    return files.length ? results.flatMap((r) => (r === zip ? files : [r])) : results;
  }

  // "Tutorial 1: flow and pressure, part A" -> "Tutorial 1" (shortSections).
  // Two sections that would get the same name keep their full ones.
  const NUMBERED = /^(?:שבוע|תרגול|הרצאה|שיעור|יחידה|נושא|פרק|מפגש|מעבדה|חלק|סדנה|מודול|week|lecture|lesson|unit|topic|chapter|lab|tutorial|recitation|session|class|part|module)\s*(?:מס(?:פר|['׳.])?\s*|no\.?\s*|#\s*)?(?:\d{1,3}(?:\s*[-–+&]\s*\d{1,3})*(?![.\d]*\d)|[א-ת]{1,2}['׳]|[א-ת](?=[\s:,]|$))/i;
  function shortName(name) {
    const numbered = name.match(NUMBERED)?.[0];
    if (numbered) return numbered.trim();
    const head = name.split(/\s*[:|–—]\s+|\s+-\s+|\s*\(/)[0].trim();
    if (head.length > 1 && head.length <= 30) return head;
    return name.length <= 30 ? name : name.slice(0, name.lastIndexOf(' ', 30) > 10 ? name.lastIndexOf(' ', 30) : 30).replace(/[\s,;:\-–]+$/, '');
  }
  function sectionFolders(items, short) {
    const names = new Map(items.map((it) => [it.sectionIdx ?? 0, MH.squash(it.section || '')])), folders = new Map(), count = {};
    if (short) for (const name of names.values()) count[shortName(name).toLowerCase()] = (count[shortName(name).toLowerCase()] || 0) + 1;
    for (const [i, name] of names) {
      const brief = short && count[shortName(name).toLowerCase()] === 1 ? shortName(name) : name;
      folders.set(i, { name, dir: `${pad2(i + 1)} - ${sanitizeFilename(brief, SECTION_NAME) || t('pack.general')}`, short: brief !== name });
    }
    return folders;
  }

  // Their pages were uploaded by the lecturer; those of the others were made here.
  const UPLOADED = /^(?:resource|file|folder|url)$/;

  // A name for files that have none, from their first page. "1.pdf", "2.pdf",
  // "3.pdf" side by side keep the number: the order says something, too.
  async function nameFiles(lists, items, signal) {
    const NUMBER = /^(.*\/)?(\d{1,3})\.\w+$/, side = new Map();
    const place = (i, path) => { const dir = path.match(NUMBER)[1] || ''; return dir ? `${i}|${dir}` : `s${items[i].sectionIdx}`; };
    const todo = lists.flatMap((list, i) => (list || []).map((r, k) => ({ i, k, r }))).filter((x) => x.r.blob && !x.r.linked && MH.isGenericFilename(x.r.path.split('/').pop()));
    for (const { i, r } of todo) if (NUMBER.test(r.path)) side.set(place(i, r.path), (side.get(place(i, r.path)) || 0) + 1);
    await MH.pool(todo, 2, async ({ i, k, r }) => {
      let path = await MH.nameFromInside(r.blob, r.path, { signal });
      if (path === r.path) return;
      if (NUMBER.test(r.path) && side.get(place(i, r.path)) > 1) path = path.replace(/[^/]*$/, (name) => `${r.path.match(NUMBER)[2]} - ${name}`);
      lists[i] = lists[i].map((x, j) => (j === k ? { ...x, path } : x));
    });
  }

  // What the fetchers gave -> what goes into the ZIP: folders as files, and a
  // name for files that have none.
  async function prepare(results, items, settings, { signal } = {}) {
    const out = [];
    for (let i = 0; i < items.length; i++) out.push(settings.unpackFolders === false ? results[i] : await unpackFolder(results[i], items[i], { signal }));
    if (settings.smartNames !== false) await nameFiles(out, items, signal);
    if (settings.exportMarkdown) for (const [i, list] of out.entries()) {
      if (UPLOADED.test(items[i].type)) continue;
      for (const [k, r] of (list || []).entries()) if (r.blob && /\.html$/i.test(r.path)) {
        if (signal?.aborted) throw new MH.MHError('cancelled');
        const doc = new DOMParser().parseFromString(await r.blob.text(), 'text/html');
        out[i] = out[i].map((x, j) => (j === k ? { ...x, md: new Blob([MH.htmlToMarkdown(doc.body)], { type: 'text/markdown;charset=utf-8' }) } : x));
      }
    }
    return out;
  }

  // The flat folder has one level, but a page finds its files by their place.
  // They go in together, in a folder of their own, when one of them would have
  // to move or to change its name.
  const nameOf = (path) => path.split('/').pop(), dirOf = (path) => path.slice(0, path.lastIndexOf('/') + 1);
  function keepsFolder(files, taken) {
    if (!files.some((r) => r.linked)) return false;
    const pages = new Set(files.filter((r) => !r.linked).map((r) => dirOf(r.path)));
    const names = files.map((r) => nameOf(r.path).toLowerCase());
    return files.some((r) => r.linked && !pages.has(dirOf(r.path))) || new Set(names).size < names.length || names.some(taken);
  }

  const inner = (path) => path.slice(path.indexOf('/') + 1);
  function uniqueDir(used, dir) {
    const taken = (d) => [...used].some((p) => p === d.toLowerCase() || p.startsWith(`${d.toLowerCase()}/`));
    let d = dir;
    for (let i = 2; taken(d); i++) d = `${dir} (${i})`;
    return d;
  }

  // results[i] belongs to items[i]; null means the item failed. `texts` is what
  // is known of the files' text (Map: result -> pages), for the search.
  async function packCourse({ courseName, courseId, courseUrl, items, sections, results, errors, gradesCsv, urlTraces = [], options = {}, version, texts = new Map(), now = new Date() }) {
    const layout = options.zipLayout || 'both';
    const folders = sectionFolders(items, options.shortSections);
    const used = new Set();
    const files = [], links = [], recordings = [], events = [], problems = [];
    const byItem = new Map(), linksOf = new Map(); // item -> paths in the archive, addresses; for index.html
    let fileCount = 0;

    items.forEach((item, i) => {
      const { dir } = folders.get(item.sectionIdx ?? 0);
      const saved = (results[i] || []).filter((r) => r.blob);
      const fit = fitter(dir, saved.map((r) => r.path));
      const whole = layout !== 'sections' && keepsFolder(saved, (name) => used.has(`${t('pack.flat')}/${name}`.toLowerCase()));
      const flatDir = whole && uniqueDir(used, `${t('pack.flat')}/${sanitizeFilename(item.name, SHORT_FOLDER) || item.id}`), fitFlat = whole && fitter(flatDir, saved.map((r) => inner(r.path)));
      for (const r of results[i] || []) {
        if (r.kind === 'print') continue;
        if (r.kind === 'recording' || r.kind === 'link') linksOf.set(item, [...(linksOf.get(item) || []), r]);
        if (r.kind === 'recording') recordings.push(r);
        else if (r.kind === 'link') links.push(r);
        else if (r.kind === 'event') events.push(r.event);
        else if (r.kind === 'problem') problems.push({ item, name: r.name, message: r.message });
        else {
          fileCount++;
          const paths = [];
          if (layout !== 'flat') paths.push(uniquePath(used, fit(r.path)));
          if (layout !== 'sections') {
            paths.push(uniquePath(used, whole ? fitFlat(inner(r.path)) : `${t('pack.flat')}/${r.path.includes(`/${SUBMISSION_DIR}/`) ? `${SUBMISSION_DIR}/` : ''}${nameOf(r.path)}`));
          }
          for (const path of paths) files.push({ path, blob: r.blob });
          const notes = r.md ? paths.map((path) => uniquePath(used, path.replace(/\.html$/i, '.md'))) : [];
          for (const path of notes) files.push({ path, blob: r.md });
          if (!byItem.has(item)) byItem.set(item, []);
          byItem.get(item).push({ path: paths[0], size: r.blob.size, md: notes[0], own: !!r.text || /\.html$/i.test(r.path) && !UPLOADED.test(item.type), text: texts.get(r) });
        }
      }
    });

    const add = (path, blob) => files.push({ path: uniquePath(used, path), blob });
    if (links.length) add('links.txt', textBlob(linkList(links, t('pack.links'))));
    if (recordings.length) add('recordings.txt', textBlob(linkList(recordings, t('pack.recordings'))));
    if (events.length) add('deadlines.ics', new Blob([MH.buildICS(events, courseName, now)], { type: 'text/calendar;charset=utf-8' }));
    if (gradesCsv) add(`${t('pack.grades.file')}.csv`, textBlob(gradesCsv, 'text/csv;charset=utf-8'));

    const data = { folders, linksOf, courseName, courseId, courseUrl, items, sections, links, recordings, events, errors, problems, byItem, fileCount, version, now };
    add('info.txt', textBlob(infoText(data)));
    if (options.includeJson !== false) add('course.json', new Blob([courseJson(data)], { type: 'application/json;charset=utf-8' }));
    if (options.includeIndex !== false) add('index.html', new Blob([await MH.courseIndex({ ...data, sections: groupBySection(data) })], { type: 'text/html;charset=utf-8' }));
    if (urlTraces.length && !options.shareMode) {
      add('_url-debug.json', new Blob([JSON.stringify({ schema: 'moodle-hoarder.url-debug.v2', version, courseId, capturedAt: now.toISOString(), note: 'Links that could not be turned into files.', traces: urlTraces }, null, 2)], { type: 'application/json' }));
    }
    return { files, fileCount, links: links.length, recordings: recordings.length, events: events.length, problems };
  }

  function infoText(d) {
    const failed = [...d.errors.map((e) => ({ item: e.item, name: e.item.name, message: e.message })), ...d.problems.map((p) => ({ item: p.item, name: `${p.item.name} / ${p.name}`, message: p.message }))];
    // Notepad shows no direction marks, so translate()'s are taken out.
    const say = (key, vars) => MH.stripBidi(t(key, vars)), part = (key, lines) => (lines.length ? [`-- ${say(key)} --`, ...lines, ''] : []);
    const short = [...d.folders.values()].filter((f) => f.short);
    return ['Moodle Hoarder', '==============',
      say('pack.info.course', { name: d.courseName }), say('pack.info.url', { url: d.courseUrl }), say('pack.info.date', { date: d.now.toLocaleString(MH_LANG === 'en' ? 'en-GB' : 'he-IL') }),
      say('pack.info.files', { n: d.fileCount }), say('pack.info.links', { n: d.links.length }), say('pack.info.recordings', { n: d.recordings.length }),
      say('pack.info.deadlines', { n: d.events.length }), say('pack.info.errors', { n: failed.length }), '',
      ...part('pack.info.failed', failed.map((f) => `✗ [${f.item.type}] ${f.name}: ${moodleReason(MH_LANG, f.message)}`)),
      ...part('pack.info.folders', short.map((f) => `${f.dir}: ${f.name}`)),
      ...part('pack.info.items', d.items.map((it) => `[${it.type}] ${it.name}`))].join('\r\n').trimEnd();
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

  Object.assign(MH, { packCourse, unpackFolder, prepare, textBlob });
})(self.MH = self.MH || {});
