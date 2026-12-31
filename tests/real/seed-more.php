<?php
// Second part of seed.php: a course full of the odd things lecturers do, one
// section per kind of activity. Runs on a site that part one already filled.
$teacher = $DB->get_record('user', ['username' => 'teacher']);
$student = $DB->get_record('user', ['username' => 'student']);
$other = $DB->get_record('user', ['username' => 'other']);
if ($DB->record_exists('course', ['shortname' => 'odd'])) { echo "odd course is there\n"; return; }
\core\plugininfo\mod::enable_plugin('subsection', 1);
$long = 'מאמר: ' . str_repeat('השפעת עומס קוגניטיבי על זיכרון העבודה של סטודנטים לתואר ראשון ', 3);
$png = function ($text, $rgb) {
  $i = imagecreatetruecolor(320, 90); imagefilledrectangle($i, 0, 0, 320, 90, imagecolorallocate($i, ...$rgb));
  imagestring($i, 5, 20, 36, $text, imagecolorallocate($i, 255, 255, 255));
  ob_start(); imagepng($i); return ob_get_clean();
};
$ctxof = fn($m) => context_module::instance($m->cmid);
$o = $gen->create_course(['fullname' => 'קורס עם כל המקרים', 'shortname' => 'odd', 'numsections' => 9, 'format' => 'topics',
  'summary' => 'x', 'enablecompletion' => 1], ['createsections' => true]);
foreach ([1 => 'קבצים וקישורים', 2 => 'דפים, תוויות וספרים', 3 => 'מטלות', 4 => 'בחנים', 5 => 'פורומים', 6 => 'מילון וויקי', 7 => 'שיעור, סקר ובחירה', 8 => 'שאר הפעילויות', 9 => 'מוסתר'] as $n => $name) {
  course_update_section($o, $DB->get_record('course_sections', ['course' => $o->id, 'section' => $n]), ['name' => $name] + ($n === 9 ? ['visible' => 0] : []));
}
foreach ([$teacher->id => 'editingteacher', $student->id => 'student', $other->id => 'student'] as $u => $role) $gen->enrol_user($u, $o->id, $role);
$sec0 = $DB->get_record('course_sections', ['course' => $o->id, 'section' => 0]);
$cctx = context_course::instance($o->id);
$put($cctx, 'course', 'section', $sec0->id, 'map.png', $png('course map', [30, 90, 160]));
$put($cctx, 'course', 'section', $sec0->id, 'לוח זמנים.pdf', $fixture('plan.pdf'));
$DB->update_record('course_sections', ['id' => $sec0->id, 'summaryformat' => FORMAT_HTML, 'summary' => '<p>ברוכים הבאים. שעות קבלה: יום ב 12:00, חדר 204.</p><p><img src="@@PLUGINFILE@@/map.png" alt="מפת הקורס"></p><p><a href="@@PLUGINFILE@@/%D7%9C%D7%95%D7%97%20%D7%96%D7%9E%D7%A0%D7%99%D7%9D.pdf">לוח זמנים</a></p>']);
$mod = fn($type, $section, $name, $more = []) => $gen->create_module($type, ['course' => $o->id, 'section' => $section, 'name' => $name] + $more);
$step = function ($what, $fn) { try { $fn(); } catch (Throwable $e) { echo "$what: " . $e->getMessage() . ' ' . basename($e->getFile()) . ':' . $e->getLine() . "\n"; } };
$html = ['introformat' => FORMAT_HTML];

