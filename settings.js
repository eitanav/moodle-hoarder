// Settings, stored under "settings" in chrome.storage.local. getSettings()
// always returns every key, so callers never deal with missing ones.
const SETTINGS_DEFAULTS = {
  // ZIP
  zipLayout: 'both',           // sections | flat | both
  includeIndex: true,          // index.html with search
  includeJson: true,           // course.json for scripts and other tools
  includeGrades: false,        // ציונים.csv
  smartNames: true,            // "1.pdf" -> the activity's title
  // Downloads
  saveAs: false,
  downloadSubfolder: '',       // relative to Downloads; Chrome allows nothing else
  maxFileSizeMB: 0,            // larger files start unchecked; 0 = no limit
  fileTypes: {
    resource: true, folder: true, assign: true, url: true, page: true, book: true, quiz: true, lesson: true, scorm: true, h5pactivity: true, workshop: false,
    forum: false, chat: false, feedback: false, choice: false, wiki: false, glossary: false,
  },
  rightClickBehavior: 'immediate', // immediate | queue | ask
  rightClickSaveAs: false,
  // Zoom
  transcriptFormats: 'txt',    // txt | vtt | both
  transcriptConcurrency: 2,    // 1-3 recordings at once
  videoConcurrency: 1,         // 1-3 videos at once
  examHighlights: true,        // keep transcripts here for the "exam" page
  // Dashboard
  deadlineReminders: false,    // a notification the day before
  // Appearance
  theme: 'auto',               // auto | light | dark
  accentColor: 'orange-pink',  // orange-pink | blue-ariel
  compactMode: false,
  uiLanguage: 'auto',          // auto | he | en
  // dev:start
  checkUpdates: true,          // the store version updates itself
  // dev:end
};

async function getSettings() {
  const stored = (await chrome.storage.local.get('settings')).settings || {};
  return { ...SETTINGS_DEFAULTS, ...stored, fileTypes: { ...SETTINGS_DEFAULTS.fileTypes, ...stored.fileTypes } };
}

// One change at a time: two quick clicks used to read the same old copy, and
// the second one overwrote the first.
let settingsChain = Promise.resolve();
function updateSetting(key, value) {
  settingsChain = settingsChain.catch(() => {}).then(async () => {
    const next = { ...(await getSettings()), [key]: value };
    await chrome.storage.local.set({ settings: next });
    return next;
  });
  return settingsChain;
}
async function resetSettings() {
  await chrome.storage.local.remove('settings');
  return getSettings();
}

// The look is mirrored to localStorage, where theme-bootstrap.js can read it
// before the first paint.
function applyTheme(theme, accent) {
  const root = document.documentElement;
  root.dataset.theme = theme === 'light' || theme === 'dark' ? theme : 'auto';
  root.dataset.accent = accent === 'blue-ariel' ? 'blue' : 'warm';
  try { localStorage.setItem('mh-theme', theme || 'auto'); localStorage.setItem('mh-accent', accent || 'orange-pink'); } catch {}
}

Object.assign(self, { SETTINGS_DEFAULTS, getSettings, updateSetting, resetSettings, applyTheme });
