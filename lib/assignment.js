// Reads the text of an assignment with rules, in Hebrew and English: what to
// hand in, how, when, and the questions as a list. Nothing is guessed: every
// fact comes with the sentence that says it, and what the text does not say is
// reported as missing.
(function (MH) {
  'use strict';
  const { squash, stripBidi } = MH;

  // ----- Building blocks of the patterns -----
  const L = '(?<![א-ת])', R = '(?![א-ת])'; // \b does not know Hebrew letters
  const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?|אחד|אחת|שניים|שתיים|שני|שתי|שלוש[הת]?|ארבע[הת]?|חמי?ש[הת]?|שישה|ששת|שש|שבע[הת]?|שמונ[הת]|תשע[הת]?|עשר[הת]?|one|two|three|four|five|six|seven|eight|nine|ten)`;
  const RANGE = String.raw`${NUM}(?:\s*(?:-|–|עד|או|to|or)\s*${NUM})?`;
  const ABOUT = String.raw`(?:(?:לא )?יותר מ|לא יעלה על|לא תעלה על|לכל היותר|לכל הפחות|עד|לפחות|מקסימום|מינימום|בין|כ(?=[-־\s]?\d)|up to|at most|no more than|not? (?:to )?exceed(?:ing)?|maximum(?: of)?|max\.?|at least|minimum(?: of)?|min\.?|about|approximately|around|between)`;
  const re = (s, f = 'iu') => new RegExp(s, f);
  const any = (text, s) => [...text.matchAll(re(s, 'giu'))];

  // Words that ask the student to do something.
  const DO_HE = 'הסביר|הסבר|תאר|חשב|כתוב|כתב|השוו|השווה|נתח|הוכיח|הוכח|מצא|הציג|הצג|דונ|דון|בחר|ממש|בנו|בנה|שרטט|צייר|הגדיר|הגדר|פתר|פתור|נמק|בדק|בדוק|סכמ|סכם|זהו|זהה|ערכ|ערוך|הרא|קבע|ענ|פרט|הדגימ|הדגם|השלימ|השלם|קרא|נסח|הריצ|הרץ|מדד(?=ו)|מדוד|העריכ|הערך|תנ|תן|הביא|הבא(?=\\/)|צרפ|צרף|רשמ|רשום|ציינ|ציין|אספ|הוסיפ|הוסף|הסיק|הסק|הגישו|תכננ|תכנן|קשר(?=ו)|שער(?=ו)|מיינ|דרג|הרחיב|הרחב|יישמ|בצע|הכינ|הכן|התייחס|בסס|הצביע|צפ|שקל(?=ו)|פתחו';
  const DO_EN = 'explain|describe|compute|calculate|write|compare|analy[sz]e|prove|find|present|discuss|choose|pick|implement|build|create|draw|sketch|define|solve|justify|test|summari[sz]e|identify|show|determine|design|evaluate|give|list|derive|plot|state|measure|run|report|critically|outline|estimate|complete|answer|argue|reflect|interpret|submit|develop|apply|use|read|select|consider';
  // "הסבירו", "הסבר/י", "ותארו", "יש להסביר", "עליכם לבחור"; in English at the start of the sentence.
  const DOING = re(`${L}ו?(?:${DO_HE})(?:ו|י)?${R}|(?:יש|עליכם|עליך|עליכן|נדרש(?:ים|תם)?|צריך|צריכים|חובה|תצטרכו|על\\s+(?:כל\\s+)?[א-ת]+)\\s+(?:גם\\s+)?ל[א-ת]{3,}|(?:^|[.:;,)]\\s*|\\band\\s+|\\bthen\\s+|\\bto\\s+|\\byou (?:should|must|will|need to)\\s+)(?:${DO_EN})\\b`);
  const ASKING = re(`\\?|^\\s*(?:מה|מהו|מהי|מהם|מהן|מי(?!\\s+ש)|איך|כיצד|מדוע|למה|האם|מתי|איפה|היכן|כמה|אילו|איזה|איזו|what|why|how|when|where|who|which|does|do|is|are|can)${R}\\s`);
  const isTask = (s) => DOING.test(s) || ASKING.test(s);

  const HAND_IN = `הגש|הגיש[וי](?![א-ת])|להגיש|מגיש|יוגש|תוגש|יוגשו|מוגש|הוגש|לצרף|צרפו|העלו|להעלות|יועל|תועל|לשלוח|שלחו|יי?שלחו?(?![א-ת])|תישלח|לשדך|להביא (?:לשיעור|לכיתה)|\\bbring\\b[^.\\n]{0,40}\\bto (?:the |our |your )?(?:class|lecture|lab|session|tutorial)|staple|submit|submission|hand(?:ed)? in|turn(?:ed)? in|upload|deliverable|attach|\\bsend\\b|\\be-?mail (?:it|them|this|your|the|to|me|us)\\b|\\bpost\\b(?=.*(?:forum|moodle))`;
  const SUBMITTING = re(HAND_IN);
  const LATE = re(`איחור|באיחור|(?:לאחר|אחרי) (?:המועד|מועד ההגשה)|\\blate\\b|after the (?:deadline|due date)|הארכ(?:ה|ת|ות)${R}|\\bextensions?\\b|לא (?:[תי]וגשו?|הוגשה?) (?:בזמן|במועד)|[תי]וגשו? אחרי|בקש(?:ה|ות|ת) (?:ל)?דחי(?:יה|ייה|ה|ות)|דחיית (?:ה?הגשה|מועד)|not (?:submitted|handed in) (?:on|in) time`);

  // A sentence for each line, full stop or semicolon; "1.5", "ד.נ." and "e.g."
  // do not end one.
  const split = (line) => line.split(/(?<=[^\s.\d][^\s.]|\)|\d)[.;]\s+(?=[^\s\d]|\d+[^.\d])|(?<=[?!])\s+/).map((s) => s.trim()).filter(Boolean);
  const BULLET = /^(?:[-•*●▪◦–○■]\s*|\(?\d{1,2}[.)]\s+|\(?[א-י][.)]\s+)/;
  // Lines of a PDF end where the page ends. A line that fills the page and has
  // no full stop goes on in the next one.
  function unwrap(text) {
    const lines = text.split('\n'), size = lines.map((l) => l.length).filter((n) => n > 25).sort((a, b) => a - b), full = size[Math.floor(size.length * 0.8)] || 0;
    const long = lines.filter((l) => l.length >= full * 0.72);
    if (size.length < 6 || full > 110 || long.filter((l) => !/[.?!:)]\s*$/.test(l)).length < long.length / 2) return text;
    const out = [];
    for (const l of lines) {
      const last = out.at(-1);
      if (last && last.length > 0 && (last.wrap >= full * 0.72) && !/[.?!:]\s*$/.test(last.text) && l.trim() && !/\s\|\s/.test(last.text + l) && !BULLET.test(l.trim()) && !heads.some(([r]) => r.test(l.trim()))) { last.text += ` ${l.trim()}`; last.wrap = l.length; } else out.push({ text: l, wrap: l.length, get length() { return this.text.length; } });
    }
    return out.map((x) => x.text).join('\n');
  }
  // The patterns take long on a line of thousands of letters. A page without
  // any line ends is cut after a sentence, or anywhere if it has none.
  const MOST = 150000, cutLines = (text) => text.replace(/[^\n]{1000,}/g, (l) => l.replace(/[^\n]{300,900}?[.?!]\s|[^\n]{1,900}\s|[^\n]{900}/g, '$&\n'));
  const DELIVERABLES = /^(?:deliverables?|what to (?:submit|hand in|turn in)|מה (?:יש )?(?:להגיש|מגישים))\s*[:：?]?$/i;
  const isHeading = (l) => l.length < 60 && !/[.?!]$/.test(l) && !DOING.test(l) && (/[:：]$/.test(l) || l.split(' ').length <= 6);
  // Every sentence, and whether it stands under words such as "to hand in:".
  function sentences(text) {
    const out = [];
    let handing = false, listed = false;
    for (const raw of text.split('\n')) {
      const line = raw.trim(), item = BULLET.test(line);
      if (!line) { handing = handing === 'heading' && handing; listed = false; continue; }
      if (!item) listed = /[:：]$/.test(line) && !ADMIN.test(line) && /להגשה|להגיש|שמכיל|לצרף|מגישים|submit|hand in|turn in|deliverable/i.test(line) || DELIVERABLES.test(line);
      if (!item && isHeading(line)) handing = SUBMITTING.test(line) && 'heading'; else if (!item) handing = /[:：]$/.test(line) && SUBMITTING.test(line) && 'line';
      for (const s of split(line.replace(BULLET, ''))) out.push({ s, handing: !!handing, listed: listed && item && line.length < 110 });
    }
    return out;
  }
  const short = (s, m) => {
    if (s.length <= 240) return s;
    const from = Math.max(0, Math.min((m?.index || 0) - 90, s.length - 230));
    return `${from ? '...' : ''}${s.slice(from, from + 230).replace(/\s\S*$/, '')}...`;
  };

  // ----- Facts -----
  // Every reader gets one sentence and gives values found in it.
  const tail = String.raw`(?:\s*\(?\s*(?:לא כולל|כולל|בלי|ללא|not including|excluding|including|not counting)[^.,;)\n]{2,45})?`;
  const LENGTH = [
    `(?:${ABOUT}[-־\\s]*)*(?:בין\\s+)?${RANGE}\\s*(?:עמוד(?:ים|י)?|דפים|מילים|מלים|מילה|תווים|שורות|שקפים|שקופיות|שקפי|פסקאות|פסקה|משפטים)${R}${tail}`,
    `(?:${ABOUT}\\s*)*(?:between\\s+)?${RANGE}\\s*-?\\s*(?:(?:double|single)[- ]spaced\\s+|A4\\s+|typed\\s+|full\\s+)?(?:pages?|words?|slides?|characters|paragraphs?|sentences?)\\b${tail}`,
    `${L}(?:עד |לא יותר מ-?|כ-?)?(?:חצי עמוד|עמוד(?: וחצי| אחד| בודד)|עמודיים)${R}${tail}`,
  ];
  const TALK = `(?:${ABOUT}[-־\\s]*)*${RANGE}\\s*(?:דקות${R}|-?minutes?\\b|-?\\s?min\\b)`;
  const FONT = 'David|דוד|דויד|Arial|אריאל|Times(?: New Roman)?|Calibri|קליברי|Narkisim|נרקיסים|FrankRuehl|פרנק ריהל|Garamond|Cambria|Miriam|מרים|Helvetica|Courier(?: New)?';
  const LAYOUT = [
    `(?:(?:גופן|פונט|font)\\s*[:\\-]?\\s*(?:מסוג\\s*)?(?:${FONT})?|${L}(?:${FONT})${R})[\\s,]*(?:\\(?\\s*(?:ב?גודל|size)?\\s*(?:גופן\\s*)?:?\\s*(?<!\\d)(?:1[0-6]|9)(?!\\d|[.]\\d|%)\\s*(?:pt\\b|נק['׳]?|points?|נקודות)?\\)?)`,
    `(?:גופן|פונט|font)\\s*[:\\-]?\\s*(?:מסוג\\s*)?(?:${FONT})`,
    `IEEE\\s+(?:two[- ]column\\s+)?(?:format|template|style)`,
    `\\b1[0-4]\\s?-?(?:pt|point)\\b(?:\\s+(?:${FONT}))?`,
    `ב?רווח(?:ים)?(?:\\s+(?:של|בין\\s+ה?שורות|שורות))*\\s*(?:של|:|-)?\\s*(?:1(?:\\.\\d+)?|2|כפול(?:ים)?|שורה וחצי|וחצי|יחיד|בודד)(?!\\d)`,
    `(?:single|double|1\\.\\d+)[- ]?(?:line[- ])?spac(?:ed|ing)|line spacing(?: of)?:?\\s*[\\d.]+`,
    `(?<!הערות |הערת |ב)שוליים(?:\\s+(?:של|רגילים|:))*\\s*(?:[\\d.]+\\s*(?:ס["״]מ|cm)?)?|(?:[\\d.]+\\s?(?:cm|inch|")\\s+)?margins?(?:\\s+of\\s+[\\d.]+\\s?(?:cm|inch(?:es)?|in)?)?`,
  ];
  const PEOPLE = '(?:סטודנט(?:ים|יות)?|חברים|משתתפים|אנשים|מגישים|students|people|members)';
  const TEAM = [
    `(?:(?:לא|אין|ולא|אסור)\\s+(?:ניתן\\s+|להגיש\\s+|לעבוד\\s+)*)?${L}ב?(?:זוגות|זוג)${R}(?:\\s+או\\s+(?:ביחידים|לבד|בשלשות))?`, `${L}(?:ביחידים|ביחידות|ב?שלשות|ב?רביעיות)${R}(?:\\s+או\\s+(?:ב?זוגות|ב?שלשות))?`,
    `${L}(?:הגשה|עבודה|מטלה|המטלה|העבודה|ההגשה|המבחן|מבחן|הבחינה|התרגיל|תרגיל)\\s+(?:הוא\\s+|היא\\s+|הינה\\s+|הינו\\s+)?(?:אישי|יחידני|עצמאי)(?:ת)?${R}(?:\\s+בלבד)?`, `${L}(?:באופן\\s+(?:עצמאי|אישי)|לבד)${R}`,
    `${L}ב?(?:קבוצות|קבוצה|צוותים|צוות)\\s+(?:של|בני|בנות|בת)\\s+(?:${ABOUT}[-־\\s]*)*${RANGE}(?:\\s+${PEOPLE})?`, `(?:${ABOUT}[-־\\s]*)+${RANGE}\\s+${PEOPLE}(?:\\s+ב?קבוצה)?`, `(?<=(?:קבוצה|צוות|group|team)\\s*\\(\\s*)${RANGE}\\s+${PEOPLE}`,
    `\\b(?:individually|individual (?:\\w+ )?(?:work|assignment|submission|project|report)|on your own|work alone|in pairs|in (?:groups|teams)(?: of (?:${ABOUT}\\s*)*${RANGE}(?:\\s+${PEOPLE})?)?|(?:groups|teams|pairs) of (?:${ABOUT}\\s*)*${RANGE}(?:\\s+${PEOPLE})?)`,
  ];
  const FORMATS = [['PDF', 'pdf'], ['Word', 'word|וורד|docx?'], ['ZIP', 'zip|קובץ מכווץ|קובץ דחוס'], ['Jupyter', 'ipynb|jupyter(?: notebook)?|מחברת קולאב|colab'], ['.py', '\\.py|קבצי פייתון|קובץ פייתון'], ['.java', '\\.java'], ['.c', '\\.(?:c|cpp|h)'], ['.m', '\\.m'], ['R', '\\.rmd|r markdown|\\.r'],
    ['Excel', 'excel|אקסל|xlsx?'], ['PowerPoint', 'power ?point|פאוורפוינט|pptx?'], ['.sql', '\\.?sql'], ['.html', '\\.html?'], ['CSV', '\\.?csv'], ['LaTeX', 'latex|overleaf'], ['GitHub', 'github|גיטהאב']];
  const WAYS = [['moodle', 'moodle|(?:ב|ל|דרך ה?|באמצעות ה?|אתר ה?)מודל(?=[\\s.,;:)]|$)(?!\\s+(?:של|ה|ליניארי|מתמטי|רגרסי|פיזי))|תיבת ההגשה|אתר הקורס|פורום הקורס|course forum|course (?:web)?site'], ['mail', 'מייל|דוא["״]ל|דואר אלקטרוני|e-?mail'], ['print', 'מודפס(?:ת|ים)?|תא (?:של )?ה?מרצה|תא הדואר|עותק קשיח|מזכירות|לשדך|משודכ(?:ת|ים)?|hard copy|printed|on paper|staple'], ['hand', 'כתב יד|handwritten|סרוק(?:ה|ים)?|scanned']];
  const THINGS = 'תזכיר|הצעה|חוות דעת|מודל פיזי|תיק עבודות|דו["״]?ח(?:ות)?(?: מעבדה| מסכם| ניסוי| מחקר)?|נייר עמדה|הצעת מחקר|עבודה(?: מסכמת| סמינריונית| עיונית| כתובה)|חיבור|מאמר קצר|מצגת|פוסטר|כרזה|סרטון|קוד(?: המקור| מקור)?|קובץ הקוד|תוכנית|מחברת(?: מעבדה)?|גיליון(?: נתונים| אלקטרוני)?|תקציר|יומן(?: עבודה| רפלקטיבי)?|רפלקציה|קובץ readme|readme|פתרון(?: מלא)?|פתרונות|תשובות|שאלון|תמלול(?:ים| הריאיון)?|סיכום|'
    + '(?:lab |final |written |short |project |technical |one-page )?report|essay|(?:position |research |term )paper|(?:slide )?presentation|slides|poster|video|source code|code|notebook|spreadsheet|abstract|reflection|memo|portfolio|prototype|proposal|summary|solutions?|write-?up|answers|dataset';
  const STYLES = 'APA|MLA|Chicago|Harvard|Vancouver|IEEE|Bluebook|כללי הציטוט האחיד(?:ים)?|הכללים האחידים';
  const SOURCES = `(?:${ABOUT}[-־\\s]*)*${RANGE}\\s*(?:מקורות|מאמרים|פריטים(?: ביבליוגרפיים)?|פסקי דין|(?:academic |peer[- ]reviewed |scholarly |primary )*(?:sources|references|articles|citations))(?:\\s+(?:אקדמיים|מדעיים|לפחות|נוספים|מחקריים|באנגלית|שפיטים))*`;
  const GRADE_HE = '(?:מ(?:ה|ן ה)?ציון|מהציון|מן הציון|מציון|משקל)', GRADE_EN = '(?:grade|mark|course)';
  const WEIGHT = [
    `\\d{1,3}(?:\\.\\d+)?\\s*(?:%|אחוזים|אחוז)\\s*(?:מ(?:ה|ן ה)?ציון|מציון)[^.;,\\n]{0,25}`, `(?:משקל|מהווה|שווה|שוויה|weight(?:ing)?|worth|counts? (?:for|as|towards?)|contributes)[^.;\\n]{0,40}?\\d{1,3}(?:\\.\\d+)?\\s*(?:%|אחוזים|אחוז|percent)(?:\\s*(?:מ(?:ה|ן ה)?ציון|of (?:the|your)(?: final| course| total| overall)? ${GRADE_EN})[^.;,\\n]{0,20})?`,
    `\\d{1,3}(?:\\.\\d+)?\\s*(?:%|percent)\\s*of (?:the|your)(?: final| course| total| overall)* ${GRADE_EN}`, `${L}(?:תרגיל|מטלת|ציון|מטלה|עבודת)\\s+מגן${R}|\\bpass[/ -]fail\\b|עובר[/ -]נכשל`,
  ];
  const AI_TOOL = 'בינה מלאכותית|ChatGPT|GPT|צ[׳\']?אט ?(?:ג׳י|ג\'י|GPT|בוט)|\\bAI\\b|language models?|מודל(?:י)? שפה|Copilot|Gemini';
  const AI_RULE = re(`(?=.*(?:${AI_TOOL}))(?=.*(?:אסור|מותר|אין |ניתן|חובה|יש |איסור|רשאים|prohibit|forbid|allowed|permitted|may |must |not |cite|disclose|declare))(?=.*(?:שימוש|להשתמש|השתמש|להיעזר|להעזר|נעזר|כלי|\\buse|\\busing|assist|tool))`);

  const all = (s, list) => list.flatMap((x) => any(s, x));
  // Longest first, and nothing that lies inside another match.
  function distinct(found) {
    const out = [];
    for (const m of [...found].sort((a, b) => b[0].length - a[0].length)) if (m[0].trim() && !out.some((k) => m.index < k.index + k[0].length && k.index < m.index + m[0].length)) out.push(m);
    return out.sort((a, b) => a.index - b.index);
  }
  const tidy = (s) => squash(s).replace(/^[\s,:;()\-–]+|[\s,:;(\-–]+$/g, '').replace(/^\((.*)\)$/, '$1');
  const WRITTEN = re(`${L}(?:[תי]יכתבו?|[תי]כלול|לכלול|[תי]כילו?)${R}|\\b(?:report|essay|paper|memo|proposal|presentation) (?:should|must|will) (?:be|contain|include|have)`);
  const FACTS = {
    deliver: (s, handing, listed) => listed ? [{ m: { index: 0 }, value: s.replace(/^את\s+/, '') }] : (handing || SUBMITTING.test(s) || DOING.test(s) || WRITTEN.test(s)) && !LATE.test(s) ? distinct(any(s, `(?<![א-ת])(?:ו?ה|ו)?(?:${THINGS})(?![א-ת])`).filter((m) => !/^(?:קוד(?=.*(?:קורס|אתי)))/.test(s.slice(m.index)) && !(/^ו?ה?חיבור$/.test(m[0]) && !/(?:כתב|כתיב|כתוב|הגש|הגיש|יוגש)[^,;]{0,25}$/.test(s.slice(0, m.index))) && (handing || SUBMITTING.test(s) || WRITTEN.test(s) || /^(?:.{0,45}?)(?:כתב|כתוב|write|prepare|הכינ|הכן|create|build|צר)/i.test(s)))).map((m) => ({ m, value: m[0].replace(/^(?:וה|[הו])(?!צע)(?=[א-ת]{3})/, '') })) : [],
    file(s, handing) {
      if (!handing && !SUBMITTING.test(s) && !/קובץ|קבצים|פורמט|\bfiles?\b|format/i.test(s)) return [];
      return FORMATS.flatMap(([name, x]) => { const m = s.match(re(`(?<![\\p{L}\\d])(?:ב|ל|ה|כ|ו)?[-־]?(?:${x})(?![\\p{L}\\d])`)); return m ? [{ m, value: name }] : []; });
    },
    where: (s, handing) => ((handing || SUBMITTING.test(s) || DUE.test(s)) && !LATE.test(s) ? WAYS.flatMap(([way, x]) => { const m = s.match(re(`(?<![\\p{L}\\d])(?:ו?[בלה]|ו)?[-־]?(?:${x})(?![\\p{L}\\d])`)); return m && !re(`(?:לא|אין)\\s(?![^.]*(?:ישלח|שלחו))[^.]{0,30}$`).test(s.slice(0, m.index)) ? [{ m, value: way, way }] : []; }) : []),
    fileName(s) {
      const own = s.match(/(?:בשם|named|called)\s+([\w<>[\]{}א-ת-]*_[\w<>[\]{}א-ת.-]*|[\w-]+\.[a-z]{1,5})/i);
      if (own) return [{ m: own, value: own[1] }];
      const m = s.match(/(?:שם ה?ק(?:ובץ|בצים)|file ?names?|name (?:the|your) files?|name it|ייקרא בשם|קובץ בשם|file called|file named)\s*(?:יהיה|יהיו|צריך להיות|should be|must be|as|is)?\s*(?:בפורמט|לפי הפורמט|לפי)?\s*[:=]?\s*(.{3,70})/i); return m && !/^\s*[?.]/.test(m[1]) ? [{ m, value: m[1].replace(/(\.[a-z]{1,5})\s.*$/i, '$1') }] : [];
    },
    length: (s) => (LATE.test(s) ? [] : distinct([...all(s, LENGTH).filter((m) => !/(?:קראו|לקרוא|הראשונ|האחרונ|read|pages?\s*\d)/i.test(s.slice(Math.max(0, m.index - 14), m.index + m[0].length + 9))), ...(/מצגת|הצגה|פרזנטציה|סרטון|וידאו|להציג|present|video|talk/i.test(s) ? any(s, TALK).filter((m) => !/^\s*(?:של |ל)?(?:of |for )?(?:questions|שאלות|דיון|discussion)/i.test(s.slice(m.index + m[0].length))) : [])]).map((m) => ({ m, value: m[0] }))),
    layout: (s) => distinct(all(s, LAYOUT)).filter((m) => m[0].trim().length > 3 && !/^(?:font|פונט|גופן|margins?|שוליים)$/i.test(tidy(m[0]))).map((m) => ({ m, value: m[0] })),
    team: (s) => (/קבוצת (?:ביקורת|ניסוי)|control group/i.test(s) ? [] : distinct(all(s, TEAM).filter((m) => !/לבד$/.test(m[0]) || /הגש|עבוד|הכין|כתב/.test(s)))).map((m) => (/אישור|approval|permission/i.test(s) ? { m, value: s, whole: true } : { m, value: m[0] })),
    weight: (s) => (LATE.test(s) || /יורד|הורד|deduct|penalt/i.test(s) ? [] : distinct(all(s, WEIGHT)).map((m) => ({ m, value: m[0] }))),
    cite: (s) => distinct([...any(s.replace(/IEEE(?=\s+(?:two|format|template|style))/i, '    '), `(?<![A-Za-zא-ת])(?:ב|לפי )?(?:${STYLES})(?:\\s*(?:7|מהדורה\\s*(?:7|שביעית)|7th(?: edition)?))?(?![A-Za-zא-ת])`).filter((m) => /[א-ת]{4}/.test(m[0]) || m[0].replace(/^[בלפי ]+/, '')[0] !== m[0].replace(/^[בלפי ]+/, '')[0].toLowerCase()), ...any(s, SOURCES), ...any(s, `רשימ[הת] (?:ה?מקורות|ביבליוגרפי[הת])|ביבליוגרפיה|(?<=(?:להפנות|הפנו|ציטוט|לצטט|מראי מקום|cite|citation|references?)[^.]{0,30})(?:הערות שוליים|footnotes)|bibliography|reference list|works cited`).filter((m) => !/(?:אין (?:צורך|חובה) ב?|ללא |בלי |no need for (?:a )?|without (?:a )?)$/i.test(s.slice(0, m.index)))]).map((m) => ({ m, value: m[0].replace(/^ב(?=[A-Z])/, '') })),
    ai: (s) => { const m = AI_RULE.test(s) && s.match(re(AI_TOOL)); return m ? [{ m, value: s, whole: true }] : []; },
    late: (s) => { const m = s.match(LATE); return m && !/סליחה על האיחור/.test(s) ? [{ m, value: s, whole: true }] : []; },
  };
  // Other things that must or must not be done: "no cover page".
  const RULE = re(`${L}(?:אין (?:ל|צורך)|אסור|חובה|חייב(?:ת|ים|ות)?|הקפידו|שימו לב|יש ל[א-ת]{3,}|נדרש|רק (?:ב|ל|את |דרך )|בלבד|לא יתקבל|לא ייבדק)|\\b(?:must|do not|don't|required|make sure|only|may not|should|will not)\\b`);
  const ORDER = ['deliver', 'length', 'layout', 'file', 'where', 'fileName', 'team', 'due', 'late', 'weight', 'cite', 'ai', 'rule'];

  // ----- The due date in the text -----
  const MONTHS = 'ינואר|פברואר|מר[ץס]|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
  const DUE = re(`(?:${HAND_IN})[^.\\n]{0,90}?(?:עד|לא יאוחר|by|before|no later than|until|due)|עד (?:ה?תאריך|ה?יום|ליום)|(?:מועד|תאריך|זמן|שעת)\\s+(?:ה?הגשה|הגשת|ה?אחרון)|להגשה\\s+(?:עד|ב|ל)|עד\\s+[הל]?[-־]?\\s*\\d{1,2}\\s?[./]\\s?\\d{1,2}(?![\\d%])|דד-?ליין|\\bdue\\b|deadline|לא יאוחר מ`);
  const DATE = `\\d{4}-\\d{1,2}-\\d{1,2}|(?<![\\d.])\\d{1,2}\\s?[./]\\s?\\d{1,2}(?:\\s?[./]\\s?(?:\\d{4}|\\d{2}))?(?![\\d%])(?!\\s*(?:נק|עמוד|ס["״]מ))|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:ב-?|of\\s+)?(?:${MONTHS})(?:[,\\s]+\\d{4})?|(?:${MONTHS})\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?`;
  const SOON = `(?:תחילת|סוף|לפני)\\s+ה?(?:שיעור|הרצאה|תרגול|מעבדה|מפגש|סמסטר)(?:\\s+(?:הבא|הבאה|הקרוב|האחרון|\\d+))?|(?:יום|day)\\s+(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|[א-ו]['׳])(?:\\s+(?:הבא|הקרוב))?|(?:next |this |by |on )?(?:mon|tues|wednes|thurs|fri|satur|sun)day(?: night| evening| morning)?|(?:before |by )?(?:your |the )?next (?:lab|session|meeting|tutorial)(?: session)?|(?:שבוע|week)\\s+(?:הבא|\\d+)|(?:תוך|within)\\s+${NUM}\\s+(?:ימים|שבועות|days|weeks)|שבועיים|next (?:week|class|lecture)|(?:start|beginning|end) of (?:the )?(?:next )?(?:class|lecture|semester)`;
  // "Stage 2 - interim report: 31.1.2027"
  const STAGE = re(`^(?:שלב|חלק|אבן דרך|stage|phase|milestone|part)\\s+[^:]{1,60}[:–-]\\s*(?:עד\\s+)?(?:${DATE})[^א-תa-z]{0,3}(?:(?:בשעה|ב-?|at|by)?\\s*\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)?)?\\s*$`);
  // "1.5" alone may be a date, a line spacing, a section or a version. It is a
  // date after a word that speaks of a day ("until", "on", "Tuesday", "deadline:")
  // or before an hour, and never after a measure or before a unit.
  const NO_MORE = '(?![^,.;()]*(?:הגש|מועד|תאריך|כפול(?!\\s+או)|due|submit|deadline))';
  const MEASURE = re(`(?:מ?רווח|ריווח|שוליי?ם|גודל|גופן|פונט|שורות|משקל|ציון|ממוצע|spac(?:ing|ed)|margins?|font|size|weight|grade|average)${NO_MORE}[^\\d,.;()]{0,30}$`);
  const NUMBERED = re(`(?:סעי(?:ף|פים)|פרק(?:ים)?|גי?רס[הת]|תרגיל|שאלה|איור|טבלה|נוסחה|משוואה|משפט|עמוד|\\b(?:sections?|sec|chapters?|ch|version|ver|v|exercise|question|problem|figure|fig|table|equation|eq|theorem|page|python|java))\\.?\\s*(?:מס['׳]|מספר|number|no\\.)?\\s*$`);
  const WEEKDAY = `ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת|[א-ו]['׳]|(?:mon|tues|wednes|thurs|fri|satur|sun)day|mon|tue|wed|thu|fri|sat|sun`;
  const ON_DAY = re(`(?:${L}(?:ו?[בהלמ]?(?:עד|לפני|תאריך|מועד|יום|אחרון|ה?הגשה|דד-?ליין)|מאוחר|הוא|${WEEKDAY})${R}|\\b(?:by|before|until|till|than|due|on|is|date|deadline|submission|${WEEKDAY}))[\\s:,(–-]*(?:[בהלמ][-־]?\\s?)?$|${L}ו?[בהלמ][-־]?\\s?$|(?:יום|שיעור|הרצאה|תרגול|מעבדה|מפגש|סמסטר|class|lecture|lab|session|semester|day)(?:\\s+[^\\s\\d]+)?[\\s,(]+(?:[בה][-־]?)?$|(?:מועד|תאריך|דד-?ליין|deadline|\\bdue)[^,.;]*?[\\s:–-]+$`);
  const HOUR_NEXT = re(`^[\\s,]*(?:בשעה|בחצות|בצהריי?ם|ב?[-־]?\\d{1,2}:\\d{2}|at\\s+(?:\\d|noon|midnight))`);
  const UNIT = re(`^\\s*(?:-|–|עד|to)?\\s*(?:[\\d.]+\\s*)?(?:נק|עמוד|דפ|ס["״']?מ|מ["״']?מ|סנטימטר|אינץ|רווח|מרווח|שור(?:ות|ה)|שעות|מגה|ג['׳]יגה|קילו|מילים|אלף|spac|line|cm\\b|mm\\b|inch|in\\.|pages?|points?|pts?\\b|hours?|words|[KMG]B\\b|%|["״])`);
  const isDay = (before, after) => !UNIT.test(after) && !MEASURE.test(before) && !NUMBERED.test(before) && (ON_DAY.test(before) || HOUR_NEXT.test(after));
  const HOURS = [/(?:בשעה|עד|ב-?|at|by|,|\s)\s*(\d{1,2}):(\d{2})\s*(am|pm)?/i, /(?:בשעה|\bat)\s*(\d{1,2})\.(\d{2})(?!\d)\s*(am|pm)?/i, /(?:at|by|,|\s)\s*(\d{1,2})()\s*(am|pm)\b/i, /(?:בשעה|ב-?)\s*(\d{1,2})()\s+(בבוקר|בצהריים|בצהרים|אחר הצהריים|אחרי הצהריים|אחה["״]צ|בערב|בלילה)/, /בשעה\s*(\d{1,2})()(?![\d:./])()/];
  // The first date from `from` on. `free`: the line is built so that there is a date in it.
  function whenIn(s, now, from = 0, free = false) {
    for (const m of any(s, DATE)) if (m.index >= from && (free || !/^\d+\s?[./]\s?\d+$/.test(m[0]) || isDay(s.slice(0, m.index), s.slice(m.index + m[0].length)))) { const w = moment(s, m, now); if (w) return w; }
    return null;
  }
  function moment(s, m, now) {
    const year = (n) => (n < 100 ? 2000 + n : n);
    let y = 0, mo = 0, d = 0, x;
    if ((x = m[0].match(/^(\d{4})-(\d+)-(\d+)$/))) [y, mo, d] = [+x[1], +x[2], +x[3]];
    else if ((x = m[0].match(/^(\d+)\s?[./]\s?(\d+)(?:\s?[./]\s?(\d+))?$/))) [d, mo, y] = [+x[1], +x[2], x[3] ? year(+x[3]) : 0];
    else {
      const p = MH.parseDate(m[0].replace(/(\d)(?:st|nd|rd|th)/i, '$1').replace(/\s+of\s+/i, ' ').replace(/(?<!\d{4})$/, (z, i, all2) => (/\d{4}/.test(all2) ? '' : ' 2028')));
      if (!p) return null;
      [d, mo, y] = [p.getDate(), p.getMonth() + 1, /\d{4}/.test(m[0]) ? p.getFullYear() : 0];
    }
    const day = (yy) => `${yy}-${MH.pad2(mo)}-${MH.pad2(d)}`;
    if (!y) {
      // Without a year: the one that puts it nearest to today, rather ahead.
      const today = MH.days.of(now), base = +today.slice(0, 4);
      const far = (yy) => { const n = MH.days.valid(day(yy)) ? MH.days.diff(today, day(yy)) : 1e9; return n < 0 ? -n * 2.5 : n; };
      y = [base - 1, base, base + 1].sort((a, b) => far(a) - far(b))[0];
    }
    if (!MH.days.valid(day(y))) return null;
    // The hour comes after the date, or before it: "by 5 pm on 1 May".
    const rest = s.slice(m.index), first = s.slice(0, m.index), find = (text) => HOURS.reduce((hit, x) => hit || text.match(x), null), time = find(rest) || (/(?:בשעה|עד|at|by)\s*\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|בבוקר|בצהריי?ם|בערב|בלילה)?[\s,]*(?:ב|ביום|בתאריך|ל|של|on)?[-־]?[\s,]*$/i.test(first) ? find(first.slice(-40)) : null);
    let minutes = 23 * 60 + 59;
    if (time) { let h = +time[1]; const part = time[3] || ''; if (/^[ap]m/i.test(part)) h = (h % 12) + (/p/i.test(part) ? 12 : 0); else if (/צהריי?ם|צ$|ערב/.test(part) && h < 12 && !(h === 11 && /^בצהר/.test(part))) h += 12; else if (/לילה/.test(part) && h > 6 && h < 13) h += 12; if (h < 25 && +time[2] < 60) minutes = h * 60 + +time[2]; } else if (/בצהריים|\bnoon\b/i.test(rest.slice(0, 40))) minutes = 720;
    return { m, at: MH.days.at(day(y), minutes), timed: !!time };
  }
  // All of them: a project may have stages. Words such as "next week" count only
  // when no date is written.
  function readDue(list, now) {
    const dated = [], loose = [];
    for (const { s } of list) {
      const k = s.match(DUE) || (STAGE.test(s) && s.match(re(`(?:${DATE})[\\s\\S]{0,25}$`)));
      if (!k || LATE.test(s) || /פרסום|נפתח|\bopens?\b/i.test(s.slice(0, k.index))) continue;
      const after = s.slice(k.index), w = whenIn(s, now, k.index, STAGE.test(s)), soon = !w && SUBMITTING.test(s) && after.match(re(SOON));
      if (w && !dated.some((x) => x.at === w.at)) dated.push({ kind: 'due', value: w.m[0].trim(), at: w.at, timed: w.timed, quote: short(s, k) });
      if (soon) loose.push({ kind: 'due', value: squash(soon[0]), quote: short(s, k) });
    }
    // "Handed in at the last lesson, 21.1.2027": a date without "until".
    if (!dated.length) for (const { s } of list) { const k = s.match(/[תי]וגשו?(?![א-ת])|(?<![א-ת])ו?(?:להגשה|הגשה|להביא ל(?:שיעור|כיתה))(?![א-ת])|\bsubmission\b|\bbring\b[^.\n]{0,40}\bto (?:the |our |your )?(?:class|lecture|lab|session|tutorial)/i), w = k && !LATE.test(s) && whenIn(s, now, k.index); if (w) dated.push({ kind: 'due', value: w.m[0].trim(), at: w.at, timed: w.timed, quote: short(s, k) }); }
    return dated.length ? dated.sort((a, b) => a.at - b.at).slice(0, 6) : loose.slice(0, 1);
  }

  // ----- Questions -----
  const LETTERS = 'אבגדהוזחטיכלמנ';
  const ORD = { ראשון: 1, ראשונה: 1, שני: 2, שנייה: 2, שניה: 2, שלישי: 3, שלישית: 3, רביעי: 4, רביעית: 4, חמישי: 5, חמישית: 5, one: 1, two: 2, three: 3, four: 4, five: 5, first: 1, second: 2, third: 3 };
  const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
  const WORD = 'שאלה|תרגיל|חלק|משימה|מטלה|שלב|בעיה|סעיף|question|exercise|problem|part|task|step|section';
  const heads = [
    // "שאלה 3", "חלק א'", "Question 2 (10 points):"
    [re(`^(?:ה)?(${WORD})\\s*(?:מס(?:פר|['׳])?\\s*)?(?:#\\s*)?(\\d{1,2}|[א-י]['׳]?|[A-Ha-h]|I{1,3}|IV|V|${Object.keys(ORD).join('|')})(?![\\p{L}\\d])\\s*(?=[-–—:.)(\\[,]|$|\\s)[-–—:.)]*\\s*`), (m) => [`w:${/^(?:part|section|חלק)$/i.test(m[1]) ? 'part' : 'q'}`, m[2]]],
    [/^(\d{1,2})\.(\d{1,2})[.)]?\s+(?=\S)/, (m) => ['n.n', m[2], m[1]]],
    [/^\(?(\d{1,2})\s?(?:\.|\)|\s[-–])(?!\d)\s*(?=\S)/, (m) => [m[0][0] === '(' ? '(n)' : 'n', m[1]]],
    [/^\(?([א-נ])\s?(?:\.|\)|['׳][.)]?|\s[-–])\s*(?=\S)/, (m) => [m[0][0] === '(' ? '(a)' : 'a', m[1]]],
    [/^\(?(i{1,3}|iv|v|vi{1,3}|ix|x)[.)]\s*(?=\S)/, (m) => ['r', m[1]]],
    [/^\(?([a-hA-H])[.)]\s*(?=\S)/, (m) => ['e', m[1]]],
    [/^(?=(?:בונוס|שאלת (?:בונוס|רשות)|bonus|extra credit)\s*(?:\([^)]*\))?\s*[:–-])/i, () => ['bonus', '']],
    [/^[-•*●▪◦–○■]\s*(?=\S)/, () => ['bullet', '']],
  ];
  const WHOLE = re(`${L}(?:סעיפי ה[א-ת]+|[תי]כלול|לכלול|לכלול את|הכולל(?:ת|ים)?|[תי]כילו?|שמכילה?|הסעיפים הבאים|הנקודות הבאות|השלבים הבאים|(?:מבנה|מרכיבי|חלקי|פרקי|תוכן) ה?[א-ת"״]+)${R}|\\b(?:contain|include|cover|following|structure)`);
  const POINTS = /[([]?\s*(\d{1,3}(?:\.\d)?)\s*(?:נקודות|נק['׳]?(?![א-ת])|points?\b|pts?\b|marks?\b|%)\s*[)\]]?/i;
  const ADMIN = re(`${L}(?:מה (?:להגיש|מגישים|יש להגיש)|הנחי(?:ות|ה)|הוראות|ה?דרישות|כללי(?:ם)?|אופן ה?הגשה|הגשה|נהלים|הערות|דגשים|קריטריונים|מחוון|חלוקת ה?(?:ניקוד|ציון)|מבנה ה?ציון|הערכה|חומרי? (?:קריאה|עזר)|ביבליוגרפיה|מקורות|מועדים|לוח זמנים|מטרות?(?: ה\\S+)?|רקע|מבוא|נתונים|קבצים מצורפים|ציוד|רשימת ה?ציוד)${R}|^\\W*(?:instructions|requirements|guidelines|submission|deliverables?|what to (?:submit|hand in)|format(?:ting)?|notes?|grading|rubric|criteria|assessment|reading|references|resources|deadlines?|schedule|objectives?|background|overview|introduction|policy|policies|logistics|materials|late|academic)\\b`);
  const DEMANDS = /דרישות|הנחיות|הוראות|דגשים|כללים|requirements|instructions|guidelines|rules/i;
  const valueOf = (kind, v) => {
    if (!v) return 0;
    if (/^\d+$/.test(v)) return +v;
    const x = v.replace(/['׳]/, '').toLowerCase();
    if (ORD[x]) return ORD[x];
    if (kind === 'r' && ROMAN[x]) return ROMAN[x];
    if (LETTERS.includes(x)) return LETTERS.indexOf(x) + 1;
    if (ROMAN[x] && kind.startsWith('w')) return ROMAN[x];
    return x.length === 1 ? x.charCodeAt(0) - 96 : 0;
  };
  // A sentence that only sets terms: due date, format, who works with whom.
  function onlyTerms(s) {
    const facts = ['length', 'layout', 'file', 'where', 'fileName', 'team', 'weight', 'late', 'ai'].filter((k) => FACTS[k](s).length);
    const work = s.replace(re(`(?:${HAND_IN})(?:ו|י|ה)?|יש ל[א-ת]+|ציינו|לציין|צרפו|הקפידו|שימו לב`, 'giu'), ' ');
    return (facts.length > 0 || SUBMITTING.test(s) || DUE.test(s)) && !ASKING.test(s) && !/(?:ובו|ובה|ובהם|כולל(?:ת|ים)?|יכלול|containing|including)\s*[:：]\s*\S/i.test(s) && !re(`${L}ו?(?:${DO_HE})ו?${R}|(?:^|[,:]|\\band\\s+|\\bthen\\s+)\\s*(?:${DO_EN.replace('submit|', '').replace('use|', '').replace('report|', '')})\\b`).test(work.trim());
  }

  // -> [{ id, label, text, points, parts: [the same] }], and what stands before
  function readQuestions(text) {
    const lines = text.split('\n').map((l) => l.trim());
    const root = { parts: [] }, open = [], ran = {}; // ran: how far the numbers got in the part before // open: [{ kind, node, last }]
    let admin = false, titled = '', item = null, whole = false, count = 0; // whole: "the report will contain:", so every line counts
    const lead = [];
    for (const line of lines) {
      if (!line) { item = item && { ...item, gap: true }; continue; }
      count++;
      // A row of a table: what | to do | points.
      const cells = line.split(/\s\|\s/).map((c) => c.trim());
      if (cells.length > 2) {
        const last = cells.at(-1).match(/^\D{0,3}(\d{1,3})\D{0,8}$/), body = cells.slice(1, last ? -1 : undefined).join(' - ');
        if (isTask(body) || (last && body.length > 12)) root.parts.push({ kind: 'row', word: ' ', raw: '', text: `${cells[0]}\n${body}`, points: last ? +last[1] : 0, parts: [], admin: false });
        item = null; open.length = 0;
        continue;
      }
      let hit = null;
      for (const [r, make] of heads) { const m = line.match(r); if (m) { const [kind, raw, outer] = make(m); hit = { kind, raw, outer, n: valueOf(kind, raw), m, word: kind.startsWith('w') ? m[1] : '', rest: line.slice(m[0].length) }; break; } }
      if (hit && !hit.kind.startsWith('w') && !/^b/.test(hit.kind)) {
        // A number in front is an item only when it continues a row: "15. בינואר" is not.
        const at = open.findLastIndex((x) => x.kind === hit.kind);
        const fits = hit.n === 1 || (at >= 0 && hit.n > open[at].last && hit.n <= open[at].last + 2) || (at < 0 && hit.kind === 'n.n') || (at >= 0 && hit.kind === 'n.n') || (at < 0 && open.length === 1 && open[0].kind === 'w:part' && hit.n === ran[hit.kind] + 1);
        if (!fits) hit = null;
      }
      if (hit?.kind === 'w:part' && !/^[^.?!]{0,90}$/.test(line) && !isTask(hit.rest)) hit = null;
      // "Part of the grade" is a sentence, "Part A: ..." is a heading.
      if (hit?.word && !/^[\s\d]/.test(line.slice(hit.word.length)) ) hit = null;
      // "Exercise 4: queries" at the top, and no exercise 5, is the title of the page.
      if (hit?.kind === 'w:q' && count < 4 && !isTask(hit.rest) && !lines.some((l) => l !== line && re(`^(?:ה)?${hit.word}\\s*(?:מס(?:פר|['׳])?\\s*)?\\d`).test(l))) { lead.push(line); item = null; continue; }
      if (!hit) {
        whole = /[:：]$/.test(line) && WHOLE.test(line) && !(SUBMITTING.test(line) && /קובץ|קבצים|\bzip\b|\bfiles?\b/i.test(line));
        const only = line.match(POINTS);
        // Points on a line of their own belong to the whole question.
        if (item && only && only[0].length > line.length - 3) { (open.length > 1 && !item.node.points ? open[0].node : item.node).points = +only[1]; continue; }
        const apart = /^[^:]{2,25}:/.test(line) && ADMIN.test(line.split(':')[0]) || (!(item && !item.gap && item.node.word) || (item.node.text && SUBMITTING.test(line))) && split(line).every(onlyTerms);
        if (item && !item.gap && !isHeading(line) && !apart) { item.node.text += `\n${line}`; continue; }
        // "Reading response 2" and "Introduction to economics, task 1" name the page.
        const named = count === 1 && !/[:：]$/.test(line) && /^(?:מבוא|introduction|reading)\s+\S/i.test(line);
        if (ADMIN.test(line) && isHeading(line) && !named) { admin = true; open.length = 0; item = null; titled = line; continue; }
        if (isHeading(line) && (!item || item.gap)) {
          open.length = 0; item = null;          admin = false; titled = line; lead.push(line); continue;
        }
        if (isHeading(line)) { if (/[:：]$/.test(line) || ADMIN.test(line)) { admin = ADMIN.test(line); open.length = 0; item = null; titled = line; } else item.node.text += `\n${line}`; continue; }
        // After an empty line only the text of "question 2" itself goes on.
        if (item && !apart && open.length && open.at(-1).kind.startsWith('w') && !admin) { item.node.text += `\n${line}`; item = { node: item.node }; continue; }
        if (!admin && !apart) lead.push(line);
        item = null;
        continue;
      }
      if (hit.kind.startsWith('w')) admin = false;
      let at = open.findIndex((x) => x.kind === hit.kind);
      if (hit.kind === 'bullet' && at < 0 && !open.length && !admin && !whole && !isTask(hit.rest)) { lead.push(hit.rest); item = null; continue; }
      if (at < 0) {
        // Parts hold questions, questions hold letters: a big heading closes everything smaller.
        if (hit.kind === 'w:part') open.length = 0;
        if (hit.kind === 'w:q' || hit.kind === 'bonus') open.length = open[0]?.kind === 'w:part' ? 1 : 0;
      } else open.length = at + (hit.n === 1 && hit.kind !== 'bullet' && at === 0 && hit.kind === 'n' && open[0].last > 0 && admin ? 0 : 0);
      const parent = open.at(-1)?.node || root;
      const node = { kind: hit.kind, word: hit.word, raw: hit.raw.replace(/['׳]/, ''), text: hit.rest, points: 0, parts: [], admin: admin && !whole, whole, ...(admin && !whole && DEMANDS.test(titled) ? { demand: true } : {}) };
      parent.parts.push(node);
      open.push({ kind: hit.kind, node, last: hit.n });
      if (open[0].kind === 'w:part' && open.length === 2) ran[hit.kind] = hit.n;
      item = { node };
    }
    return { root, lead };
  }

  // Which of the numbered things are work to do, and which are terms.
  function prune(parts, inside) {
    const seen = parts.map((p) => {
      const kids = prune(p.parts, true), text = squash(p.text);
      const stage = /^(?:שלב|חלק|stage|phase|milestone|part)$/i.test(p.word) && !isTask(text) && STAGE.test(`${p.word} ${p.raw} - ${text}`), terms = !kids.length && (p.admin || stage || (!p.word && !p.whole && onlyTerms(text)));
      return { p, kids, text, keep: kids.length > 0 || (!terms && !!text && (isTask(text) || !!p.word || p.whole)), maybe: !p.admin && !stage && !!text };
    });
    // Next to real work a short line ("Abstract", "Conclusions") is work too.
    const real = seen.filter((x) => x.keep).length;
    // A numbered list of three or more that holds no terms is the work itself.
    const numbered = seen.length > 2 && seen.every((x) => /^(?:n|a|e)$/.test(x.p.kind) && x.maybe && !onlyTerms(x.text));
    const all2 = inside ? seen.some((x) => x.maybe) : (real * 2 >= seen.length && real > 0) || numbered;
    return seen.filter((x) => x.keep || (all2 && x.maybe && !!x.text)).map(({ p, kids, text }, i) => {
      const pts = text.match(POINTS), marked = pts && (/^[([]/.test(pts[0]) || text.length - pts[0].length < 4) && !/^\s*מ(?:ה|ן ה)?ציון/.test(text.slice(pts.index + pts[0].length));
      const clean = (x) => squash(marked ? x.replace(pts[0], ' ') : x).replace(/^[\s:.\-–)]+/, '').replace(/\s+(?=[:.,?](?:\s|$))/g, '');
      const [first, ...more] = p.text.split('\n'), titled = p.word && first.length < 90 && !isTask(first) && !/[.?!]\s*$/.test(first) && (more.length > 0 || kids.length > 0);
      return { kind: p.kind, word: p.word, raw: p.raw || String(i + 1), title: titled ? clean(first) : '', text: clean(titled ? more.join(' ') : text), points: marked ? +pts[1] : p.points || 0, ...(marked && /%/.test(pts[0]) ? { percent: true } : {}), parts: kids };
    });
  }
  function name(list, up = '') {
    const seen = new Map();
    for (const q of list) {
      const base = `${up}${up ? '.' : ''}${q.kind === 'w:part' ? 'p' : ''}${q.raw}`, n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      q.id = n > 1 ? `${base}~${n}` : base;
      name(q.parts, q.id);
    }
    return list;
  }

  // now: today, for dates without a year.
  // -> { facts: [{ kind, value, quote, at? }], questions: [{ id, word, raw, text, points, parts }], numbered, missing: [kind] }
  function readAssignment(text, { now = Date.now(), due = null } = {}) {
    text = unwrap(cutLines(stripBidi(String(text || '')).slice(0, MOST).replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+/g, ' ').replace(/\n{3,}/g, '\n\n').replace(/(?<![\w.])(py|zip|pdf|docx?|ipynb|java|cpp|xlsx?)\.(?=\s)/g, '.$1').trim()));
    const list = sentences(text), facts = [];
    for (const kind of Object.keys(FACTS)) {
      const seen = new Set();
      for (const { s, handing, listed } of list) for (const { m, value, way, whole } of FACTS[kind](s, handing, listed)) {
        const v = whole ? short(squash(value), m) : tidy(value).replace(/\s*[-–.]+$/, ''), key = v.toLowerCase().replace(/^ה(?=[א-ת]{3})/, '');
        if (!v || seen.has(key) || [...seen].some((x) => kind === 'deliver' && (x.includes(key) || key.includes(x))) || seen.size >= (whole ? 3 : kind === 'deliver' ? 8 : 5)) continue;
        seen.add(key);
        facts.push({ kind, value: v, quote: short(squash(s), m), ...(way ? { way } : {}) });
      }
    }
    facts.push(...readDue(list, now));

    const { root, lead } = readQuestions(text);
    let questions = name(prune(root.parts, false)), numbered = questions.length > 0;
    // "Write a class Stack." and then only a list of demands: the work comes first.
    const bare = questions.length > 0 && root.parts.every((p) => p.admin);
    if (!questions.length || bare) {
      const asks = lead.flatMap(split).filter((s) => isTask(s) && !onlyTerms(s) && s.length > 12);
      // "Hand in a summary of the article": the thing to hand in is the task.
      if (!asks.length && !bare) {
        const said = list.map((x) => x.s), work = said.find((s) => /(?<![א-ת])(?:מכי(?:ן|נה|נים|נות)|להכין)(?![א-ת])|\bprepares?\b/i.test(s)) || said.find((s) => SUBMITTING.test(s) && FACTS.deliver(s, true, false).length);
        if (work) asks.push(work);
      }
      if (asks.length || !bare) questions = name([...asks.slice(0, 20).map((s) => ({ kind: 'line', word: '', title: '', text: squash(s), points: 0, parts: [] })), ...questions].map((q, i) => ({ ...q, raw: q.kind === 'line' || q.kind === 'bullet' ? String(i + 1) : q.raw })));
    }
    // "Up to 250 words" may be about one question only.
    const items = flat(questions).map((x) => ({ id: x.q.id, text: squash(`${x.q.title} ${x.q.text}`) })), inItem = (quote) => items.findLast((x) => x.text.includes(quote.replace(/^\.{3}|\.{3}$/g, '').slice(0, 60)))?.id;
    for (const f of facts) if (/^(?:length|due|deliver|cite)$/.test(f.kind)) { const at = questions.length > 1 && inItem(f.quote); if (at) f.in = at; }
    const said = new Set(facts.map((f) => f.quote));
    for (const { s } of list) if (RULE.test(s) && s.length > 8 && !said.has(short(squash(s))) && !inItem(squash(s)) && !/["״”][^"״”]{20,}["״”]/.test(s) && !(ASKING.test(s) && /\?/.test(s)) && facts.filter((f) => f.kind === 'rule').length < 12) facts.push({ kind: 'rule', value: short(squash(s)), quote: short(squash(s)) });
    // A line in a list of demands is a demand, whatever its words.
    for (const p of root.parts.flatMap(function deep(x) { return [...(x.demand ? [x] : []), ...x.parts.flatMap(deep)]; })) for (const s of split(p.text)) { const q = short(squash(s)); if (s.length > 8 && !facts.some((f) => q.includes(f.quote) || f.quote.includes(q)) && !inItem(squash(s)) && facts.filter((f) => f.kind === 'rule').length < 12) facts.push({ kind: 'rule', value: q, quote: q }); }
    facts.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    const has = (k) => facts.some((f) => f.kind === k), words = text.split(/\s+/).filter(Boolean).length;
    const writing = facts.some((f) => f.kind === 'deliver' && /עבודה|חיבור|מאמר|נייר|דו|רפלקציה|סיכום|תקציר|essay|paper|report|reflection|summary/i.test(f.value));
    const missing = !words ? [] : [!due && !has('due') && 'due', !has('team') && 'team', !has('file') && !has('where') && 'file', writing && !has('length') && 'length', !has('cite') && /סקירת ספרות|מאמרים|מקורות אקדמ|literature|academic sources/i.test(text) && 'cite'].filter(Boolean);
    return { facts, questions, numbered, missing, words };
  }
  // Every question and part in reading order, with the text above it.
  function flat(questions, above = []) {
    return questions.flatMap((q) => [{ q, above, leaf: !q.parts.length }, ...flat(q.parts, [...above, q])]);
  }

  // ----- Where the material helps -----
  const DO = re(`^(?:[וש]?(?:${DO_HE})(?:ו|י)?|${DO_EN})$`), PLAIN = new Set('שאלה שאלות סעיף חלק תשובה דוגמה דוגמא הבדל לפחות קורס שיעור הרצאה עמוד עמודים מילים נקודות בונוס רשות עושים עשה פעם הבאה אחרת יותר פחות אחד אותו אותם שנה כל example question answer part difference using least following'.split(' '));
  // What a model calls a search word and is about the work, not about the subject.
  const VAGUE = 'שמות קבוצה קבוצתי שאלת מחקר נושא נושאים הצגה הצגת מצגת פרויקט עבודה עמוד קצר קצרה כתיבה כתיבת סיכום מאמר מאמרים מקורות ספרות אקדמיים זמני בחירה בחירת דוגמאות ניתוח מסקנות topic presentation project paper essay summary sources writing analysis examples';
  let vague = null; // as the search writes them
  // The words of a question that say what it is about.
  function topicOf(q, above = []) {
    const own = [q.title, q.text, ...(q.parts.length && !q.text ? q.parts.map((p) => p.text) : [])].join(' ');
    const words = (s) => [...new Set((s.match(/[\p{L}\d][\p{L}\d"״'׳-]*/gu) || []).filter((w) => w.length > 1 && !DO.test(w) && !PLAIN.has(w) && !/^\d+$/.test(w)))];
    const mine = words(own), few = MH.contentWords(mine.join(' ')).length < 4;
    // "Calculate it" says little without the question it is part of.
    return { own: mine.slice(0, 40).join(' '), text: [...new Set([...mine.slice(0, 40), ...(few ? words(above.map((a) => `${a.title} ${a.text}`).join(' ')).slice(0, 25) : [])])].join(' ') };
  }
  // -> [{ passage, score, cover }], the best first; nothing when the material does
  // not speak about it. index: MH.buildIndex(passages)
  //   words  terms the model expects in the lecture    near  { vectors, queryVector }
  //   topic  the question is the name of a concept
  function places(q, above, index, { limit = 3, near, words = [], topic = false } = {}) {
    const about = topicOf(q, above);
    if (!about.text) return [];
    const formsOf = (p) => p.forms || (p.forms = new Set(MH.searchWords(p.text).flatMap(MH.wordForms)));
    const wanted = (text) => [...new Set(MH.contentWords(text))].filter((w) => w.length > 2).map(MH.wordForms);
    const count = (want, have) => want.filter((all) => all.some((f) => have.has(f))).length;
    // "FIFO" and "Belady" in a Hebrew question are names: one is enough.
    const latin = /[א-ת]/.test(about.text) ? (about.own.match(/[A-Za-z][A-Za-z\d-]{2,}/g) || []).filter((w) => !/\d{2}/.test(w)).map(MH.foldWord) : [], rare = index.size * 0.12 + 2;
    const names = [...new Set(latin)].filter((w) => { const n = index.passages.filter((p) => formsOf(p).has(w)).length; return n && n <= rare; });
    // A whole term of the model ("cross elasticity") that stands in the passage.
    vague = vague || new Set(MH.searchWords([...PLAIN, VAGUE].join(' ')));
    const terms = words.filter((x) => !MH.searchWords(x).every((w) => vague.has(w))).map(wanted).filter((w) => w.length);
    const mine = wanted(about.text), found = new Map(), out = [];
    index.query(about.text, { limit: 14, ...(near || {}) }).forEach((r, i) => found.set(r.passage.id, { ...r, rank: 1 / (6 + i) }));
    if (words.length) index.query(words.join(' '), { limit: 14 }).forEach((r, i) => { const k = found.get(r.passage.id); if (k) k.rank += 1 / (6 + i); else found.set(r.passage.id, { ...r, cover: 0, rank: 1 / (6 + i) }); });
    // "דפדוף (paging)" is one concept with two names.
    const called = topic ? [q.text.replace(/\([^)]*\)/g, ' '), ...(q.text.match(/\(([^)]+)\)/g) || []), ...q.text.split(/\s*\/\s*/)].map(wanted).filter((w) => w.length) : [];
    for (const r of [...found.values()].sort((a, b) => b.rank - a.rank)) {
      const have = formsOf(r.passage), n = count(mine, have);
      r.words = n; r.terms = terms.filter((t) => count(t, have) === t.length).length;
      const fits = topic ? called.some((w) => count(w, have) === w.length) : names.some((w) => have.has(w)) || (n >= 2 && r.cover >= 0.3) || (n >= 4 && r.cover >= 0.24) || r.terms >= 2;
      if (!fits) continue;
      const s = r.passage.src;
      // One link for each page, and for each few minutes of a lecture.
      if (out.some(({ passage: { src: k } }) => k.id === s.id && (s.kind === 'doc' ? k.page === s.page : Math.abs((k.start || 0) - (s.start || 0)) < 150))) continue;
      out.push(r);
      if (out.length >= limit) break;
    }
    return out;
  }

  // ----- The list of assignments -----
  // One row for each, from all that is known: Moodle's list of what is due, the
  // dashboard as it was last seen, the text of downloaded courses, own notes.
  //   timeline: [{ cmid, title, course, courseId, due, url, text }]
  // Two Moodles count from 1, each its own assignment 7.
  const scoped = (url, id) => (id && /^\d+$/.test(id) && url && MH.site?.scoped ? MH.site.scoped(url, String(id)) : String(id || ''));
  const cmidOf = (doc) => scoped(doc.url, doc.id.split('|')[1]);
  const HEAD = /^(?:להגיש עד|אי אפשר להגיש אחרי|Due|Not accepted after): .*$/;
  function textOfDocs(docs) {
    let due = null;
    const text = docs.map((d) => d.pages.map((p) => p.text).join('\n').split('\n').filter((l, i) => {
      if (i > 1 || !HEAD.test(l.trim())) return true;
      if (/^(?:להגיש עד|Due)/.test(l.trim())) due = MH.parseDate(l.replace(/ב?שעה/, ' '))?.getTime() || due;
      return false;
    }).join('\n')).join('\n\n').trim();
    return { text, due };
  }
  // The page of the assignment knows of an extension, the list of a new date.
  // So the page counts for as long as the list says what it said back then.
  const dueOf = (data, r) => (r.listed && r.listed !== data.listed ? r.listed : data.due ?? r.due);
  // A page that shows its hours in another time zone than ours means the same moment.
  const sameDue = (page, list) => (page && list && Math.abs(page - list) <= 14 * 36e5 && (page - Math.floor(list / 6e4) * 6e4) % 18e5 === 0 ? list : page || list || null);
  function gather({ timeline = [], snapshot = [], courses = [], base = '', links = {} }) {
    const rows = new Map(), courseOf = (id, name) => courses.find((c) => c.courseId && c.courseId === String(id || '')) || (name && courses.find((c) => c.key === MH.library.courseKey(name))) || { key: name ? MH.library.courseKey(name) : '', name: name || '', courseId: String(id || ''), recs: [], docs: [], notes: [] };
    const row = (key, make) => { if (!rows.has(key)) rows.set(key, { key, cmid: key.startsWith('assign:') ? key.slice(7) : '', title: '', url: '', due: null, text: '', note: null, docs: [], ...make }); return rows.get(key); };
    for (const x of timeline) Object.assign(row(`assign:${x.cmid}`, { course: courseOf(x.courseId, x.course) }), { title: x.title, due: x.due, url: x.url, text: x.text || '', left: !!x.left, listed: x.due });
    for (const x of snapshot) if (/^assign:\d+$/.test(x.id)) { const url = /^https?:.*\/mod\/assign\/view\.php\?/.test(x.url || '') ? `${x.url.split('?')[0]}?id=${x.id.slice(7)}` : base && `${base}/mod/assign/view.php?id=${x.id.slice(7)}`, r = row(`assign:${scoped(url, x.id.slice(7))}`, { course: courseOf('', x.course), url }); r.title = r.title || x.title; r.due = r.due || x.due; r.listed = r.listed || x.due; }
    for (const c of courses) {
      const own = new Map();
      for (const d of c.docs) if (d.kind === 'assign') { const id = cmidOf(d); if (id) own.set(id, [...(own.get(id) || []), d]); }
      for (const [id, docs] of own) {
        const r = row(`assign:${id}`, { course: c }), got = textOfDocs(docs);
        r.course = c; r.docs = docs; r.url = r.url || docs[0].url; r.title = r.title || docs[0].name.split(': ')[0].replace(/\.\w{2,4}$/, ''); r.due = r.due || got.due;
        if (got.text.length > r.text.length) r.text = got.text;
      }
      for (const n of c.notes) if (n.kind === 'task') {
        const r = row(n.ref.replace(/^task\|/, ''), { course: c });
        Object.assign(r, { note: n, title: n.title || r.title, due: dueOf(n.data, r), url: r.url || n.data.url || '', text: n.data.text || r.text, status: n.data.status || '' });
        if (!r.course.docs.length && !r.course.recs.length) r.course = c;
      }
    }
    // Where to look for help: its own course. When nothing here is known to be
    // from it, the recordings that by their name are, or probably are.
    const spare = courses.filter((c) => !c.courseId && c.recs?.length).flatMap((c) => c.recs), seen = new Map();
    const look = (c) => {
      if (!c.name || c.recs?.length || c.docs?.some((d) => d.kind !== 'assign') || !spare.length) return c;
      if (!seen.has(c.key)) {
        const list = MH.library.arrange({ recs: spare, seen: [{ id: 'this', name: c.name }], links }), own = list.find((x) => x.courseId === 'this'), key = own?.key || MH.library.courseKey(c.name);
        seen.set(c.key, (own?.recs.length ? own : list.find((x) => x.maybe === key))?.recs || []);
      }
      return { ...c, recs: seen.get(c.key) };
    };
    return [...rows.values()].map((r) => ({ ...r, url: /^https?:/.test(r.url) ? r.url : '', look: look(r.course), done: !!r.note?.data.finished || (r.status === 'submitted' && r.note?.data.finished !== false) || (r.left && r.note?.data.finished == null) }));
  }
  // Open ones first, the nearest at the top; what is over, last.
  function sorted(rows, now = Date.now()) {
    const open = rows.filter((r) => !r.done && !(r.due && r.due < now)), late = rows.filter((r) => !r.done && r.due && r.due < now), done = rows.filter((r) => r.done);
    open.sort((a, b) => (a.due || Infinity) - (b.due || Infinity) || a.title.localeCompare(b.title));
    for (const x of [late, done]) x.sort((a, b) => (b.due || 0) - (a.due || 0));
    return { open, late, done };
  }
  // A guess, for the study plan: what the model estimated, or by the questions.
  const EFFORT = { small: 30, medium: 90, large: 240 };
  // The study plan asks for all of them at every click.
  const texts = new Map();
  function readOnce(text) {
    if (!texts.has(text)) { if (texts.size > 300) texts.clear(); texts.set(text, readAssignment(text)); }
    return texts.get(text);
  }
  function minutesFor(row, read) {
    const steps = row.note?.data.ai?.steps, ticked = row.note?.data.ticks || {};
    if (steps?.length) return Math.min(1800, Math.round(steps.reduce((n, x) => n + (ticked[x.id] ? 0 : EFFORT[x.effort] || 90), 0) / 15) * 15);
    if (!row.text) return 180;
    const all = read || readOnce(row.text), leaves = flat(all.questions).filter((x) => x.leaf), left = leaves.filter((x) => !ticked[`q${x.q.id}`]);
    const pages = Math.max(0, ...all.facts.filter((f) => f.kind === 'length').map((f) => { const n = Number((f.value.match(/\d+(?=\s*(?:עמוד|pages?))/) || [])[0]); return n < 40 ? n : 0; }));
    return Math.min(1800, Math.max(60, Math.round(Math.max(left.length * 25 + 45, pages * 60 * left.length / (leaves.length || 1)) / 15) * 15));
  }

  MH.assignment = { gather, scoped, cmidOf, sameDue, sorted, minutesFor, places, topicOf, read: readAssignment, flat, isTask, DO: re(`^(?:ו?(?:${DO_HE})(?:ו|י)?|${DO_EN})$`) };
})(self.MH = self.MH || {});
