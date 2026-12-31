// Flashcards in the database. Whatever changes a card reads the stored row and
// writes it back inside one transaction, so two open tabs, or the model adding
// cards at the same moment, never undo each other's work.
(function (MH) {
  'use strict';
  let opening = null;

  // lib/idb.js makes the database and its stores; this is a second connection,
  // for transactions of more than one step.
  function connect() {
    opening = opening || (async () => {
      await MH.idb.count('cards');
      return new Promise((resolve, reject) => {
        const req = indexedDB.open('moodle-hoarder');
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => { opening = null; db.close(); };
          db.onclose = () => { opening = null; };
          resolve(db);
        };
        req.onerror = () => reject(req.error);
      });
    })().catch((e) => { opening = null; throw e; });
    return opening;
  }

  // fn(ask) reads and writes with ask(store, 'get' | 'getAll' | 'put' | ..., ...args)
  // and waits for nothing else. If it throws or a write fails, nothing at all
  // was written.
  async function transact(stores, fn, again = true) {
    const db = await connect();
    let tx;
    try { tx = db.transaction(stores, 'readwrite'); } catch (e) {
      if (!again || e.name !== 'InvalidStateError') throw e;
      opening = null; // closed under our hands
      return transact(stores, fn, false);
    }
    return new Promise((resolve, reject) => {
      let result, error = null;
      const ask = (store, method, ...args) => new Promise((ok, no) => {
        const req = tx.objectStore(store)[method](...args);
        req.onsuccess = () => ok(req.result);
        req.onerror = () => no(req.error);
      });
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(error || tx.error || new Error('transaction aborted'));
      Promise.resolve().then(() => fn(ask)).then((x) => { result = x; }, (e) => { error = e; try { tx.abort(); } catch { reject(e); } });
    });
  }

  const newId = () => `card|${MH.randomId()}`;
  const hash = (s) => MH.crc32(new TextEncoder().encode(s)).toString(36);

  // fn(row) -> the new row, null to delete it, undefined to leave it.
  // -> [row before, row after] or null when nothing changed
  const change = (id, fn) => transact(['cards'], async (ask) => {
    const before = await ask('cards', 'get', id), after = before && fn(before);
    if (after === undefined || !before) return null;
    await (after ? ask('cards', 'put', after) : ask('cards', 'delete', id));
    return [before, after];
  });
  // Rows whose id is there already stay as they are. -> the rows that were added
  const add = (rows) => transact(['cards'], async (ask) => {
    const have = new Set(await ask('cards', 'getAllKeys')), added = [];
    for (const row of rows) if (!have.has(row.id)) { have.add(row.id); added.push(row); ask('cards', 'put', row).catch(() => {}); } // a failed write ends the transaction
    return added;
  });
  // -> the rows that were deleted, for add() to bring them back
  const remove = (ids) => transact(['cards'], async (ask) => {
    const rows = (await Promise.all(ids.map((id) => ask('cards', 'get', id)))).filter(Boolean);
    for (const row of rows) ask('cards', 'delete', row.id).catch(() => {});
    return rows;
  });

  // An answer counts for the card as it was shown. If another tab answered it
  // meanwhile, nothing is written and the result is null.
  const answer = (shown, grade, now = Date.now()) => change(shown.id, (row) => (same(row, shown) ? { ...row, ...MH.srs.answer(row, grade, now) } : undefined));
  // Takes the answer back, unless the card was answered again since.
  const takeBack = ([before, after]) => change(after.id, (row) => (same(row, after) ? { ...MH.srs.withoutProgress(row), ...MH.srs.progressOf(before) } : undefined));
  const same = (a, b) => (a.last || 0) === (b.last || 0) && (a.log?.length || 0) === (b.log?.length || 0);

  // A card from the model that the user approved gets an id of its own: the
  // model names its cards by their question, and may write the same one again.
  const accept = (ids, edit = {}) => transact(['cards'], async (ask) => {
    const out = [];
    for (const row of await Promise.all(ids.map((id) => ask('cards', 'get', id)))) {
      if (!row || row.ok) continue;
      const next = { ...row, ...edit, id: newId(), made: row.id, ok: Date.now() };
      await ask('cards', 'put', next);
      await ask('cards', 'delete', row.id);
      out.push([row, next]);
    }
    return out;
  });
  const takeBackAccept = (pairs) => transact(['cards'], async (ask) => {
    for (const [before, after] of pairs) {
      const row = await ask('cards', 'get', after.id);
      if (!row || row.last) continue; // it was studied since
      await ask('cards', 'put', before);
      await ask('cards', 'delete', after.id);
    }
  });

  MH.deck = { transact, change, add, remove, answer, takeBack, accept, takeBackAccept, newId, hash };
})(self.MH = self.MH || {});
