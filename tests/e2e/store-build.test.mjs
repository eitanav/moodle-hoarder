import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from './harness.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));

test('the store package loads and works without the developer parts', async () => {
  execFileSync('node', ['scripts/build-store.mjs'], { cwd: root });
  const b = await launch({ dir: root + 'dist/store/' });
  try {
    const errors = [];
    const p = await b.popup(await b.open('https://moodlearn.ariel.ac.il/course/view.php?id=101'));
    await p.locator('#actions .btn.primary:not([disabled])').click();
    assert.equal((await b.job('course')).state, 'done');
    for (const f of ['options.html', 'study.html']) {
      const page = await b.context.newPage();
      page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(`chrome-extension://${b.id}/${f}`); await sleep(500);
      if (f === 'options.html') assert.equal(await page.locator('#dev').count(), 0);
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(b.logs.filter((l) => /crash|sw error/.test(l)), []);
    assert.ok(!b.state.hits.some((h) => /github/.test(h)));
  } finally { await b.close(); }
});
