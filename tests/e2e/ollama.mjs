// A stand-in for Ollama: the same addresses, statuses and error texts as the
// real server (0.40), with answers the test decides.
//   const o = await startOllama({ answer: (body, n) => 'text' | { json: 1 } })
//   await b.evalSw((url) => updateSetting('aiUrl', url), o.url)      (and aiEnabled)
//   launch({ grant: ['http://127.0.0.1/*'] })                        gives the permission
// Change `o.state` while it runs:
//   answer   function (body, n), one value, or a list used in order (the last repeats).
//            Without one: a valid filled-in object for a schema, else a short sentence
//   mode     '' | 'forbidden' | 'memory' | 'crash' (the model process is killed) | 'cut' (dies in mid-answer) | 'silent'
//            (ends without the closing line) | 'garbage' | 'pull-fail'
//   load     ms before the first word (loading a model), chunk: ms between pieces
//   models   what is installed; requests: every body that came in, by address
import http from 'node:http';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const model = (name, size = 3.3e9, capabilities = ['completion', 'vision'], params = '4.3B') => ({ name: /:/.test(name) ? name : `${name}:latest`, model: name, size, digest: 'x', details: { family: 'gemma3', parameter_size: params }, capabilities });
export const MODELS = { chat: model('gemma3:4b'), small: model('gemma3:1b', 8.1e8, ['completion'], '999.89M'), embed: model('embeddinggemma', 6.2e8, ['embedding'], '307.58M'),
  // Listed like the others, and runs on the servers of Ollama. A copy of it can have any name.
  cloud: { ...model('gpt-oss:120b-cloud', 384, ['completion', 'tools', 'thinking'], '116.8B'), remote_host: 'https://ollama.com:443', remote_model: 'gpt-oss:120b' } };

// The smallest honest answer to a JSON schema: every required field filled.
export function fromSchema(s, words = ['מושג', 'הסבר', 'דוגמה', 'נושא'], at = { n: 0 }) {
  if (s.enum) return s.enum[0];
  const type = Array.isArray(s.type) ? s.type[0] : s.type;
  if (type === 'object') return Object.fromEntries(Object.entries(s.properties || {}).map(([k, v]) => [k, fromSchema(v, words, at)]));
  if (type === 'array') return Array.from({ length: Math.max(s.minItems || 1, 1) }, () => fromSchema(s.items || { type: 'string' }, words, at));
  if (type === 'integer' || type === 'number') return s.minimum || 0;
  if (type === 'boolean') return true;
  const i = at.n++;
  return `${words[i % words.length]} ${words[(i * 3 + 1) % words.length]} ${i + 1}`;
}

// Answers for the study tools, made of sentences that really are in the text
// between <<< and >>>, so that they survive the check against the source:
//   startOllama({ answer: studyAnswer })
export function studyAnswer(body) {
  if (!body.format) return undefined;
  const text = (body.messages.map((m) => m.content).join('\n').match(/<<<\n([\s\S]*?)\n>>>/) || [])[1] || body.messages.at(-1).content;
  const lines = text.split(/(?<=[^\s.]{2}[.!?])\s+|\n/).map((x) => x.trim()).filter((x) => x.split(' ').length > 4 && !x.endsWith('?'));
  let n = 0;
  const next = () => lines[n++ % lines.length] || text.slice(0, 80);
  const word = (x) => x.split(' ').find((w) => w.length > 4) || x.split(' ')[0];
  const fill = (s, key) => {
    if (s.type === 'object') return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, fill(v, k)]));
    if (s.type === 'array') return Array.from({ length: Math.min(s.maxItems ?? 3, Math.max(s.minItems || 0, 3)) }, () => fill(s.items, key));
    if (s.type === 'integer') return s.minimum || 1;
    if (['title', 'term'].includes(key)) return next().split(' ').slice(0, 3).join(' ');
    if (key === 'right') return next().split(' ').slice(0, 4).join(' ');
    if (key === 'wrong') return `תשובה אחרת ${++n} ${word(next())}`;
    if (['q', 'front', 'question'].includes(key)) return `מה נכון לומר על ${next().split(' ').slice(0, 6).join(' ')}?`;
    return next();
  };
  const out = fill(body.format);
  // The check of a quiz: the answers the source gives.
  if (out.results) { const qs = body.messages.at(-1).content.split(/\n(?=\d+\. )/).slice(1); out.results = qs.map((q, i) => ({ question: i + 1, answers: [Number((q.split('\n').find((l) => /^\s*\(\d\)/.test(l) && !/תשובה אחרת/.test(l)) || '(1)').match(/\((\d)\)/)[1])] })); }
  return out;
}

