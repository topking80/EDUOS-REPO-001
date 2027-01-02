// LRN-08: progress measures on a support plan, on the phone. A counselor reads
// a plan's measures (baseline, target and dated values) and records a value;
// a retired measure and a plan that isn't active take no new values; a teacher
// the server refuses sees no measures at all.
import 'dart:async';
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/student_support_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, now, server;

void main() {
  const base = '/api/interventions/plans/p8/measures';
  Map<String, Object?> plan(String id, String status) => {
        'id': id, 'schoolId': 's1', 'studentId': 'st1', 'studentName': 'Alice A', 'leadUserId': 'u-lead', 'tier': 2,
        'focusArea': 'academic', 'goals': 'Read grade-level passages aloud.', 'startDate': '2026-09-01',
        'reviewDate': '2027-01-15', 'status': status, 'createdAt': now, 'updatedAt': now,
      };
  final measures = {
    'data': [
      {
        'id': 'm1', 'plan_id': 'p8', 'name': 'Words read correctly', 'unit': 'words per minute', 'baseline': 42, 'target': 70,
        'direction': 'increase', 'status': 'active', 'created_at': now,
        'points': [
          {'id': 'pt1', 'measure_id': 'm1', 'observed_on': '2026-10-01', 'value': 48, 'recorded_at': now},
          {'id': 'pt2', 'measure_id': 'm1', 'observed_on': '2026-11-01', 'value': 55, 'note': 'Read the passage twice', 'recorded_at': now},
        ],
        'summary': {'points_count': 2, 'latest_value': 55, 'met_target': false},
      },
      {
        'id': 'm0', 'plan_id': 'p8', 'name': 'Reading errors', 'unit': 'errors per passage', 'baseline': 9, 'target': 3,
        'direction': 'decrease', 'status': 'retired', 'created_at': now, 'retired_at': '2026-09-30T15:00:00Z',
        'retired_by': 'u1', 'retire_reason': 'Duplicate of the reading measure', 'points': [],
        'summary': {'points_count': 0, 'met_target': false},
      },
    ],
  };
  Map<String, Handler> routes({required List<Map<String, Object?>> plans, Object? Function()? measuresBody}) => {
        'GET /api/interventions/teams': (_) => {'data': []},
        'GET /api/interventions/referrals': (_) => {'data': []},
        'GET /api/interventions/plans': (_) => {'data': plans},
        'GET /api/interventions/plans/p8/sessions': (_) => {'data': []},
        'GET /api/interventions/case-notes': (_) => {'data': []},
        'GET /api/interventions/people': (_) => {'data': {
              'students': [{'id': 'st1', 'displayName': 'Alice A', 'schoolId': 's1'}],
              'staff': [],
            }},
        'GET $base': (_) => measuresBody == null ? measures : measuresBody(),
      };

  Future<void> open(WidgetTester tester, FakeServer fake) async {
    tester.view.physicalSize = const Size(800, 5000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final kv = MemoryKeyValueStore();
    final sessions = SessionStore(kv);
    await sessions.saveServer(server);
    await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
    final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
    addTearDown(app.dispose);
    await app.start();
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: StudentSupportScreen())));
    await tester.pumpAndSettle();
  }

  testWidgets('a counselor reads a plan\'s measures and records a value', (tester) async {
    final fake = FakeServer({
      ...routes(plans: [plan('p8', 'active')]),
      'POST $base/m1/points': (_) => {'data': {'id': 'pt3'}},
    }, role: 'counselor');
    await open(tester, fake);
    expect(find.text('Progress measures'), findsOneWidget);
    expect(find.text('Words read correctly (words per minute)'), findsOneWidget);
    expect(find.text('Baseline 42 · target 70 · higher is the goal · 2 recorded · latest 55'), findsOneWidget);
    expect(find.textContaining('Read the passage twice'), findsOneWidget);
    expect(find.text('Retired'), findsOneWidget);
    expect(find.textContaining('Duplicate of the reading measure'), findsOneWidget);
    // Only the active measure takes a value; nothing predicts or labels the child.
    expect(find.byKey(const ValueKey('measure-record-m1')), findsOneWidget);
    expect(find.byKey(const ValueKey('measure-record-m0')), findsNothing);
    for (final word in ['risk', 'predict', 'trend', 'on track']) {
      expect(find.textContaining(word), findsNothing);
    }

    await tester.enterText(find.byKey(const ValueKey('measure-value-m1')), '58');
    await tester.ensureVisible(find.byKey(const ValueKey('measure-record-m1')));
    await tester.tap(find.byKey(const ValueKey('measure-record-m1')));
    await tester.pumpAndSettle();
    final today = DateUtils.dateOnly(DateTime.now()).toIso8601String().substring(0, 10);
    expect(jsonDecode(fake.sent('POST', '$base/m1/points').single.body), {'observed_on': today, 'value': 58});
    expect(fake.sent('GET', base).length, 2); // read again after the write
  });

  testWidgets('a plan on hold shows its measures read-only', (tester) async {
    final fake = FakeServer(routes(plans: [plan('p8', 'on_hold')]), role: 'principal');
    await open(tester, fake);
    expect(find.text('Words read correctly (words per minute)'), findsOneWidget);
    expect(find.text('Record value'), findsNothing);
  });

  testWidgets('a teacher the server refuses sees no progress measures', (tester) async {
    final fake = FakeServer(routes(plans: [plan('p8', 'active')], measuresBody: () => null), role: 'teacher');
    await open(tester, fake);
    expect(find.textContaining('Tier 2'), findsOneWidget);
    expect(fake.sent('GET', base), hasLength(1));
    expect(find.text('Progress measures'), findsNothing);
    expect(find.text('Record value'), findsNothing);
    expect(find.textContaining('Words read correctly'), findsNothing);
    expect(fake.sent('POST', '$base/m1/points'), isEmpty);
  });

  final value = find.byKey(const ValueKey('measure-value-m1'));
  final note = find.byKey(const ValueKey('measure-note-m1'));
  String typed(WidgetTester tester, Finder f) => tester.widget<TextField>(f).controller!.text;
  Future<void> pull(WidgetTester tester) async {
    final list = find.ancestor(of: find.textContaining('Tier 2'), matching: find.byType(RefreshIndicator));
    tester.widget<RefreshIndicator>(list.first).onRefresh();
    await tester.pumpAndSettle();
  }

  testWidgets('a value being typed survives a reload, and is cleared once recorded', (tester) async {
    final post = Completer<Object?>();
    final fake = FakeServer({
      ...routes(plans: [plan('p8', 'active')]),
      'POST $base/m1/points': (_) => post.future,
    }, role: 'counselor');
    await open(tester, fake);
    await tester.enterText(value, '58');
    await tester.enterText(note, 'Second try');
    await pull(tester);
    expect(typed(tester, value), '58');
    expect(typed(tester, note), 'Second try');

    await tester.ensureVisible(find.byKey(const ValueKey('measure-record-m1')));
    await tester.tap(find.byKey(const ValueKey('measure-record-m1')));
    await tester.pump();
    await pull(tester); // a reload while the value is on its way
    post.complete({'data': {'id': 'pt3'}});
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '$base/m1/points'), hasLength(1));
    expect(typed(tester, value), '');
    expect(typed(tester, note), '');
  });

  testWidgets('a value typed on a plan the server then refuses is thrown away', (tester) async {
    var refused = false;
    final fake = FakeServer(
        routes(plans: [plan('p8', 'active')], measuresBody: () => refused ? null : measures),
        role: 'counselor');
    await open(tester, fake);
    await tester.enterText(value, '58');
    await tester.enterText(note, 'Second try');
    refused = true;
    await pull(tester);
    expect(value, findsNothing);
    refused = false;
    await pull(tester);
    expect(typed(tester, value), '');
    expect(typed(tester, note), '');
  });

  testWidgets('a refused record clears what was typed', (tester) async {
    final fake = FakeServer({
      ...routes(plans: [plan('p8', 'active')]),
      'POST $base/m1/points': (_) => null, // 404: the plan is no longer this person's
    }, role: 'counselor');
    await open(tester, fake);
    await tester.enterText(value, '58');
    await tester.enterText(note, 'Second try');
    await tester.ensureVisible(find.byKey(const ValueKey('measure-record-m1')));
    await tester.tap(find.byKey(const ValueKey('measure-record-m1')));
    await tester.pumpAndSettle();
    expect(typed(tester, value), '');
    expect(typed(tester, note), '');
  });

  testWidgets('a value typed on a plan that leaves the list is thrown away', (tester) async {
    final plans = [plan('p8', 'active')];
    final fake = FakeServer(routes(plans: plans), role: 'counselor');
    await open(tester, fake);
    await tester.enterText(value, '58');
    plans.clear();
    final list = find.ancestor(of: find.textContaining('Tier 2'), matching: find.byType(RefreshIndicator));
    tester.widget<RefreshIndicator>(list.first).onRefresh();
    await tester.pumpAndSettle();
    expect(value, findsNothing);
    plans.add(plan('p8', 'active'));
    final empty = find.byType(RefreshIndicator);
    tester.widget<RefreshIndicator>(empty.first).onRefresh();
    await tester.pumpAndSettle();
    expect(typed(tester, value), '');
  });
}
