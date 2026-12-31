// The part of the local transcription that lives in the offscreen page: it
// holds the files and sends them. A page can close and a service worker is
// stopped after 30 seconds, and a lecture is a gigabyte.
(function (MH) {
  'use strict';
  const files = new Map(); // item id -> File the user chose, a reference and not its content
  const sending = new Map(); // item id -> { ctl, promise }

  // Messages of extensions carry JSON only; a BroadcastChannel carries files.
  const channel = new BroadcastChannel('mh-local-files');
  channel.onmessage = ({ data }) => {
    if (!(data?.file instanceof Blob)) return;
    files.set(data.id, data.file);
    channel.postMessage({ got: data.id });
  };

  // Names and terms of the course, so that the model writes them right. The
  // glossary of the course in Moodle has one term per page, on the first line.
  async function courseOf(item, { links, seen }) {
    try {
      const [recs, docs, cards] = await Promise.all(['transcripts', 'docs', 'cards'].map((s) => MH.idb.all(s)));
      const mine = { id: item.id, topic: item.topic, date: item.date };
      const course = MH.library.arrange({ recs: [...recs.filter((r) => r.id !== item.id), mine], docs, cards, seen, links }).find((c) => c.recs.includes(mine));
      const terms = [...course.docs.filter((d) => d.kind === 'glossary').flatMap((d) => d.pages.map((p) => p.text.trim().split('\n')[0])), ...course.cards.filter((c) => c.origin === 'glossary').map((c) => c.front)];
      return { course: course.name, terms: [...new Set(terms.map(MH.squash))].filter((x) => x && x.length <= 60).slice(0, 60) };
    } catch (e) { console.warn('[MH] course of', e); return { course: item.topic, terms: [] }; }
  }

  // Asked twice for the same one, by a worker that was started again: the
  // second joins the first.
  function send(m) {
    const now = sending.get(m.item.id);
    if (now) return now.promise;
    const ctl = new AbortController(), promise = transfer(m, ctl).finally(() => sending.delete(m.item.id));
    sending.set(m.item.id, { ctl, promise });
    return promise;
  }
  async function transfer({ item, where, store, saved }, ctl) {
    try {
      let file = files.get(item.id);
      if (saved) file = await (await (await navigator.storage.getDirectory()).getFileHandle(saved)).getFile();
      if (!file) return { ok: false, code: 'tr-file' };
      let last = 0;
      const id = await MH.transcriber.upload(where, file, { key: item.key, name: item.name, title: item.topic, ...(await courseOf(item, store)) }, {
        signal: ctl.signal,
        onprogress(done, total) { if (Date.now() - last > 500) { last = Date.now(); chrome.runtime.sendMessage({ type: 'off-local-progress', id: item.id, done, total }).catch(() => {}); } },
      });
      files.delete(item.id);
      return { ok: true, id };
    } catch (e) {
      // The browser cannot read it any more: moved, deleted or changed.
      if (e.code === 'tr-off' && !saved && !(await files.get(item.id)?.slice(0, 1).arrayBuffer().then(() => true, () => false))) { files.delete(item.id); return { ok: false, code: 'tr-file' }; }
      return { ok: false, code: e.code || 'other', error: e.message };
    }
  }

  const handlers = {
    'local-ready': () => ({ ok: true }),
    'local-send': send,
    'local-drop': ({ ids }) => { for (const id of ids) { sending.get(id)?.ctl.abort(); files.delete(id); } return { ok: true }; },
  };
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.to !== 'offscreen' || !MH.site.fromUs(sender) || !handlers[msg.type]) return;
    Promise.resolve().then(() => handlers[msg.type](msg)).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  });
})(self.MH = self.MH || {});
