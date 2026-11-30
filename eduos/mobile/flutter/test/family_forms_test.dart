// Parent App phase 7: permission slips in the family app.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/family_forms_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, server;

const sha = 'a3f1c0de9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1';

Map<String, Object?> slip({String decision = 'pending', bool canSign = true, String body = 'The team travels by bus to the regional meet.', String hash = sha}) => {
      'id': 'sl1', 'title': 'Regional meet trip', 'body': body, 'bodySha256': hash, 'dueOn': '2027-03-12', 'status': canSign ? 'open' : 'closed',
      'activityTitle': 'Track & Field', 'studentId': 'k1', 'studentName': 'Ava Lopez', 'canSign': canSign, 'decision': decision,
      if (decision != 'pending') ...{'signedName': 'Maria Lopez', 'signedAt': '2027-03-08T14:00:00Z'},
    };

Future<FakeServer> pumpForms(WidgetTester tester, Map<String, Handler> routes, {String role = 'parent'}) async {
  tester.view.physicalSize = const Size(800, 2400);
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
  await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: FamilyFormsScreen()))));
  await tester.pumpAndSettle();
  return fake;
}

void main() {
  testWidgets('a parent reads the slip, types their name, ticks the box and gives permission', (tester) async {
    var answered = false;
    final fake = await pumpForms(tester, {
      'GET /api/my/permission-slips': (_) => {'data': [slip(decision: answered ? 'granted' : 'pending')]},
      'POST /api/permission-slips/sl1/sign': (_) { answered = true; return {'data': {'id': 'sig1', 'decision': 'granted'}}; },
    });
    expect(find.text('Regional meet trip'), findsOneWidget);
    expect(find.text('Track & Field · Ava Lopez · due Fri, Mar 12'), findsOneWidget);
    expect(find.text('The team travels by bus to the regional meet.'), findsOneWidget);
    expect(find.text('Waiting for you'), findsOneWidget);

    await tester.tap(find.text('Give permission'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/permission-slips/sl1/sign'), isEmpty, reason: 'no name or tick yet');
    expect(find.text('Type your full name and tick the box to sign.'), findsOneWidget);

    await tester.enterText(find.byType(TextField), 'Maria Lopez');
    await tester.tap(find.byType(Checkbox));
    ScaffoldMessenger.of(tester.element(find.byType(FamilyFormsScreen))).removeCurrentSnackBar();
    await tester.pumpAndSettle();
    await tester.tap(find.text('Give permission'));
    await tester.pumpAndSettle();
    final body = jsonDecode(fake.sent('POST', '/api/permission-slips/sl1/sign').single.body) as Map;
    expect(body, {'studentId': 'k1', 'decision': 'granted', 'signedName': 'Maria Lopez', 'consent': true, 'bodySha256': sha});
    expect(find.text('Permission given'), findsOneWidget);
    expect(find.text('Answered by Maria Lopez · Mon, Mar 8'), findsOneWidget);
    expect(find.text('Change to decline'), findsOneWidget, reason: 'an open slip can still be changed');
  });

  testWidgets('if the school changed the slip, the parent is told and sees the new text before signing', (tester) async {
    var changed = false;
    await pumpForms(tester, {
      'GET /api/my/permission-slips': (_) => {'data': [changed ? slip(body: 'Updated: the bus leaves at 6:30.', hash: 'b' * 64) : slip()]},
      'POST /api/permission-slips/sl1/sign': (_) { changed = true; return http.Response(jsonEncode({'error': 'permission_slip_text_changed'}), 409); },
    });
    await tester.enterText(find.byType(TextField), 'Maria Lopez');
    await tester.tap(find.byType(Checkbox));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Decline'));
    await tester.pumpAndSettle();
    expect(find.text('The school changed this slip. Read it again before you sign.'), findsOneWidget);
    expect(find.text('Updated: the bus leaves at 6:30.'), findsOneWidget);
    expect(find.byType(Checkbox).evaluate().map((e) => (e.widget as Checkbox).value), [false], reason: 'the new text needs a fresh tick');
  });

  testWidgets('a closed slip shows the answer but no form', (tester) async {
    await pumpForms(tester, {'GET /api/my/permission-slips': (_) => {'data': [slip(decision: 'declined', canSign: false)]}});
    expect(find.text('Declined'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
  });

  testWidgets('a learner sees their slips but can\'t sign', (tester) async {
    await pumpForms(tester, {'GET /api/my/permission-slips': (_) => {'data': [slip()]}}, role: 'pupil');
    expect(find.text('Regional meet trip'), findsOneWidget);
    expect(find.text('Give permission'), findsNothing);
  });

  testWidgets('nothing to sign says so', (tester) async {
    await pumpForms(tester, {'GET /api/my/permission-slips': (_) => {'data': []}});
    expect(find.text('No permission slips right now.'), findsOneWidget);
  });
}
