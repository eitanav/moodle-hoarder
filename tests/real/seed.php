<?php
// Fills an empty Moodle with a site like the one students see: Hebrew names,
// every activity type, a quiz that was taken, a graded assignment.
//   php seed.php <moodle folder>        logins: student/student, teacher/teacher
define('CLI_SCRIPT', true);
define('PHPUNIT_TEST', false);
$dir = $argv[1];
require($dir . '/config.php');
// The question generator sits in a file of tests, which expects PHPUnit.
if (!class_exists('PHPUnit\Framework\TestCase')) { eval('namespace PHPUnit\Framework; abstract class TestCase {} abstract class Assert {} class Constraint {}'); eval('namespace PHPUnit\Framework\Constraint; abstract class Constraint {}'); }
require_once($CFG->dirroot . '/lib/testing/generator/lib.php');
foreach (['data_generator', 'component_generator_base', 'module_generator', 'block_generator', 'default_block_generator', 'repository_generator'] as $f) require_once("$CFG->dirroot/lib/testing/generator/$f.php");
require_once($CFG->dirroot . '/course/lib.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');
\core\session\manager::set_user(get_admin());
$gen = new testing_data_generator();
$fs = get_file_storage();
$put = function ($context, $component, $area, $item, $name, $content) use ($fs) {
  return $fs->create_file_from_string(['contextid' => $context->id, 'component' => $component, 'filearea' => $area, 'itemid' => $item, 'filepath' => '/', 'filename' => $name], $content);
};
$fixture = fn($n) => is_file(__DIR__ . "/files/$n") ? file_get_contents(__DIR__ . "/files/$n") : "%PDF-1.4\n" . str_repeat('x', 3000);

$resource = function ($name, $file, $section, $course = null) use ($gen, &$c, $put, $fixture) {
  $r = $gen->create_module('resource', ['course' => ($course ?: $c)->id, 'name' => $name, 'section' => $section, 'defaultfilename' => $file]);
  $ctx = context_module::instance($r->cmid);
  get_file_storage()->delete_area_files($ctx->id, 'mod_resource', 'content');
  $put($ctx, 'mod_resource', 'content', 0, $file, $fixture($file));
  return $r;
};
if ($DB->record_exists('user', ['username' => 'student'])) { require(__DIR__ . '/seed-more.php'); exit; }

$teacher = $gen->create_user(['username' => 'teacher', 'password' => 'teacher', 'firstname' => 'דנה', 'lastname' => 'לוי', 'email' => 't@example.com']);
$student = $gen->create_user(['username' => 'student', 'password' => 'student', 'firstname' => 'נועם', 'lastname' => 'כהן', 'email' => 's@example.com']);
$other = $gen->create_user(['username' => 'other', 'password' => 'other', 'firstname' => 'טל', 'lastname' => 'מזרחי', 'email' => 'o@example.com']);

$c = $gen->create_course(['fullname' => 'מבוא למדעי הקוגניציה', 'shortname' => 'cog101', 'numsections' => 5, 'format' => 'topics'], ['createsections' => true]);
foreach ([1 => 'שבוע 1: מהי קוגניציה?', 2 => 'שבוע 2: תפיסה ותשומת לב', 3 => 'שבוע 3: זיכרון', 4 => 'שבוע 4: שפה', 5 => 'פעילויות'] as $n => $name) course_update_section($c, $DB->get_record('course_sections', ['course' => $c->id, 'section' => $n]), ['name' => $name]);
foreach ([$teacher->id => 'editingteacher', $student->id => 'student', $other->id => 'student'] as $u => $role) $gen->enrol_user($u, $c->id, $role);

