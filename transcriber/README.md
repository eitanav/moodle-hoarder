# Moodle Hoarder Transcriber MVP

<div dir="rtl">

כלי תמלול מקומי ונפרד מהתוסף: גוררים/בוחרים הקלטת קורס, בוחרים מודל Whisper, ומקבלים תמלול עברי בפורמטים שמתאימים גם לבן אדם וגם ל-LLM.

> סטטוס: MVP ראשון לבדיקה. לא נוגע בקוד הורדת ה-Zoom של התוסף.

## מה זה מוציא

לכל קובץ `lecture.mp4` נוצרת תיקיית `transcripts/` עם:

- `lecture.txt` — טקסט קריא עם timestamps.
- `lecture.srt` — כתוביות SubRip.
- `lecture.vtt` — כתוביות WebVTT.
- `lecture.json` — JSON עם schema, שם מקור, מודל, שפה ו-segments עם `start`/`end`/`text`.

## הממשק החדש — אפליקציית web מקומית (מומלץ)

מעבר ל-GUI הישן (Tkinter) וה-CLI, יש עכשיו ממשק web מקומי מעוצב באותו theme של
התוסף (כולל מצב כהה/בהיר ו-accent ורוד/כחול-אריאל). הוא נפתח בדפדפן אבל רץ
לגמרי על המחשב שלך — שום הקלטה לא עוזבת את המחשב.

הפעלה ב-Windows: דאבל-קליק על

```text
run_web_windows.bat
```

או ידנית מכל מערכת הפעלה:

```powershell
cd transcriber
python run_web.py
```

זה פותח טאב ב-`http://127.0.0.1:8765/`. מה אפשר לעשות שם:

- **מחסנים (warehouses):** אוספים בעלי שם של קבצים. כל מחסן הוא תור נפרד.
- **העלאה / גרירה:** גוררים קבצים לאזור ההעלאה (או לוחצים לבחירה). תומך
  ב-MP4/MP3/M4A/WAV/WEBM/MOV/MKV ועוד.
- **תמלול ברצף:** לחיצה על "התחל תמלול ברצף" מתמללת את כל הקבצים במחסן אחד-אחרי-השני,
  עם פס התקדמות חי לכל קובץ ולוג מלא. אפשר לעצור באמצע.
- **מיקום פלט:** בהגדרות בוחרים את התיקייה שאליה נשמרים התמלולים (לכל מחסן
  נוצרת תת-תיקייה בשם המחסן). אפשר גם לבחור תיקייה ספציפית לכל מחסן בנפרד.
- **פורמטים:** בוחרים אילו קבצים ייווצרו לכל תמלול — TXT / SRT / VTT / JSON.
- **שאר ההגדרות:** מודל Whisper, שפה, Device/Compute, Beam size, והמרת ffmpeg מוקדמת —
  כולן נשמרות בין הפעלות.

ההגדרות והמחסנים נשמרים תחת `~/.moodle-hoarder-transcriber/`. הדף, השרת וכל ה-API
מאזינים רק ל-`127.0.0.1`, כך שאף אחד אחר ברשת לא יכול לגשת אליהם. השרת גם דוחה
בקשות שמגיעות מאתרים אחרים שפתוחים בדפדפן שלך.

אם התוכנה כבר פתוחה, הפעלה נוספת פשוט תפתח את הטאב הקיים. אם תוכנה אחרת תופסת את
הפורט, אפשר לבחור אחר: `python run_web.py --port 8766`.

נתקעת? כל הפתרונות ל-GPU/PyAV/CUDA למטה תקפים גם לממשק ה-web (אותו מנוע תמלול),
ושגיאות מופיעות בלוג שבמסך וגם בחלון ה-CMD שממנו הפעלת.

## האם RTX 3070 Laptop מספיק?

כן. ברוב המחשבים עם NVIDIA RTX 3070 Laptop יש בדרך כלל 8GB VRAM, וזה אמור להספיק טוב ל-`large-v3-turbo` עם `cuda` + `float16`. אם יש שגיאת זיכרון, נסה לפי הסדר:

1. להשאיר מודל `large-v3-turbo` ולהחליף `Compute` ל-`int8_float16`.
2. לעבור למודל `medium`.
3. לעבור ל-`Device=cpu` ו-`Compute=int8` — איטי יותר אבל אמור לעבוד.

