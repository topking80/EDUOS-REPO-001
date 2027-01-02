import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/ui/screens/courses_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'teacher_screens_test.dart' show FakeServer, launch, openTab, course;

const unitId = 'ffffffff-0000-4000-8000-0000000000c1';
const lessonId = 'ffffffff-0000-4000-8000-0000000000c2';
const newCourse = 'ffffffff-0000-4000-8000-0000000000c3';
const ada = 'ffffffff-0000-4000-8000-0000000000c4';
const ben = 'ffffffff-0000-4000-8000-0000000000c5';
const cleo = 'ffffffff-0000-4000-8000-0000000000c6';
const source = 'ffffffff-0000-4000-8000-0000000000c7';

Map<String, Object?> body(http.Request r) => jsonDecode(r.body) as Map<String, Object?>;

Map<String, Object?> courseDetail({bool canManage = true, List<Map<String, Object?>>? units}) => {'data': {
  'id': course, 'title': 'Grade 4 Math', 'subject': 'Math', 'gradeLevel': '4', 'term': 'Fall', 'teacher': 'Ms. Rivera',
  'canManage': canManage, 'grade': {}, 'mastery': {}, 'standards': [], 'assignments': [],
  'students': canManage ? [{'student_id': ada, 'display_name': 'Ada Lovelace'}] : null,
  'units': units ?? [{'id': unitId, 'seq': 1, 'title': 'Fractions', 'summary': null,
    'lessons': [{'id': lessonId, 'title': 'Fraction models', 'standards': [], 'sources': 0, 'approved': true}]}],
}};

Map<String, Object?> lessonDetail({bool canManage = true, String status = 'draft', bool approved = true}) => {'data': {
  'id': lessonId, 'course': 'Grade 4 Math', 'unit': 'Fractions', 'title': 'Fraction models', 'objective': 'Compare parts', 'content': 'Draw equal parts.',
  'status': status, 'approved': approved, 'standards': [], 'sources': [], 'christieSkills': [], 'assignments': [], 'mastery': {}, 'canManage': canManage,
}};

Map<String, Object?> sources() => {'data': [
  {'id': source, 'title': 'Letter from the front', 'status': 'approved'},
  {'id': 'ffffffff-0000-4000-8000-0000000000c8', 'title': 'Harbor map', 'status': 'draft'},
]};

Future<void> type(WidgetTester tester, String label, String text) async {
  final field = find.widgetWithText(TextFormField, label);
  await tester.ensureVisible(field);
  await tester.enterText(field, text);
}

Future<void> tapText(WidgetTester tester, String text) async {
  final f = find.text(text).last;
  await tester.ensureVisible(f);
  await tester.tap(f);
  await tester.pumpAndSettle();
}

Future<AppScope> open(WidgetTester tester, FakeServer fake, Widget screen) async {
  final app = await launch(tester, fake);
  final scope = AppScope(controller: app, child: MaterialApp(home: screen));
  await tester.pumpWidget(scope);
  await tester.pumpAndSettle();
  return scope;
}

List<http.Request> learningWrites(FakeServer f) => f.requests.where((r) => r.method != 'GET' && r.url.path.startsWith('/api/learning/')).toList();

