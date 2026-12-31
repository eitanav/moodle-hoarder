// Tells the worker that a Moodle page was opened and whether someone is logged
// in there. Registered only while that matters (bg/session.js): the user asked
// to stay connected, or a download waits for a login.
chrome.runtime.sendMessage({
  type: 'mh-page',
  at: performance.timeOrigin, // it may have been open for hours, and the session over since
  cfg: [...document.scripts].find((s) => s.text.includes('M.cfg'))?.text.slice(0, 50000) || '',
  loggedIn: !!document.querySelector('a[href*="/login/logout.php"]') && !document.body.classList.contains('notloggedin') && !/^page-login/.test(document.body.id),
  form: !!document.querySelector('form[action*="/login/"] input[type="password"]'),
}).catch(() => {});
