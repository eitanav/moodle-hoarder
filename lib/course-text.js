// Keeps the text of a course for the study page (settings.keepCourseText).
// Reading may take long, so it can stop at any moment and go on later: before
// the ZIP is made it gets a short time, for the search in index.html, and the
// rest is read once the ZIP is safely on the disk.
(function (MH) {
  'use strict';
  const VERSION = 1; // a better reader: raise it, and everything is read again
  const FILE_TIME = 60000, COURSE_CHARS = 12e6;
  const PERSONAL = /(?:^|\/)_(?:הגשות שלי|משוב)\//; // the student's work is not course material

  // items[i] gave results[i] (see lib/activities.js). -> { read(until), save() }
  function courseText({ courseId, courseName, items, results, known = [], signal, onProgress }) {
    const queue = items.flatMap((item, i) => (results[i] || []).filter((r) => r.blob && !PERSONAL.test(r.path) && (r.text || MH.textType(r.path))).map((r) => ({ item, r, name: r.path.split('/').pop() })));
    const pages = new Map(); // result -> [{ n, text }], also for index.html
    const rows = new Map(), prints = new Map(), used = new Set();
    let earlier = null, at = 0, chars = 0;

    async function readOne({ item, r, name }) {
      const print = `${VERSION}.${r.blob.size}.${(await MH.crcOf(r.blob)).toString(36)}`;
      const twin = prints.get(print); // the same file under two activities is kept once
      if (twin) { pages.set(r, pages.get(twin)); return; }
      prints.set(print, r);
      let id = `${courseId}|${item.id}|${name}`;
      for (let k = 2; used.has(id); k++) id = `${courseId}|${item.id}|${name} (${k})`;
      used.add(id);
      let row = earlier.get(id);
      if (row?.print !== print) {
        const got = r.text ? { type: 'html', pages: r.text.filter((p) => p.text?.trim()) } : await readFile(r.blob, name);
        if (!got) return;
        row = {
          id, courseId: String(courseId), courseName, section: item.section || '', name: r.text ? pageName(item, name) : name, type: got.type, url: item.url || '',
          kind: /^(?:resource|file|folder|url)$/.test(item.type) ? 'file' : item.type, at: Date.now(), print, pages: got.pages,
        };
      }
      chars += row.pages.reduce((n, p) => n + p.text.length, 0);
      rows.set(id, row);
      pages.set(r, row.pages);
    }
    // "Instructions" alone says little in a list of sources.
    const pageName = (item, file) => { const s = file.replace(/\.html$/i, ''); return !item.name || MH.sanitizeFilename(item.name) === s ? item.name || s : `${item.name}: ${s}`; };
    // null when it cannot be read; a PDF that takes too long gives a part.
    async function readFile(blob, name) {
      try { return await MH.withTime(FILE_TIME + 5000, signal, (s) => MH.extractText(blob, name, { signal: s, until: Date.now() + FILE_TIME })); } catch (e) {
        if (signal?.aborted) throw new MH.MHError('cancelled');
        if (!/^(?:encrypted|zip|broken)$/.test(e.code)) console.warn('[MH] no text:', name, e.message);
        return null;
      }
    }

    // Reads until the given time; -> true when everything was read.
    async function read(until = Infinity) {
      earlier = earlier || new Map((await MH.idb.byIndex('docs', 'course', String(courseId)).catch(() => [])).map((d) => [d.id, d]));
      const worker = async () => {
        while (at < queue.length && Date.now() < until && chars < COURSE_CHARS) {
          if (signal?.aborted) throw new MH.MHError('cancelled');
          const job = queue[at++];
          onProgress?.({ done: at - 1, total: queue.length, current: job.name });
          await readOne(job);
        }
      };
      await Promise.all([worker(), worker()]);
      return at >= queue.length;
    }

    // Takes the place of what the same activities gave last time. Activities
    // that are no longer in the course go too; the others stay as they are.
    async function save() {
      const read = new Set(queue.slice(0, at).map((q) => String(q.item.id))), left = new Set(queue.slice(at).map((q) => String(q.item.id)));
      const present = new Set(known.map((k) => k.split(':').pop()));
      for (const id of earlier?.keys() || []) {
        const cmid = id.slice(String(courseId).length + 1).split('|')[0];
        if (!rows.has(id) && (read.has(cmid) && !left.has(cmid) || present.size && !present.has(cmid) && !items.some((it) => String(it.id) === cmid))) await MH.idb.del('docs', id);
      }
      for (const row of rows.values()) if (earlier?.get(row.id) !== row && row.pages.length) await MH.idb.put('docs', row);
      return rows.size;
    }
    return { read, save, pages, count: queue.length };
  }

  Object.assign(MH, { courseText });
})(self.MH = self.MH || {});