void main() {
  testWidgets('a teacher makes a course from Courses: empty fields send nothing, a refusal keeps the text, then it opens', (tester) async {
    var tries = 0;
    var listed = false;
    final fake = FakeServer({
      'GET /api/learning/courses': (_) => {'data': {'courses': [
        if (listed) {'id': newCourse, 'title': 'Grade 5 Science', 'term': 'Year', 'students': 0, 'lessons': 0, 'teacher_name': 'Ms. Rivera'},
      ]}},
      'POST /api/learning/courses': (_) => ++tries == 1
          ? http.Response('{"error":"invalid_course"}', 400)
          : (() { listed = true; return {'data': {'id': newCourse, 'title': 'Grade 5 Science'}}; })(),
      'GET /api/learning/courses/$newCourse': (_) => {'data': {...courseDetail(units: [])['data'] as Map<String, Object?>, 'id': newCourse, 'title': 'Grade 5 Science', 'students': []}},
      'GET /api/learning/sources': (_) => {'data': []},
    });
    await launch(tester, fake);
    await openTab(tester, 'Courses');
    expect(find.text('No courses yet. Make your first one with New course.'), findsOneWidget);
    await tester.tap(find.text('New course'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Make course'));
    await tester.pumpAndSettle();
    expect(find.text('Fill this in.'), findsNWidgets(3)); // term starts as Year
    expect(fake.sent('POST', '/api/learning/courses'), isEmpty);

    await type(tester, 'Course title', '  Grade 5 Science ');
    await type(tester, 'Subject', 'Science');
    await type(tester, 'Grade', '5');
    await tester.tap(find.text('Make course'));
    await tester.pumpAndSettle();
    expect(find.text('Check the course: a title, a subject, a grade of up to 4 characters and a term.'), findsOneWidget);
    expect(find.text('  Grade 5 Science '), findsOneWidget); // still typed
    await tester.tap(find.text('Make course'));
    await tester.pumpAndSettle();
    final posts = fake.sent('POST', '/api/learning/courses').map(body).toList();
    expect(posts.last, {'title': 'Grade 5 Science', 'subject': 'Science', 'gradeLevel': '5', 'term': 'Year'});
    expect(posts, hasLength(2));
    expect(fake.sent('POST', '/api/learning/courses').last.headers['x-csrf-token'], 'csrf');
    expect(find.text('Course made.'), findsOneWidget);
    expect(find.text('Set up this course'), findsOneWidget); // the new course is open
    expect(find.text('No units yet. Add a unit, then write its lessons.'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('Grade 5 Science'), findsOneWidget); // the list was read again
    expect(tester.takeException(), isNull);
  });

  testWidgets('a course whose answer never arrives says so, reads the list again and is never sent twice', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/courses': (_) => {'data': {'courses': []}},
      'POST /api/learning/courses': (_) => http.Response('{"error":"unavailable"}', 503),
    });
    await launch(tester, fake);
    await openTab(tester, 'Courses');
    final reads = fake.sent('GET', '/api/learning/courses').length;
    await tester.tap(find.text('New course'));
    await tester.pumpAndSettle();
    await type(tester, 'Course title', 'Grade 5 Science');
    await type(tester, 'Subject', 'Science');
    await type(tester, 'Grade', '5');
    await tester.tap(find.text('Make course'));
    await tester.pumpAndSettle();
    expect(find.text('We couldn\'t confirm whether the course was made. Check your courses before trying again.'), findsOneWidget);
    expect(find.text('Make course'), findsNothing); // the form closed
    expect(fake.sent('POST', '/api/learning/courses'), hasLength(1));
    expect(fake.sent('GET', '/api/learning/courses').length, greaterThan(reads));
  });

  testWidgets('a teacher adds learners from their roster, adds a unit and writes a lesson with a primary source', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/courses/$course': (_) => courseDetail(),
      'GET /api/learning/lessons/$lessonId': (_) => lessonDetail(approved: false),
      'GET /api/learning/sources': (_) => sources(),
      'GET /api/rosters': (_) => {'data': [
        {'student_id': ada, 'student_name': 'Ada Lovelace'}, // already in the course
        {'student_id': ben, 'student_name': 'Ben Ortiz'},
        {'student_id': ben, 'student_name': 'Ben Ortiz'}, // on the roster twice
        {'student_id': cleo, 'student_name': 'Cleo Park'},
      ], 'page': {'nextOffset': null}},
      'POST /api/learning/courses/$course/enrollments': (_) => {'data': {'enrolled': 2}},
      'POST /api/learning/courses/$course/units': (_) => {'data': {'id': 'u2', 'seq': 2, 'title': 'Decimals'}},
      'POST /api/learning/lessons': (_) => {'data': {'id': lessonId, 'status': 'draft'}},
    });
    await open(tester, fake, const CourseScreen(courseId: course, title: 'Grade 4 Math'));
    expect(find.text('1 learner in this course.'), findsOneWidget);
    expect(find.text('Waiting for a school leader\'s approval:'), findsOneWidget);
    expect(find.text('• Harbor map'), findsOneWidget);

    await tapText(tester, 'Add learners');
    expect(find.text('Ada Lovelace'), findsNothing);
    expect(find.text('Ben Ortiz'), findsOneWidget);
    await tester.tap(find.text('Ben Ortiz'));
    await tester.tap(find.text('Cleo Park'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Add 2 learners'));
    await tester.pumpAndSettle();
    expect(body(fake.sent('POST', '/api/learning/courses/$course/enrollments').single), {'studentIds': [ben, cleo]});
    expect(find.text('Added 2 learners.'), findsOneWidget); // no names in the toast
    expect(find.text('Set up this course'), findsOneWidget);

    await tapText(tester, 'Add a unit');
    await type(tester, 'Unit title', 'Decimals');
    await tapText(tester, 'Add unit');
    expect(body(fake.sent('POST', '/api/learning/courses/$course/units').single), {'title': 'Decimals', 'summary': null});
    expect(find.text('Unit added.'), findsOneWidget);

    await tapText(tester, 'Write a lesson');
    expect(find.textContaining('Unit 1: Fractions. The lesson is saved as a draft'), findsOneWidget);
    await type(tester, 'Lesson title', 'Comparing fractions');
    await type(tester, 'Goal', 'Compare two fractions');
    await type(tester, 'Lesson text', 'Use a number line.');
    await tester.ensureVisible(find.text('None'));
    await tester.tap(find.text('None'));
    await tester.pumpAndSettle();
    expect(find.text('Harbor map'), findsNothing); // drafts are never offered
    await tester.tap(find.text('Letter from the front').last);
    await tester.pumpAndSettle();
    await tapText(tester, 'Save lesson');
    expect(find.text('Ask learners one question about the source.'), findsOneWidget);
    expect(fake.sent('POST', '/api/learning/lessons'), isEmpty);
    await type(tester, 'Question about the source (optional)', 'What did the writer fear?');
    await tapText(tester, 'Save lesson');
    expect(body(fake.sent('POST', '/api/learning/lessons').single), {
      'courseId': course, 'unitId': unitId, 'title': 'Comparing fractions', 'objective': 'Compare two fractions', 'content': 'Use a number line.',
      'sources': [{'sourceId': source, 'prompts': ['What did the writer fear?']}],
    });
    expect(find.text('Lesson saved as a draft. It waits for a school leader\'s approval.'), findsOneWidget);
    expect(find.text('Edit lesson'), findsOneWidget); // the new lesson opened
    expect(find.text('Needs approval'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('teacher previews an unsaved lesson, with empty states and selected source question, without requests', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/courses/$course': (_) => courseDetail(),
      'GET /api/learning/sources': (_) => sources(),
    });
    await open(tester, fake, const CourseScreen(courseId: course, title: 'Grade 4 Math'));
    await tapText(tester, 'Write a lesson');
    final requests = fake.requests.length;
    await tapText(tester, 'Preview for learners');
    expect(find.text('Learner preview'), findsOneWidget);
    expect(find.textContaining('Unpublished preview'), findsOneWidget);
    expect(find.text('Not filled in yet.'), findsNWidgets(3));
    expect(find.descendant(of: find.byType(AlertDialog), matching: find.text('Question about the source')), findsNothing);
    await tapText(tester, 'Close preview');
    await type(tester, 'Lesson title', 'Comparing fractions');
    await type(tester, 'Goal', 'Compare two fractions');
    await type(tester, 'Lesson text', 'Use a number line.');
    await type(tester, 'Question about the source (optional)', 'What did the writer fear?');
    await tapText(tester, 'Preview for learners');
    expect(find.descendant(of: find.byType(AlertDialog), matching: find.text('What did the writer fear?')), findsNothing);
    await tapText(tester, 'Close preview');
    await tapText(tester, 'None');
    await tapText(tester, 'Letter from the front');
    await tapText(tester, 'Preview for learners');
    final dialog = find.byType(AlertDialog);
    for (final text in ['Comparing fractions', 'Compare two fractions', 'Use a number line.', 'What did the writer fear?']) {
      expect(find.descendant(of: dialog, matching: find.text(text)), findsOneWidget);
    }
    tester.view.physicalSize = const Size(390, 800);
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tapText(tester, 'Close preview');
    tester.view.physicalSize = const Size(800, 2600);
    tester.platformDispatcher.clearTextScaleFactorTestValue();
    await tester.pumpAndSettle();
    expect(find.text('Comparing fractions'), findsOneWidget);
    expect(find.text('Compare two fractions'), findsOneWidget);
    expect(find.text('Use a number line.'), findsOneWidget);
    expect(find.text('What did the writer fear?'), findsOneWidget);
    expect(find.text('Letter from the front'), findsOneWidget);
    expect(fake.requests.length, requests);
    expect(learningWrites(fake), isEmpty);
    expect(tester.takeException(), isNull);
  });

  testWidgets('open preview hides old draft after switching school profile', (tester) async {
    final fake = FakeServer({
      'GET /api/me': (r) => {'userId': 'u-t', 'role': 'teacher', 'districtId': 'd1',
        'schoolId': r.headers['authorization'] == 'Bearer tok-2' ? 's2' : 's1'},
      'POST /api/session/membership': (_) => {'sessionToken': 'tok-2', 'csrfToken': 'csrf-2',
        'expiresAt': DateTime.now().add(const Duration(hours: 1)).toIso8601String()},
      'GET /api/learning/courses/$course': (_) => courseDetail(),
      'GET /api/learning/sources': (_) => sources(),
    });
    final scope = await open(tester, fake, const CourseScreen(courseId: course, title: 'Grade 4 Math'));
    await tapText(tester, 'Write a lesson');
    await type(tester, 'Lesson title', 'Only the first school');
    await tapText(tester, 'Preview for learners');
    expect(find.descendant(of: find.byType(AlertDialog), matching: find.text('Only the first school')), findsOneWidget);
    await scope.notifier!.switchMembership('second');
    await tester.pumpAndSettle();
    expect(find.descendant(of: find.byType(AlertDialog), matching: find.text('Only the first school')), findsNothing);
    expect(find.text('This preview is no longer available in this profile.'), findsOneWidget);
    await tapText(tester, 'Close preview');
    expect(find.text('Preview for learners'), findsNothing);
    expect(learningWrites(fake), isEmpty);
  });

  testWidgets('principal lesson form has no teacher-only preview', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/courses/$course': (_) => courseDetail(),
      'GET /api/learning/sources': (_) => sources(),
    }, role: 'principal');
    await open(tester, fake, const CourseScreen(courseId: course, title: 'Grade 4 Math'));
    await tapText(tester, 'Write a lesson');
    expect(find.text('Preview for learners'), findsNothing);
    expect(find.text('Save lesson'), findsOneWidget);
    expect(learningWrites(fake), isEmpty);
  });

  testWidgets('a lesson that may not have saved, or learners whose adding may not have saved, are read again and not resent', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/courses/$course': (_) => courseDetail(),
      'GET /api/learning/sources': (_) => {'data': []},
      'GET /api/rosters': (_) => {'data': [{'student_id': ben, 'student_name': 'Ben Ortiz'}], 'page': {'nextOffset': null}},
      'POST /api/learning/courses/$course/enrollments': (_) => http.Response('', 504),
      'POST /api/learning/lessons': (_) => http.Response('{"error":"unavailable"}', 503),
    });
    await open(tester, fake, const CourseScreen(courseId: course, title: 'Grade 4 Math'));
    var reads = fake.sent('GET', '/api/learning/courses/$course').length;
    await tapText(tester, 'Write a lesson');
    expect(find.text('Primary source'), findsNothing); // no approved sources to offer
    await type(tester, 'Lesson title', 'Comparing fractions');
    await type(tester, 'Goal', 'Compare two fractions');
    await type(tester, 'Lesson text', 'Use a number line.');
    await tapText(tester, 'Save lesson');
    expect(find.text('We couldn\'t confirm whether the lesson was saved. Check the unit before trying again.'), findsOneWidget);
    expect(find.text('Save lesson'), findsNothing);
    expect(fake.sent('POST', '/api/learning/lessons'), hasLength(1));
    expect(fake.sent('GET', '/api/learning/courses/$course').length, greaterThan(reads));

    reads = fake.sent('GET', '/api/learning/courses/$course').length;
    await tapText(tester, 'Add learners');
    await tester.tap(find.text('Ben Ortiz'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Add 1 learner'));
    await tester.pumpAndSettle();
    expect(find.text('We couldn\'t confirm whether the learners were added. Check the course before trying again.'), findsOneWidget);
    expect(find.text('Set up this course'), findsOneWidget); // back on the course
    expect(fake.sent('POST', '/api/learning/courses/$course/enrollments'), hasLength(1));
    expect(fake.sent('GET', '/api/learning/courses/$course').length, greaterThan(reads));
  });

  testWidgets('a teacher edits a lesson (changed fields only), shows it to learners, and a Leo draft waits for approval', (tester) async {
    var status = 'draft';
    final fake = FakeServer({
      'GET /api/learning/lessons/$lessonId': (_) => lessonDetail(status: status, approved: status == 'draft'),
      'PATCH /api/learning/lessons/$lessonId': (r) {
        final b = body(r);
        if (b['status'] == 'published' && status == 'draft' && b.length == 1 && fakeLeo) return http.Response('{"error":"leo_draft_needs_approval"}', 409);
        if (b['status'] != null) status = b['status']! as String;
        return {'data': {'id': lessonId, 'status': status, 'approved': false}};
      },
    });
    fakeLeo = false;
    await open(tester, fake, const LessonScreen(lessonId: lessonId));
    expect(find.text('Approved'), findsOneWidget);
    expect(find.text('Draft: learners can\'t see it'), findsOneWidget);

    await tapText(tester, 'Edit lesson');
    expect(find.text('Changing the text sends it to a school leader for approval again.'), findsOneWidget);
    await tapText(tester, 'Save changes');
    expect(find.text('Nothing changed.'), findsOneWidget);
    expect(fake.sent('PATCH', '/api/learning/lessons/$lessonId'), isEmpty);

    await tapText(tester, 'Edit lesson');
    await type(tester, 'Lesson text', 'Draw equal parts, then label them.');
    await tapText(tester, 'Save changes');
    expect(body(fake.sent('PATCH', '/api/learning/lessons/$lessonId').single), {'content': 'Draw equal parts, then label them.'});
    expect(find.text('Saved. It waits for a school leader\'s approval.'), findsOneWidget);

    await tapText(tester, 'Show to learners');
    expect(body(fake.sent('PATCH', '/api/learning/lessons/$lessonId').last), {'status': 'published'});
    expect(find.text('Learners in the course can see this lesson now.'), findsOneWidget);
    expect(find.text('Learners can see it'), findsOneWidget);
    await tapText(tester, 'Hide from learners');
    expect(body(fake.sent('PATCH', '/api/learning/lessons/$lessonId').last), {'status': 'draft'});

    fakeLeo = true;
    await tapText(tester, 'Show to learners');
    expect(find.text('A school leader approves this draft before learners see it.'), findsOneWidget);
    expect(find.text('Draft: learners can\'t see it'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a teacher adds a primary source: only a loc.gov or archives.gov link is sent, for a leader to approve', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/courses/$course': (_) => courseDetail(),
      'GET /api/learning/sources': (_) => sources(),
      'POST /api/learning/sources': (_) => {'data': {'id': 's2', 'status': 'draft'}},
    });
    await open(tester, fake, const CourseScreen(courseId: course, title: 'Grade 4 Math'));
    await tapText(tester, 'Add a primary source');
    await type(tester, 'Title', 'Telegram to the governor');
    await type(tester, 'Link to the item', 'https://example.com/item');
    await type(tester, 'Rights', 'No known restrictions');
    await type(tester, 'Description', 'A telegram about the flood.');
    await tapText(tester, 'Send for approval');
    expect(find.text('Use a link to the item at loc.gov or archives.gov.'), findsOneWidget);
    expect(fake.sent('POST', '/api/learning/sources'), isEmpty);
    await type(tester, 'Link to the item', 'https://www.loc.gov/item/123/');
    await tapText(tester, 'Document');
    await tester.tap(find.text('Telegram').last);
    await tester.pumpAndSettle();
    await tapText(tester, 'Send for approval');
    expect(body(fake.sent('POST', '/api/learning/sources').single), {
      'title': 'Telegram to the governor', 'archive': 'Library of Congress', 'url': 'https://www.loc.gov/item/123/', 'kind': 'telegram',
      'rights': 'No known restrictions', 'description': 'A telegram about the flood.',
    });
    expect(find.text('Sent to a school leader for approval.'), findsOneWidget);
    expect(fake.sent('GET', '/api/learning/sources').length, greaterThanOrEqualTo(2)); // read again
  });

  test('a principal (and so a vice principal) has a Courses tab after Apps; a learner\'s and a family\'s tabs are unchanged', () {
    final ids = [for (final t in tabsFor('principal')) t.id];
    expect(tabsFor('principal').where((t) => t.id == 'courses' && t.native), hasLength(1));
    expect(ids.indexOf('courses'), ids.indexOf('apps') + 1);
    expect(tabsFor('vice_principal').any((t) => t.id == 'courses'), isTrue);
    expect(tabsFor('parent').any((t) => t.id == 'courses'), isFalse);
  });

  testWidgets('a principal makes a course from Courses, then adds learners found in the school\'s student directory', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/courses': (_) => {'data': {'courses': [
        {'id': course, 'title': 'Grade 4 Math', 'term': 'Fall', 'students': 1, 'lessons': 1, 'teacher_name': 'Ms. Rivera', 'to_review': 0, 'to_grade': 0},
      ]}},
      'POST /api/learning/courses': (_) => {'data': {'id': course, 'title': 'Grade 4 Math'}},
      'GET /api/learning/courses/$course': (_) => courseDetail(),
      'GET /api/learning/sources': (_) => sources(),
      'GET /api/students': (r) => {'data': [
        if (r.url.queryParameters['q'] == null) {'id': ada, 'display_name': 'Ada Lovelace', 'grade_level': '4'}, // already in the course
        {'id': ben, 'display_name': 'Ben Ortiz', 'grade_level': '4'},
        if (r.url.queryParameters['q'] == null) {'id': cleo, 'display_name': 'Cleo Park', 'grade_level': '5'},
      ], 'page': {'nextOffset': r.url.queryParameters['q'] == null ? 50 : null}},
      'POST /api/learning/courses/$course/enrollments': (_) => {'data': {'enrolled': 1}},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Courses');
    expect(find.textContaining('Ms. Rivera'), findsOneWidget); // a leader sees each course's teacher
    expect(find.text('My roster'), findsNothing); // a teacher's own roster
    await tester.tap(find.text('New course'));
    await tester.pumpAndSettle();
    await type(tester, 'Course title', 'Grade 4 Math');
    await type(tester, 'Subject', 'Math');
    await type(tester, 'Grade', '4');
    await tester.tap(find.text('Make course'));
    await tester.pumpAndSettle();
    expect(body(fake.sent('POST', '/api/learning/courses').single), {'title': 'Grade 4 Math', 'subject': 'Math', 'gradeLevel': '4', 'term': 'Year'});
    expect(find.text('Set up this course'), findsOneWidget);
    expect(find.text('Write a lesson'), findsOneWidget);
    expect(find.text('Add a primary source'), findsOneWidget);

    await tapText(tester, 'Add learners');
    expect(find.text('Learners at your school who aren\'t in this course yet.'), findsOneWidget);
    expect(fake.sent('GET', '/api/students').single.url.queryParameters, {'limit': '50'});
    expect(find.text('Ada Lovelace'), findsNothing);
    expect(find.text('Showing the first 50. Search by name or student number to find others.'), findsOneWidget);
    await tester.tap(find.text('Cleo Park'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Find a learner by name or student number'), ' Ben ');
    await tester.tap(find.text('Find'));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/students').last.url.queryParameters, {'limit': '50', 'q': 'Ben'});
    expect(find.text('Cleo Park'), findsNothing);
    expect(find.text('Choose learners to add'), findsOneWidget); // a choice the search hid isn't kept
    await tester.tap(find.text('Ben Ortiz'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Add 1 learner'));
    await tester.pumpAndSettle();
    expect(body(fake.sent('POST', '/api/learning/courses/$course/enrollments').single), {'studentIds': [ben]});
    expect(find.text('Added 1 learner.'), findsOneWidget); // no names in the toast
    expect(fake.sent('GET', '/api/rosters'), isEmpty); // a principal has no roster of their own
    expect(tester.takeException(), isNull);
  });

  testWidgets('a vice principal sets up a course and edits its lessons; another school\'s refusal says who may change it', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/courses/$course': (_) => courseDetail(),
      'GET /api/learning/lessons/$lessonId': (_) => lessonDetail(),
      'GET /api/learning/sources': (_) => {'data': []},
      'POST /api/learning/courses/$course/units': (_) => http.Response('{"error":"not_your_course"}', 403),
    }, role: 'vice_principal');
    await open(tester, fake, const CourseScreen(courseId: course, title: 'Grade 4 Math'));
    expect(find.text('Set up this course'), findsOneWidget);
    await tapText(tester, 'Add a unit');
    await type(tester, 'Unit title', 'Decimals');
    await tapText(tester, 'Add unit');
    expect(find.text('Only the course\'s teacher or a school leader can change it.'), findsOneWidget);
    await tester.tap(find.byType(CloseButton)); // the form stays open on a refusal
    await tester.pumpAndSettle();
    await tester.tap(find.text('Fraction models'));
    await tester.pumpAndSettle();
    expect(find.text('Edit lesson'), findsOneWidget);
    expect(find.text('Show to learners'), findsOneWidget);
  });

  testWidgets('a learner, a family, a superintendent and staff who don\'t manage the course get no setup and send nothing', (tester) async {
    // A learner and a family never get setup, even if an answer said they manage the course; nor does a
    // superintendent (the web's course setup is for teachers and principals). A principal or a teacher
    // gets it only for a course the server says they manage.
    for (final (role, manage) in [('pupil', false), ('parent', false), ('pupil', true), ('parent', true), ('superintendent', true),
        ('teacher', false), ('principal', false), ('vice_principal', false)]) {
      final fake = FakeServer({
        'GET /api/learning/courses/$course': (_) => courseDetail(canManage: manage),
        'GET /api/learning/lessons/$lessonId': (_) => lessonDetail(canManage: manage, status: 'published'),
        'GET /api/learning/courses': (_) => {'data': {'courses': []}},
      }, role: role);
      await open(tester, fake, const CourseScreen(courseId: course, title: 'Grade 4 Math'));
      expect(find.text('Unit 1: Fractions'), findsOneWidget, reason: role);
      for (final t in ['Set up this course', 'Add learners', 'Add a unit', 'Write a lesson', 'Primary sources', 'Add a primary source']) {
        expect(find.text(t), findsNothing, reason: '$role/$manage: $t');
      }
      await tester.tap(find.text('Fraction models'));
      await tester.pumpAndSettle();
      expect(find.text('Draw equal parts.'), findsOneWidget);
      expect(find.text('Edit lesson'), findsNothing, reason: role);
      expect(find.text('Hide from learners'), findsNothing, reason: role);
      expect(fake.sent('GET', '/api/rosters'), isEmpty);
      expect(fake.sent('GET', '/api/students'), isEmpty);
      expect(fake.sent('GET', '/api/learning/sources'), isEmpty);
      expect(learningWrites(fake), isEmpty, reason: role);
    }
    // A pupil's Courses tab is their own list, with no New course.
    final pupil = FakeServer({'GET /api/learning/courses': (_) => {'data': {'courses': []}}}, role: 'pupil');
    await launch(tester, pupil);
    await openTab(tester, 'Courses');
    expect(find.text('New course'), findsNothing);
    expect(learningWrites(pupil), isEmpty);
  });

  testWidgets('"Make a course first" in Shared materials leads to New course', (tester) async {
    final fake = FakeServer({
      'GET /api/network/colleagues': (_) => {'data': {'colleagues': [], 'schools': []}},
      'GET /api/network/groups': (_) => {'data': []},
      'GET /api/materials': (_) => {'data': [
        {'id': 'ffffffff-0000-4000-8000-0000000000d1', 'kind': 'lesson', 'title': 'Fraction models', 'subject': 'Math', 'grade_level': '4',
          'status': 'shared', 'version': 1, 'author': 'Teacher Example', 'school': 'Example School', 'mine': false, 'copies': 0},
      ]},
      'GET /api/learning/courses': (_) => {'data': {'courses': []}},
    });
    await launch(tester, fake);
    await openTab(tester, 'School day');
    await tester.tap(find.text('Colleagues'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Browse shared materials'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Copy to my course'));
    await tester.pumpAndSettle();
    expect(find.text('You don\'t have a course yet. Make one now, then copy into it.'), findsOneWidget);
    await tester.tap(find.text('Make a course'));
    await tester.pumpAndSettle();
    expect(find.text('New course'), findsOneWidget);
    expect(find.widgetWithText(TextFormField, 'Course title'), findsOneWidget);
  });
}

var fakeLeo = false;