// 1: files and links in every way Moodle shows them
$step('files', function () use ($mod, $put, $fixture, $png, $ctxof, $long, $html) {
  $file = function ($name, $display, $files, $more = []) use ($mod, $put, $ctxof) {
    $r = $mod('resource', 1, $name, ['display' => $display, 'defaultfilename' => array_key_first($files)] + $more);
    get_file_storage()->delete_area_files($ctxof($r)->id, 'mod_resource', 'content');
    foreach ($files as $n => $c) { $f = $put($ctxof($r), 'mod_resource', 'content', 0, $n, $c); if ($n === array_key_first($files)) file_set_sortorder($ctxof($r)->id, 'mod_resource', 'content', 0, '/', $n, 1); }
  };
  $pdf = $fixture('a.pdf');
  $file('מוטמע בדף', 1, ['embedded.pdf' => $pdf], ['intro' => '<p>לקרוא עד עמוד 4.</p>', 'printintro' => 1] + $html);
  $file('תמונה מוטמעת', 1, ['picture.png' => $png('picture', [150, 40, 60])]);
  $file('הורדה כפויה', 4, ['forced.pdf' => $pdf]);
  $file('במסגרת', 2, ['framed.pdf' => $pdf]);
  $file('בחלון קופץ', 6, ['popup.pdf' => $pdf]);
  $file('אתר קטן', 5, ['index.html' => '<h1>דף ראשי</h1><img src="a.png">', 'a.png' => $png('a', [0, 120, 80]), 'נספח.pdf' => $pdf]);
  $file('מצגת', 0, ['slides.pdf' => $pdf]); $file('מצגת', 0, ['slides.pdf' => $pdf . 'second']);
  $file($long, 0, ['1.pdf' => $pdf]);
  $file('שאלה 1/2: "מה?" <טיוטה> & עוד', 0, ['q.pdf' => $pdf]);
  $mod('url', 1, 'קישור אוטומטי', ['externalurl' => 'https://example.com/a?x=1&y=2']);
  $mod('url', 1, 'קישור מוטמע', ['externalurl' => 'https://www.youtube.com/watch?v=vJG698U2Mvo', 'display' => 1, 'intro' => '<p>לצפות לפני השיעור.</p>', 'printintro' => 1] + $html);
  $mod('url', 1, 'קישור במסגרת', ['externalurl' => 'https://syllabus.ariel.ac.il/view?c=1', 'display' => 2]);
  $mod('url', 1, 'קישור בחלון קופץ', ['externalurl' => 'https://syllabus.ariel.ac.il/file/download.pdf', 'display' => 6]);
  $mod('url', 1, 'קישור פתוח', ['externalurl' => 'https://syllabus.ariel.ac.il/file/download.pdf', 'display' => 5]);
  $mod('url', 1, 'קישור למטלה', ['externalurl' => 'https://moodlearn.ariel.ac.il/mod/assign/view.php?id=10']);
  $f = $mod('folder', 1, 'תיקייה עם תתי תיקיות', ['intro' => '<p>חומרי עזר.</p>'] + $html);
  $fs = get_file_storage();
  foreach ([['/', 'root.pdf'], ['/תרגולים/', 'תרגול 1.pdf'], ['/תרגולים/פתרונות/', 'תרגול 1.pdf']] as [$path, $n]) $fs->create_file_from_string(['contextid' => $ctxof($f)->id, 'component' => 'mod_folder', 'filearea' => 'content', 'itemid' => 0, 'filepath' => $path, 'filename' => $n], $pdf . $path);
  $f = $mod('folder', 1, 'תיקייה בעמוד הקורס', ['display' => 1, 'showexpanded' => 1]); $put($ctxof($f), 'mod_folder', 'content', 0, 'inline.pdf', $pdf);
  $f = $mod('folder', 1, 'תיקייה בלי הורדה', ['showdownloadfolder' => 0]); foreach (['x1.pdf', 'x2.pdf'] as $n) $put($ctxof($f), 'mod_folder', 'content', 0, $n, $pdf);
  $mod('folder', 1, 'תיקייה ריקה');
});

