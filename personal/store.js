// The personal area's own database, apart from everything else the extension
// keeps. Nothing outside personal.html opens it, and it does not exist before
// the user has said yes.
//   courses  grades and credits          (lib/grades.js)
//   lessons  the weekly timetable        (lib/timetable.js)
//   exams    exam dates
//   meta     { id, ... } the rest: 'rules', 'scenarios', 'terms', 'log'
(function (MH) {
  'use strict';
  const DB = 'mh-personal', VERSION = 1, STORES = ['courses', 'lessons', 'exams', 'meta'];
  const channel = new BroadcastChannel(DB); // other open tabs of this page
  let opening = null, onchange = () => {}, wiped = false;

  const exists = async () => (await indexedDB.databases()).some((d) => d.name === DB);
  function open() {
    if (wiped) return Promise.reject(new Error('deleted')); // never by a leftover timer or tab
    opening = opening || new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, VERSION);
      req.onupgradeneeded = () => { for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: 'id' }); };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { opening = null; db.close(); };
        db.onclose = () => { opening = null; };
        resolve(db);
      };
      req.onerror = () => { opening = null; reject(req.error); };
    });
    return opening;
  }

  // Reads the stores, lets `fn` change the lists, and writes what differs, all
  // in one transaction: two open tabs cannot undo each other's work.
  async function edit(names, fn) {
    const db = await open();
    const result = await new Promise((resolve, reject) => {
      const tx = db.transaction(names, 'readwrite'), data = {}, before = {};
      let left = names.length, out;
      for (const name of names) tx.objectStore(name).getAll().onsuccess = (e) => {
        data[name] = e.target.result;
        before[name] = new Map(data[name].map((r) => [r.id, JSON.stringify(r)]));
        if (--left) return;
        try { out = fn(data); } catch (err) { tx.abort(); return reject(err); }
        for (const n of names) {
          const store = tx.objectStore(n);
          for (const r of data[n]) { if (before[n].get(r.id) !== JSON.stringify(r)) store.put(r); before[n].delete(r.id); }
          for (const id of before[n].keys()) store.delete(id);
        }
      };
      tx.oncomplete = () => resolve(out);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
    });
    channel.postMessage('changed');
    return result;
  }
  async function load() {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORES, 'readonly'), out = {};
      for (const name of STORES) tx.objectStore(name).getAll().onsuccess = (e) => { out[name] = e.target.result; };
      tx.oncomplete = () => resolve(out);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
    });
  }
  // One row of `meta`, made with `blank` where there is none yet.
  function meta(data, id, blank) {
    let row = data.meta.find((x) => x.id === id);
    if (!row) data.meta.push(row = { id, ...structuredClone(blank) });
    return row;
  }
  async function wipe() {
    channel.postMessage('wiped');
    const db = await (opening || Promise.resolve(null)).catch(() => null);
    opening = null;
    db?.close();
    await new Promise((resolve, reject) => { const req = indexedDB.deleteDatabase(DB); req.onsuccess = resolve; req.onerror = () => reject(req.error); });
    wiped = true;
  }
  channel.onmessage = (e) => { if (e.data === 'wiped') { wiped = true; opening?.then((db) => db.close()).catch(() => {}); opening = null; } onchange(e.data); };

  MH.vault = { STORES, exists, create: () => { wiped = false; return open(); }, load, edit, meta, wipe, listen: (fn) => { onchange = fn; } };
})(self.MH = self.MH || {});
