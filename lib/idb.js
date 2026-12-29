// Small IndexedDB store. Checkpoints keep real Blobs here (they used to be
// base64 strings in chrome.storage, capped at 8 MB per file), and extracted
// transcripts live here for the "important for the exam" page.
(function (MH) {
  'use strict';
  const DB = 'moodle-hoarder', VERSION = 1;
  let opening = null;

  function open() {
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const ck = db.createObjectStore('checkpoints', { keyPath: 'id' });
        ck.createIndex('course', 'courseId');
        ck.createIndex('at', 'at');
        const tr = db.createObjectStore('transcripts', { keyPath: 'id' });
        tr.createIndex('at', 'at');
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
