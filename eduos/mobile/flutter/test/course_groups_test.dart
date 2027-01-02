// LRN-06 slice 3: course groups and assignment versions on the phone. The
// course's teacher makes, renames, archives and fills groups and gives a group
// its own version of an assignment; a principal only reads groups; a learner
// and a parent see only the learner's own version, never a group, and never
// call the group or version routes.
import 'dart:async';
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/format.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/course_groups_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/courses_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/student_progress_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/teacher_screens.dart' show GradingScreen;
import 'package:eduos_mobile_branding/ui/widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, now, server;

const course = 'c1', work = 'a1', quiz = 'a2';
const groupsPath = '/api/learning/courses/$course/groups';
const due = '2027-03-10T15:00:00.000Z', versionDue = '2027-03-12T15:00:00.000Z';

Map<String, Object?> courseJson({bool manage = true}) => {'data': {
      'id': course, 'title': 'Grade 4 Reading', 'subject': 'ELA', 'gradeLevel': '4', 'term': 'Fall', 'teacher': 'Ms. Rivera',
      'canManage': manage, 'grade': {'letter': 'B', 'percent': 86}, 'mastery': {'mastered': 1, 'total': 3, 'average': 50}, 'standards': [], 'units': [],
      // A learner's list carries their own version's due date (src/learning-routes.js).
      'assignments': [{'id': work, 'title': 'Chapter 3 reading', 'kind': 'work', 'points': 10, 'due_at': manage ? due : versionDue, 'mine': manage ? null : {'status': 'not_started', 'missing': false}}],
      if (manage) 'students': [
        {'student_id': 's1', 'display_name': 'Ada Lovelace', 'grade_level': '4'},
        {'student_id': 's2', 'display_name': 'Ben Ortiz', 'grade_level': '4'},
        {'student_id': 's3', 'display_name': 'Cy Young', 'grade_level': '4'},
      ],
    }};

Map<String, Object?> groupsJson({bool canPlace = true}) => {'data': {'courseId': course, 'canPlace': canPlace, 'groups': [
      {'id': 'g1', 'name': 'Extra practice', 'archivedAt': null, 'createdAt': now, 'members': [{'studentId': 's1', 'name': 'Ada Lovelace'}]},
      {'id': 'g2', 'name': 'Shorter reading', 'archivedAt': null, 'createdAt': now, 'members': [{'studentId': 's2', 'name': 'Ben Ortiz'}]},
      {'id': 'g0', 'name': 'Last term', 'archivedAt': '2026-12-01T12:00:00.000Z', 'createdAt': now, 'members': []},
    ]}};

Map<String, Object?> staffAssignment({String kind = 'work'}) => {'data': {
      'id': kind == 'quiz' ? quiz : work, 'courseId': course, 'title': 'Chapter 3 reading', 'kind': kind, 'points': 10, 'status': 'published',
      'instructions': 'Read chapter 3.', 'dueAt': due, 'standards': [], 'canManage': true, 'submissions': [], 'maxAttempts': 1,
      'versions': [
        {'id': 'v1', 'groupId': 'g2', 'groupName': 'Shorter reading', 'instructions': 'Read pages 1 to 3.', 'dueAt': versionDue, 'updatedAt': now,
          if (kind == 'quiz') 'ownQuestions': true,
          if (kind == 'quiz') 'items': [{'id': 'i1', 'kind': 'mc', 'prompt': 'Who?', 'choices': ['A', 'B'], 'points': 1, 'answerKey': {'index': 0}}, {'id': 'i2', 'kind': 'short', 'prompt': 'Why?', 'points': 1, 'answerKey': {'accepted': ['x']}}]},
      ],
    }};

http.Response refuse(int status, String error) => http.Response(jsonEncode({'error': error}), status, headers: {'content-type': 'application/json'});

Future<FakeServer> pump(WidgetTester tester, Widget home, Map<String, Handler> routes, {required String role}) async {
  tester.view.physicalSize = const Size(800, 2600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final fake = FakeServer(routes, role: role);
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(AppScope(controller: app, child: MaterialApp(home: home)));
  await tester.pumpAndSettle();
  return fake;
}

Future<void> tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await tester.pumpAndSettle();
}

/// Every request a screen made to a group or version route.
Iterable<http.Request> groupCalls(FakeServer f) => f.requests.where((r) => r.url.path.contains('/groups') || r.url.path.contains('/versions'));