// 2: pages, labels, books
$step('pages', function () use ($mod, $put, $fixture, $png, $ctxof, $html, $gen) {
  $l = $mod('label', 2, 'תווית', ['intro' => '<h4>לפני שמתחילים</h4><p>קראו את <a href="@@PLUGINFILE@@/guide.pdf">המדריך</a>.</p><img src="@@PLUGINFILE@@/label.png" alt="תרשים">'] + $html);
  $put($ctxof($l), 'mod_label', 'intro', 0, 'guide.pdf', $fixture('g.pdf')); $put($ctxof($l), 'mod_label', 'intro', 0, 'label.png', $png('label', [90, 60, 140]));
  $p = $mod('page', 2, 'דף עם תמונות', ['content' => '<h3>מודל רב־שכבתי</h3><p><img src="@@PLUGINFILE@@/model.png" alt="המודל"></p><p>ראו <a href="@@PLUGINFILE@@/notes.pdf">הערות</a> ו<a href="https://example.com/x">אתר</a>.</p><p><video controls><source src="@@PLUGINFILE@@/clip.mp4" type="video/mp4"></video></p><table><tr><th>שלב</th><td>קידוד</td></tr></table>', 'contentformat' => FORMAT_HTML, 'printintro' => 1, 'intro' => '<p>תיאור הדף.</p>'] + $html);
  foreach (['model.png' => $png('model', [200, 120, 0]), 'notes.pdf' => $fixture('n.pdf'), 'clip.mp4' => str_repeat('v', 900)] as $n => $c) $put($ctxof($p), 'mod_page', 'content', 0, $n, $c);
  $mod('page', 2, 'דף ריק', ['content' => '<p></p>', 'contentformat' => FORMAT_HTML]);
  $b = $mod('book', 2, 'ספר עם תת־פרקים', ['intro' => '<p>מהדורה שלישית.</p>'] + $html);
  $bg = $gen->get_plugin_generator('mod_book');
  foreach ([['פרק ראשון', 0, 0, '<p>פתיחה.</p><p><img src="@@PLUGINFILE@@/fig1.png"></p>'], ['תת־פרק', 1, 0, '<p>פירוט, <a href="@@PLUGINFILE@@/table.pdf">טבלה</a>.</p>'], ['פרק מוסתר', 0, 1, '<p>לא לראות.</p>'], ['פרק שני', 0, 0, '<p>סיום.</p>']] as $i => [$t, $sub, $hid, $x]) {
    $ch = $bg->create_chapter(['bookid' => $b->id, 'title' => $t, 'content' => $x, 'subchapter' => $sub, 'hidden' => $hid, 'pagenum' => $i + 1]);
    if (!$i) $put($ctxof($b), 'mod_book', 'chapter', $ch->id, 'fig1.png', $png('fig 1', [10, 110, 110]));
    if ($i === 1) $put($ctxof($b), 'mod_book', 'chapter', $ch->id, 'table.pdf', $fixture('t.pdf'));
  }
});

// 3: assignments
$ag = $gen->get_plugin_generator('mod_assign');
$assign = fn($name, $more) => $ag->create_instance(['course' => $o->id, 'section' => 3, 'name' => $name, 'introformat' => FORMAT_HTML, 'submissiondrafts' => 0, 'assignsubmission_onlinetext_enabled' => 1, 'assignsubmission_file_enabled' => 1, 'assignsubmission_file_maxfiles' => 5, 'assignsubmission_file_maxsizebytes' => 1048576, 'assignfeedback_comments_enabled' => 1, 'assignfeedback_file_enabled' => 1, 'assignfeedback_editpdf_enabled' => 0, 'grade' => 100] + $more);
$step('assign', function () use ($assign, $put, $fixture, $png, $ctxof, $student, $teacher, $o) {
  global $DB;
  $a = $assign('עבודה שהוגשה ונבדקה', ['duedate' => time() - 3 * DAYSECS, 'cutoffdate' => time() - DAYSECS, 'intro' => '<p>כתבו סקירה. <img src="@@PLUGINFILE@@/rubric.png" alt="מחוון"></p><p>מקורות: <a href="@@PLUGINFILE@@/sources.pdf">רשימה</a></p>', 'activityeditor' => ['text' => '<p>לענות על שלוש השאלות לפי הסדר.</p>', 'format' => FORMAT_HTML, 'itemid' => file_get_unused_draft_itemid()]]);
  $DB->set_field('assign', 'activity', '<p>לענות על שלוש השאלות לפי הסדר.</p>', ['id' => $a->id]);
  $put($ctxof($a), 'mod_assign', 'intro', 0, 'rubric.png', $png('rubric', [120, 30, 30])); $put($ctxof($a), 'mod_assign', 'intro', 0, 'sources.pdf', $fixture('s.pdf'));
  $put($ctxof($a), 'mod_assign', 'introattachment', 0, 'טופס הגשה.docx', $fixture('memory.docx'));
  \core\session\manager::set_user($student);
  $as = new assign($ctxof($a), get_coursemodule_from_id('assign', $a->cmid), $o);
  $draft = file_get_unused_draft_itemid(); $uctx = context_user::instance($student->id);
  foreach (['העבודה שלי.docx', 'נתונים.xlsx'] as $n) $put($uctx, 'user', 'draft', $draft, $n, $fixture($n));
  $notices = [];
  $as->save_submission((object)['userid' => $student->id, 'files_filemanager' => $draft, 'onlinetext_editor' => ['text' => '<p>' . str_repeat('זה טקסט ארוך שכתבתי ישר במודל. ', 40) . 'סוף הטקסט.</p>', 'format' => FORMAT_HTML, 'itemid' => file_get_unused_draft_itemid()]], $notices);
  \core\session\manager::set_user($teacher);
  $as = new assign($ctxof($a), get_coursemodule_from_id('assign', $a->cmid), $o);
  $as->save_grade($student->id, (object)['grade' => 87.5, 'attemptnumber' => -1, 'addattempt' => false, 'workflowstate' => '', 'applytoall' => false, 'assignfeedbackcomments_editor' => ['text' => '<p>' . str_repeat('עבודה טובה, הטיעון בנוי היטב. ', 30) . 'חסר דיון במגבלות.</p>', 'format' => FORMAT_HTML]]);
  $grade = $as->get_user_grade($student->id, true);
  $put($ctxof($a), 'assignfeedback_file', 'feedback_files', $grade->id, 'הערות הבודק.pdf', $fixture('c.pdf'));
  $DB->insert_record('assignfeedback_file', ['assignment' => $a->id, 'grade' => $grade->id, 'numfiles' => 1]);
  $x = $assign('מטלה עם הארכה', ['duedate' => time() + 2 * DAYSECS, 'cutoffdate' => time() + 3 * DAYSECS, 'intro' => '<p>להגיש דוח.</p>']);
  $ex = new assign($ctxof($x), get_coursemodule_from_id('assign', $x->cmid), $o); $ex->save_user_extension($student->id, time() + 6 * DAYSECS);
  $assign('מטלה בלי תאריך', ['intro' => '<p>תרגול רשות.</p>']);
  $assign('מטלה ריקה', ['intro' => '', 'duedate' => time() + 20 * DAYSECS]);
});