## עדכון דרך update.bat

אם `update.bat` נתקע על מחיקת `transcriber/.venv/.../ctranslate2.dll`, זה אומר ש-Python/GUI עדיין מחזיק את הקובץ פתוח. סגור את חלון התמלול וכל תהליך Python שרץ, לחץ `n` או סגור את חלון ה-CMD, ואז הרץ שוב את `update.bat`. המעדכן המעודכן שומר את `.venv` המקומי ולא מנסה למחוק אותו.

העדכון לא מוחק קבצים שהוספת לתיקייה בעצמך (הקלטות, תמלולים). אם ערכת קבצים של התוסף, העריכות שלך נשמרות ב-`git stash` לפני העדכון.

## התקנה והרצת GUI ב-Windows

הדרך הכי פשוטה: להיכנס לתיקיית `transcriber` וללחוץ דאבל-קליק על:

```text
run_gui_windows.bat
```

הקובץ הזה יוצר `.venv` אם צריך, מתקין `faster-whisper` אם הוא חסר, ואז פותח את ה-GUI. אם אתה מקבל שגיאה על dependency חסר, זה כמעט תמיד אומר שהרצת `python run_gui.py` מסביבת Python אחרת במקום דרך `run_gui_windows.bat`.

התקנה ידנית, אם אתה מעדיף PowerShell:

```powershell
cd transcriber
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
python run_gui.py
```

> בפעם הראשונה המודל יורד מהאינטרנט. אחרי זה הוא נשמר ב-cache של Hugging Face/CTranslate2.

### הורדת מודל מראש עם התקדמות

אם התוכנה נראית תקועה על טעינת מודל, אפשר להוריד/לבדוק את המודל בנפרד לפני התמלול:

- ב-GUI לחץ על `הורד מודל` אחרי בחירת המודל. זה לא מתמלל קובץ, רק מוריד או בודק את ה-cache ומדפיס התקדמות ללוג.
- דרך CLI:

```powershell
python transcribe.py --download-model --model small
python transcribe.py --download-model --model large-v3-turbo
```

ההורדה היא רק של קבצי המודל מ-Hugging Face. ההקלטות שלך לא נשלחות לענן. אחרי שהמודל מוכן, התמלול טוען אותו מתוך cache מקומי.

### איך יודעים שזה מתקדם?

אם הלוג מראה `Loading model large-v3-turbo on cuda (float16)`, הכלי עדיין טוען/מוריד את המודל ומאתחל CUDA. בפעם הראשונה זה יכול לקחת כמה דקות בלי אחוזי התקדמות. אחרי שהמודל נטען תראה `Model loaded`.

בגרסה הנוכחית שלב `Preparing audio with ffmpeg before transcription` מופיע לפני טעינת המודל, עם התקדמות `Prepared audio ... (%)`. זה שלב CPU/דיסק שממיר MP4/M4A/WAV לקובץ WAV פשוט של 16kHz כדי למנוע תקיעה שקטה בקריאת קובצי וידאו ארוכים. אחריו מגיע שלב טעינת המודל, ואם הוא ארוך תראה הודעות `Still loading model ...` כל 30 שניות. רק אחרי `Model loaded` תראה שורות `Decoded ... (%)` לפי הזמן שכבר תומלל מתוך ההקלטה.

חשוב: בתחילת הריצה יכול להיות שה-GPU כמעט לא מתאמץ כי הורדת המודל, טעינת הקובץ, המרת ffmpeg, VAD וחלק מההכנה רצים בעיקר על CPU/דיסק. כששורות `Decoded ...` מתחילות, אמורה להיות קפיצה ב-`Dedicated GPU memory`/VRAM, ולעיתים גם קפיצות קצרות ב-`GPU utilization`. אם VRAM עולה בכמה GB זה סימן חזק שהמודל יושב על הכרטיס גם אם האחוזים ב-Task Manager נראים נמוכים.

כדי לבדוק ישירות מתוך התוכנה, לחץ על הכפתור `בדוק GPU` או הרץ CLI:

```powershell
python transcribe.py --diagnose-gpu
```

