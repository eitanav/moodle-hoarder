# העלאה לחנות התוספים של Chrome

> **לפני הגשה:** לעבור על "בדיקה על החשבון האמיתי" בסוף הדף. החבילה מוכנה מבחינה טכנית, אבל היא עוד לא נבדקה על חשבון אמיתי. ההגשה היא החלטה שלך.

## לפני הכול

1. בונים את החבילה (צריך Node.js):

   ```bash
   node scripts/build-store.mjs
   ```

   מתקבל `dist/moodle-hoarder-store-<גרסה>.zip`. זה הקובץ שמעלים, לא ה־ZIP של GitHub. הוא נבנה בלי כלי הפיתוח, **בלי הורדת סרטוני Zoom** ובלי האזור האישי. (`--with-personal` בונה קובץ עם שם אחר, שמסתיים ב־`-with-personal`.)
2. בודקים אותה פעם אחת על החשבון האמיתי: `chrome://extensions` ← Developer mode ← Load unpacked ← התיקייה `dist/store`. מכבים קודם את גרסת הפיתוח. רשימת הבדיקות בסוף הדף.
3. פותחים חשבון מפתח ב־https://chrome.google.com/webstore/devconsole (תשלום חד־פעמי של 5 דולר) ומאמתים את כתובת המייל שתוצג לציבור.

## העלאה

**Items ← New item**, בוחרים את ה־ZIP, ומעתיקים את הטקסטים מ־`store/listing.md`.

| שדה | מה להעלות |
|---|---|
| Store icon | `icons/icon-128.png` |
| Screenshots (1280x800) | חמש התמונות מ־`store/images/he`, ולאנגלית מ־`store/images/en` |
| Small promo tile (440x280) | `promo-small-440x280.png` |
| Marquee promo tile (1400x560) | `promo-marquee-1400x560.png`, לא חובה |

גודלי התמונות נכתבו מהזיכרון. אם הטופס מבקש גודל אחר, הוא יגיד את זה.

## לשונית Privacy practices

**Single purpose**

```
Lets a student save the materials of their own Moodle courses (files, assignments, deadlines and the transcripts of the course's Zoom recordings) and study from them on their own computer.
```

**נימוק לכל הרשאה**

| הרשאה | טקסט להדבקה |
|---|---|
| `storage`, `unlimitedStorage` | Keeps settings, download history, partly downloaded courses, and the study page (transcripts the user downloaded, summaries, flashcards, plan) on the user's computer only. Course files can be larger than the default quota. |
| `activeTab` | When the user clicks the toolbar icon, reads the address and page of the current tab, to recognise a Moodle site of an institution the user has not added yet and offer to add it. |
| `downloads` | Saves the ZIP, transcript and calendar files the user asked for. |
| `scripting` | Reads the list of courses, tasks and recordings from the page the user has open, when the user opens the extension. For recordings the user picked, collects their links from the Zoom list, and reads the transcript from Zoom's own responses in the recording page (a script packaged with the extension, run in the page's main world). Adds the "Hide" button to the dashboard of a Moodle site the user added. While "stay logged in" is on, or a download waits for a login, a small script on the Moodle pages the user opens tells whether the user is logged in and reads the session key Moodle puts in the page; it is used only for requests to that same site. No remote code. |
| `offscreen` | Parses course pages, builds the ZIP file and runs long study tasks in the background, so they continue after the popup closes. |
| `contextMenus` | Adds "Download with Moodle Hoarder" when right-clicking a Moodle link. |
| `notifications` | Tells the user that a download finished, failed or needs a login, and shows the optional reminder before a deadline. |
| `alarms` | Deletes leftover temporary files once a day, checks the progress of long tasks, including the optional transcription tool on the user's own computer, and runs options that are off by default: the reminder a day before a deadline, and staying logged in while a Moodle tab is open. |
| `declarativeNetRequestWithHostAccess` | Changes headers only on requests made by the extension itself: the Origin header of requests to the optional AI program on the user's own computer, which refuses extensions otherwise. It does not affect the user's browsing. |
| Host `*.ariel.ac.il` | The university's Moodle site: reading the course the user picked and downloading its files. |
| Host `*.zoom.us` | The course's Zoom recordings: listing them and reading the transcripts the user picked. |
| Optional host `*.ac.il` | Never requested as a whole. When a student of another Israeli university adds their Moodle, access is requested from their click, for that one site only. It can be removed in the options. |
| Optional hosts `127.0.0.1`, `localhost` | Requested only when the user turns on the study assistant (Ollama) or the transcription tool. Both are separate programs on the user's own computer. |

**Remote code:** No, I am not using remote code.