// 4: quizzes
$quizof = function ($name, $more = []) use ($gen, $o) {
  $r = 0x11110;
  return $gen->get_plugin_generator('mod_quiz')->create_instance($more + ['course' => $o->id, 'section' => 4, 'name' => $name, 'questionsperpage' => 2, 'grade' => 100, 'sumgrades' => 5, 'attempts' => 0, 'preferredbehaviour' => 'deferredfeedback',
    'reviewattempt' => $r, 'reviewcorrectness' => $r, 'reviewmaxmarks' => $r, 'reviewmarks' => $r, 'reviewspecificfeedback' => $r, 'reviewgeneralfeedback' => $r, 'reviewrightanswer' => $r, 'reviewoverallfeedback' => $r]);
};
$bank = $gen->get_plugin_generator('core_question');
$cat = $bank->create_question_category(['contextid' => $cctx->id]);
$sit = function ($quiz, $n, $answers, $finish = true) use ($student) {
  global $DB; \core\session\manager::set_user($student);
  $obj = \mod_quiz\quiz_settings::create($quiz->id, $student->id);
  $usage = question_engine::make_questions_usage_by_activity('mod_quiz', $obj->get_context());
  $usage->set_preferred_behaviour('deferredfeedback');
  $now = time() - 7200 + $n * 600;
  $at = quiz_create_attempt($obj, $n, false, $now, false, $student->id);
  quiz_start_new_attempt($obj, $usage, $at, $n, $now); quiz_attempt_save_started($obj, $usage, $at);
  $a = \mod_quiz\quiz_attempt::create($at->id);
  $a->process_submitted_actions($now + 60, false, $answers);
  if ($finish) { $a = \mod_quiz\quiz_attempt::create($at->id); $a->process_finish($now + 300, false); }
};
$step('quiz', function () use ($quizof, $bank, $cat, $sit, $put, $png, $DB, $html, $gen) {
  $quiz = $quizof('בוחן אמצע', ['intro' => '<p>חומר: שיעורים 1-6.</p>', 'shuffleanswers' => 0] + $html);
  $mk = fn($type, $which, $over) => $bank->create_question($type, $which, ['category' => $cat->id] + $over);
  $pic = $mk('multichoice', 'one_of_four', ['name' => 'תמונה', 'questiontext' => ['text' => '<p>מה רואים בתרשים?</p><img src="@@PLUGINFILE@@/graph.png" alt="תרשים"><p>נוסחה: \\(x^2 + 1\\)</p>', 'format' => FORMAT_HTML]]);
  $put(context::instance_by_id($cat->contextid), 'question', 'questiontext', $pic->id, 'graph.png', $png('graph', [70, 70, 70]));
  $qs = [$pic, $mk('multichoice', 'two_of_four', ['name' => 'כמה נכונות']), $mk('match', null, ['name' => 'התאמה']), $mk('numerical', null, ['name' => 'מספר']), $mk('essay', 'editor', ['name' => 'שאלה פתוחה', 'questiontext' => ['text' => 'הסבירו מהי קיבולת.', 'format' => FORMAT_HTML]]), $mk('multianswer', 'twosubq', ['name' => 'השלמה']), $mk('ddwtos', 'fox', ['name' => 'גרירה']), $mk('description', null, ['name' => 'הסבר'])];
  foreach ($qs as $q) quiz_add_quiz_question($q->id, $quiz);
  \mod_quiz\quiz_settings::create($quiz->id)->get_grade_calculator()->recompute_quiz_sumgrades();
  $DB->set_field('quiz', 'grade', 100, ['id' => $quiz->id]);
  $DB->insert_record('quiz_feedback', ['quizid' => $quiz->id, 'feedbacktext' => 'כל הכבוד, אפשר להמשיך.', 'feedbacktextformat' => FORMAT_HTML, 'mingrade' => 0, 'maxgrade' => 101]);
  foreach ([1, 2] as $n) $sit($quiz, $n, [1 => ['answer' => ['One', 'Two'][$n - 1]], 2 => ['One' => '1', 'Two' => '1'], 3 => ['cat' => 'mammal', 'frog' => 'amphibian', 'newt' => 'insect'], 4 => ['answer' => '3.14'], 6 => ['1' => ['answer' => 'Owl'], '2' => ['answer' => 'Pussy-cat']], 7 => ['p1' => '1', 'p2' => '2', 'p3' => '1'], 5 => ['answer' => '<p>קיבולת היא מספר הפריטים שאפשר להחזיק.</p>', 'answerformat' => FORMAT_HTML]]);
  $sit($quiz, 3, [1 => ['answer' => 'One']], false); // still open
  $tf = $mk('truefalse', null, ['name' => 'נכון או לא']);
  $no = ['reviewattempt' => 0, 'reviewcorrectness' => 0, 'reviewmaxmarks' => 0, 'reviewmarks' => 0, 'reviewspecificfeedback' => 0, 'reviewgeneralfeedback' => 0, 'reviewrightanswer' => 0, 'reviewoverallfeedback' => 0];
  $q2 = $quizof('בוחן בלי סקירה', $no); quiz_add_quiz_question($tf->id, $q2); \mod_quiz\quiz_settings::create($q2->id)->get_grade_calculator()->recompute_quiz_sumgrades(); $sit($q2, 1, [1 => ['answer' => '1']]);
  $q3 = $quizof('בוחן שלא נפתר', ['quizpassword' => 'abc']); quiz_add_quiz_question($tf->id, $q3); \mod_quiz\quiz_settings::create($q3->id)->get_grade_calculator()->recompute_quiz_sumgrades();
});

