import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH } from './_load.mjs';
const MH = loadMH('lib/util.js', 'lib/net.js', 'lib/transcript.js', 'lib/transcriber.js');

// What the browser would do: a tool on port 8765, and nothing else.
function world({ replies = {}, allowed = true, stored = {} } = {}) {
  const calls = [];
  globalThis.chrome = {
    storage: { local: { get: async (k) => (k in stored ? { [k]: stored[k] } : {}), set: async (x) => { Object.assign(stored, x); } } },
    permissions: { contains: async (p) => { calls.push(p.origins[0]); return allowed; } },
  };
  globalThis.fetch = async (url, o) => {
    const action = url.split('/ext/')[1], [status, data] = replies[action] || [0];
    calls.push({ url, auth: o.headers.Authorization, body: JSON.parse(o.body) });
    if (!status) throw new TypeError('Failed to fetch');
    return { ok: status === 200, status, json: async () => data };
  };
  return { calls, stored };
}
const on = { localTranscriber: true, transcriberUrl: 'http://127.0.0.1:8765/' };
const hello = [200, { ok: true, app: 'moodle-hoarder-transcriber', version: '0.3.0', paired: true }];

test('the segments come back from the VTT as they were', () => {
  const vtt = MH.transcriber.toVtt([{ start: 0.5, end: 2.25, text: ' אם a < b & c ' }, { start: 3, end: 1, text: 'סוף לפני התחלה' }, { start: 3725.0004, end: 3726, text: 'אחרי שעה' }, { start: 5, end: 6, text: '  ' }, null]);
  assert.match(vtt, /^WEBVTT\n\n1\n00:00:00\.500 --> 00:00:02\.250\n/);
  const cues = MH.parseTranscript(vtt);
  assert.deepEqual(cues.map((c) => [c.start, c.end, c.text]), [[0.5, 2.25, 'אם a < b & c'], [3, 3, 'סוף לפני התחלה'], [3725, 3726, 'אחרי שעה']]);
  assert.equal(MH.transcriber.toVtt('nonsense'), 'WEBVTT\n\n');
});
test('only an address on this computer is asked', async () => {
  const { calls } = world({ replies: { hello } });
  for (const url of ['https://example.com', 'http://127.0.0.1.example.com:80', 'http://user@127.0.0.1:8765', 'http://127.0.0.1:8765/x', 'http://192.168.1.2:8765', '']) assert.equal((await MH.transcriber.status({ ...on, transcriberUrl: url })).state, 'bad-url', url);
  assert.deepEqual(calls, []);
});
test('what is missing until it works', async () => {
  const state = async (w, settings = on) => { world(w); return (await MH.transcriber.status(settings)).state; };
  assert.equal(await state({}, { ...on, localTranscriber: false }), 'off');
  assert.equal(await state({ allowed: false }), 'no-permission');
  assert.equal(await state({}), 'no-server');
  assert.equal(await state({ replies: { hello: [200, {}] } }), 'no-server');
  assert.equal(await state({ replies: { hello: [200, { ok: true, app: 'other' }] } }), 'other-program');
  assert.equal(await state({ replies: { hello: [200, { ...hello[1], paired: false }] } }), 'not-paired');
  assert.equal(await state({ replies: { hello, status: [200, { ok: true, missing: ['numpy'] }] } }), 'not-installed');
  assert.equal(await state({ replies: { hello, status: [200, { ok: true, missing: [] }] } }), 'ready');
});
test('the key belongs to its address and is sent nowhere else', async () => {
  const { calls, stored } = world({ replies: { pair: [200, { ok: true, token: 'secret' }], jobs: [200, { ok: true, jobs: [] }] } });
  await MH.transcriber.pair(on, ' 123 456 ');
  assert.deepEqual(calls.at(-1).body, { code: '123456' });
  assert.deepEqual(stored.mhTranscriberToken, { 'http://127.0.0.1:8765': 'secret' });
  await MH.transcriber.call(await MH.transcriber.access(on), 'jobs');
  assert.equal(calls.at(-1).auth, 'Bearer secret');
  await MH.transcriber.call(await MH.transcriber.access({ ...on, transcriberUrl: 'http://127.0.0.1:9000' }), 'jobs');
  assert.equal(calls.at(-1).auth, undefined);
});
test('answers of the tool become codes that have a text', async () => {
  for (const [reply, code] of [[[401, { error: 'not-paired' }], 'tr-pair'], [[403, { error: 'wrong-code' }], 'tr-code'], [[507, { error: 'אין מקום' }], 'disk'], [[413, { error: 'too-big' }], 'tr-big'], [[409, { error: 'exists' }], 'tr-exists'], [[403, { error: 'forbidden' }], 'tr-refused'], [[500, {}], 'tr-off'], [[0], 'tr-off']]) {
    world({ replies: { x: reply } });
    assert.equal(await MH.transcriber.call({ url: 'http://127.0.0.1:8765' }, 'x').then(() => '', (e) => e.code), code);
  }
});
