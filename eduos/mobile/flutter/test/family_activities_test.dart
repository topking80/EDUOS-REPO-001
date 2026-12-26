// OPS-11 on the phone: a parent answers a trip (with a fresh sign-in), asks for a
// program place and answers a missing-child alert.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/children_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'family_forms_test.dart' show pumpForms;
import 'operations_screens_test.dart' show FakeServer, server;

void main() {
  testWidgets('trip permission carries a fresh sign-in, and a program place is asked for one child', (tester) async {
    final fake = await pumpForms(tester, {
      'GET /api/field-trips': (_) => {
            'data': [
              {'id': 't1', 'title': 'Museum day', 'destination': 'City Museum', 'trip_date': '2099-03-04', 'departs_at': '09:00', 'returns_at': '14:00', 'status': 'approved'}
            ]
          },
      'GET /api/field-trips/t1/permissions': (_) => {
            'data': [
              {'id': 'tp1', 'student_id': 'k1', 'display_name': 'Ava Lopez', 'status': 'asked'}
            ]
          },
      'POST /api/field-trips/permissions/tp1/answer': (_) => {
            'data': {'id': 'tp1'}
          },
      'GET /api/programs': (_) => {
            'data': [
              {'id': 'pg1', 'school_id': 's1', 'title': 'Homework club', 'days': ['mon', 'wed'], 'starts_at': '15:00', 'ends_at': '16:30', 'status': 'published'}
            ]
          },
      'GET /api/programs/pg1/enrollments': (_) => {'data': []},
      'GET /api/home': (_) => {
            'data': {
              'children': [
                {'id': 'k1', 'school_id': 's1', 'display_name': 'Ava Lopez'}
              ]
            }
          },
      'POST /api/programs/pg1/enrollments': (_) => {
            'data': {'id': 'e1'}
          },
    });
    expect(find.text('Ava Lopez · City Museum · Wed, Mar 4, 09:00 to 14:00'), findsOneWidget);
    expect(find.text('Mon, Wed · 15:00 to 16:30'), findsOneWidget);
    await tester.tap(find.text('Give permission'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/field-trips/permissions/tp1/answer').single.body), {'answer': 'grant', 'verificationId': 'proof1'});
    await tester.tap(find.text('Ask for a place'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/programs/pg1/enrollments').single.body), {'studentId': 'k1'});
  });

  testWidgets('a parent answers a missing-child alert', (tester) async {
    tester.view.physicalSize = const Size(800, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    var answered = false;
    final fake = FakeServer({
      'GET /api/activity-alerts': (_) => {
            'data': [
              {'id': 'al1', 'studentName': 'Ava Lopez', 'activityTitle': 'Homework club', if (answered) 'parentStatus': 'on_the_way'}
            ]
          },
      'POST /api/activity-alerts/al1/reply': (_) {
        answered = true;
        return {
          'data': {'id': 'al1'}
        };
      },
    }, role: 'parent');
    final kv = MemoryKeyValueStore();
    final sessions = SessionStore(kv);
    await sessions.saveServer(server);
    await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
    final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
    addTearDown(app.dispose);
    await app.start();
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: MissingAlerts()))));
    await tester.pumpAndSettle();
    expect(find.text('Ava Lopez hasn\'t checked in at Homework club.'), findsOneWidget);
    await tester.tap(find.text('They\'re on the way'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/activity-alerts/al1/reply').single.body), {'status': 'on_the_way'});
    expect(find.text('Ava Lopez hasn\'t checked in at Homework club. You answered: They\'re on the way.'), findsOneWidget);
  });
}