// 5: forums
$step('forum', function () use ($mod, $gen, $put, $fixture, $png, $ctxof, $teacher, $student, $other, $o, $html) {
  global $DB; \core\session\manager::set_user($teacher);
  $fg = $gen->get_plugin_generator('mod_forum'); $t0 = time() - 20 * DAYSECS;
  $say = function ($forum, $user, $subject, $text, $more = []) use ($fg, $o) { return $fg->create_discussion(['course' => $o->id, 'forum' => $forum->id, 'userid' => $user->id, 'name' => $subject, 'message' => $text, 'messageformat' => FORMAT_HTML] + $more); };
  $attach = function ($forum, $post, $files, $area = 'attachment') use ($put, $ctxof) { global $DB; foreach ($files as $n => $c) $put($ctxof($forum), 'mod_forum', $area, $post, $n, $c); if ($area === 'attachment') $DB->set_field('forum_posts', 'attachment', 1, ['id' => $post]); };
  $news = $mod('forum', 0, 'לוח הודעות', ['type' => 'news']);
  $d = $say($news, $teacher, 'המבחן נדחה', '<p>המבחן יתקיים ב־20 בפברואר. <img src="@@PLUGINFILE@@/room.png" alt="חדר"></p>', ['timemodified' => $t0, 'pinned' => 1]);
  $attach($news, $d->firstpost, ['room.png' => $png('room 101', [40, 40, 120])], 'post'); $attach($news, $d->firstpost, ['הנחיות למבחן.pdf' => $fixture('e.pdf')]);
  $big = $mod('forum', 5, 'שאלות ותשובות', ['type' => 'general', 'intro' => '<p>כאן שואלים.</p>'] + $html);
  for ($i = 1; $i <= 130; $i++) $say($big, $i % 2 ? $student : $other, "שאלה מספר $i", "<p>תוכן שאלה $i.</p>", ['timemodified' => $t0 + $i * 60]);
  $d = $say($big, $student, 'איך פותרים את סעיף ב?', '<p>לא הבנתי את סעיף ב.</p>', ['timemodified' => $t0 + 9000]);
  $attach($big, $d->firstpost, ['ניסיון.png' => $png('attempt', [160, 90, 20]), 'חישוב.pdf' => $fixture('x.pdf')]);
  $parent = $d->firstpost;
  foreach ([[$teacher, 'מתחילים מההגדרה.'], [$student, 'תודה, ומה אחר כך?'], [$teacher, 'מציבים את הנתונים.']] as $i => [$u, $x]) { $r = $fg->create_post(['discussion' => $d->id, 'userid' => $u->id, 'parent' => $parent, 'subject' => 'Re: איך פותרים את סעיף ב?', 'message' => "<p>$x</p>", 'messageformat' => FORMAT_HTML, 'created' => $t0 + 9100 + $i * 60, 'modified' => $t0 + 9100 + $i * 60]); $parent = $r->id; }
  $fg->create_post(['discussion' => $d->id, 'userid' => $other->id, 'parent' => $d->firstpost, 'subject' => 'Re: איך פותרים את סעיף ב?', 'message' => '<p>גם לי לא ברור.</p>', 'messageformat' => FORMAT_HTML]);
  $qa = $mod('forum', 5, 'פורום שעונים בו קודם', ['type' => 'qanda']); $say($qa, $teacher, 'מהי קוגניציה?', '<p>ענו במשפט אחד.</p>');
  $DB->execute("UPDATE {forum_posts} SET mailed = 1");
  $one = $mod('forum', 5, 'דיון יחיד', ['type' => 'single', 'intro' => '<p>מה דעתכם על המאמר?</p>'] + $html);
  $mod('forum', 5, 'פורום ריק', ['type' => 'general']);
  $blog = $mod('forum', 5, 'פורום כמו בלוג', ['type' => 'blog']); $say($blog, $teacher, 'רשומה ראשונה', '<p>טקסט הרשומה.</p>');
});

