// A language model on the user's own computer, through Ollama (ollama.com).
// Only loopback addresses are accepted: what is written here never leaves the
// computer. Works in pages and in the offscreen document.
(function (MH) {
  'use strict';
  const { MHError } = MH;
  const LOCAL = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{2,5})?$/;
  // cfg: what is used, want: what was chosen ('' = the best there is, which status() finds)
  let cfg = { url: 'http://127.0.0.1:11434', model: '', embedModel: '' }, want = { model: '', embedModel: '' };

  // Tried on Hebrew lectures. Very small models answer fast and wrong.
  const RECOMMENDED = { chat: 'gemma3:4b', embed: 'embeddinggemma' };
  const isEmbed = (m) => (m.capabilities ? m.capabilities.includes('embedding') : /embed|bge|e5|minilm/i.test(m.name));

  // Ollama lists models that run on its servers beside those on the computer,
  // and passes the text on to them. They do not exist for us, under any name.
  const isCloud = (m) => !!(m.remote_host || m.remote_model) || /[-:]cloud(?::latest)?$/i.test(m.name || '');
  const sameName = (a, b) => String(a).replace(/:latest$/, '') === String(b).replace(/:latest$/, '');
  const installed = async (options) => (await (await call('/api/tags', null, options)).json()).models || [];
  // Before any text is sent: a copy of a cloud model can have any name, and only the list tells.
  async function onlyHere(name, signal) {
    if (isCloud({ name }) || (await installed({ signal, quiet: 20000 })).some((m) => sameName(m.name, name) && isCloud(m))) throw new MHError('ai-cloud', `${name} runs in the cloud`);
  }

  function configure({ url, model, embedModel } = {}) {
    url = String(url || cfg.url).replace(/\/+$/, '');
    if (!LOCAL.test(url)) throw new MHError('ai-url', 'only an address on this computer');
    // The same choice again keeps the model that was found for it: a tab that is
    // opened prepares anew while a question from another tab is on its way.
    const next = { model: model ?? want.model, embedModel: embedModel ?? want.embedModel }, now = (k) => (url === cfg.url && next[k] === want[k] && cfg[k]) || next[k];
    cfg = { url, model: now('model'), embedModel: now('embedModel') }; want = next;
  }

  // ----- Permission and header (pages and the service worker) -----
  const permission = () => ({ origins: [`http://${new URL(cfg.url).hostname}/*`] });
  // Ollama refuses requests that say they come from an extension. The rule
  // touches only this extension's own requests to this computer.
  const RULE_ID = 9031;
  async function prepare(settings) {
    configure({ url: settings.aiUrl, model: settings.aiModel, embedModel: settings.aiEmbedModel });
    if (!(await chrome.permissions.contains(permission()))) return false;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [RULE_ID],
      addRules: [{
        id: RULE_ID, priority: 1,
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'set', value: cfg.url }] },
        condition: { urlFilter: `|${cfg.url}/`, initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest'] },
      }],
    });
    return true;
  }
  const allow = () => chrome.permissions.request(permission()); // from a click only

  // ----- Requests -----
  // A model may think for minutes before the first word, so the only limit is
  // on silence.
  async function call(path, body, { signal, quiet = 10 * 60000 } = {}) {
    if (signal?.aborted) throw new MHError('cancelled');
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    signal?.addEventListener('abort', stop, { once: true }); // stays on: it also ends an answer that is still arriving
    const timer = setTimeout(stop, quiet);
    let res;
    try {
      res = await fetch(cfg.url + path, { credentials: 'omit', signal: ctl.signal, ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    } catch (e) {
      if (signal?.aborted) throw new MHError('cancelled');
      throw new MHError('ai-server', String(e?.message || e));
    } finally { clearTimeout(timer); }
    if (res.ok) return res;
    const text = await MH.bodyText(res).catch(() => '');
    let error = text; try { error = JSON.parse(text).error || text; } catch {}
    if (res.status === 403) throw new MHError('ai-blocked', 'Ollama refused the request');
    if (res.status === 404 && /model/i.test(error)) throw new MHError('ai-model', error);
    throw failure(error || `HTTP ${res.status}`);
  }
  // Ollama explains problems in English sentences. When the system kills the
  // model for lack of memory, all it says is "unexpected EOF".
  function failure(text) {
    const code = /newer version/i.test(text) ? 'ai-old' : /memory|out of vram|unexpected eof|runner (?:process )?(?:has |is )?(?:terminated|no longer|crash)|signal: killed/i.test(text) ? 'ai-memory' : /no space left|disk (?:is )?full/i.test(text) ? 'ai-disk'
      : /file does not exist|not found/i.test(text) ? 'ai-model' : /dial tcp|no such host|registry|timeout|max retries/i.test(text) ? 'ai-pull' : 'ai-server';
    return new MHError(code, text);
  }
  // Newline-delimited JSON, one object at a time. `on` returns false to stop.
  async function lines(res, on, { signal, quiet = 10 * 60000 } = {}) {
    const dec = new TextDecoder(), ENOUGH = {};
    let rest = '';
    const take = (line) => {
      if (!line.trim()) return;
      let o; try { o = JSON.parse(line); } catch { throw new MHError('ai-server', 'not an answer of Ollama'); }
      if (o.error) throw failure(o.error);
      if (on(o) === false) throw ENOUGH;
    };
    try {
      await MH.eachChunk(res, async (c) => {
        if (signal?.aborted) throw new MHError('cancelled');
        const parts = (rest + dec.decode(c, { stream: true })).split('\n');
        rest = parts.pop();
        parts.forEach(take);
      }, quiet);
      take(rest);
    } catch (e) {
      if (e === ENOUGH) return;
      if (signal?.aborted) throw new MHError('cancelled');
      // Ollama was closed in the middle: the browser reports a network error.
      throw e.code?.startsWith('ai-') ? e : new MHError('ai-server', String(e?.message || e));
    }
  }

  // -> { state: 'no-permission' | 'no-server' | 'blocked' | 'no-model' | 'ready', version, models, model, embedModel, cloud }
  // cloud: names of models that are listed and never used
  async function status() {
    if (globalThis.chrome?.permissions && !(await chrome.permissions.contains(permission()))) return { state: 'no-permission', models: [] };
    let version, tags;
    try {
      version = (await (await call('/api/version', null, { quiet: 4000 })).json()).version;
      tags = await installed({ quiet: 8000 });
    } catch (e) { return { state: e.code === 'ai-blocked' ? 'blocked' : 'no-server', models: [], error: e.message }; }
    const cloud = tags.filter(isCloud).map((m) => m.name), models = tags.filter((m) => !isCloud(m)).map((m) => ({ name: m.name.replace(/:latest$/, ''), size: m.size, params: m.details?.parameter_size || '', capabilities: m.capabilities }));
    const embeds = models.filter(isEmbed), chats = models.filter((m) => !isEmbed(m));
    const pick = (list, wanted, first) => (list.find((m) => m.name === wanted) || list.find((m) => m.name === first) || [...list].sort((a, b) => b.size - a.size)[0])?.name || '';
    const model = pick(chats, want.model, RECOMMENDED.chat), embedModel = pick(embeds, want.embedModel, RECOMMENDED.embed);
    cfg = { ...cfg, model, embedModel };
    return { state: model ? 'ready' : 'no-model', version, models, model, embedModel, cloud };
  }

  // onProgress({ status, done, total }) in bytes
  async function pull(name, onProgress, signal) {
    if (isCloud({ name })) throw new MHError('ai-cloud', `${name} runs in the cloud`);
    const res = await call('/api/pull', { model: name, stream: true }, { signal });
    const parts = new Map(); // a model comes in several files
    let last = '';
    await lines(res, (o) => {
      last = o.status;
      if (o.total) parts.set(o.digest, [o.completed || 0, o.total]);
      const sum = (i) => [...parts.values()].reduce((n, x) => n + x[i], 0);
      onProgress?.({ status: o.status, done: sum(0), total: sum(1) });
    }, { signal });
    if (last !== 'success') throw new MHError('ai-server', last || 'stopped');
  }
  async function remove(name) {
    const res = await fetch(`${cfg.url}/api/delete`, { method: 'DELETE', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name }) }).catch((e) => { throw new MHError('ai-server', e.message); });
    if (!res.ok && res.status !== 404) throw new MHError(res.status === 403 ? 'ai-blocked' : 'ai-server', `HTTP ${res.status}`);
  }

  // Ollama keeps every finished conversation in memory, 600-900 MB for one part
  // of a lecture and up to 8 GB in all, next to the model itself. Unloading the
  // model is the only way to get that back; it is loaded again when needed.
  const unload = () => call('/api/generate', { model: cfg.model, keep_alive: 0 }, { quiet: 20000 }).then((r) => r.text()).catch(() => {});

  // The beginning of a JSON answer that was cut off, closed at the last whole
  // value: four of five sections are better than none.
  function salvage(text) {
    const from = text.search(/[{[]/), open = [];
    let quoted = false, whole = '';
    for (let i = from; i >= 0 && i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c === '\\') i++; else quoted = c !== '"'; continue; }
      const keep = (end) => { whole = text.slice(from, end) + [...open].reverse().join(''); };
      if (c === '"') quoted = true;
      else if (c === '{' || c === '[') { open.push(c === '{' ? '}' : ']'); keep(i + 1); }
      else if (c === '}' || c === ']') { open.pop(); keep(i + 1); if (!open.length) break; }
      else if (c === ',') keep(i);
    }
    try { return JSON.parse(whole); } catch { return undefined; }
  }
  // Small models sometimes fall into a loop and repeat one line, or blanks,
  // until the limit. On a laptop that is minutes of waiting for nothing.
  function looping(text) {
    if (text.length < 160) return false;
    if (/\s{80}$/.test(text)) return true;
    // The same words five times in a row.
    for (let n = 8; n <= 160 && n * 5 <= text.length; n++) if (n * 5 >= 120 && text.slice(-n * 4) === text.slice(-n * 5, -n)) return true;
    // Lists of similar objects end alike ("effort": "medium"} ]), so what
    // counts is words that come back, not the frame around them.
    const words = (s) => s.replace(/"[a-z_]+"\s*:|[{}[\]",\s]+/gi, ' ').replace(/ +/g, ' ');
    const before = words(text.slice(-1400)), end = before.slice(-48);
    return text.length > 600 && /(?:\S+ ){4}/.test(end) && before.split(end).length > 5;
  }

  // `schema` (JSON schema) makes the model answer in that exact form; the
  // parsed object comes back as `data`. `cut` = the answer did not reach its
  // end (then `data` holds what did arrive).
  async function chat({ system, prompt, messages, schema, onText, signal, temperature = 0.2, context = 8192, limit = 1500 }) {
    const { model } = cfg;
    if (!model) throw new MHError('ai-model', 'no model');
    await onlyHere(model, signal);
    const res = await call('/api/chat', {
      model, stream: true, think: false, keep_alive: '15m', ...(schema ? { format: schema } : {}),
      options: { temperature, num_ctx: context, num_predict: limit },
      messages: [...(system ? [{ role: 'system', content: system }] : []), ...(messages || []), ...(prompt ? [{ role: 'user', content: prompt }] : [])],
    }, { signal });
    let raw = '', end = null, stuck = false;
    // Some models think aloud inside the answer even when told not to.
    const clean = () => raw.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '').trimStart();
    await lines(res, (o) => {
      if (o.message?.content) { raw += o.message.content; onText?.(clean()); stuck = looping(raw); }
      if (o.done) end = o;
      return !stuck;
    }, { signal });
    if (!end && !stuck) throw new MHError('ai-server', 'the answer stopped in the middle');
    const text = clean().trimEnd();
    const out = { text, cut: stuck || end?.done_reason === 'length', tokensIn: end?.prompt_eval_count || 0, tokensOut: end?.eval_count || 0, seconds: (end?.total_duration || 0) / 1e9,
      speed: end?.eval_duration ? { in: end.prompt_eval_count / ((end.prompt_eval_duration || 1e9) / 1e9), out: end.eval_count / (end.eval_duration / 1e9) } : null }; // tokens a second
    if (schema) {
      try { out.data = JSON.parse(text); } catch { out.data = salvage(text); out.cut = true; }
      if (out.data === undefined) throw new MHError('ai-answer', 'the answer was cut or malformed');
    } else if (!text) throw new MHError('ai-answer', 'an empty answer');
    return out;
  }

  // -> Float32Array per text, length 1, so a dot product is the similarity.
  // EmbeddingGemma was trained with these words in front.
  async function embed(texts, { query = false, signal } = {}) {
    const { embedModel: model } = cfg;
    if (!model) throw new MHError('ai-model', 'no search model');
    await onlyHere(model, signal);
    const gemma = /embeddinggemma/.test(model);
    const input = texts.map((x) => (gemma ? (query ? `task: search result | query: ${x}` : `title: none | text: ${x}`) : x));
    const out = [];
    for (let i = 0; i < input.length; i += 16) {
      if (signal?.aborted) throw new MHError('cancelled');
      const part = input.slice(i, i + 16);
      const r = await (await call('/api/embed', { model, input: part, truncate: true, keep_alive: '15m' }, { signal })).json().catch(() => ({}));
      if (r.embeddings?.length !== part.length) throw signal?.aborted ? new MHError('cancelled') : new MHError('ai-server', 'no vectors');
      for (const v of r.embeddings) { const n = Math.hypot(...v) || 1; out.push(Float32Array.from(v, (x) => x / n)); }
    }
    return out;
  }

  // How many characters ai/summary.js works on at once, for a text of so many.
  const partSize = (chars) => (chars < 16000 ? 2500 : 3900);
  // Cuts are made where the topic changes, so real parts are smaller than that
  // (counted on eleven lectures and on several of them in a row).
  const partCount = (chars) => Math.max(1, Math.round(chars / (chars < 16000 ? 2000 : 2700)));
  // How long a summary of so much text takes, in minutes. Measured on Hebrew
  // lectures with gemma3: 0.42 tokens a character and 700 for the requests to
  // read, and 720 to write for every part. Rounded up: finishing early is fine.
  function minutes(chars, speed) {
    if (!speed?.in || !speed?.out) return 0;
    const parts = partCount(chars);
    return Math.max(1, Math.ceil(((chars * 0.42 + parts * 700) / speed.in + parts * 720 / speed.out) / 60));
  }
  // Rough, and on the safe side for Hebrew (about 2 characters per token).
  const tokens = (text) => Math.ceil(String(text).length / 2);

  MH.ai = { RECOMMENDED, salvage, looping, configure, prepare, allow, status, pull, remove, unload, chat, embed, tokens, partSize, partCount, minutes, get config() { return { ...cfg }; } };
})(self.MH = self.MH || {});