**Data usage:** מסמנים רק **Personally identifiable information**, בגלל שדה המייל (לא חובה) בטופס המשוב. שום דבר אחר לא יוצא מהמחשב. מסמנים את שלוש ההצהרות שבסוף. מי שבונה עם `--with-personal` צריך לבדוק מחדש את "מטרה אחת" ואת ההצהרות, כי אז יש גם ציונים ומערכת שעות.

**Privacy policy URL**

```
https://github.com/eitanav/moodle-hoarder/blob/main/PRIVACY.md
```

הקישור חייב להיות פתוח לכולם, ולכן קודם דוחפים את הגרסה ל־GitHub.

## לשונית Test instructions

הבודקים של Google לא יכולים להיכנס למודל של אריאל. מדביקים:

```
The extension works on university Moodle sites (Ariel University by default), which need a student account, so its main screens cannot be reached without one. Without an account you can check: the popup on any page (explains where to go); the options page; and the study page (the book icon in the popup): press "Add transcript file" and choose any .vtt, .srt or .txt transcript, then try the exam moments, the search in "Ask the course", the flashcards (add one by hand), an assignment pasted as text, and the study plan. The study assistant is optional and needs Ollama installed on the computer.
```

## סיכונים שכדאי להכיר

- **"Moodle" ו־"Zoom" הם סימנים מסחריים.** השם אומר "לא רשמי" והסמל לא מזכיר את הסמלים שלהם. אם Google תדחה בגלל השם, אפשר לשנות ל־"Course Hoarder for Moodle" בקבצים `_locales/*/messages.json` ולבנות מחדש.
- **סרטוני Zoom:** Google אוסרת על תוספים שמאפשרים הורדה לא מורשית של תוכן מוגן, והתוסף לא יכול לדעת אם המרצה כיבה את כפתור ההורדה. לכן הכפתור לא נמצא בחבילת החנות, והוא נשאר בגרסת GitHub. לא מזכירים אותו בדף החנות.
- **תמלולים:** התוסף קורא רק תמלול שכבר מוצג לסטודנט בעמוד ההקלטה, ולא עוקף סיסמה. כדאי לבדוק מה אומרים הכללים של האוניברסיטה.
- **מטרה אחת:** מרכז הלימוד עובד רק על החומר שהתוסף שמר, ולכן הוא חלק מאותה מטרה. האזור האישי הוא נושא אחר, ולכן הוא בחוץ.
- **מוסדות אחרים:** בדף החנות לא מבטיחים מוסד שלא נבדק.
- **המזהה משתנה.** גרסת החנות היא תוסף נפרד מגרסת הפיתוח, ולכן ההיסטוריה לא עוברת. לא כדאי להפעיל את שתיהן יחד.
- אפשר לפרסם קודם כ־Unlisted (רק מי שיש לו קישור), ולעבור לציבורי אחרי כמה ימים.

## בדיקה על החשבון האמיתי

הבדיקות האוטומטיות רצות מול אתרים מדומים. את אלה אפשר לבדוק רק עם חשבון אמיתי:

- [ ] קורס אחד: הקבצים יורדים, והחלון נסגר באמצע בלי לעצור את ההורדה. השהיה והמשך.
- [ ] "הקורסים שלי": בחירה של שני קורסים.
- [ ] Zoom: סריקה של רשימת ההקלטות, תמלול של שתיים שאינן הראשונות ברשימה, ובדיקה שהתוכן מתאים לתאריך.
- [ ] Zoom, בגרסת GitHub בלבד: סרטון אחד שמותר להוריד.
- [ ] לוח המטלות: הסתרה, והעברה ליומן.
- [ ] מרכז הלימוד: רמזים מהרצאה אמיתית אחת. האם מה שמסומן באמת נאמר?
- [ ] מטלות: "הבאת המטלות מהמודל", ובדיקה שהתאריכים נכונים.
- [ ] האזור האישי, בגרסת GitHub: קריאה של עמוד הציונים, המערכת והמבחנים. האם הטבלה נכונה לפני השמירה? האם הממוצע זהה לזה שבפורטל?
- [ ] יומן: ייבוא קובץ של מערכת השעות ל־Google Calendar, ואז ייבוא של קובץ מעודכן. האם אין כפילויות?
- [ ] עוזר הלימוד: ארבעת השלבים בהגדרות, וסיכום אחד.
- [ ] תמלול מקומי: ההתקנה על Windows, והקלטה קצרה אחת.
- [ ] שדרוג מ־3.0.0 באותה תיקייה: ההיסטוריה והתמלולים נשארו.
- [ ] מוסד אחר (סטודנט משם): הוספה דרך הפופאפ, וקורס אחד.
- [ ] טופס המשוב: שליחת הודעה אחת.
