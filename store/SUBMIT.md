# העלאה לחנות התוספים של Chrome

## לפני הכול

1. בונים את החבילה (צריך Node.js):

   ```bash
   node scripts/build-store.mjs
   ```

   מתקבל `dist/moodle-hoarder-store-<גרסה>.zip`. זה הקובץ שמעלים, לא ה־ZIP של GitHub.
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
Lets a student save their own course materials from Ariel University's Moodle, including the Zoom recordings, transcripts and deadlines of those courses, for offline study.
```

**נימוק לכל הרשאה**

| הרשאה | טקסט להדבקה |
|---|---|
| `storage`, `unlimitedStorage` | Keeps settings, download history, transcripts the user downloaded (can be turned off in the options), and partly downloaded courses, on the user's computer only. Course files can be larger than the default quota. |
| `downloads` | Saves the ZIP, transcript, video and calendar files the user asked for. |
| `scripting` | Reads the list of courses, tasks and recordings from the page the user has open, when the user opens the extension. For recordings the user picked, collects their links from the Zoom list, and reads the transcript or video address from Zoom's own responses in the recording page (a script packaged with the extension, run in the page's main world). No remote code. |
| `offscreen` | Parses course pages and builds the ZIP file in the background, so the download continues after the popup closes. |
| `contextMenus` | Adds "Download with Moodle Hoarder" when right-clicking a Moodle link. |
| `notifications` | Tells the user that a download finished or failed, and shows the optional reminder before a deadline. |
| `alarms` | Deletes leftover temporary files once a day, and runs the optional reminder a day before a deadline (off by default). |
| `declarativeNetRequestWithHostAccess` | Sets the Referer and Origin headers on the extension's own requests to Zoom's servers while it downloads a recording the user picked; without them the server refuses the file. The rule is limited to requests made by the extension, and does not affect the user's browsing. |
| Host `*.ariel.ac.il` | The university's Moodle site: reading the course the user picked and downloading its files. |
| Host `*.zoom.us` | The course's Zoom recordings: listing them and downloading the transcripts and videos the user picked. |

**Remote code:** No, I am not using remote code.

**Data usage:** מסמנים רק **Personally identifiable information**, בגלל שדה המייל (לא חובה) בטופס המשוב. שום דבר אחר לא יוצא מהמחשב. מסמנים את שלוש ההצהרות שבסוף.

**Privacy policy URL**

```
https://github.com/eitanav/moodle-hoarder/blob/main/PRIVACY.md
```

הקישור חייב להיות פתוח לכולם, ולכן קודם דוחפים את הגרסה ל־GitHub.

## לשונית Test instructions

הבודקים של Google לא יכולים להיכנס למודל של אריאל. מדביקים:

```
The extension works on Ariel University's Moodle (moodlearn.ariel.ac.il), which needs a student account, so its main screens cannot be reached without one. Without an account you can check: the popup on any page (explains where to go), the options page, and the "For the exam" page: press "Add transcript file" and choose any .vtt, .srt or .txt transcript to see highlights and search.
```

## סיכונים שכדאי להכיר

- **"Moodle" ו־"Zoom" הם סימנים מסחריים.** השם אומר "לא רשמי" והסמל לא מזכיר את הסמלים שלהם. אם Google תדחה בגלל השם, אפשר לשנות ל־"Course Hoarder for Moodle" בקבצים `_locales/*/messages.json` ולבנות מחדש.
- **הורדת סרטונים היא הסיכון הגדול ביותר לדחייה.** התוסף מוריד רק מה שכבר פתוח לסטודנט ולא עוקף סיסמה, אבל הוא לא יודע אם המרצה כיבה את כפתור ההורדה בהקלטה. Google אוסרת על תוספים שמאפשרים הורדה לא מורשית של תוכן מוגן. אם הגרסה נדחית בגלל זה, מפרסמים בלי כפתור "סרטונים" ומשאירים אותו בגרסת GitHub. כדאי גם לבדוק מה אומרים הכללים של האוניברסיטה.
- **המזהה משתנה.** גרסת החנות היא תוסף נפרד מגרסת הפיתוח, ולכן ההיסטוריה לא עוברת. לא כדאי להפעיל את שתיהן יחד.
- אפשר לפרסם קודם כ־Unlisted (רק מי שיש לו קישור), ולעבור לציבורי אחרי כמה ימים.

## בדיקה על החשבון האמיתי

הבדיקות האוטומטיות רצות מול אתרים מדומים. את אלה אפשר לבדוק רק עם חשבון אמיתי:

- [ ] קורס אחד: הקבצים יורדים, והחלון נסגר באמצע בלי לעצור את ההורדה.
- [ ] "הקורסים שלי": בחירה של שני קורסים.
- [ ] Zoom: סריקה של רשימת ההקלטות, תמלול של שתיים שאינן הראשונות ברשימה, ובדיקה שהתוכן מתאים לתאריך.
- [ ] Zoom: סרטון אחד.
- [ ] לוח המטלות: הסתרה, והעברה ליומן.
- [ ] טופס המשוב: שליחת הודעה אחת.
