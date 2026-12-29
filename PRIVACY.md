<div dir="rtl">

# מדיניות פרטיות: Moodle Hoarder

עדכון אחרון: 29.12.2026 (גרסה 3.0.0) · [English below](#privacy-policy-moodle-hoarder)

**התוסף לא אוסף עליך מידע ולא שולח מידע למפתח.** הכול קורה בדפדפן שלך. אין שרת, אין מעקב, אין פרסומות. היוצא היחיד מן הכלל הוא הודעת משוב שכתבת ושלחת בעצמך.

## מה התוסף קורא

- **מודל של אריאל:** הקורסים, הקבצים, המטלות והציונים שבחרת להוריד, ורשימת מועדי ההגשה בלוח הבקרה.
- **Zoom:** רשימת ההקלטות של הקורס, והתמלולים והסרטונים שבחרת.

הבקשות נשלחות לשרתים של המודל ושל Zoom עם החיבור הקיים שלך, כמו בגלישה רגילה. התוסף לא קורא את הסיסמה שלך ולא שומר את עוגיות החיבור.

- **הקלטות Zoom:** כדי לקבל תמלול או סרטון שבחרת, התוסף פותח לפעמים את ההקלטה בלשונית מושתקת ברקע, מפעיל שם את הנגן או את התמלול, וקורא את התשובה ש־Zoom שולח לעמוד. הלשונית נסגרת מיד אחר כך.
- **לוח הבקרה במודל:** התוסף מוסיף כפתור "הסתרה" ליד כל מטלה.
- **המודל רואה את ההורדה כצפייה.** פריט שהורדת עשוי להירשם במודל כפריט שצפית בו. אם הגדרת גבול לגודל קובץ, זה קורה כבר כשפותחים את התוסף בעמוד הקורס, כי צריך לשאול מה הגודל.

## מה נשמר במחשב שלך

| מה | עד מתי |
|---|---|
| הגדרות, מטלות שהוסתרו, קורסים מוצמדים, תור הקישורים, תזכורות שכבר נשלחו | עד מחיקה או הסרת התוסף |
| היסטוריית הורדות, הפריטים שכבר ירדו, מספר ההורדות של כל קורס, חיפושים אחרונים | עד "ניקוי היסטוריה" |
| ההורדה האחרונה או זו שנעצרה, כולל קישורים להקלטות | עד שהיא מסתיימת, מוסתרת, או "ניקוי היסטוריה" |
| תמלולים בעמוד "חשוב למבחן" | עד מחיקה. אפשר לכבות בהגדרות |
| מועדי ההגשה מהפעם האחרונה שנפתח לוח המטלות | מתחלפים בכל פתיחה |
| קבצים זמניים של הורדה שנעצרה | עד יומיים |

הסרת התוסף מוחקת את כל זה. קבצים שכבר ירדו נשארים בתיקיית ההורדות.

ה־ZIP כולל את ההגשות ואת המשוב שלך. לפני שמעבירים אותו למישהו כדאי לבחור "גרסה לשיתוף", שמשאירה אותם בחוץ. הקובץ `_url-debug.json` שבתוכו מתעד כתובות של קישורים שלא הצלחנו להפוך לקובץ, והוא לא נשלח לשום מקום.

## מה יוצא מהמחשב

- **טופס המשוב**, רק בלחיצה על "שליחה": מה שכתבת, המייל אם מילאת, גרסת התוסף והשפה. ההודעה עוברת למפתח דרך השירות [Web3Forms](https://web3forms.com/privacy).
- **בגרסת הפיתוח מ־GitHub בלבד:** בדיקת עדכונים שמורידה קובץ ציבורי מ־GitHub, בלי מידע עליך. אפשר לכבות בהגדרות. בגרסת החנות זה לא קיים.

## הרשאות

- גישה ל־`ariel.ac.il` ול־`zoom.us`: קריאה והורדה של מה שבחרת.
- `downloads`, `offscreen`: בניית קובץ ה־ZIP ברקע ושמירתו.
- `storage`, `unlimitedStorage`: השמירה המקומית שבטבלה.
- `scripting`: קריאת רשימות הקורסים, המטלות וההקלטות מהדף הפתוח, וקריאת התמלול והסרטון בעמוד של Zoom.
- `declarativeNetRequestWithHostAccess`: הכותרות Referer ו־Origin בבקשות של התוסף עצמו לשרתי הווידאו של Zoom.
- `contextMenus`, `notifications`, `alarms`: קליק ימני, הודעות, תזכורות ומחיקה יומית של קבצים זמניים.
- בגרסת הפיתוח בלבד: `debugger` (אבחון Zoom שמופעל ידנית) ו־`nativeMessaging` (כפתור העדכון).

השימוש במידע עומד ב־Chrome Web Store User Data Policy, כולל דרישות ה־Limited Use.

שאלות: [Issues ב־GitHub](https://github.com/eitanav/moodle-hoarder/issues).

</div>

# Privacy policy: Moodle Hoarder

Last updated: 29 December 2026 (version 3.0.0)

**The extension does not collect information about you and does not send any to the developer.** Everything happens in your browser. There is no server, no tracking and no advertising. The one exception is a feedback message that you write and send yourself.

**What it reads.** From Ariel University's Moodle: the courses, files, assignments and grades you chose to download, and the deadlines on your dashboard. From Zoom: the course's list of recordings, and the transcripts and videos you chose. Requests go to Moodle and Zoom with your existing login, as in normal browsing. The extension does not read your password or store login cookies. To get a transcript or video you chose, it sometimes opens the recording in a muted background tab, starts the player or transcript there, reads the answer Zoom sends to that page, and closes the tab. On the Moodle dashboard it adds a "Hide" button to each task. Moodle may record a downloaded item as viewed; if you set a file size limit, this already happens when you open the extension on a course page, because it has to ask for the sizes.

**What is kept on your computer.** Settings, hidden tasks, pinned courses, queued links and reminders already shown, until you delete them or remove the extension. Download history, the list of items already downloaded, how often each course was downloaded and recent searches, until you clear the history. The last or stopped download, including links to recordings, until it ends, you hide it, or you clear the history. Transcripts on the "For the exam" page, until you delete them (you can turn this off). The deadlines from the last time you opened the extension on the dashboard, replaced each time. Temporary files of a stopped download, for up to two days. Removing the extension deletes all of this; files already in your Downloads folder stay.

A ZIP includes your submissions and feedback. Before passing one to someone else, choose "Version to share", which leaves them out. The file `_url-debug.json` inside it lists the addresses of links that could not be turned into files; it is not sent anywhere.

**What leaves your computer.** The feedback form, only when you press Send: what you wrote, your email if you filled it in, the extension version and the language, delivered to the developer by [Web3Forms](https://web3forms.com/privacy). In the GitHub development version only: an update check that downloads a public file from GitHub, with no information about you; it can be turned off, and the store version does not have it.

The use of information received from Chrome APIs adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements.

Questions: [GitHub Issues](https://github.com/eitanav/moodle-hoarder/issues).
