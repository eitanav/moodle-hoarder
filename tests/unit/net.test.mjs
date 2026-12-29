import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMH, ALL } from './_load.mjs';
const MH = loadMH(...ALL);

test('a connection that goes silent is dropped, not waited for', async () => {
  const silent = () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([97])); } }));
  let got = 0;
  await assert.rejects(MH.eachChunk(silent(), (c) => { got += c.length; }, 50), { code: 'network' });
  assert.equal(got, 1);
  await assert.rejects(MH.bodyBlob(silent(), 50), { code: 'network' });
});
test('bodies arrive whole, with their type', async () => {
  const big = new Uint8Array(20e6).fill(7);
  const blob = await MH.bodyBlob(new Response(big, { headers: { 'Content-Type': 'image/png' } }));
  assert.equal(blob.size, 20e6); assert.equal(blob.type, 'image/png');
  assert.equal(await MH.bodyText(new Response('\ufeffשלום')), 'שלום');
});
