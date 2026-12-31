// Recordings that have no transcript of their own, transcribed by the tool on
// this computer. The worker only keeps the list: the offscreen page holds and
// sends the files (lib/transcriber-upload.js), the tool does the work, and an
// alarm asks it how far it is, because a lecture can take an hour.
(function (MH) {
  'use strict';
  const { on, setJob, getJob, askOffscreen, strings, notify, appendHistory, zoomList } = MH;
  const QUEUE = 'mhLocalQueue'; // { id, startedAt, items }
  const WANTED = 'mhLocalWanted'; // recordings Zoom has no transcript for
  const ALARM = 'mh-local';
  // item.stage: wait -> get (from Zoom) -> send -> sent (in the tool's queue) -> done | failed
  const live = (x) => x.stage !== 'done' && x.stage !== 'failed';

  // One change at a time: a page, the alarm and an ended upload may come together.
  let chain = Promise.resolve();
  const inTurn = (fn) => (chain = chain.catch(() => {}).then(fn));
  const read = async () => (await chrome.storage.local.get(QUEUE))[QUEUE] || { id: MH.randomId(), startedAt: Date.now(), items: [] };
  // fn changes the items and returns something, or nothing.
  const edit = (fn) => inTurn(async () => {
    const q = await read(), out = fn(q);
    await chrome.storage.local.set({ [QUEUE]: q });
    await show(q);
    return out;
  });
  const change = (id, patch) => edit((q) => { const x = q.items.find((i) => i.id === id); return x && live(x) ? Object.assign(x, patch) : null; });
  const failed = (id, error, detail = '') => change(id, { stage: 'failed', error: error || 'other', detail, progress: 0 });

  // ----- What the strip shows -----
  let off = ''; // why nothing moves: the tool is closed, or does not know us
  async function show(q) {
    const job = await getJob('local');
    if (!q.items.length || (!q.items.some(live) && job?.id !== q.id)) return;
    const now = q.items.find((x) => x.stage === 'sent' && x.status === 'running') || q.items.find((x) => ['get', 'send'].includes(x.stage)) || q.items.find(live);
    const count = { done: q.items.filter((x) => !live(x)).length, failed: q.items.filter((x) => x.stage === 'failed').length, total: q.items.length };
    if (now) {
      const share = q.items.reduce((n, x) => n + (live(x) ? (x.stage === 'sent' ? x.progress || 0 : 0) / 100 : 1), 0) / q.items.length;
      const step = off || (now.stage === 'sent' ? (now.status === 'running' ? now.phase || 'start' : 'queue') : now.stage);
      return setJob('local', { id: q.id, kind: 'local', state: 'running', startedAt: q.startedAt, title: MH.dominant(q.items.map((x) => x.topic)).value, ...count, share, current: now.date || now.topic, step, ...(job?.step !== step && { received: 0, size: 0 }), eta: now.eta || 0, notice: now.notice || '', reasons: {} }, { fresh: job?.id !== q.id });
    }
    if (job?.state !== 'running') return;
    chrome.alarms.clear(ALARM);
    await setJob('local', { ...count, state: 'done', share: 1, current: '', notice: '', failures: q.items.filter((x) => x.stage === 'failed').map((x) => ({ name: [x.topic, x.date].filter(Boolean).join(', '), message: x.error })), finishedAt: Date.now() });
    const ok = count.total - count.failed, { t } = await strings();
    notify(t(ok ? 'notif.local.done' : 'notif.local.failed', { n: ok || count.total }));
    await appendHistory({ type: 'zoom-links', title: job.title, startedAt: q.startedAt, status: !count.failed ? 'success' : ok ? 'partial' : 'failed', itemCount: count.total, successCount: ok, failedCount: count.failed });
  }

  // ----- From here to the tool -----
  let sending = false, fetching = null;
  const stopped = new Set(); // cancelled while they were on their way
  const copies = new Map(); // item id -> releases the copy of the video that Zoom gave
  async function pump() {
    if (sending) return;
    sending = true;
    const release = MH.hold('local');
    try {
      for (let item; (item = (await inTurn(read)).items.find((x) => ['wait', 'get', 'send'].includes(x.stage)));) {
        const why = await deliver(item);
        // Not a problem of this recording: it waits, and the alarm tries again.
        if (why) { off = why; await change(item.id, { stage: 'wait' }); break; }
      }
    } finally { sending = false; release(); await watch(); }
  }
  async function deliver(item) {
    const { settings } = await strings();
    if (!settings.localTranscriber) return 'off';
    const where = await MH.transcriber.access(settings);
    // Before a gigabyte is fetched: is anybody there to take it?
    let known;
    try { known = (await MH.transcriber.call(where, 'jobs')).jobs.find((j) => j.key === item.key && ['queued', 'running', 'done'].includes(j.status)); } catch (e) { return e.code === 'tr-pair' ? 'pair' : 'off'; }
    off = '';
    // This worker was stopped right after the file had arrived.
    if (known) { await change(item.id, { stage: 'sent', job: known.id, status: known.status }); return ''; }
    let media = {};
    // video:start
    if (item.from === 'zoom') {
      await change(item.id, { stage: 'get' });
      media = await fetchMedia(item);
      if (media.code) { if (!stopped.has(item.id)) await failed(item.id, media.code); return ''; }
      copies.set(item.id, media.free);
    }
    // video:end
    if (stopped.has(item.id)) { freeCopy(item.id); return ''; }
    await change(item.id, { stage: 'send', began: media.began || 0 });
    const all = await chrome.storage.local.get(null);
    const store = { links: all.mhCourseLinks || {}, seen: Object.entries(all).filter(([k, v]) => k.startsWith('seen_') && v?.courseName).map(([k, v]) => ({ id: k.slice(5), name: v.courseName })) };
    const r = await askOffscreen({ type: 'local-send', item, where, store, saved: media.saved });
    // The tool deletes a recording when it is done with it, so there may be room later.
    if (r.code === 'disk') { full = (await inTurn(read)).items.filter((x) => x.stage === 'sent').length; if (full) { freeCopy(item.id); return 'room'; } }
    if (['tr-off', 'tr-pair'].includes(r.code)) return r.code === 'tr-pair' ? 'pair' : 'off'; // the copy is used again
    freeCopy(item.id);
    if (stopped.has(item.id)) { if (r.id) MH.transcriber.call(where, 'cancel', { id: r.id }).catch(() => {}); return ''; }
    if (r.ok || r.code === 'tr-exists') await change(item.id, { stage: 'sent', job: r.id || '', status: 'queued' }); else await failed(item.id, r.code || 'other');
    return '';
  }

  const freeCopy = (id) => { copies.get(id)?.(); copies.delete(id); };
  let full = 0; // how many recordings the tool had when there was no room for another

  // video:start
  // The same way as "videos", into a private file and not into Downloads.
  async function fetchMedia(item) {
    const { zoomPlayer } = MH, key = `local_${item.key}`;
    let got = { ok: false, code: 'no-video' }, began = 0;
    fetching = new AbortController();
    for (const skipDirect of [false, true]) {
      try {
        const video = await zoomPlayer.getVideo(item, fetching.signal, { skipDirect });
        began = video.info?.startEpoch || 0;
        if (await otherLecture(item, began)) { got.code = 'mismatch'; break; }
        await zoomPlayer.setReferer(new URL(item.url).origin);
        got = await askOffscreen({ type: 'video', key, url: video.url });
      } catch (e) { got = { ok: false, code: e.code }; }
      if (got.ok || stopped.has(item.id) || !['http', 'expired', 'changed'].includes(got.code)) break;
    }
    if ((await getJob('videos'))?.state !== 'running') zoomPlayer.clearReferer();
    if (!got.ok) return { code: got.code || 'other' };
    return { saved: `video_${key}.mp4`, free: () => askOffscreen({ type: 'revoke', blobUrl: got.blobUrl }), began };
  }
  // Did Zoom's link lead to another recording? The same rule as in bg/zoom.js:
  // days away from its own date, and on the date of another one we know.
  async function otherLecture(item, began) {
    const off = (r) => { const d = MH.parseDate(r.date); return d && began ? Math.abs(began - d) / 36e5 : NaN; };
    if (!(off(item) > 36)) return false;
    const known = [...(await inTurn(read)).items, ...((await chrome.storage.local.get(WANTED))[WANTED] || [])];
    return known.some((r) => r.id !== item.id && off(r) < 14);
  }
  const seenAt = new Map();
  MH.localVideoProgress = (m) => {
    if (!m.key.startsWith('local_')) return false;
    if (Date.now() - (seenAt.get(m.key) || 0) > 1000) { seenAt.set(m.key, Date.now()); setJob('local', { received: m.received, size: m.size }); }
    return true;
  };
  // video:end
  on('off-local-progress', (m) => setJob('local', { received: m.done, size: m.total }));

  // ----- How far is it -----
  async function watch() {
    const q = await inTurn(read);
    if (!q.items.some(live)) return;
    const since = await edit((x) => (x.offSince = off ? x.offSince || Date.now() : 0));
    // Half a minute is the shortest Chrome allows; an open page asks more often.
    // A tool that stays closed for hours is no reason to wake up all the time.
    await chrome.alarms.create(ALARM, { periodInMinutes: !off ? 0.5 : Date.now() - since < 36e5 ? 1 : 10 });
  }
  let polling = null;
  const poll = () => (polling = polling || pollOnce().catch((e) => console.warn('[MH] local', e)).finally(() => { polling = null; }));
  async function pollOnce() {
    const q = await inTurn(read);
    if (!q.items.some(live)) return void chrome.alarms.clear(ALARM);
    const { settings } = await strings();
    let where, jobs;
    try {
      if (!settings.localTranscriber) throw new MH.MHError('tr-off');
      where = await MH.transcriber.access(settings);
      ({ jobs } = await MH.transcriber.call(where, 'jobs'));
    } catch (e) { off = e.code === 'tr-pair' ? 'pair' : 'off'; return watch(); }
    const waited = off;
    off = '';
    for (const item of q.items.filter((x) => x.stage === 'sent')) {
      const job = jobs.find((j) => (item.job ? j.id === item.job : j.key === item.key));
      if (!job) { await failed(item.id, 'tr-gone'); continue; }
      if (job.status === 'done') await collect(where, item, job).catch((e) => (e.code === 'tr-off' ? null : failed(item.id, e.code || 'save')));
      else if (job.status === 'error' || job.status === 'missing') await failed(item.id, 'tr-failed', String(job.error || '').split('\n')[0]); // below it is what ffmpeg printed
      else if (job.status === 'stopped') await failed(item.id, 'tr-stopped');
      else await change(item.id, { job: job.id, status: job.status, phase: job.phase, progress: job.progress, eta: job.eta, notice: job.notice });
    }
    const after = await inTurn(read), room = waited !== 'room' || after.items.filter((x) => x.stage === 'sent').length < full;
    if (!room) off = 'room';
    if (room && after.items.some((x) => x.stage !== 'sent' && live(x))) pump(); else await watch();
  }
  async function collect(where, item, job) {
    const result = await MH.transcriber.call(where, 'result', { id: job.id }, { timeout: 60000 });
    if (!result.segments.length) { await failed(item.id, 'tr-empty'); } else {
      const old = await MH.idb.get('transcripts', item.id).catch(() => null); // the user's marks outlive a second transcript
      await MH.idb.put('transcripts', { ...(old?.stars && { stars: old.stars }), ...(old?.hidden && { hidden: old.hidden }), ...(old?.review && { review: old.review }), id: item.id, topic: item.topic, date: item.date, duration: item.duration, url: item.url, startEpoch: item.began || 0, text: MH.transcriber.toVtt(result.segments), source: 'local', model: result.model, at: Date.now() });
      await change(item.id, { stage: 'done', progress: 100 });
      await wanted((list) => list.filter((x) => x.id !== item.id));
    }
    await MH.transcriber.call(where, 'collected', { id: job.id }).catch(() => {});
  }
  chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) poll(); });

  // ----- Recordings Zoom has no transcript for -----
  const wanted = (fn) => inTurn(async () => {
    const before = (await chrome.storage.local.get(WANTED))[WANTED] || [], after = fn(before).slice(0, 100);
    if (after.length !== before.length || after.some((x, i) => x !== before[i])) await chrome.storage.local.set({ [WANTED]: after });
    return after;
  });
  const mine = async (id) => (await MH.idb.get('transcripts', id).catch(() => null))?.source === 'local';
  const plainRec = ({ id, topic, date, duration, url }) => ({ id: String(id), topic: String(topic || ''), date: String(date || ''), duration: String(duration || ''), url: zoomList.isRecUrl(url) ? url : '' });
  // The end of a transcripts job (bg/zoom.js). p.local: "transcribe here what
  // Zoom has no transcript for" was the question from the start. Returns how
  // many are left for the user to bring as a file.
  MH.localAfterTranscripts = async (p) => {
    const none = [];
    for (const r of p.recs) if (r.status === 'failed' && r.error === 'no-transcript' && r.url && !(await mine(r.id))) none.push(plainRec(r));
    const fresh = new Set(p.recs.map((r) => r.id));
    await wanted((list) => [...none, ...list.filter((x) => !fresh.has(x.id))]);
    if (p.local && none.length && (await add(none.map((r) => ({ ...r, from: 'zoom' })))).ok) return 0;
    return none.length;
  };

  async function add(items) {
    const { settings } = await strings();
    if (!settings.localTranscriber) return { ok: false, error: 'tr-off' };
    // The tool gets a short name for it that says nothing.
    const keyOf = async (id) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)))].map((x) => x.toString(16).padStart(2, '0')).join('');
    let list = await Promise.all(items.map(async (x) => ({ ...plainRec(x), key: await keyOf(String(x.id)), from: x.from === 'zoom' ? 'zoom' : 'file', name: MH.sanitizeFilename(x.name || `${MH.zoomStem(x)}.mp4`, 120), stage: 'wait' })));
    let can = false;
    can = true; // video-only
    list = list.filter((x) => x.from === 'file' || (can && x.url));
    if (!list.length) return { ok: false, error: 'no-link' };
    await edit((q) => {
      if (!q.items.some(live)) Object.assign(q, { id: MH.randomId(), startedAt: Date.now(), items: [] });
      q.items = [...q.items.filter((x) => live(x) || !list.some((n) => n.id === x.id)), ...list.filter((n) => !q.items.some((x) => live(x) && x.id === n.id))];
    });
    for (const x of list) stopped.delete(x.id);
    pump();
    return { ok: true, n: list.length };
  }

  async function cancel(id) {
    const gone = await edit((q) => {
      const out = q.items.filter((x) => live(x) && (!id || x.id === id));
      q.items = q.items.filter((x) => !out.includes(x));
      return out;
    });
    for (const x of gone) { stopped.add(x.id); if (x.stage === 'wait') freeCopy(x.id); }
    if (!gone.length) return;
    await askOffscreen({ type: 'local-drop', ids: gone.map((x) => x.id) });
    // video:start
    if (gone.some((x) => x.stage === 'get')) { fetching?.abort(); await askOffscreen({ type: 'video-cancel', local: true }); }
    // video:end
    const where = await MH.transcriber.access((await strings()).settings).catch(() => null);
    const jobs = where && (await MH.transcriber.call(where, 'jobs').catch(() => ({ jobs: [] }))).jobs;
    for (const x of gone) { const job = jobs?.find((j) => j.key === x.key); if (job) await MH.transcriber.call(where, 'cancel', { id: job.id }).catch(() => {}); }
    if (!(await inTurn(read)).items.some(live)) {
      chrome.alarms.clear(ALARM);
      if ((await getJob('local'))?.state === 'running') await setJob('local', { state: 'cancelled', finishedAt: Date.now() });
    }
  }

  // Again: what the tool still has goes on from its last saved part; what it
  // does not have is sent again.
  async function retry(id) {
    const item = (await inTurn(read)).items.find((x) => x.id === id && x.stage === 'failed');
    if (!item) return { ok: false, error: 'tr-gone' };
    const where = await MH.transcriber.access((await strings()).settings);
    const { jobs } = await MH.transcriber.call(where, 'jobs');
    const job = jobs.find((j) => j.key === item.key);
    if (job) await MH.transcriber.call(where, 'retry', { id: job.id });
    await edit((q) => {
      if (!q.items.some(live)) Object.assign(q, { id: MH.randomId(), startedAt: Date.now(), items: q.items.filter((x) => x.id === id) });
      Object.assign(q.items.find((x) => x.id === id), { stage: job ? 'sent' : 'wait', job: job?.id || '', status: 'queued', progress: 0, error: '', detail: '', notice: '' });
    });
    stopped.delete(id);
    pump();
    return { ok: true };
  }

  on('mh-local-ready', () => askOffscreen({ type: 'local-ready' }));
  on('mh-local-add', (m) => add(m.items));
  on('mh-local-cancel', (m) => cancel(m.id));
  on('mh-local-retry', (m) => retry(m.id));
  on('mh-local-poll', () => poll());
  on('mh-local-resume', async () => ((await MH.resumeLocal()) ? { ok: true } : { ok: false, error: 'nothing to resume' }));
  on('mh-local-forget', (m) => wanted((list) => list.filter((x) => x.id !== m.id)));

  // The tool goes on without a browser. A file that was only chosen is gone
  // when the page that held it is; it has to be chosen again.
  MH.resumeLocal = async () => {
    const q = await inTurn(read);
    if (!q.items.some(live)) return false;
    if (!(await chrome.offscreen.hasDocument())) for (const x of q.items) if (x.from === 'file' && ['wait', 'send'].includes(x.stage)) await failed(x.id, 'tr-file');
    await setJob('local', { state: 'running' });
    await poll();
    pump();
    return true;
  };
})(self.MH = self.MH || {});
