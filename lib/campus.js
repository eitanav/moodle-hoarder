// Whose colours a page wears. Only colours: the layout, the logo and what the
// extension can do are the same everywhere.
//   the user's own choice for this site -> a known university -> Moodle Original
// "This site" is the Moodle of the open tab, and without one the last Moodle
// the user had open.
(function (MH) {
  'use strict';
  const PALETTES = ['boost', 'ariel', 'bgu', 'tau'];
  const KNOWN = { 'ariel.ac.il': 'ariel', 'bgu.ac.il': 'bgu', 'tau.ac.il': 'tau' };
  const LAST = 'mhCampusOrigin';

  function originOf(url) {
    try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch { return ''; }
  }
  function known(url) {
    const origin = originOf(url);
    if (!origin) return '';
    const host = new URL(origin).hostname;
    return KNOWN[Object.keys(KNOWN).find((d) => host === d || host.endsWith(`.${d}`))] || '';
  }
  // settings: campusAuto, campusTheme (the choice when automatic is off) and
  // campusSites: { origin: palette }.
  function resolve(url, settings = {}) {
    const ok = (p) => (PALETTES.includes(p) ? p : '');
    if (settings.campusAuto === false) return ok(settings.campusTheme) || 'boost';
    return ok(settings.campusSites?.[originOf(url)]) || known(url) || 'boost';
  }

  // Someone who comes from an older version has no "last Moodle" yet, but the
  // last download says where it came from.
  async function last() {
    const s = await chrome.storage.local.get([LAST, 'downloadHistory']);
    return s[LAST] || originOf((Array.isArray(s.downloadHistory) ? s.downloadHistory : []).find((e) => known(e?.sourceUrl))?.sourceUrl);
  }
  async function remember(url) {
    const origin = originOf(url);
    if (origin && origin !== (await chrome.storage.local.get(LAST))[LAST]) await chrome.storage.local.set({ [LAST]: origin });
  }

  // Colours this page. `url` is the address of a Moodle, if there is one.
  // Afterwards `campus.origin` is the site the colours belong to.
  // What the user chose, for the page that builds the ZIP: it has no
  // chrome.storage, but shares localStorage with the pages that called apply().
  function rules() {
    try { return JSON.parse(localStorage.getItem('mh-campus-rules')) || {}; } catch { return {}; }
  }
  async function apply(settings, url = '') {
    const origin = originOf(url) || await last() || '';
    const campus = resolve(origin, settings), root = document.documentElement;
    MH.campus.origin = origin;
    root.dataset.campus = campus;
    delete root.dataset.wait; // see theme-bootstrap.js
    try {
      localStorage.setItem('mh-campus', campus);
      const { campusAuto, campusTheme, campusSites } = settings;
      localStorage.setItem('mh-campus-rules', JSON.stringify({ campusAuto, campusTheme, campusSites }));
    } catch {}
    if (url) remember(origin).catch(() => {}); // nobody has to wait for that
    return campus;
  }
  // ----- Colours for what leaves the extension -----
  // The start page of a course ZIP, the saved list of moments and the bar inside
  // Moodle have no ui/theme.css. These are its values, and
  // tests/unit/theme.test.mjs fails when the two differ.
  const NEUTRAL = {
    'bg-canvas': ['#F5F7FA', '#0D1117'], 'bg-surface': ['#FFFFFF', '#141922'], 'bg-subtle': ['#EFF2F6', '#1B2230'], 'bg-hover': ['#E5EAF1', '#242D3E'],
    'text-primary': ['#111827', '#F1F5F9'], 'text-secondary': ['#475569', '#A8B5C8'], 'text-muted': ['#596577', '#96A4B8'],
    'border-subtle': ['#E1E6EE', '#242E40'], 'border-default': ['#C5CEDB', '#344259'], 'border-control': ['#7F8B9E', '#5D6E89'], 'border-strong': ['#738094', '#71839D'],
    'status-warn-fg': ['#8A4B00', '#F5BA54'], 'status-warn-bg': ['#FEF6E6', 'rgba(245, 158, 11, .14)'], 'status-warn-border': ['#F2D094', 'rgba(251, 191, 36, .32)'], 'status-warn-solid': ['#9A5500', '#A85D00'],
    'status-danger-fg': ['#B42318', '#FA8982'], 'status-danger-bg': ['#FEF1F0', 'rgba(239, 68, 68, .15)'], 'status-danger-border': ['#F5C2BE', 'rgba(248, 113, 113, .34)'],
    mark: ['#FFE2A8', '#5A4210'], 'mark-ink': ['#3D2400', '#FFE9BF'],
  };
  const NAMES = ['brand-mark', 'accent-solid', 'accent-solid-hover', 'accent-edge', 'accent-on-solid', 'accent-text', 'accent-soft', 'accent-soft-border', 'accent-on-soft', 'focus-ring'];
  const ACCENT = {
    boost: [['#F98012', '#F98012', '#F16E00', '#D15B00', '#282828', '#963900', '#FFF1E4', '#FBC899', '#963900', '#D15B00'], ['#F98012', '#F98012', '#FFA044', '#F98012', '#282828', '#FFB675', 'rgba(249, 128, 18, .19)', 'rgba(255, 182, 117, .34)', '#FFD4AE', '#FFB675']],
    ariel: [['#003C71', '#0E72ED', '#0B5EC7', '#0E72ED', '#FFFFFF', '#003C71', '#EAF2FE', '#BDD7FC', '#003C71', '#0E72ED'], ['#0E72ED', '#0E72ED', '#0C68DA', '#0E72ED', '#FFFFFF', '#74B4FF', 'rgba(14, 114, 237, .18)', 'rgba(116, 180, 255, .34)', '#99C9FF', '#74B4FF']],
    bgu: [['#9B3B00', '#9B3B00', '#7F3000', '#9B3B00', '#FFFFFF', '#9B3B00', '#FDF1E9', '#F0C8AE', '#7A2E00', '#9B3B00'], ['#C14D09', '#C14D09', '#B34708', '#C95A15', '#FFFFFF', '#F59D62', 'rgba(245, 157, 98, .16)', 'rgba(245, 157, 98, .34)', '#FAB98B', '#F59D62']],
    tau: [['#343434', '#343434', '#1E1E1E', '#343434', '#FFFFFF', '#2B2B2B', '#EFEFEF', '#CCCCCC', '#222222', '#343434'], ['#8B95A5', '#E6E9EE', '#FFFFFF', '#E6E9EE', '#111827', '#E2E8F0', 'rgba(226, 232, 240, .12)', 'rgba(226, 232, 240, .28)', '#F1F5F9', '#E2E8F0']],
  };
  // The declarations for one palette. dark: 0 light, 1 dark.
  const colours = (campus, dark = 0) => [...Object.entries(NEUTRAL).map(([k, v]) => [k, v[dark]]), ...NAMES.map((k, i) => [k, (ACCENT[campus] || ACCENT.boost)[dark][i]])].map(([k, v]) => `--${k}:${v}`).join(';');
  // For a page of its own: follows the computer, and is light on paper.
  const sheet = (campus) => `:root{color-scheme:light;${colours(campus)}}@media screen and (prefers-color-scheme:dark){:root{color-scheme:dark;${colours(campus, 1)}}}`;

  MH.campus = { origin: '', PALETTES, originOf, known, resolve, last, remember, apply, rules, colours, sheet };
})(self.MH = self.MH || {});