ברירת המחדל מותאמת למחשב שלך: `Device=cuda`, `Compute=float16`, מודל `large-v3-turbo`, שפה `he`. אם זה עדיין לא מגיע ל-`Decoded`, לחץ `מצב בדיקה` כדי להריץ פעם אחת עם `model=base`; אם `base` עובד, הבעיה היא הורדה/טעינה של `large-v3-turbo` ולא כל הצינור.

אם `tkinterdnd2` מותקן, אפשר לגרור קובץ לשדה. גם בלי drag-and-drop אפשר ללחוץ "בחר קובץ".


### שגיאת `module av has no attribute audio`

אם מופיעה שגיאה `module 'av' has no attribute 'audio'`, סגור את תוכנת התמלול והריץ שוב `run_gui_windows.bat`. הסקריפט יבדוק גם את תתי-המודולים של PyAV, והקוד מאתחל אותם לפני הקריאה ל-Whisper. אם זה עדיין קורה, הרץ ידנית מתוך `transcriber`:

```powershell
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade --force-reinstall -r requirements.txt
```

### שגיאת `PyAV/faster-whisper audio decoder is not initialized correctly`

ההודעה הזאת מציגה כעת גם את השגיאה האמיתית שמתחת (`Underlying error: ...`). אם השגיאה האמיתית מזכירה `site` / `addpackage` / `.pth` / `distutils-precedence` / `_distutils_hack` או `UnicodeDecodeError` — הבעיה היא לא PyAV אלא ש-`.venv` עצמו פגום (קובץ `.pth` נכשל בכל הרצה של python, נפוץ ב-Windows עם locale עברי). הפתרון הוא למחוק ולבנות מחדש:

```powershell
cd transcriber
rmdir /s /q .venv
setup_windows.bat
```

`setup_windows.bat` משדרג כעת גם את `setuptools`/`wheel`, מה שמונע את התקלה הזאת מלכתחילה.

### שגיאת `Cannot uninstall av None` / `no RECORD file was found`

זו שגיאת pip, לא שגיאת PyAV: כש-`run_gui_windows.bat` מתקן תלויות הוא מריץ `pip install --force-reinstall`, וזה דורש מ-pip להסיר קודם את הגרסה הקיימת. אם `av` (או חבילה אחרת) הותקנה בעבר באופן לא תקני וחסר לה קובץ `RECORD`, pip לא יכול להסיר אותה בבטחה והתהליך נכשל. הסקריפט מתקן זאת אוטומטית כעת — אם `--force-reinstall` נכשל, הוא מנסה שוב עם `--ignore-installed` (שמדלג על שלב ההסרה ופשוט כותב מעל הקבצים הקיימים). אם זה עדיין נכשל, הפתרון הנקי ביותר הוא למחוק את `.venv` ולהריץ `setup_windows.bat` מאפס (ראו למעלה).

### שגיאת `Library cublas64_12.dll is not found or cannot be loaded`

זו לא שגיאה בקוד אלא חוסר ב-CUDA runtime: יש דרייבר NVIDIA תקין, אבל קבצי ה-DLL של `cuBLAS`/`cuDNN`/`cudart`/`nvJitLink` שצריך עבור Device=`cuda` חסרים או לא נגישים. החל מהגרסה הנוכחית, `setup_windows.bat`/`requirements.txt` מתקינים את כל החבילות האלה אוטומטית והכלי גם חושף ו-pre-load-ים את ה-DLLs מראש — אם בכל זאת מופיעה השגיאה (למשל בהתקנה ישנה שלא עברה `pip install -r requirements.txt` מחדש):

1. להתקין את כל ה-DLLs הנדרשים דרך pip (לא דורש התקנת CUDA Toolkit מלא):
   ```powershell
   cd transcriber
   .\.venv\Scripts\Activate.ps1
   python -m pip install --upgrade nvidia-cublas-cu12 nvidia-cudnn-cu12 nvidia-cuda-runtime-cu12 nvidia-nvjitlink-cu12 nvidia-cuda-nvrtc-cu12
   ```
   החלק הזה לוקח כמה דקות ומוריד מעל 1GB — אם ה-pip נכשל באמצע עם שגיאת SSL (`DECRYPTION_FAILED_OR_BAD_RECORD_MAC` או דומה), זו הפרעת רשת (אנטי-וירוס/VPN עם SSL inspection, או חיבור לא יציב) ולא תקלה אמיתית — פשוט להריץ את אותה פקודה שוב; pip ימשיך מאיפה שנעצר.
