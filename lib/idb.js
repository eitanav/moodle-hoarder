// Small IndexedDB store.
//   checkpoints  files of a download that has not finished (real Blobs)
//   transcripts  lecture transcripts, for the study page
//   docs         text of course files, for the study page (opt-in)
//   notes        what the study tools made: summaries, analyses, exam sheets
//   cards        flashcards and when each is due
//   vectors      meaning vectors of transcripts and docs, for search
(function (MH) {
  'use strict';
  const DB = 'moodle-hoarder', VERSION = 2;
  let opening = null;

  function open() {
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const add = (name, indexes) => {
          if (db.objectStoreNames.contains(name)) return;
          const s = db.createObjectStore(name, { keyPath: 'id' });
          for (const [index, path] of Object.entries(indexes)) s.createIndex(index, path);
        };
        add('checkpoints', { course: 'courseId', at: 'at' });
        add('transcripts', { at: 'at' });
        add('docs', { course: 'courseId', at: 'at' });
        add('notes', { ref: 'ref', at: 'at' });
        add('cards', { course: 'course', at: 'at' });
        add('vectors', { at: 'at' });
      };
      req.onsuccess = () => {
        const db = req.result;
        const drop = () => { opening = null; try { db.close(); } catch {} };
        db.onversionchange = drop;
        db.onclose = () => { opening = null; };
        resolve(db);
      };
      req.onerror = () => { opening = null; reject(req.error); };
      req.onblocked = () => { opening = null; reject(new Error('database blocked')); };
    });
    return opening;
  }

  async function run(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      let result;
      const req = fn(tx.objectStore(store));
      if (req) req.onsuccess = () => { result = req.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
    });
  }

  // Reads a row and writes it back in one step, so that two windows, or a page
  // and the work behind it, do not undo each other. fn(row or undefined) -> the
  // new row, or undefined to leave it; it must not wait. -> the new row
  async function change(store, id, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite'), s = tx.objectStore(store), req = s.get(id);
      let next, error = null;
      req.onsuccess = () => { try { next = fn(req.result); if (next !== undefined) s.put(next); } catch (e) { error = e; tx.abort(); } };
      tx.oncomplete = () => resolve(next);
      tx.onerror = tx.onabort = () => reject(error || tx.error || new Error('transaction aborted'));
    });
  }

  function deleteWhere(store, index, range) {
    return run(store, 'readwrite', (s) => {
      const req = (index ? s.index(index) : s).openCursor(range);
      req.onsuccess = () => { const c = req.result; if (c) { c.delete(); c.continue(); } };
      return null;
    });
  }

  MH.idb = {
    get: (store, id) => run(store, 'readonly', (s) => s.get(id)),
    put: (store, value) => run(store, 'readwrite', (s) => s.put(value)),
    change,
    del: (store, id) => run(store, 'readwrite', (s) => s.delete(id)),
    all: (store) => run(store, 'readonly', (s) => s.getAll()),
    count: (store) => run(store, 'readonly', (s) => s.count()),
    clear: (store) => run(store, 'readwrite', (s) => s.clear()),
    byIndex: (store, index, key) => run(store, 'readonly', (s) => s.index(index).getAll(key)),
    countByIndex: (store, index, key) => run(store, 'readonly', (s) => s.index(index).count(key)),
    deleteByIndex: (store, index, key) => deleteWhere(store, index, IDBKeyRange.only(key)),
    deleteOlderThan: (store, ts) => deleteWhere(store, 'at', IDBKeyRange.upperBound(ts)),
  };
})(self.MH = self.MH || {});
