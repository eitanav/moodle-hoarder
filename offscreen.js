// Offscreen page: the one background context that has DOMParser, Blobs and disk
// streaming, and is not stopped after 30 idle seconds. Only chrome.runtime is
// available here, so everything it needs (settings, history) arrives in the
// message, and saving goes back through the service worker.
(function (MH) {
  'use strict';
  const { MHError, sanitizeFilename, itemKey, pool } = MH;
  const PARALLEL = 5;
  const tell = (msg) => chrome.runtime.sendMessage(msg).catch(() => undefined);

  // ===== Courses =====
  let running = null; // { id, ctl }

  function reporter(id) {
    let last = 0, pending = null, timer = null;
    const flush = () => { clearTimeout(timer); timer = null; if (pending) { last = Date.now(); const patch = pending; pending = null; return tell({ type: 'off-course-status', id, patch }); } };
    const report = (patch) => { pending = { ...pending, ...patch }; if (!timer) timer = setTimeout(flush, Math.max(0, 250 - (Date.now() - last))); };
    return { report, flush };
  }

  async function runJob(job) {
    const ctl = new AbortController();
    running = { id: job.id, ctl };
    const { report, flush } = reporter(job.id);
    // While one large file downloads there is no progress to report, and this
    // keeps the worker (and with it the popup's status) alive.
    const heartbeat = setInterval(() => report({}), 15000);
    const total = { files: 0, failed: 0, bytes: 0, title: '', empty: 0, failures: [] };
    let end;
    try {
      if (job.entries) await runQueue(job, ctl.signal, report, total);
      else {
        for (let i = 0; i < job.courses.length; i++) {
          report({ courseIndex: i + 1, courseCount: job.courses.length, title: job.courses[i].courseName || '', phase: 'scan', done: 0, total: 0, current: '' });
          try { await runCourse(job, job.courses[i], ctl.signal, report, total); } catch (e) {
            // One broken course must not stop the others; a login page or a
            // cancel stops everything.
            if (e.code === 'cancelled' || e.code === 'auth' || job.courses.length === 1) throw e;
            total.failed++;
            total.failures.push({ name: job.courses[i].courseName, message: e.message });
          }
        }
        total.title = job.courses.length === 1 ? total.title : `${job.courses.length - total.empty}`;
      }
      end = { state: 'done' };
    } catch (e) {
      end = e.code === 'cancelled' ? { state: 'cancelled' } : { state: 'error', message: e.code === 'auth' ? 'auth' : e.message };
      if (end.state === 'error') console.error('[MH]', e);
    }
    ctl.abort(); // whatever is still in flight is no longer needed
    clearInterval(heartbeat);
    await flush();
    running = null;
    await tell({ type: 'off-course-end', id: job.id, ...end, patch: { files: total.files, failed: total.failed, bytes: total.bytes, title: total.title, empty: total.empty, failures: total.failures.slice(0, 50) } });
  }

  async function runCourse(job, course, signal, report, total) {
    const startedAt = Date.now();
    const { settings } = job;
    const shareMode = !!settings.shareMode;
    let { items, sections, known, missing = [] } = course;
    let { courseName, courseId } = course;
    if (!items) {
      const c = await MH.scanCourse(course.courseUrl, { signal });
      courseName = c.courseName; courseId = c.courseId || courseId; sections = c.sections; missing = c.missing;
      const all = c.sections.flatMap((s) => s.items);
      known = all.map(itemKey);
      items = all.filter((it) => MH.defaultChecked(it, settings));
      if (course.onlyNew) items = await onlyNew(items, course.prevSeen, signal);
    }
    total.title = courseName;
    const lost = missing.map((s) => ({ item: { type: 'section', id: s.name, name: s.name }, message: s.message }));
    if (!items.length) {
      total.empty++; total.failed += lost.length;
      total.failures.push(...lost.map((e) => ({ name: e.item.name, message: e.message })));
      return;
    }

    const ctx = { signal, settings, shareMode, urlTraces: [] };
    const { results, errors } = await fetchAll(items, ctx, { courseId, courseUrl: course.courseUrl, maxAge: job.resumed ? 24 * HOUR : HOUR }, report);
    errors.push(...lost);

    report({ phase: 'zip', done: 0, total: 0, current: '' });
    const gradesCsv = settings.includeGrades && !shareMode && courseId ? await MH.fetchGrades(course.courseUrl, courseId, ctx) : null;
    const pack = MH.packCourse({ courseName, courseId, courseUrl: course.courseUrl, items, sections, results, errors, gradesCsv, urlTraces: ctx.urlTraces, options: settings, version: job.version });
    const zip = await MH.buildZip(pack.files, { signal, onProgress: (done, n) => report({ phase: 'zip', done, total: n }) });
    const failedItems = new Set([...errors.map((e) => e.item), ...pack.problems.map((p) => p.item)]);
    const downloaded = items.filter((it) => !failedItems.has(it)).map((it) => {
      const files = (results[items.indexOf(it)] || []).filter((r) => r.blob);
      const print = (results[items.indexOf(it)] || []).find((r) => r.kind === 'print')?.print;
      return { type: it.type, id: it.id, name: it.name, ...(files.length ? { size: files.reduce((n, f) => n + f.blob.size, 0) } : {}), ...(print ? { print } : {}) };
    });
    const failedKeys = new Set([...failedItems].map(itemKey));
    if (signal.aborted) throw new MHError('cancelled');
    const saved = await save(zip, {
      filename: `${sanitizeFilename(courseName) || 'course'}${shareMode ? ' - לשיתוף' : ''}.zip`, title: courseName, startedAt,
      itemCount: items.length + lost.length, failed: failedItems.size, fileCount: pack.fileCount,
      course: { courseId, courseName, courseUrl: course.courseUrl, downloaded, known: (known || items.map(itemKey)).filter((k) => !failedKeys.has(k)) },
    });
    mustBeSaved(saved);
    // Checkpoints are for a download that stopped. Next time the course is
    // read afresh, or replaced files would come out in their old version.
    await MH.idb.deleteByIndex('checkpoints', 'course', courseId).catch(() => {});
    total.files += pack.fileCount; total.failed += failedItems.size; total.bytes += zip.size;
    total.failures.push(...errors.map((e) => ({ name: e.item.name, message: e.message })), ...pack.problems.map((p) => ({ name: `${p.item.name} / ${p.name}`, message: p.message })));
  }

  // New since last time, plus files, folders and pages that changed.
  async function onlyNew(items, prev, signal) {
    if (!prev?.items?.length) return items;
    const keep = await pool(items, PARALLEL, async (it) => {
      if (!MH.isSeen(prev, it)) return true;
      const before = prev.items.find((p) => itemKey(p) === itemKey(it));
      if (!before) return false;
      if (MH.hasPrint(it)) {
        try { return (await MH.contentPrint(it, { signal })) !== before.print; } catch (e) { if (e.code === 'cancelled' || e.code === 'auth') throw e; return true; }
      }
      const size = before.size && await MH.probeItemSize(it);
      return !!size && size !== before.size;
    });
    return items.filter((_, i) => keep[i]);
  }

  const HOUR = 3600 * 1000;
  async function fetchAll(items, ctx, { courseId, courseUrl, maxAge }, report) {
    // A login page behind one item is that item's trouble, unless the course
    // page itself asks for a login too.
    const loggedOut = () => MH.fetchHtml(courseUrl, { signal: ctx.signal }).then(() => false, (e) => { if (e.code === 'cancelled') throw e; return e.code === 'auth'; });
    const errors = [];
    let done = 0;
    report({ phase: 'download', done: 0, total: items.length });
    const results = await pool(items, PARALLEL, async (item) => {
      const id = `${courseId}|${itemKey(item)}|${ctx.settings.smartNames !== false ? 1 : 0}${ctx.shareMode ? 1 : 0}`;
      let got = null;
      if (courseId) {
        const ck = await MH.idb.get('checkpoints', id).catch(() => null);
        if (ck && Date.now() - ck.at < maxAge) got = ck.results;
      }
      if (!got) {
        report({ current: item.name });
        try {
          got = await MH.fetchItem(item, ctx);
          if (courseId && !got.some((r) => r.kind === 'problem')) await MH.idb.put('checkpoints', { id, courseId, at: Date.now(), results: got }).catch(() => {});
        } catch (e) {
          if (e.code === 'cancelled' || e.code === 'auth' && await loggedOut()) throw e;
          errors.push({ item, message: e.message || String(e) });
        }
      }
      report({ done: ++done, failed: errors.length });
      return got;
    });
    return { results, errors };
  }

  // Right-click queue, and single "download this" links.
  async function runQueue(job, signal, report, total) {
    const startedAt = Date.now();
    const ctx = { signal, settings: job.settings, urlTraces: [] };
    const files = [], used = new Set(), links = [], ok = [];
    let done = 0;
    report({ phase: 'download', done: 0, total: job.entries.length });
    await pool(job.entries, 3, async (e) => {
      report({ current: e.linkText || e.url });
      try {
        const m = e.url.match(MH.ACTIVITY_RE);
        const got = m ? await MH.fetchItem({ type: m[1], id: m[2], url: e.url, name: e.linkText || '' }, ctx) : [await MH.fetchFile(e.url, ctx, e.linkText)];
        for (const r of got) {
          if (r.blob) files.push({ path: MH.uniquePath(used, r.path), blob: r.blob });
          else if (r.url && !got.some((x) => x.blob)) links.push(r);
          else if (r.kind === 'problem') total.failures.push({ name: r.name, message: r.message });
        }
        ok.push(e.key);
      } catch (err) {
        if (err.code === 'cancelled' || err.code === 'auth') throw err;
        total.failed++;
        total.failures.push({ name: e.linkText || e.url, message: err.message });
      }
      report({ done: ++done, failed: total.failed });
    });
    if (links.length) files.push({ path: 'links.txt', blob: MH.textBlob(links.map((l) => `${l.name || ''}\r\n${l.url}`.trim()).join('\r\n\r\n')) });
    if (!files.length) throw new Error(total.failures[0]?.message || 'nothing to download');
    const single = files.length === 1;
    const blob = single ? files[0].blob : await MH.buildZip(files, { signal });
    const filename = single ? files[0].path.split('/').pop() : job.filename || 'moodle-hoarder.zip';
    total.title = filename; total.files = files.length; total.bytes = blob.size;
    const saved = await save(blob, { filename, title: filename, startedAt, itemCount: job.entries.length, failed: total.failed, fileCount: files.length, queueDone: ok.filter(Boolean) });
    mustBeSaved(saved);
  }

  // Resolves when the file is really on the disk, which can take as long as a
  // "Save as" window stays open. The answer arrives as a 'course-saved' message.
  const saves = new Map(); // blob url -> resolve
  async function save(blob, meta) {
    const blobUrl = URL.createObjectURL(blob);
    const result = new Promise((resolve) => saves.set(blobUrl, resolve));
    const r = await tell({ type: 'off-course-save', blobUrl, size: blob.size, ...meta });
    if (r?.ok) return result;
    saves.delete(blobUrl);
    URL.revokeObjectURL(blobUrl);
    return r || { ok: false, error: 'the extension did not answer' };
  }
  function mustBeSaved(r) {
    if (r.ok) return;
    if (r.cancelled) throw new MHError('cancelled');
    console.error('[MH] save', r.error);
    throw new MHError('save', /NO_SPACE/.test(r.error) ? 'disk' : 'save');
  }

  // ===== Zoom videos =====
  // Straight to a private file on disk, not into memory. A dropped connection
  // continues from the last byte instead of starting a 2 GB file again.
  const videos = new Map(); // key -> { promise, ctl }
  const fileOf = new Map(); // blob url -> file name on disk

  async function fetchVideo({ key, url }, ctl) {
    const dir = await navigator.storage.getDirectory();
    const name = `video_${key.replace(/[^\w-]/g, '')}.mp4`;
    const handle = await dir.getFileHandle(name, { create: true });
    const out = await handle.createWritable();
    let received = 0, size = 0, fails = 0, lastPing = 0;
    try {
      for (;;) {
        let res;
        try {
          res = await MH.fetchRetry(url, { cache: 'no-store', headers: { Range: `bytes=${received}-` } }, { signal: ctl.signal, retries: 2, timeoutMs: 60000 });
        } catch (e) { if (e.code === 'cancelled' || ++fails > 6) throw e; await MH.abortableSleep(2000 * fails, ctl.signal); continue; }
        if (res.status === 416 && size && received >= size) break;
        if (!res.ok) throw new MHError('http', `HTTP ${res.status}`);
        if (/text\/html|json/i.test(res.headers.get('Content-Type') || '')) throw new MHError('expired', 'link expired');
        if (received && res.status !== 206) { received = 0; await out.truncate(0); await out.seek(0); }
        const total = Number((res.headers.get('Content-Range') || '').split('/')[1]) || Number(res.headers.get('Content-Length')) || 0;
        if (size && total && total !== size) throw new MHError('changed', 'the file changed while downloading');
        size = total || size;
        try {
          await MH.eachChunk(res, async (value) => {
            await out.write(value);
            received += value.byteLength;
            fails = 0;
            if (Date.now() - lastPing > 700) { lastPing = Date.now(); tell({ type: 'off-video-progress', key, received, size }); }
          }, 45000);
        } catch (e) {
          if (ctl.signal.aborted) throw new MHError('cancelled');
          if (e?.name === 'QuotaExceededError') throw new MHError('disk', 'not enough disk space');
          if (++fails > 6) throw new MHError('network', 'connection keeps dropping');
          await MH.abortableSleep(2000 * fails, ctl.signal);
          continue;
        }
        if (!size || received >= size) break;
        if (++fails > 6) throw new MHError('network', 'incomplete file');
      }
      await out.close();
    } catch (e) {
      await out.abort().catch(() => {});
      await dir.removeEntry(name).catch(() => {});
      throw e;
    }
    const file = await handle.getFile();
    const blobUrl = URL.createObjectURL(file);
    fileOf.set(blobUrl, name);
    return { ok: true, blobUrl, size: file.size };
  }

  async function cleanDisk() {
    try {
      const dir = await navigator.storage.getDirectory();
      for await (const name of dir.keys()) if (name.startsWith('video_') && ![...fileOf.values()].includes(name)) await dir.removeEntry(name).catch(() => {});
    } catch {}
  }

  function revoke(blobUrl) {
    URL.revokeObjectURL(blobUrl);
    const name = fileOf.get(blobUrl);
    if (!name) return;
    fileOf.delete(blobUrl);
    for (const [k, v] of videos) if (v.blobUrl === blobUrl) videos.delete(k);
    navigator.storage.getDirectory().then((d) => d.removeEntry(name)).catch(() => {});
  }

  // ===== Messages =====
  const handlers = {
    'course-busy': () => ({ busy: !!running }),
    'course-start': ({ job }) => {
      if (running) return { ok: false, error: 'busy' };
      runJob(job);
      return { ok: true };
    },
    'course-cancel': () => { running?.ctl.abort(); return { busy: !!running }; },
    'course-saved': ({ blobUrl, ...r }) => { saves.get(blobUrl)?.(r); saves.delete(blobUrl); return { ok: true }; },
    revoke: ({ blobUrl }) => { revoke(blobUrl); return { ok: true }; },
    'zip-text': async ({ files }) => {
      const blob = await MH.buildZip(files.map((f) => ({ path: f.path, blob: new Blob([f.text], { type: f.type || 'text/plain;charset=utf-8' }) })));
      return { ok: true, blobUrl: URL.createObjectURL(blob), size: blob.size };
    },
    // Asking twice for the same key joins the download already in progress,
    // which is how a restarted worker picks it up again.
    video: async (m) => {
      let v = videos.get(m.key);
      if (!v) {
        const ctl = new AbortController();
        v = { ctl, promise: fetchVideo(m, ctl).then((r) => { v.blobUrl = r.blobUrl; return r; }, (e) => { videos.delete(m.key); return { ok: false, code: e.code || '', error: e.message }; }) };
        videos.set(m.key, v);
      }
      return v.promise;
    },
    'video-cancel': () => { for (const v of videos.values()) v.ctl.abort(); return { ok: true }; },
  };
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.to !== 'offscreen' || !handlers[msg.type]) return;
    Promise.resolve().then(() => handlers[msg.type](msg)).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  });

  cleanDisk();
  MH.idb.deleteOlderThan('checkpoints', Date.now() - 48 * HOUR).catch(() => {});
})(self.MH = self.MH || {});
