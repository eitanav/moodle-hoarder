// The extension against a real Moodle (see seed.php) instead of the mock.
//   MH_MOODLE=http://127.0.0.1:8081 node --test tests/real/*.test.mjs
import { launch } from '../e2e/harness.mjs';
export const SITE = 'https://moodlearn.ariel.ac.il';
export const MOODLE = process.env.MH_MOODLE || '';

export async function login(b, user = 'student') {
  const p = await b.open(`${SITE}/login/index.php`);
  await p.waitForLoadState('networkidle'); // Moodle's own scripts touch the form while loading
  await p.fill('#username', user);
  await p.fill('#password', user);
  await Promise.all([p.waitForURL((u) => !/\/login\//.test(u.pathname), { timeout: 30000 }), p.click('#loginbtn')]);
  return p;
}
export async function withMoodle(fn, { user = 'student', ...options } = {}) {
  const b = await launch({ moodle: MOODLE || 'http://127.0.0.1:8081', ...options });
  try { return await fn(b, user && await login(b, user)); } catch (e) { e.message += `\n${b.logs.slice(-8).join('\n')}`; throw e; } finally { await b.close(); }
}
