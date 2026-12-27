// Parent App phases 3 and 4: native Grades & progress and Schedule for each
// linked child, with one child choice shared between them.
import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/children_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/family_progress_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, server;

Map<String, Object?> progressFor(String course, String letter, {String? feedback, Map<String, Object?>? records}) => {'data': {
      'learner': {'id': 'x', 'name': 'x'},
      'courses': [{'id': 'c-$course', 'title': course, 'teacher': 'Ms. Rivera', 'term': 'Fall', 'grade': {'percent': 91.5, 'letter': letter},
        'counts': {'graded': 1, 'waiting': 1, 'missing': 1}, 'mastery': {'mastered': 2, 'total': 5},
        'work': [
          {'id': 'w1', 'title': 'Essay', 'kind': 'assignment', 'category': 'Writing', 'points': 20, 'status': 'graded', 'earned': 18, 'counted': true, 'feedback': feedback},
          {'id': 'w2', 'title': 'Lab report', 'kind': 'assignment', 'points': 10, 'status': 'needs_review', 'counted': false},
          {'id': 'w3', 'title': 'Worksheet', 'kind': 'assignment', 'points': 5, 'status': 'not_started', 'missing': true, 'counted': false},
          {'id': 'w4', 'title': 'Quiz 1', 'kind': 'quiz', 'points': 10, 'status': 'graded', 'earned': 9, 'counted': true, 'attempts': 1, 'maxAttempts': 2, 'retakePolicy': 'highest'},
        ]}],
      'finalGrades': [], 'practice': [], 'records': records,
    }};

Map<String, Object?> weekFor(String course) => {'data': {
      'timezone': 'America/New_York', 'today': '2027-03-08', 'from': '2027-03-08', 'to': '2027-03-14',
      'days': [{'date': '2027-03-08', 'weekday': 1, 'calendar': null,
        'classes': [{'title': course, 'teacher': 'Ms. Rivera', 'starts': '09:00', 'ends': '09:50', 'room': 'Room 202', 'status': 'scheduled'}], 'events': []}],
    }};

late AppController app;
late List<String> waiting;