// 6: glossaries and wikis
$step('glossary', function () use ($mod, $gen, $put, $fixture, $png, $ctxof, $teacher, $student) {
  global $DB; \core\session\manager::set_user($teacher); $gg = $gen->get_plugin_generator('mod_glossary');
  $g = $mod('glossary', 6, 'מילון גדול', ['displayformat' => 'fullwithauthor', 'entbypage' => 10]);
  $made = [];
  for ($i = 1; $i <= 64; $i++) $made[] = $gg->create_content($g, ['concept' => "מונח $i", 'definition' => "<p>הסבר של מונח $i.</p>", 'definitionformat' => FORMAT_HTML, 'userid' => $teacher->id, 'approved' => 1], $i === 3 ? ['שם נוסף', 'Alias'] : []);
  $gg->create_category($g, ['name' => 'יסודות'], [$made[0], $made[1]]);
  $e = $gg->create_content($g, ['concept' => 'סכמה', 'definition' => '<p>מבנה ידע. <img src="@@PLUGINFILE@@/schema.png" alt="סכמה"></p>', 'definitionformat' => FORMAT_HTML, 'userid' => $student->id, 'approved' => 1]);
  $put($ctxof($g), 'mod_glossary', 'entry', $e->id, 'schema.png', $png('schema', [0, 90, 60])); $put($ctxof($g), 'mod_glossary', 'attachment', $e->id, 'דוגמה.pdf', $fixture('d.pdf')); $DB->set_field('glossary_entries', 'attachment', 1, ['id' => $e->id]);
  $g2 = $mod('glossary', 6, 'מילון בלי הדפסה', ['allowprintview' => 0, 'displayformat' => 'dictionary', 'entbypage' => 5]);
  for ($i = 1; $i <= 12; $i++) $gg->create_content($g2, ['concept' => "ערך $i", 'definition' => "<p>פירוש $i.</p>", 'definitionformat' => FORMAT_HTML, 'userid' => $teacher->id, 'approved' => 1]);
  $mod('glossary', 6, 'מילון ריק');
});
$step('wiki', function () use ($mod, $gen, $put, $png, $ctxof, $teacher, $student) {
  \core\session\manager::set_user($teacher); $wg = $gen->get_plugin_generator('mod_wiki');
  $w = $mod('wiki', 6, 'ויקי עם תמונות', ['firstpagetitle' => 'בית', 'wikimode' => 'collaborative']);
  $sub = null; $p = $wg->create_first_page($w, ['content' => '<h3>ברוכים הבאים</h3><p>ראו [[מושגים]] ו[[עמוד שלא קיים]].</p><p><img src="@@PLUGINFILE@@/wiki.png" alt="ויקי"></p>', 'format' => 'html']);
  $put($ctxof($w), 'mod_wiki', 'attachments', $p->subwikiid, 'wiki.png', $png('wiki', [80, 0, 80]));
  $wg->create_page($w, ['title' => 'מושגים', 'content' => '<p>רשימת מושגים.</p>', 'format' => 'html']); $wg->create_page($w, ['title' => 'עמוד יתום', 'content' => '<p>אף אחד לא מקשר אליי.</p>', 'format' => 'html']);
  $mod('wiki', 6, 'ויקי שלא התחיל', ['firstpagetitle' => 'ראשי']);
  \core\session\manager::set_user($student); $i = $mod('wiki', 6, 'ויקי אישי', ['firstpagetitle' => 'היומן שלי', 'wikimode' => 'individual']); $wg->create_first_page($i, ['content' => '<p>הערות אישיות.</p>']);
});

