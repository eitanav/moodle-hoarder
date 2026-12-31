// The tab "assignments" against a real Moodle: its timeline, one assignment
// with its dates, and the months of its calendar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withMoodle, MOODLE } from './real.mjs';
import { until } from '../e2e/harness.mjs';

const plain = (s) => s.replace(/[\u200e\u200f\u2066-\u2069]/g, '');

test('assignments and exam dates from a real Moodle', { skip: !MOODLE }, () => withMoodle(async (b) => {
  const p = await b.context.newPage(), crashed = [];
  p.on('pageerror', (e) => crashed.push(e.message));
  await p.goto(`chrome-extension://${b.id}/study.html#tasks`);
  await p.click('.empty .btn.primary');
  await p.locator('.tk-row', { hasText: 'זיכרון עבודה' }).waitFor();
  const row = plain(await p.locator('.tk-row', { hasText: 'זיכרון עבודה' }).innerText());
  await p.locator('.tk-row', { hasText: 'זיכרון עבודה' }).click();
  await p.locator('.tk-facts').waitFor();
  const page = plain(await p.locator('main').innerText());
  for (const x of ['3-4 עמודים', '20%', 'הצעה']) assert.ok(page.includes(x), `${x} in ${page}`);
  // The list and the page of the assignment give the same moment.
  const time = row.match(/בשעה (\d\d:\d\d)/)[1];
  assert.ok(plain(await p.locator('.tk-meta').innerText()).includes(time), time);

  await p.goto(`chrome-extension://${b.id}/study.html#plan`);
  await p.click('.empty .btn.primary');
  await p.locator('.pl-line .btn', { hasText: 'ביומן של המודל' }).click();
  await until(async () => await p.locator('.pl-found').count() || /לא נמצאו מבחנים/.test(await p.locator('main').innerText()), 'the calendar answers');
  assert.equal(await p.locator('main [role=alert]').count(), 0);
  assert.deepEqual(crashed, []);
}));
