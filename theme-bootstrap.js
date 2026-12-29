// Runs before the first paint so a page never flashes in the wrong colours.
try {
  const root = document.documentElement, theme = localStorage.getItem('mh-theme');
  root.dataset.theme = theme === 'light' || theme === 'dark' ? theme : 'auto';
  root.dataset.accent = localStorage.getItem('mh-accent') === 'blue-ariel' ? 'blue' : 'warm';
  const lang = localStorage.getItem('mh-lang');
  if (lang) { root.lang = lang; root.dir = lang === 'he' ? 'rtl' : 'ltr'; }
} catch {}