// 7: lesson, choice, survey
$step('lesson', function () use ($mod, $gen, $student, $other, $teacher, $html, $DB) {
  \core\session\manager::set_user($teacher); $lg = $gen->get_plugin_generator('mod_lesson');
  $fill = function ($l) use ($lg) {
    foreach (['פתיחה' => '<p>ברוכים הבאים.</p>', 'גוף השיעור' => '<p>שלושה סוגי זיכרון.</p>'] as $t => $x) $lg->create_content($l, ['title' => $t, 'contents_editor' => ['text' => $x, 'format' => FORMAT_HTML, 'itemid' => 0]]);
    $lg->create_question_truefalse($l, ['title' => 'שאלה בשיעור', 'contents_editor' => ['text' => 'זיכרון חושי נמשך שעות.', 'format' => FORMAT_HTML, 'itemid' => 0]]);
  };
  $fill($mod('lesson', 7, 'שיעור שלא התחיל', ['intro' => '<p>שיעור לתרגול עצמי.</p>', 'displayleft' => 1] + $html));
  $l = $mod('lesson', 7, 'שיעור שהושלם', ['review' => 1, 'retake' => 0, 'displayleft' => 1]); $fill($l);
  $DB->insert_record('lesson_timer', ['lessonid' => $l->id, 'userid' => $student->id, 'starttime' => time() - 900, 'lessontime' => time() - 600, 'completed' => 1, 'timemodifiedoffline' => 0]);
  $DB->insert_record('lesson_grades', ['lessonid' => $l->id, 'userid' => $student->id, 'grade' => 100, 'late' => 0, 'completed' => time() - 600]);
  $mod('lesson', 7, 'שיעור עם סיסמה', ['usepassword' => 1, 'password' => 'abc']);
  $c = $mod('choice', 7, 'באיזה נושא לחזור?', ['option' => ['תפיסה', 'שפה', 'זיכרון'], 'showresults' => 3, 'publish' => 1, 'intro' => '<p>בחרו נושא אחד.</p>'] + $html);
  $opt = array_values($DB->get_records('choice_options', ['choiceid' => $c->id], 'id'));
  foreach ([$student->id => 2, $other->id => 0] as $u => $i) $DB->insert_record('choice_answers', ['choiceid' => $c->id, 'userid' => $u, 'optionid' => $opt[$i]->id, 'timemodified' => time()]);
  $fb = $gen->get_plugin_generator('mod_feedback');
  $f = $mod('feedback', 7, 'משוב על הקורס', ['intro' => '<p>המשוב אנונימי.</p>', 'publish_stats' => 1] + $html);
  $fb->create_item_multichoice($f, ['name' => 'עד כמה הקורס מעניין?', 'values' => "מאוד\nקצת\nלא"]); $fb->create_item_textarea($f, ['name' => 'מה לשפר?']);
  $fb->create_response(['userid' => $student->id, 'cmid' => $f->cmid, 'anonymous' => false, 'עד כמה הקורס מעניין?' => 'מאוד', 'מה לשפר?' => 'עוד תרגול']);
  $c = $mod('choice', 7, 'הצבעה אנונימית', ['option' => ['כן', 'לא'], 'showresults' => 3, 'publish' => 0]);
  $opt = array_values($DB->get_records('choice_options', ['choiceid' => $c->id], 'id'));
  foreach ([$student->id => 0, $other->id => 0, $teacher->id => 1] as $u => $i) $DB->insert_record('choice_answers', ['choiceid' => $c->id, 'userid' => $u, 'optionid' => $opt[$i]->id, 'timemodified' => time()]);
});