2. **למה שתי בעיות, לא אחת:** ראשית, `cublas64_12.dll` תלוי טרנזיטיבית ב-`cudart64_12.dll` (מ-`nvidia-cuda-runtime-cu12`) וב-`nvJitLink_120_0.dll` (מ-`nvidia-nvjitlink-cu12`) — אם אלה חסרים, Windows מדווח על השגיאה הזו על ה-DLL ההורה (`cublas64_12.dll`) גם אם הוא עצמו קיים בדיסק. שנית, גם כששני אלה מותקנים, `os.add_dll_directory()` בלבד לא מספיק: "safe DLL search mode" של Windows (החל מ-Python 3.8) מתעלם מ-PATH לטעינת DLL על-ידי extensions, אבל ה-loader הפנימי של CTranslate2 ב-Windows גם לא מתייעץ עם תיקיות שנרשמו דרך `AddDllDirectory`. הכלי פותר את שתי הבעיות: מתקין את שתי החבילות החסרות (ב-`requirements.txt`) וגם טוען מראש (pre-load) כל DLL רלוונטי דרך `ctypes.WinDLL()` לפני שCTranslate2 מנסה לטעון אותו.
3. לעבור ל-`Device=cpu` ב-GUI — איטי יותר אבל עובד בלי שום runtime של GPU.
4. לעדכן את דרייבר ה-GPU מאתר NVIDIA.

## דוח דיבאג

אם משהו נתקע או נופל, לחץ ב-GUI על `שמור דוח דיבאג`. הקובץ הוא JSON וכולל גרסאות Python/packages, בדיקות CUDA/NVIDIA, בדיקות PyAV/ffmpeg, פרטי קובץ ההקלטה, הגדרות הריצה והלוג האחרון. במקרה של שגיאה בזמן תמלול, הכלי מנסה לשמור דוח דיבאג אוטומטית בתיקיית הפלט.

אפשר גם ליצור דוח דרך CLI בלי להתחיל תמלול:

```powershell
python transcribe.py --debug-report debug.json
```

או עם קובץ הקלטה כדי לכלול probe של המדיה:

```powershell
python transcribe.py "C:\path\to\lecture.mp4" --debug-report debug.json --device cuda --compute-type float16 --model base
```

## הרצת CLI

```powershell
cd transcriber
.\.venv\Scripts\Activate.ps1
python transcribe.py "C:\path\to\lecture.mp4" --device cuda --compute-type float16 --model large-v3-turbo --language he
```

ברירת המחדל מכינה קודם WAV זמני עם ffmpeg. אם אתה רוצה לחזור להתנהגות הישנה ולשלוח את הקובץ ישירות ל-`faster-whisper`, הוסף `--no-preprocess-audio`.

אפשר לבחור תיקיית פלט:

```powershell
python transcribe.py "C:\path\to\lecture.mp4" --out "C:\path\to\course\transcripts"
```

## מודלים מומלצים

- `large-v3-turbo` — ברירת מחדל מומלצת: איכות טובה ומהיר יותר מ-large-v3.
- `large-v3` — איכות גבוהה יותר בחלק מהמקרים, כבד יותר.
- `medium` — fallback טוב אם חסר VRAM.
- `small` / `base` — בדיקות מהירות או מחשבים חלשים.

## מגבלות MVP

- אין עדיין צ'אט על הקורס.
- אין עדיין diarization / זיהוי דוברים.
- אין עדיין חיבור אוטומטי ל-ZIP/recordings של התוסף.
- אין עדיין resume ל-chunks ארוכים. זה השלב הבא לפני תמלול מאסיבי של עשרות שעות.

## השלב הבא המומלץ

1. לבדוק על הקלטה אמיתית של 10–20 דקות.
2. לבדוק על הקלטה של שעה.
3. אם האיכות טובה — להוסיף chunking+resume.
4. אחר כך להוסיף ניקוי/סיכום עם LLM ו-JSON שמתאים ל"שאל את הקורס".

</div>