$resource('סילבוס הקורס', 'syllabus.pdf', 0);
$resource('הרצאה 1 - מבוא', '1.pdf', 1);
$resource('מצגת תשומת לב', 'attention.pptx', 2);
$resource('סיכום זיכרון', 'memory.docx', 3);
$gen->create_module('page', ['course' => $c->id, 'section' => 1, 'name' => 'רשימת קריאה', 'content' => '<h3>לקרוא עד השיעור</h3><ul><li>Marr (1982), פרק 1</li><li>Baddeley (2000)</li></ul>', 'contentformat' => FORMAT_HTML]);
$gen->create_module('label', ['course' => $c->id, 'section' => 1, 'intro' => '<p>שימו לב: השיעור הבא יתקיים בזום.</p>', 'introformat' => FORMAT_HTML]);
$gen->create_module('url', ['course' => $c->id, 'section' => 2, 'name' => 'סרטון על תשומת לב', 'externalurl' => 'https://www.youtube.com/watch?v=vJG698U2Mvo']);
$f = $gen->create_module('folder', ['course' => $c->id, 'section' => 2, 'name' => 'מצגות השבוע']);
foreach (['week2-a.pdf', 'week2-b.pdf', 'תרגול 2.docx'] as $n) $put(context_module::instance($f->cmid), 'mod_folder', 'content', 0, $n, $fixture('memory.docx') . $n);
$book = $gen->create_module('book', ['course' => $c->id, 'section' => 3, 'name' => 'חוברת הקורס']);
$bg = $gen->get_plugin_generator('mod_book');
foreach (['מהו זיכרון' => '<p>זיכרון הוא היכולת לשמור מידע.</p>', 'זיכרון עבודה' => '<p>המודל של באדלי והיטץ\' (1974).</p>', 'שכחה' => '<p>עקומת השכחה של אבינגהאוס.</p>'] as $t => $x) $bg->create_chapter(['bookid' => $book->id, 'title' => $t, 'content' => $x]);

// Assignments: one graded, one open.
$ag = $gen->get_plugin_generator('mod_assign');
$mk = function ($name, $section, $due, $intro) use ($ag, $c) {
  return $ag->create_instance(['course' => $c->id, 'section' => $section, 'name' => $name, 'intro' => $intro, 'introformat' => FORMAT_HTML, 'duedate' => $due, 'allowsubmissionsfromdate' => time() - 30 * DAYSECS, 'assignsubmission_onlinetext_enabled' => 1, 'assignsubmission_file_enabled' => 1, 'assignsubmission_file_maxfiles' => 3, 'assignsubmission_file_maxsizebytes' => 1048576, 'assignfeedback_comments_enabled' => 1, 'grade' => 100]);
};
$a1 = $mk('מטלה 1: ניתוח ניסוי', 2, time() - 5 * DAYSECS, '<p>קראו את המאמר של טריזמן וגלייד (1980) וכתבו ניתוח של עד שני עמודים.</p><ol><li>מה שאלת המחקר?</li><li>תארו את שיטת הניסוי.</li><li>מה המסקנה, ומה הביקורת שלכם?</li></ol><p>להגיש בקובץ Word, בגופן David 12 וברווח 1.5. העבודה בזוגות.</p>');
$a2 = $mk('מטלה 2: זיכרון עבודה', 3, time() + 9 * DAYSECS, '<p>תכננו ניסוי שבודק את קיבולת הלולאה הפונולוגית. יש להגיש הצעה של 3-4 עמודים הכוללת השערות, משתנים, מהלך וניתוח צפוי. 20% מהציון הסופי.</p>');
$put(context_module::instance($a2->cmid), 'mod_assign', 'introattachment', 0, 'הנחיות מפורטות.docx', $fixture('memory.docx'));
$DB->set_field('assign', 'grade', 100, ['id' => $a1->id]);
$ag->create_submission(['userid' => $student->id, 'cmid' => $a1->cmid, 'assignid' => $a1->cmid, 'onlinetext' => '<p>שאלת המחקר היא כיצד מאפיינים מתחברים לאובייקט.</p>']);
$assign = new assign(context_module::instance($a1->cmid), get_coursemodule_from_id('assign', $a1->cmid), $c);
$assign->save_grade($student->id, (object)['grade' => 91, 'attemptnumber' => -1, 'addattempt' => false, 'workflowstate' => '', 'applytoall' => false, 'assignfeedbackcomments_editor' => ['text' => '<p>ניתוח יפה. חסרה ביקורת על המדגם.</p>', 'format' => FORMAT_HTML]]);