// 8: the rest
$step('workshop', function () use ($mod, $html, $gen, $student, $DB) {
  $w = $mod('workshop', 8, 'סדנת כתיבה', ['intro' => '<p>כותבים פסקת פתיחה ובודקים זה את זה.</p>'] + $html);
  foreach (['instructauthors' => 'עד 200 מילים.', 'instructreviewers' => 'לבדוק בהירות.'] as $k => $x) $DB->set_field('workshop', $k, "<p>$x</p>", ['id' => $w->id]);
  $DB->set_field('workshop', 'phase', 20, ['id' => $w->id]);
  $gen->get_plugin_generator('mod_workshop')->create_submission($w->id, $student->id, ['title' => 'הפסקה שלי', 'content' => '<p>פעם אחת חלמתי.</p>', 'contentformat' => FORMAT_HTML]);
});
$step('h5p', function () use ($mod, $CFG, $html) {
  \core\session\manager::set_user(get_admin());
  $mod('h5pactivity', 8, 'H5P שאפשר להוריד', ['packagefilepath' => $CFG->dirroot . '/h5p/tests/fixtures/multiple-choice-2-6.h5p', 'displayoptions' => 1, 'intro' => '<p>תרגול.</p>'] + $html);
  $mod('h5pactivity', 8, 'H5P בלי הורדה', ['packagefilepath' => $CFG->dirroot . '/h5p/tests/fixtures/filltheblanks.h5p', 'displayoptions' => 15]);
});
$step('scorm', fn() => $mod('scorm', 8, 'לומדה SCORM', ['packagefilepath' => $CFG->dirroot . '/mod/scorm/tests/packages/singlescobasic.zip']));
$step('data', function () use ($mod, $gen, $teacher) {
  \core\session\manager::set_user($teacher); $d = $mod('data', 8, 'מאגר מאמרים', ['intro' => '<p>כל אחד מוסיף מאמר.</p>', 'introformat' => FORMAT_HTML]);
  $dg = $gen->get_plugin_generator('mod_data'); $f = $dg->create_field((object)['name' => 'כותרת', 'type' => 'text'], $d); $dg->create_entry($d, [$f->field->id => 'Baddeley 2000']);
});
$step('chat', fn() => $mod('chat', 8, 'שעת קבלה'));
$step('hidden', function () use ($mod) { $mod('page', 9, 'דף ביחידה מוסתרת', ['content' => '<p>x</p>']); $mod('page', 2, 'דף מוסתר', ['content' => '<p>x</p>', 'visible' => 0]); });
$step('subsection', function () use ($o, $gen, $mod, $DB) {
  $gen->create_module('subsection', ['course' => $o->id, 'section' => 2, 'name' => 'תת־נושא: קריאה נוספת']);
  $n = $DB->get_field('course_sections', 'section', ['course' => $o->id, 'component' => 'mod_subsection']);
  $mod('page', $n, 'דף בתת־נושא', ['content' => '<p>בתוך תת־נושא.</p>', 'contentformat' => FORMAT_HTML]);
});
// The same course in "one section per page", with a subsection inside.
$step('split', function () use ($gen, $teacher, $student, $resource, $DB) {
  \core\session\manager::set_user(get_admin());
  $s = $gen->create_course(['fullname' => 'סטטיסטיקה ג', 'shortname' => 'stat3', 'numsections' => 2, 'format' => 'topics', 'coursedisplay' => 1], ['createsections' => true]);
  foreach ([1, 2] as $n) { course_update_section($s, $DB->get_record('course_sections', ['course' => $s->id, 'section' => $n]), ['name' => "פרק $n"]); $resource("דף עבודה $n", "sheet$n.pdf", $n, $s); }
  $gen->create_module('subsection', ['course' => $s->id, 'section' => 1, 'name' => 'תרגול נוסף']);
  $resource('תרגיל מתקדם', 'more.pdf', $DB->get_field('course_sections', 'section', ['course' => $s->id, 'component' => 'mod_subsection']), $s);
  foreach ([$teacher->id => 'editingteacher', $student->id => 'student'] as $u => $role) $gen->enrol_user($u, $s->id, $role);
  rebuild_course_cache($s->id, true); echo "stat3 {$s->id}\n";
});
rebuild_course_cache($o->id, true);
$w = $DB->get_record('course', ['shortname' => 'meth']); if ($w) rebuild_course_cache($w->id, true);
echo "odd {$o->id}\n";
