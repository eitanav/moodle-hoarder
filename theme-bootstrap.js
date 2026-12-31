// Runs before the first paint so a page never flashes in the wrong colours:
//   data-mode="light|dark"  what is drawn    data-theme  what the user chose
//   data-campus             whose colours (lib/campus.js)
try {
  const root = document.documentElement, theme = localStorage.getItem('mh-theme');
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const setMode = () => { const own = root.dataset.theme; root.dataset.mode = own === 'light' || own === 'dark' ? own : dark.matches ? 'dark' : 'light'; };
  root.dataset.theme = theme === 'light' || theme === 'dark' ? theme : 'auto';
  setMode();
  dark.addEventListener('change', setMode);
  new MutationObserver(setMode).observe(root, { attributeFilter: ['data-theme'] });
  addEventListener('beforeprint', () => { root.dataset.mode = 'light'; }); // paper is
  addEventListener('afterprint', setMode);
  root.dataset.campus = localStorage.getItem('mh-campus') || 'boost';
  // The very first page of a new installation cannot know yet: it stays empty for
  // the few milliseconds until lib/campus.js does, instead of changing colours.
  if (!localStorage.getItem('mh-campus')) { root.dataset.wait = ''; setTimeout(() => { delete root.dataset.wait; }, 500); }
  const lang = localStorage.getItem('mh-lang');
  if (lang) { root.lang = lang; root.dir = lang === 'he' ? 'rtl' : 'ltr'; }
} catch {}
