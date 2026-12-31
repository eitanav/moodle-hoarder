// Settings, stored under "settings" in chrome.storage.local. getSettings()
// always returns every key, so callers never deal with missing ones.
const SETTINGS_DEFAULTS = {
  // ZIP
  zipLayout: 'both',           // sections | flat | both
  includeIndex: true,          // index.html with search
  includeJson: true,           // course.json for scripts and other tools
  includeGrades: false,        // ציונים.csv
  smartNames: true,            // "1.pdf" -> the title inside the file, or the activity's title
  unpackFolders: true,         // folders as files, not as a ZIP inside the ZIP
  shortSections: false,        // "Week 1 - long title, part A" -> "Week 1"
  exportMarkdown: false,       // pages and transcripts also as .md, for Obsidian and Notion
  // Downloads
  saveAs: false,
  downloadSubfolder: '',       // relative to Downloads; Chrome allows nothing else
  maxFileSizeMB: 0,            // larger files start unchecked; 0 = no limit
  fileTypes: {
    resource: true, folder: true, assign: true, url: true, page: true, book: true, coursepage: true, quiz: true, forum: true, glossary: true, wiki: true,
    lesson: false, h5pactivity: false, choice: false, feedback: false, workshop: false, data: false, scorm: true, chat: false, other: false,
  },
  rightClickBehavior: 'immediate', // immediate | queue | ask
  rightClickSaveAs: false,
  // Zoom
  transcriptFormats: 'txt',    // txt | vtt | both
  transcriptConcurrency: 2,    // 1-3 recordings at once
  videoConcurrency: 1,         // 1-3 videos at once
  examHighlights: true,        // keep transcripts here for the "exam" page
  examSmart: true,             // the trained model next to the phrase rules
  localTranscriber: false,     // use the transcription tool on this computer
  transcriberUrl: 'http://127.0.0.1:8765',
  // Study page
  keepCourseText: false,       // keep the text of downloaded files for it
  aiEnabled: false,            // Ollama on this computer
  aiUrl: 'http://127.0.0.1:11434',
  aiModel: '',                 // for writing; '' = the best one installed
  aiEmbedModel: '',            // for search by meaning; '' = the one installed
  cardsPerDay: 15,             // new flashcards a day in each course; chosen in the tab itself
  // Moodle
  moodleUrl: 'https://moodlearn.ariel.ac.il',
  keepSession: false,          // stay logged in while a Moodle tab is open
  resumeAfterLogin: true,      // a download that stopped at a login goes on by itself
  checkNews: false,            // look for news in pinned courses when the dashboard opens
  // Dashboard
  deadlineReminders: false,    // a notification the day before
  // Appearance
  theme: 'auto',               // auto | light | dark
  campusAuto: true,            // colours by the Moodle in use, see lib/campus.js
  campusTheme: 'boost',        // boost | ariel | bgu | tau, when automatic is off
  campusSites: {},             // { origin: palette }: the user's choice for one Moodle
  compactMode: false,
  uiLanguage: 'auto',          // auto | he | en
  // dev:start
  checkUpdates: true,          // the store version updates itself
  // dev:end
};

// Up to 3.0 every change stored all settings, so a default that changed later
// never reached anyone who had ever changed something. These types changed; an
// old value that equals the old default was not the user's choice.
const OLD_TYPES = { forum: false, glossary: false, wiki: false, lesson: true, h5pactivity: true };
function ownTypes({ fileTypes = {}, rev }) {
  if (rev || !('resource' in fileTypes)) return fileTypes;
  return Object.fromEntries(Object.entries(fileTypes).filter(([k, v]) => OLD_TYPES[k] !== v));
}

async function getSettings() {
  const { rev, ...stored } = (await chrome.storage.local.get('settings')).settings || {};
  return { ...SETTINGS_DEFAULTS, ...stored, fileTypes: { ...SETTINGS_DEFAULTS.fileTypes, ...ownTypes({ ...stored, rev }) } };
}

// Only what differs from the defaults is stored.
const differing = (all, defaults) => Object.fromEntries(Object.entries(all).filter(([k, v]) => v !== defaults[k]));
function toStore(settings) {
  const { fileTypes, ...rest } = settings, types = differing(fileTypes, SETTINGS_DEFAULTS.fileTypes);
  return { ...differing(rest, SETTINGS_DEFAULTS), ...(Object.keys(types).length ? { fileTypes: types } : {}), rev: 1 };
}

// One change at a time: two quick clicks used to read the same old copy, and
// the second one overwrote the first.
let settingsChain = Promise.resolve();
function updateSetting(key, value) {
  settingsChain = settingsChain.catch(() => {}).then(async () => {
    const next = { ...(await getSettings()), [key]: value };
    await chrome.storage.local.set({ settings: toStore(next) });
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
function applyTheme(theme) {
  const own = theme === 'light' || theme === 'dark' ? theme : 'auto';
  document.documentElement.dataset.theme = own;
  try { localStorage.setItem('mh-theme', own); localStorage.removeItem('mh-accent'); } catch {}
}

Object.assign(self, { SETTINGS_DEFAULTS, getSettings, updateSetting, resetSettings, applyTheme });