// Quiz with a finished attempt that the student may review.
$qg = $gen->get_plugin_generator('mod_quiz');
$review = 0x11110; // after the attempt, open and closed
$quiz = $qg->create_instance(['course' => $c->id, 'section' => 3, 'name' => 'בוחן זיכרון', 'questionsperpage' => 0, 'grade' => 100, 'sumgrades' => 3, 'attempts' => 0,
  'reviewattempt' => $review, 'reviewcorrectness' => $review, 'reviewmaxmarks' => $review, 'reviewmarks' => $review, 'reviewspecificfeedback' => $review, 'reviewgeneralfeedback' => $review, 'reviewrightanswer' => $review, 'reviewoverallfeedback' => $review]);
$bank = $gen->get_plugin_generator('core_question');
$cat = $bank->create_question_category(['contextid' => context_course::instance($c->id)->id]);
$qs = [
  $bank->create_question('truefalse', null, ['category' => $cat->id, 'name' => 'נכון או לא', 'questiontext' => ['text' => 'זיכרון עבודה כולל גם עיבוד של מידע.', 'format' => FORMAT_HTML]]),
  $bank->create_question('shortanswer', null, ['category' => $cat->id, 'name' => 'תשובה קצרה']),
  $bank->create_question('multichoice', 'one_of_four', ['category' => $cat->id, 'name' => 'אמריקאית']),
];
foreach ($qs as $q) quiz_add_quiz_question($q->id, $quiz);
\mod_quiz\quiz_settings::create($quiz->id)->get_grade_calculator()->recompute_quiz_sumgrades();
$DB->set_field('quiz', 'grade', 100, ['id' => $quiz->id]);
\core\session\manager::set_user($student);
$obj = \mod_quiz\quiz_settings::create($quiz->id, $student->id);
$usage = question_engine::make_questions_usage_by_activity('mod_quiz', $obj->get_context());
$usage->set_preferred_behaviour('deferredfeedback');
$now = time() - 3600;
$attempt = quiz_create_attempt($obj, 1, false, $now, false, $student->id);
quiz_start_new_attempt($obj, $usage, $attempt, 1, $now);
quiz_attempt_save_started($obj, $usage, $attempt);
$at = \mod_quiz\quiz_attempt::create($attempt->id);
$at->process_submitted_actions($now + 60, false, [1 => ['answer' => '1'], 2 => ['answer' => 'frog'], 3 => ['answer' => '0']]);
$at = \mod_quiz\quiz_attempt::create($attempt->id);
if (method_exists($at, 'process_submit')) { $at->process_submit($now + 90, false); $at = \mod_quiz\quiz_attempt::create($attempt->id); $at->process_grade_submission($now + 90); } else $at->process_finish($now + 90, false);