// The same words give near vectors, so search by meaning can be tested.
export function vectorOf(text, size = 64) {
  const v = new Array(size).fill(0);
  for (const w of String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((x) => x.length > 1)) {
    let h = 2166136261;
    for (const c of w.replace(/^[והבלכמש](?=.{3})/, '')) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
    v[h % size] += 1; v[(h >>> 8) % size] += 0.5;
  }
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

// Like the real one, which turns the schema into a grammar before anything else.
function badSchema(x, path = '#') {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return `${path}: schema must be an object`;
  if (!['object', 'array', 'string', 'integer', 'number', 'boolean'].includes(x.type)) return `${path}: unrecognized type`;
  if (x.pattern !== undefined && !/^\^[\s\S]*\$$/.test(x.pattern)) return `${path}: pattern must start with ^ and end with $`;
  if (x.type === 'array') return badSchema(x.items, `${path}/items`);
  for (const [k, v] of Object.entries(x.properties || {})) { const bad = badSchema(v, `${path}/properties/${k}`); if (bad) return bad; }
  return '';
}

export async function startOllama(options = {}) {
  const state = { version: '0.40.0', models: [MODELS.chat, MODELS.embed], mode: '', answer: undefined, load: 0, chunk: 0, pieces: 12, pullSteps: 6, requests: { chat: [], embed: [], pull: [], delete: [], unload: [] }, dropped: 0, ...options };
  const sockets = new Set();
  const find = (name) => state.models.find((m) => m.name === name || m.name === `${name}:latest`);

  async function chat(body, res, gone) {
    const n = state.requests.chat.push(body) - 1;
    if (!find(body.model)) return json(res, 404, { error: `model '${body.model}' not found` });
    const bad = body.format && body.format !== 'json' && badSchema(body.format);
    if (bad) return json(res, 500, { error: `Field 'json_schema': JSON schema conversion failed:\nJSON schema error at ${bad}` });
    if (state.mode === 'memory') return json(res, 500, { error: 'model requires more system memory (5.6 GiB) than is available (3.1 GiB)' });
    let a = typeof state.answer === 'function' ? await state.answer(body, n) : Array.isArray(state.answer) ? state.answer[Math.min(n, state.answer.length - 1)] : state.answer;
    if (a === undefined) a = body.format ? fromSchema(body.format) : 'זו תשובה קצרה בעברית.';
    let done_reason = 'stop';
    if (a?.cut) { done_reason = 'length'; a = a.cut; } // { cut: '{"a": "half an ans' }
    const thinking = a?.thinking; if (thinking) a = a.text; // { thinking, text }: a model that thinks aloud
    const text = typeof a === 'string' ? a : JSON.stringify(a);
    await sleep(state.load);
    if (gone()) return;
    const at = () => new Date().toISOString();
    if (body.stream === false) return json(res, 200, { model: body.model, message: { role: 'assistant', content: text }, done: true, done_reason, prompt_eval_count: 100, eval_count: 20, total_duration: 1e9, eval_duration: 5e8 });
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    const line = (o) => res.write(JSON.stringify({ model: body.model, created_at: at(), ...o }) + '\n');
    if (thinking) line({ message: { role: 'assistant', content: '', thinking }, done: false });
    const size = Math.max(1, Math.ceil(text.length / state.pieces));
    for (let i = 0; i < text.length; i += size) {
      if (gone()) return;
      if (state.mode === 'cut' && i >= text.length / 2) return res.destroy();
      if (state.mode === 'crash' && i >= text.length / 2) { state.crashed = (state.crashed || 0) + 1; res.write('{"error":"an error was encountered while running the model: unexpected EOF"}\n'); return res.end(); }
      if (state.mode === 'garbage' && i) { res.write('<html>not json\n'); break; }
      line({ message: { role: 'assistant', content: text.slice(i, i + size) }, done: false });
      await sleep(state.chunk);
    }
    if (state.mode !== 'silent') line({ message: { role: 'assistant', content: '' }, done: true, done_reason, total_duration: 2e9, load_duration: 1e8, prompt_eval_count: Math.ceil(JSON.stringify(body.messages).length / 2), prompt_eval_duration: 1e9, eval_count: Math.ceil(text.length / 2), eval_duration: 1e9 });
    res.end();
  }

  async function pull(body, res, gone) {
    state.requests.pull.push(body);
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    const line = (o) => res.write(JSON.stringify(o) + '\n');
    line({ status: 'pulling manifest' });
    if (state.mode === 'pull-fail') { line({ error: 'pull model manifest: file does not exist' }); return res.end(); }
    const total = 3.3e9, digest = 'sha256:aeda25e63ebd';
    for (let i = 1; i <= state.pullSteps; i++) {
      if (gone()) return;
      line({ status: 'pulling aeda25e63ebd', digest, total, completed: Math.round(total * i / state.pullSteps) });
      await sleep(state.chunk);
    }
    line({ status: 'pulling 0f8d3e2c1b4a', digest: 'sha256:0f8d3e2c1b4a', total: 358, completed: 358 }); // small files come last
    line({ status: 'verifying sha256 digest' }); line({ status: 'writing manifest' });
    const known = Object.values(MODELS).find((m) => m.name.replace(/:latest$/, '') === body.model.replace(/:latest$/, ''));
    if (!find(body.model)) state.models.push(known || model(body.model));
    line({ status: 'success' });
    res.end();
  }

  function json(res, status, body) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); }

  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    let closed = false;
    res.on('close', () => { if (!res.writableFinished && !closed) { closed = true; state.dropped++; } });
    const gone = () => closed || res.destroyed;
    // The real one answers only pages it knows; an extension is not one of them.
    if (state.mode === 'forbidden' || /^(?:chrome-extension|https):/.test(req.headers.origin || '')) { res.writeHead(403); return res.end(); }
    try {
      switch (`${req.method} ${req.url}`) {
        case 'GET /api/version': return json(res, 200, { version: state.version });
        case 'GET /api/tags': return json(res, 200, { models: state.models });
        case 'POST /api/chat': return await chat(body, res, gone);
        case 'POST /api/pull': return await pull(body, res, gone);
        case 'POST /api/generate': state.requests.unload.push(body); return json(res, 200, { model: body.model, response: '', done: true, done_reason: 'unload' }); // only used to unload
        case 'POST /api/embed': {
          state.requests.embed.push(body);
          if (!find(body.model)) return json(res, 404, { error: `model '${body.model}' not found` });
          if (state.mode === 'memory') return json(res, 500, { error: 'model requires more system memory (5.6 GiB) than is available (3.1 GiB)' });
          return json(res, 200, { model: body.model, embeddings: [].concat(body.input).map((x) => vectorOf(x)) });
        }
        case 'DELETE /api/delete': {
          state.requests.delete.push(body);
          const m = find(body.model);
          if (!m) return json(res, 404, { error: `model '${body.model}' not found` });
          state.models = state.models.filter((x) => x !== m);
          res.writeHead(200); return res.end();
        }
        default: res.writeHead(404); return res.end('404 page not found');
      }
    } catch (e) { if (!res.headersSent) json(res, 500, { error: String(e?.message || e) }); else res.destroy(); }
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  let port = 0;
  const listen = () => new Promise((ok, bad) => { server.once('error', bad); server.listen(port, '127.0.0.1', () => { port = server.address().port; ok(); }); });
  const stop = () => new Promise((ok) => { for (const s of sockets) s.destroy(); server.close(() => ok()); });
  await listen();
  return {
    state, get url() { return `http://127.0.0.1:${port}`; }, get port() { return port; },
    stop,           // the program was closed ...
    start: listen,  // ... and opened again on the same port
    close: stop,
  };
}