Future<FakeServer> pumpFamily(WidgetTester tester, List<Map<String, Object?>> kids, {Widget home = const FamilyProgressScreen(), List<String>? toAcknowledge}) async {
  waiting = [...?toAcknowledge];
  tester.view.physicalSize = const Size(800, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final fake = FakeServer({
    'GET /api/learning/progress': (r) => switch (r.url.queryParameters['studentId']) {
          null => {'data': {'children': kids}},
          'k1' => progressFor('Biology', 'A-', feedback: 'Strong thesis.', records: {
              'reading': [{'on': '2025-09-10', 'band': 'At benchmark', 'score': '72.5', 'window': 'fall', 'program': 'Early reading', 'screener': 'Synthetic screener', 'schoolYear': '2025-2026'}],
              'careerPrograms': [{'title': 'Welding', 'status': 'active', 'cluster': 'advanced_manufacturing', 'startedOn': '2025-09-01', 'coursesCompleted': 1}],
              'readiness': [],
              'industryCredentials': [{'on': '2025-11-03', 'label': 'CPR, First Aid and AED', 'expiresOn': '2027-11-03', 'schoolYear': '2025-2026'}],
            }),
          'k2' => progressFor('Reading', 'B+'),
          _ => null,
        },
    'GET /api/learning/schedule': (r) => switch (r.url.queryParameters['studentId']) {
          'k1' => weekFor('Biology 7'),
          'k2' => weekFor('Reading 4'),
          _ => null,
        },
    'GET /api/home': (_) => {'data': {'children': [
          for (final k in kids) {'id': k['id'], 'display_name': k['name'], 'grade_level': '7', 'school_name': 'Maple Middle'},
        ]}},
    'GET /api/family/children/k1/summary': (_) => {'attendance': [], 'toAcknowledge': [
          for (final e in waiting) {'id': e, 'event_date': '2027-03-0${e == 'ev1' ? 5 : 4}', 'status': e == 'ev1' ? 'absent' : 'tardy'},
        ]},
    'POST /api/attendance/ev1/acknowledge': (_) { waiting.remove('ev1'); return {'acknowledged': true}; },
    'GET /api/family/children/k2/summary': (_) => {'attendance': []},
    'POST /api/session/membership': (_) => {'sessionToken': 'tok2', 'csrfToken': 'csrf2', 'expiresAt': DateTime.now().add(const Duration(hours: 8)).toIso8601String()},
  } as Map<String, Handler>, role: 'parent');
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(AppScope(controller: app, child: MaterialApp(home: Scaffold(body: home))));
  await tester.pumpAndSettle();
  return fake;
}

List<String?> askedFor(FakeServer f) => f.sent('GET', '/api/learning/progress').map((r) => r.url.queryParameters['studentId']).toList();

void main() {
  testWidgets('one child: their grades, feedback and work, in family words, with no learner-only actions', (tester) async {
    final fake = await pumpFamily(tester, [{'id': 'k1', 'name': 'Ava Lopez', 'grade': '7'}]);
    expect(askedFor(fake), [null, 'k1'], reason: 'list the children, then ask for the chosen child');
    expect(find.byType(ChoiceChip), findsNothing, reason: 'no picker for one child');
    expect(find.text('Biology'), findsOneWidget);
    expect(find.text('Current grade: A- · 91.5%'), findsOneWidget);
    expect(find.text('Teacher: Strong thesis.'), findsOneWidget);
    expect(find.text('At benchmark: 72.5'), findsOneWidget);
    expect(find.text('Early reading · Synthetic screener · Fall 2025-2026 · 10 Sep 2025'), findsOneWidget);
    expect(find.text('Advanced manufacturing · Active · started 1 Sep 2025 · 1 course completed'), findsOneWidget);
    expect(find.text('earned 3 Nov 2025 · expires 3 Nov 2027'), findsOneWidget);
    expect(find.text('College and career milestones'), findsNothing, reason: 'a kind with no records has no heading');
    expect(find.text('Waiting for the teacher'), findsOneWidget);
    expect(find.text('Missing · not counted yet'), findsOneWidget);
    expect(find.text('Quiz · attempt 1 of 2 · the best attempt counts'), findsOneWidget);
    expect(find.text('Open course'), findsNothing, reason: 'a parent has no course view of their own');
    expect(find.textContaining('Only Ava, their family'), findsOneWidget);
    expect(find.textContaining('Grades a teacher hasn\'t returned yet aren\'t shown.'), findsOneWidget);
  });

  testWidgets('two children: a picker switches between them, asking the server for each', (tester) async {
    final fake = await pumpFamily(tester, [{'id': 'k1', 'name': 'Ava Lopez'}, {'id': 'k2', 'name': 'Ben Lopez'}]);
    expect(find.byType(ChoiceChip), findsNWidgets(2));
    expect(find.text('Biology'), findsOneWidget);
    expect(find.text('Reading'), findsNothing);
    await tester.tap(find.widgetWithText(ChoiceChip, 'Ben Lopez'));
    await tester.pumpAndSettle();
    expect(find.text('Reading'), findsOneWidget);
    expect(find.text('Biology'), findsNothing, reason: 'one child\'s grades never show under another');
    expect(find.text('Reading, career and credential records'), findsNothing, reason: 'nor do their records, and a child with none has no card');
    expect(find.textContaining('Only Ben, their family'), findsOneWidget);
    expect(askedFor(fake), [null, 'k1', 'k2']);
  });

  testWidgets('no linked children says so and asks for nobody', (tester) async {
    final fake = await pumpFamily(tester, []);
    expect(find.text('No children are linked to your account yet.'), findsOneWidget);
    expect(askedFor(fake), [null]);
  });

  testWidgets('Schedule shows the chosen child\'s week, asked for that child', (tester) async {
    final fake = await pumpFamily(tester, [{'id': 'k1', 'name': 'Ava Lopez'}, {'id': 'k2', 'name': 'Ben Lopez'}], home: const FamilyScheduleScreen());
    expect(find.text('Ava\'s schedule'), findsOneWidget);
    expect(find.textContaining('Biology 7'), findsOneWidget);
    await tester.tap(find.widgetWithText(ChoiceChip, 'Ben Lopez'));
    await tester.pumpAndSettle();
    expect(find.text('Ben\'s schedule'), findsOneWidget);
    expect(find.textContaining('Reading 4'), findsOneWidget);
    expect(find.textContaining('Biology 7'), findsNothing);
    expect(fake.sent('GET', '/api/learning/schedule').map((r) => r.url.queryParameters['studentId']), ['k1', 'k2']);
  });

  testWidgets('the child chosen in Grades is the one Schedule opens; a context switch forgets it', (tester) async {
    await pumpFamily(tester, [{'id': 'k1', 'name': 'Ava Lopez'}, {'id': 'k2', 'name': 'Ben Lopez'}]);
    await tester.tap(find.widgetWithText(ChoiceChip, 'Ben Lopez'));
    await tester.pumpAndSettle();
    expect(app.familyChild.value, 'k2');
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: FamilyScheduleScreen()))));
    await tester.pumpAndSettle();
    expect(find.text('Ben\'s schedule'), findsOneWidget);
    await app.switchMembership('m2');
    expect(app.familyChild.value, isNull, reason: 'one education context\'s child never carries into another');
  });

  testWidgets('each child\'s card opens that child\'s grades or schedule', (tester) async {
    final opened = <String>[];
    await pumpFamily(tester, [{'id': 'k1', 'name': 'Ava Lopez'}, {'id': 'k2', 'name': 'Ben Lopez'}],
        home: ChildrenScreen(onOpenTab: opened.add));
    expect(find.text('Ava\'s grades'), findsOneWidget);
    await tester.tap(find.text('Ben\'s schedule'));
    await tester.pumpAndSettle();
    expect([app.familyChild.value, ...opened], ['k2', 'schedule']);
    await tester.tap(find.text('Ava\'s grades'));
    await tester.pumpAndSettle();
    expect([app.familyChild.value, ...opened], ['k1', 'schedule', 'progress']);
  });

  testWidgets('without a tab to open (outside the shell) the card has no grades or schedule buttons', (tester) async {
    await pumpFamily(tester, [{'id': 'k1', 'name': 'Ava Lopez'}], home: const ChildrenScreen());
    expect(find.text('Ava\'s grades'), findsNothing);
  });

  testWidgets('absences and late arrivals waiting for the family are acknowledged one by one (phase 6)', (tester) async {
    final fake = await pumpFamily(tester, [{'id': 'k1', 'name': 'Ava Lopez'}], home: ChildrenScreen(onOpenTab: (_) {}), toAcknowledge: ['ev1', 'ev2']);
    expect(find.text('Waiting for you'), findsOneWidget);
    expect(find.textContaining('This doesn\'t excuse them or change the record.'), findsOneWidget);
    expect(find.text('Acknowledge'), findsNWidgets(2));
    await tester.tap(find.text('Acknowledge').first);
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/attendance/ev1/acknowledge'), hasLength(1));
    expect(find.text('Acknowledge'), findsOneWidget, reason: 'the card reloads without the acknowledged one');
  });

  testWidgets('with nothing waiting there is no acknowledgement section', (tester) async {
    await pumpFamily(tester, [{'id': 'k1', 'name': 'Ava Lopez'}], home: ChildrenScreen(onOpenTab: (_) {}));
    expect(find.text('Waiting for you'), findsNothing);
  });
}