// Forum, glossary, wiki, choice, lesson, feedback, survey, h5p, scorm.
\core\session\manager::set_user($teacher);
$forum = $gen->create_module('forum', ['course' => $c->id, 'section' => 5, 'name' => 'שאלות לפני המבחן', 'type' => 'general']);
$fg = $gen->get_plugin_generator('mod_forum');
$d = $fg->create_discussion(['course' => $c->id, 'forum' => $forum->id, 'userid' => $student->id, 'name' => 'האם פרק 4 נכלל?', 'message' => '<p>שלום, האם פרק 4 בספר נכלל במבחן?</p>']);
$fg->create_post(['discussion' => $d->id, 'userid' => $teacher->id, 'parent' => $d->firstpost, 'subject' => 'Re: האם פרק 4 נכלל?', 'message' => '<p>כן, חוץ מסעיף 4.3.</p>']);
$fg->create_discussion(['course' => $c->id, 'forum' => $forum->id, 'userid' => $other->id, 'name' => 'מבחנים לדוגמה', 'message' => '<p>יש איפשהו מבחנים משנים קודמות?</p>']);
$glossary = $gen->create_module('glossary', ['course' => $c->id, 'section' => 5, 'name' => 'מילון מונחים', 'displayformat' => 'dictionary']);
$gg = $gen->get_plugin_generator('mod_glossary');
foreach (['קשב' => 'מיקוד משאבי העיבוד בגירוי אחד.', 'הטרמה' => 'השפעה של גירוי קודם על התגובה לגירוי הבא.', 'היוריסטיקה' => 'כלל אצבע לקבלת החלטות.'] as $k => $v) $gg->create_content($glossary, ['concept' => $k, 'definition' => "<p>$v</p>", 'userid' => $teacher->id, 'approved' => 1]);
$wiki = $gen->create_module('wiki', ['course' => $c->id, 'section' => 5, 'name' => 'ויקי הקורס', 'firstpagetitle' => 'עמוד ראשי', 'wikimode' => 'collaborative']);
$wg = $gen->get_plugin_generator('mod_wiki');
$wg->create_first_page($wiki, ['content' => '<p>סיכומים משותפים. ראו [[זיכרון]].</p>']);
$wg->create_page($wiki, ['title' => 'זיכרון', 'content' => '<p>זיכרון חושי, קצר וארוך.</p>']);
$gen->create_module('choice', ['course' => $c->id, 'section' => 5, 'name' => 'מתי שיעור החזרה?', 'option' => ['יום א 10:00', 'יום ג 16:00'], 'showresults' => 1]);
$lesson = $gen->create_module('lesson', ['course' => $c->id, 'section' => 5, 'name' => 'שיעור אינטראקטיבי']);
$lg = $gen->get_plugin_generator('mod_lesson');
foreach (['פתיחה' => '<p>ברוכים הבאים לשיעור.</p>', 'המשך' => '<p>שלושה סוגי זיכרון.</p>'] as $t => $x) $lg->create_content($lesson, ['title' => $t, 'contents_editor' => ['text' => $x, 'format' => FORMAT_HTML, 'itemid' => 0]]);
$gen->create_module('feedback', ['course' => $c->id, 'section' => 5, 'name' => 'סקר אמצע סמסטר']);
try { $gen->create_module('h5pactivity', ['course' => $c->id, 'section' => 5, 'name' => 'כרטיסיות H5P', 'packagefilepath' => $CFG->dirroot . '/h5p/tests/fixtures/filltheblanks.h5p']); } catch (Throwable $e) { echo 'h5p: ' . $e->getMessage() . "\n"; }
$gen->create_module('workshop', ['course' => $c->id, 'section' => 5, 'name' => 'סדנת כתיבה']);
$hidden = $gen->create_module('page', ['course' => $c->id, 'section' => 4, 'name' => 'מוסתר מהסטודנטים', 'visible' => 0]);

// One section per page, weekly format with subsections, and an empty course.
$s = $gen->create_course(['fullname' => 'סטטיסטיקה ב', 'shortname' => 'stat2', 'numsections' => 3, 'format' => 'topics', 'coursedisplay' => 1], ['createsections' => true]);
foreach ([1, 2, 3] as $n) { course_update_section($s, $DB->get_record('course_sections', ['course' => $s->id, 'section' => $n]), ['name' => "יחידה $n"]); $resource("תרגיל $n", "ex$n.pdf", $n, $s); }
$w = $gen->create_course(['fullname' => 'מתודולוגיה', 'shortname' => 'meth', 'numsections' => 4, 'format' => 'weeks'], ['createsections' => true]);
$resource('מצגת פתיחה', 'intro.pptx', 1, $w);
try { $sub = $gen->create_module('subsection', ['course' => $w->id, 'section' => 2, 'name' => 'תת־נושא: דגימה']); $n = $DB->get_field('course_sections', 'section', ['course' => $w->id, 'component' => 'mod_subsection']); if ($n) $resource('קובץ בתת־נושא', 'sampling.pdf', $n, $w); } catch (Throwable $e) { echo 'subsection: ' . $e->getMessage() . "\n"; }
$e = $gen->create_course(['fullname' => 'סמינר מחקר', 'shortname' => 'sem'], ['createsections' => true]);
foreach ([$s, $w, $e] as $x) foreach ([$teacher->id => 'editingteacher', $student->id => 'student'] as $u => $role) $gen->enrol_user($u, $x->id, $role);
foreach (get_courses() as $x) rebuild_course_cache($x->id, true);
echo "seeded: course {$c->id}, {$s->id}, {$w->id}, {$e->id}\n";
require(__DIR__ . '/seed-more.php');
