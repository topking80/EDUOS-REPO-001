// Parent App phase 3: native Grades & progress for each linked child.
import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/family_progress_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, server;

Map<String, Object?> progressFor(String course, String letter, {String? feedback}) => {'data': {
      'learner': {'id': 'x', 'name': 'x'},
      'courses': [{'id': 'c-$course', 'title': course, 'teacher': 'Ms. Rivera', 'term': 'Fall', 'grade': {'percent': 91.5, 'letter': letter},
        'counts': {'graded': 1, 'waiting': 1, 'missing': 1}, 'mastery': {'mastered': 2, 'total': 5},
        'work': [
          {'id': 'w1', 'title': 'Essay', 'kind': 'assignment', 'category': 'Writing', 'points': 20, 'status': 'graded', 'earned': 18, 'counted': true, 'feedback': feedback},
          {'id': 'w2', 'title': 'Lab report', 'kind': 'assignment', 'points': 10, 'status': 'needs_review', 'counted': false},
          {'id': 'w3', 'title': 'Worksheet', 'kind': 'assignment', 'points': 5, 'status': 'not_started', 'missing': true, 'counted': false},
          {'id': 'w4', 'title': 'Quiz 1', 'kind': 'quiz', 'points': 10, 'status': 'graded', 'earned': 9, 'counted': true, 'attempts': 1, 'maxAttempts': 2, 'retakePolicy': 'highest'},
        ]}],
      'finalGrades': [], 'practice': [],
    }};

Future<FakeServer> pumpFamily(WidgetTester tester, List<Map<String, Object?>> kids) async {
  tester.view.physicalSize = const Size(800, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final fake = FakeServer({
    'GET /api/learning/progress': (r) => switch (r.url.queryParameters['studentId']) {
          null => {'data': {'children': kids}},
          'k1' => progressFor('Biology', 'A-', feedback: 'Strong thesis.'),
          'k2' => progressFor('Reading', 'B+'),
          _ => null,
        },
  } as Map<String, Handler>, role: 'parent');
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: FamilyProgressScreen()))));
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
    expect(find.textContaining('Only Ben, their family'), findsOneWidget);
    expect(askedFor(fake), [null, 'k1', 'k2']);
  });

  testWidgets('no linked children says so and asks for nobody', (tester) async {
    final fake = await pumpFamily(tester, []);
    expect(find.text('No children are linked to your account yet.'), findsOneWidget);
    expect(askedFor(fake), [null]);
  });
}