/// A button by the label a screen reader reads for it.
Finder labelled(String label) => find.byWidgetPredicate((w) => w is Text && w.semanticsLabel == label);

Object? sentBody(FakeServer f, String method, String path) => jsonDecode(f.sent(method, path).last.body);

void main() {
  const courseScreen = CourseScreen(courseId: course, title: 'Grade 4 Reading');

  const detail = '/api/learning/assignments/$work';
  const submit = '/api/assignments/$work/submit';
  const coursePath = '/api/learning/courses/$course';
  Map<String, Object?> pupilWork([Object? submission]) => {'data': {
    'id': work, 'courseId': course, 'kind': 'work', 'title': 'Three frames', 'points': 10,
    'status': 'published', 'canManage': false, 'instructions': 'Explain your final frame.', 'submission': submission,
  }};
  Map<String, Object?> enrolled() {
    final result = courseJson(manage: false);
    (result['data'] as Map<String, Object?>)['learner'] = {'id': 'learner1'};
    return result;
  }

  testWidgets('APP-03 course teacher publishes only after entering the project', (tester) async {
    const path = '/api/learning/assignments';
    final fake = await pump(tester, courseScreen, {
      'GET $coursePath': (_) => courseJson(),
      'GET $groupsPath': (_) => groupsJson(),
      'GET /api/learning/accommodations': (_) => {'data': []},
      'POST $path': (_) => {'data': {'id': 'project', 'status': 'published'}},
    }, role: 'teacher');
    await tap(tester, find.text('New classwork'));
    await tap(tester, find.text('Publish'));
    expect(fake.sent('POST', path), isEmpty);
    final fields = find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField));
    expect(find.text('Classwork title'), findsOneWidget);
    expect(find.text('Instructions'), findsOneWidget);
    await tester.enterText(fields.at(0), 'Three frames');
    await tester.enterText(fields.at(1), '10');
    await tester.enterText(fields.at(2), 'Explain your final frame.');
    await tap(tester, find.text('Publish'));
    expect(fake.sent('POST', path), hasLength(1));
    expect(sentBody(fake, 'POST', path), {
      'courseId': course, 'kind': 'work', 'title': 'Three frames', 'pointsPossible': 10,
      'instructions': 'Explain your final frame.', 'status': 'published',
    });
    expect(fake.sent('GET', coursePath), hasLength(2));
  });

  testWidgets('APP-03 pupil retries a failed read and hands in once', (tester) async {
    var reads = 0;
    var sent = false;
    final fake = await pump(tester, courseScreen, {
      'GET $coursePath': (_) => ++reads == 2 ? refuse(503, 'unavailable') : enrolled(),
      'GET $detail': (_) => pupilWork(sent ? {'id': 'sub', 'graded': false} : null),
      'POST $submit': (_) {
        sent = true;
        return {'data': {'id': 'sub'}};
      },
    }, role: 'pupil');
    expect(find.text('New classwork'), findsNothing);
    await tap(tester, find.text('Chapter 3 reading'));
    await tap(tester, find.text('Write response'));
    expect(find.text('Your response'), findsOneWidget);
    await tap(tester, find.text('Hand in'));
    expect(find.text('Write a response first.'), findsOneWidget);
    expect(tester.widget<Semantics>(find.ancestor(of: find.text('Write a response first.'),
        matching: find.byType(Semantics)).first).properties.liveRegion, isTrue);
    await tester.enterText(find.byType(TextField), 'I held the last frame.');
    await tap(tester, find.text('Hand in'));
    expect(fake.sent('POST', submit), isEmpty);
    expect(find.textContaining('Check your connection'), findsOneWidget);
    await tap(tester, find.text('Hand in'));
    expect(fake.sent('POST', submit), hasLength(1));
    expect(sentBody(fake, 'POST', submit), {'studentId': 'learner1', 'responseText': 'I held the last frame.'});
    expect(find.text('Handed in. Waiting for your teacher.'), findsOneWidget);
    expect(find.text('Write response'), findsNothing);
  });

  testWidgets('APP-03 malformed publication keeps the course covered until rechecked', (tester) async {
    const path = '/api/learning/assignments';
    final refresh = Completer<Object?>();
    var reads = 0;
    final fake = await pump(tester, courseScreen, {
      'GET $coursePath': (_) => ++reads == 1 ? courseJson() : refresh.future,
      'GET $groupsPath': (_) => groupsJson(),
      'GET /api/learning/accommodations': (_) => {'data': []},
      'POST $path': (_) => http.Response('{', 201),
    }, role: 'teacher');
    await tap(tester, find.text('New classwork'));
    final fields = find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField));
    await tester.enterText(fields.at(0), 'Three frames');
    await tester.enterText(fields.at(1), '10');
    await tester.enterText(fields.at(2), 'Explain your final frame.');
    await tap(tester, find.text('Publish'));
    expect(find.textContaining('Could not confirm'), findsOneWidget);
    expect(find.text('Explain your final frame.'), findsOneWidget);
    expect(find.text('Publish'), findsNothing);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pump();
    expect(reads, 2);
    expect(find.byType(AlertDialog), findsOneWidget);
    refresh.complete(courseJson());
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
    await tap(tester, find.text('New classwork'));
    expect(find.text('Publish'), findsOneWidget);
    expect(fake.sent('POST', path), hasLength(1));
  });

  for (final interruption in ['malformed reply', 'covered route', 'profile replacement']) {
    testWidgets('APP-03 attempted hand-in stays locked after $interruption', (tester) async {
      final reply = Completer<Object?>();
      final fake = await pump(tester, const AssignmentScreen(assignmentId: work), {
        'GET $coursePath': (_) => enrolled(),
        'GET $detail': (_) => pupilWork(),
        'POST $submit': (_) => reply.future,
      }, role: 'pupil');
      await tap(tester, find.text('Write response'));
      await tester.enterText(find.byType(TextField), 'Draft');
      final context = tester.element(find.byType(AlertDialog));
      final app = AppScope.read(context);
      final nav = Navigator.of(context);
      await tap(tester, find.text('Hand in'));
      expect(fake.sent('POST', submit), hasLength(1));
      if (interruption == 'covered route') {
        unawaited(nav.push<void>(MaterialPageRoute<void>(builder: (_) => const Scaffold(body: Text('Overlay')))));
        await tester.pumpAndSettle();
      }
      if (interruption == 'profile replacement') app.me = null;
      reply.complete(interruption == 'malformed reply' ? http.Response('{', 200) : {'data': {'id': 'sub'}});
      await tester.pumpAndSettle();
      if (interruption == 'covered route') {
        expect(find.text('Overlay'), findsOneWidget);
        nav.pop();
        await tester.pumpAndSettle();
      }
      if (interruption == 'profile replacement') {
        expect(find.text('Classwork unavailable'), findsOneWidget);
        expect(find.text('Draft'), findsNothing);
      } else {
        expect(find.textContaining('Could not confirm'), findsOneWidget);
        expect(find.text('Draft'), findsOneWidget);
      }
      expect(find.text('Hand in'), findsNothing);
      await tap(tester, find.text('Cancel'));
      expect(fake.sent('GET', detail), hasLength(interruption == 'profile replacement' ? 2 : 3));
      expect(fake.sent('POST', submit), hasLength(1));
    });
  }

  for (final reason in ['withdrawal', 'existing submission', 'uncertain write', 'profile change']) {
    testWidgets('APP-03 hand-in protects against $reason', (tester) async {
      var reads = 0;
      final fake = await pump(tester, const AssignmentScreen(assignmentId: work), {
        'GET $coursePath': (_) => reason == 'withdrawal' ? refuse(403, 'not_enrolled') : enrolled(),
        'GET $detail': (_) => pupilWork(++reads > 1 && reason == 'existing submission' ? {'id': 'sub'} : null),
        'POST $submit': (_) => refuse(503, 'unavailable'),
      }, role: 'pupil');
      await tap(tester, find.text('Write response'));
      await tester.enterText(find.byType(TextField), 'Draft');
      if (reason == 'profile change') {
        AppScope.read(tester.element(find.byType(AlertDialog))).me = null;
      }
      await tap(tester, find.text('Hand in'));
      if (reason == 'uncertain write') {
        expect(find.textContaining('Could not confirm'), findsOneWidget);
        expect(find.text('Hand in'), findsNothing);
        expect(fake.sent('POST', submit), hasLength(1));
      } else {
        expect(fake.sent('POST', submit), isEmpty);
        if (reason != 'profile change') expect(find.textContaining('Classwork changed'), findsOneWidget);
      }
    });
  }

  testWidgets('APP-03 the existing Grading queue reads text and returns teacher feedback', (tester) async {
    const grade = '/api/assignments/$work/submissions/sub/grade';
    final fake = await pump(tester, const Scaffold(body: GradingScreen()), {
      'GET /api/assignments': (_) => {'data': [
        {'id': work, 'title': 'Three frames', 'status': 'published', 'submission_count': 1, 'can_grade': true},
      ]},
      'GET /api/assignments/$work/submissions': (_) => {'data': [
        {'id': 'sub', 'display_name': 'Example Learner', 'submitted_at': now, 'response_text': 'I held the last frame.'},
      ]},
      'POST $grade': (_) => {'data': {'id': 'sub'}},
    }, role: 'teacher');
    expect(find.text('I held the last frame.'), findsOneWidget);
    await tester.enterText(find.byType(TextField).first, '80');
    await tester.enterText(find.byType(TextField).last, 'Clear sequence.');
    await tap(tester, labelled('Save grade for Example Learner'));
    expect(sentBody(fake, 'POST', grade), {'score': 80, 'feedback': 'Clear sequence.'});
  });

  testWidgets('APP-03 returned feedback is readable without another hand-in', (tester) async {
    await pump(tester, const AssignmentScreen(assignmentId: work), {
      'GET $detail': (_) => pupilWork({'id': 'sub', 'feedback': 'Clear sequence.', 'points_earned': 8}),
    }, role: 'pupil');
    expect(find.textContaining('Clear sequence.', findRichText: true), findsOneWidget);
    expect(find.text('Write response'), findsNothing);
  });

  testWidgets('APP-03 a parent cannot post even with published work', (tester) async {
    final fake = await pump(tester, const AssignmentScreen(assignmentId: work), {
      'GET $detail': (_) => pupilWork(),
    }, role: 'parent');
    expect(find.text('Three frames'), findsOneWidget);
    expect(find.text('Write response'), findsNothing);
    expect(fake.sent('POST', submit), isEmpty);
  });

  testWidgets('the course\'s teacher makes, renames, fills, archives and deletes groups', (tester) async {
    final fake = await pump(tester, courseScreen, {
      'GET /api/learning/courses/$course': (_) => courseJson(),
      'GET /api/learning/accommodations': (_) => {'data': []},
      'GET $groupsPath': (_) => groupsJson(),
      'POST $groupsPath': (_) => {'data': {'id': 'g3', 'name': 'Extension', 'createdAt': now, 'members': []}},
      'PATCH /api/learning/groups/g1': (_) => {'data': {'id': 'g1'}},
      'PUT /api/learning/groups/g1/members': (_) => {'data': {'id': 'g1', 'members': 2}},
      'DELETE $groupsPath': (_) => {'data': {'deleted': 3}},
    }, role: 'teacher');

    expect(find.text('Groups'), findsOneWidget);
    expect(find.textContaining('You choose every learner yourself.'), findsOneWidget);
    expect(find.text('Extra practice'), findsOneWidget);
    expect(find.text('Ada Lovelace'), findsOneWidget);
    expect(find.text('Archived groups (1)'), findsOneWidget);
    expect(labelled('Rename Extra practice'), findsOneWidget);
    expect(labelled('Archive group: Shorter reading'), findsOneWidget);

    // An empty name sends nothing.
    await tap(tester, find.text('Make group'));
    expect(fake.sent('POST', groupsPath), isEmpty);
    expect(find.text('Give the group a name of up to 60 characters.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'New group name'), '  Extension  ');
    await tap(tester, find.text('Make group'));
    expect(sentBody(fake, 'POST', groupsPath), {'name': 'Extension'});
    expect(find.text('Group made.'), findsOneWidget);
    expect(fake.sent('GET', groupsPath), hasLength(2), reason: 'the list is read again');

    await tap(tester, find.widgetWithText(OutlinedButton, 'Rename').first);
    expect(find.text('Rename Extra practice'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'New name'), 'More practice');
    await tap(tester, find.text('Save name'));
    expect(sentBody(fake, 'PATCH', '/api/learning/groups/g1'), {'name': 'More practice'});
    expect(find.text('Renamed.'), findsOneWidget);

    // Placing learners: Ben moves in from another group, Ada leaves.
    await tap(tester, find.widgetWithText(FilledButton, 'Choose learners').first);
    expect(find.byType(GroupMembersScreen), findsOneWidget);
    expect(find.text('Now in Shorter reading'), findsOneWidget);
    await tap(tester, find.widgetWithText(CheckboxListTile, 'Cy Young'));
    await tap(tester, find.widgetWithText(CheckboxListTile, 'Ben Ortiz'));
    await tap(tester, find.widgetWithText(CheckboxListTile, 'Ada Lovelace'));
    await tap(tester, find.text('Save learners'));
    expect(sentBody(fake, 'PUT', '/api/learning/groups/g1/members'), {'studentIds': ['s2', 's3']});
    expect(find.text('Saved who is in Extra practice.'), findsOneWidget);
    expect(find.byType(GroupMembersScreen), findsNothing);

    await tap(tester, find.widgetWithText(OutlinedButton, 'Archive').first);
    expect(find.text('Archive Extra practice?'), findsOneWidget);
    await tap(tester, find.widgetWithText(FilledButton, 'Archive'));
    expect(sentBody(fake, 'PATCH', '/api/learning/groups/g1'), {'archived': true});
    expect(find.text('Archived.'), findsOneWidget);

    await tap(tester, find.text('Course ended: delete all groups'));
    expect(find.text('Delete all of this course\'s groups?'), findsOneWidget);
    await tap(tester, find.widgetWithText(FilledButton, 'Delete groups'));
    expect(fake.sent('DELETE', groupsPath), hasLength(1));
    expect(find.text('Groups deleted.'), findsOneWidget);
  });

  testWidgets('a learner who isn\'t enrolled any more is refused in plain words, and the ticks stay', (tester) async {
    final fake = await pump(tester, courseScreen, {
      'GET /api/learning/courses/$course': (_) => courseJson(),
      'GET $groupsPath': (_) => groupsJson(),
      'PUT /api/learning/groups/g1/members': (_) => refuse(400, 'student_not_enrolled'),
    }, role: 'teacher');
    await tap(tester, find.widgetWithText(FilledButton, 'Choose learners').first);
    await tap(tester, find.widgetWithText(CheckboxListTile, 'Cy Young'));
    await tap(tester, find.text('Save learners'));
    expect(fake.sent('PUT', '/api/learning/groups/g1/members'), hasLength(1));
    expect(find.text('Only learners enrolled in this course can be in a group.'), findsOneWidget);
    expect(find.byType(GroupMembersScreen), findsOneWidget);
    expect(tester.widget<CheckboxListTile>(find.widgetWithText(CheckboxListTile, 'Cy Young')).value, isTrue);
  });

  testWidgets('a principal reads the groups and gets no way to change them', (tester) async {
    final fake = await pump(tester, courseScreen, {
      'GET /api/learning/courses/$course': (_) => courseJson(),
      'GET $groupsPath': (_) => groupsJson(canPlace: false),
    }, role: 'principal');
    expect(find.text('New classwork'), findsNothing);
    expect(find.text('Extra practice'), findsOneWidget);
    expect(find.text('Ben Ortiz'), findsOneWidget);
    expect(find.textContaining('You choose every learner yourself.'), findsNothing);
    expect(find.text('Make group'), findsNothing);
    expect(find.text('Choose learners'), findsNothing);
    expect(find.text('Rename'), findsNothing);
    expect(find.text('Archive'), findsNothing);
    expect(find.text('Course ended: delete all groups'), findsNothing);
    expect(find.widgetWithText(TextField, 'New group name'), findsNothing);
    expect(fake.requests.where((r) => r.method != 'GET' && r.url.path.contains('/learning/')), isEmpty);
  });

  testWidgets('a manager the server doesn\'t show groups to sees no Groups card', (tester) async {
    final fake = await pump(tester, courseScreen, {
      'GET /api/learning/courses/$course': (_) => courseJson(),
      'GET $groupsPath': (_) => refuse(404, 'course_not_found'),
    }, role: 'superintendent');
    expect(fake.sent('GET', groupsPath), hasLength(1));
    expect(find.widgetWithText(SectionCard, 'Groups'), findsNothing);
    expect(find.text('Make group'), findsNothing);
  });

  testWidgets('a teacher makes and changes a group\'s version of classwork', (tester) async {
    final fake = await pump(tester, const AssignmentScreen(assignmentId: work), {
      'GET /api/learning/assignments/$work': (_) => staffAssignment(),
      'GET $groupsPath': (_) => groupsJson(),
      'POST /api/learning/assignments/$work/versions': (_) => {'data': {'id': 'v2'}},
      'PATCH /api/learning/versions/v1': (_) => {'data': {'id': 'v1', 'updated': true}},
    }, role: 'teacher');

    expect(find.text('Versions'), findsOneWidget);
    expect(find.text('Shorter reading'), findsOneWidget);
    expect(find.text('Read pages 1 to 3.'), findsOneWidget);
    expect(find.text('Due ${fmtDay(DateTime.parse(versionDue).toLocal())}'), findsOneWidget);
    expect(find.text('Read chapter 3.'), findsOneWidget, reason: 'the assignment as it is, for everyone else');
    expect(find.textContaining('Give a group its own questions'), findsNothing, reason: 'classwork has no questions');

    // Only the group with no version yet is offered.
    await tap(tester, find.text('Make a version for a group'));
    expect(find.text('New version'), findsOneWidget);
    expect(find.text('Extra practice'), findsWidgets);
    await tester.enterText(find.widgetWithText(TextField, 'Instructions for this group (empty: the assignment\'s)'), 'Do 10 more problems.');
    await tap(tester, find.text('Make version'));
    expect(sentBody(fake, 'POST', '/api/learning/assignments/$work/versions'), {'instructions': 'Do 10 more problems.', 'dueAt': null, 'groupId': 'g1'});
    expect(find.text('Version made.'), findsOneWidget);
    expect(fake.sent('GET', '/api/learning/assignments/$work'), hasLength(2), reason: 'the assignment is read again');

    // Pick the same date and time again: the instant is kept.
    await tap(tester, labelled('Change the version for Shorter reading'));
    expect(find.text('Version for Shorter reading'), findsOneWidget);
    await tap(tester, find.text('Pick a due date'));
    await tap(tester, find.text('OK'));
    await tap(tester, find.text('OK'));
    await tap(tester, find.text('Save version'));
    expect(sentBody(fake, 'PATCH', '/api/learning/versions/v1'), {'instructions': 'Read pages 1 to 3.', 'dueAt': versionDue});

    // Back to the assignment's own instructions and due date.
    await tap(tester, labelled('Change the version for Shorter reading'));
    await tester.enterText(find.widgetWithText(TextField, 'Instructions for this group (empty: the assignment\'s)'), '   ');
    await tap(tester, find.text('Use the assignment\'s due date'));
    expect(find.text('Due: the assignment\'s due date'), findsOneWidget);
    await tap(tester, find.text('Save version'));
    expect(sentBody(fake, 'PATCH', '/api/learning/versions/v1'), {'instructions': null, 'dueAt': null});
    expect(find.text('Version saved.'), findsOneWidget);
  });

  testWidgets('a quiz version\'s own questions are kept when the phone changes it, and deleting one with work is refused', (tester) async {
    final fake = await pump(tester, const AssignmentScreen(assignmentId: quiz), {
      'GET /api/learning/assignments/$quiz': (_) => staffAssignment(kind: 'quiz'),
      'GET $groupsPath': (_) => groupsJson(),
      'PATCH /api/learning/versions/v1': (_) => {'data': {'id': 'v1', 'updated': true}},
      'DELETE /api/learning/versions/v1': (_) => refuse(409, 'version_has_work'),
    }, role: 'teacher');

    expect(find.textContaining('2 questions of its own'), findsOneWidget);
    expect(find.text('Give a group its own questions on the EduOS website. Here you change its instructions and due date.'), findsOneWidget);

    await tap(tester, labelled('Change the version for Shorter reading'));
    expect(find.text('This group\'s questions stay as they are. Change them on the EduOS website.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Instructions for this group (empty: the assignment\'s)'), 'Answer two questions.');
    await tap(tester, find.text('Save version'));
    final body = sentBody(fake, 'PATCH', '/api/learning/versions/v1') as Map;
    expect(body.containsKey('items'), isFalse, reason: 'never sent, so the questions stay');
    expect(body['instructions'], 'Answer two questions.');

    await tap(tester, labelled('Delete the version for Shorter reading'));
    expect(find.text('Delete the version for Shorter reading?'), findsOneWidget);
    await tap(tester, find.widgetWithText(FilledButton, 'Delete'));
    expect(fake.sent('DELETE', '/api/learning/versions/v1'), hasLength(1));
    expect(find.text('Work is already recorded on this version, so its questions can\'t be changed and it can\'t be deleted.'), findsOneWidget);
  });

  testWidgets('a learner sees their version\'s instructions and due date, no group, and never calls the group routes', (tester) async {
    final fake = await pump(tester, courseScreen, {
      'GET /api/learning/courses/$course': (_) => courseJson(manage: false),
      // The server sends a learner only their own version. Even if a response
      // carried groups or versions, the learner's screens don't draw them.
      'GET /api/learning/assignments/$work': (_) => {'data': {
            'id': work, 'courseId': course, 'title': 'Chapter 3 reading', 'kind': 'work', 'points': 10, 'status': 'published',
            'instructions': 'Read pages 1 to 3.', 'dueAt': versionDue, 'standards': [], 'canManage': false, 'submission': null,
            'versions': [{'id': 'v1', 'groupId': 'g2', 'groupName': 'Shorter reading', 'instructions': 'Read pages 1 to 3.', 'dueAt': versionDue}],
          }},
    }, role: 'pupil');

    expect(find.textContaining('due ${fmtDay(DateTime.parse(versionDue).toLocal())}'), findsOneWidget);
    expect(find.text('Groups'), findsNothing);
    await tap(tester, find.text('Chapter 3 reading'));
    expect(find.text('Read pages 1 to 3.'), findsOneWidget);
    expect(find.text('Due ${fmtDay(DateTime.parse(versionDue).toLocal())}'), findsOneWidget);
    expect(find.text('Not handed in yet.'), findsOneWidget);
    expect(find.textContaining('Shorter reading'), findsNothing);
    expect(find.text('Versions'), findsNothing);
    expect(groupCalls(fake), isEmpty);
  });

  testWidgets('a parent sees their child\'s version due date, no group, and never calls the group routes', (tester) async {
    final fake = await pump(tester, const StudentProgressScreen(studentId: 'k1', childName: 'Ava'), {
      'GET /api/learning/progress': (r) => r.url.queryParameters['studentId'] != 'k1' ? null : {'data': {
            'courses': [{'id': course, 'title': 'Grade 4 Reading', 'teacher': 'Ms. Rivera', 'term': 'Fall', 'grade': {'percent': null},
              'counts': {'notStarted': 1}, 'mastery': {'mastered': 0, 'total': 3},
              'work': [{'id': work, 'title': 'Chapter 3 reading', 'kind': 'assignment', 'category': 'Classwork', 'points': 10, 'status': 'not_started', 'dueAt': versionDue, 'counted': false}]}],
            'finalGrades': [], 'practice': [],
          }},
    }, role: 'parent');

    await tap(tester, find.text('All work and feedback (1)'));
    expect(find.text('Classwork · due ${fmtDay(DateTime.parse(versionDue).toLocal())}'), findsOneWidget);
    expect(find.textContaining('Shorter reading'), findsNothing);
    expect(find.textContaining('Extra practice'), findsNothing);
    expect(find.text('Open course'), findsNothing);
    expect(groupCalls(fake), isEmpty);
  });

  testWidgets('a group name being typed survives a reload and is cleared once made', (tester) async {
    final fake = await pump(tester, courseScreen, {
      'GET /api/learning/courses/$course': (_) => courseJson(),
      'GET /api/learning/accommodations': (_) => {'data': []},
      'GET $groupsPath': (_) => groupsJson(),
      'POST $groupsPath': (_) => {'data': {'id': 'g3', 'name': 'Extension', 'createdAt': now, 'members': []}},
    }, role: 'teacher');
    await tester.enterText(find.widgetWithText(TextField, 'New group name'), 'Extension');

    tester.widget<RefreshIndicator>(find.ancestor(of: find.text('Groups'), matching: find.byType(RefreshIndicator)).first).onRefresh();
    await tester.pumpAndSettle();

    expect(find.text('Extension'), findsOneWidget, reason: 'the typed name is still there');
    await tap(tester, find.text('Make group'));
    expect(sentBody(fake, 'POST', groupsPath), {'name': 'Extension'});
    expect(find.text('Extension'), findsNothing);
  });
}
