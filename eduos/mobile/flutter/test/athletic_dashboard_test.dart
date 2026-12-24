// ATH-14 part A: the school's athletic director sees each sport, the
// schedule with officials status and a team's eligibility on request; a
// teacher who isn't the athletic director gets no way in.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/core/auth_service.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/main.dart';
import 'package:eduos_mobile_branding/ui/screens/athletic_dashboard_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch;

void main() {
  final soon = DateTime.now().add(const Duration(days: 1));
  Map<String, Handler> server({bool director = true}) => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': director, 'coachOf': []}},
        'GET /api/activities': (_) => {'data': [
              {'id': 'a1', 'kind': 'sport', 'title': 'Falcons Soccer', 'member_count': 2, 'status': 'published'},
              {'id': 'c1', 'kind': 'club', 'title': 'Chess Club', 'member_count': 5, 'status': 'published'},
            ]},
        'GET /api/events': (_) => {'data': [
              {'id': 'e1', 'activity_id': 'a1', 'title': 'Friday Night Soccer', 'starts_at': soon.toIso8601String(),
                'ends_at': soon.add(const Duration(hours: 2)).toIso8601String(), 'venue': 'Main field', 'status': 'published'},
            ]},
        'GET /api/athletics/official-assignments': (_) => {'data': [
              {'id': 'oa1', 'contestId': 'e1', 'status': 'approved'},
              {'id': 'oa2', 'contestId': 'e1', 'status': 'requested'},
            ]},
        'GET /api/activities/a1/eligibility': (_) => {'data': {'students': [
              {'studentId': 'st1', 'name': 'Alice A', 'status': 'eligible', 'reasons': [], 'warnings': [{'rule': 'physical', 'text': 'Physical expires on 3 Mar 2027'}]},
              {'studentId': 'st2', 'name': 'Ben B', 'status': 'not_eligible', 'reasons': [{'rule': 'attendance', 'text': 'Attendance below the district minimum'}]},
            ]}},
      };

  testWidgets('the athletic director sees sports, officials status and eligibility', (tester) async {
    final fake = FakeServer(server(), role: 'teacher');
    await launch(tester, fake);
    await tester.scrollUntilVisible(find.text('Open the athletics dashboard'), 300, scrollable: find.byType(Scrollable).first);
    // The entry is last in the list; bring it clear of the bottom bar before tapping.
    await tester.ensureVisible(find.text('Open the athletics dashboard'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open the athletics dashboard'));
    await tester.pumpAndSettle();
    expect(find.text('Falcons Soccer'), findsOneWidget);
    expect(find.text('Chess Club'), findsNothing, reason: 'sports only');
    expect(find.text('2 on the roster · 1 upcoming'), findsOneWidget);
    expect(find.text('1 official approved, 1 waiting'), findsOneWidget);
    expect(fake.sent('GET', '/api/activities/a1/eligibility'), isEmpty, reason: 'eligibility loads only when asked for');
    await tester.tap(find.text('Eligibility'));
    await tester.pumpAndSettle();
    expect(find.text('1 eligible · 1 not eligible · 0 not enough records'), findsOneWidget);
    expect(find.text('Attendance below the district minimum'), findsOneWidget);
    expect(find.text('Physical expires on 3 Mar 2027'), findsOneWidget, reason: 'ATH-07: the physical warning shows, in plain words');
    expect(fake.requests.where((r) => r.method == 'POST'), isEmpty);
    expect(find.text('Certify to the association'), findsOneWidget);
  });

  testWidgets('a teacher who isn\'t the athletic director gets no way in', (tester) async {
    final fake = FakeServer(server(director: false), role: 'teacher');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Open the athletics dashboard'), findsNothing);
    expect(find.byType(AthleticDashboardEntry), findsOneWidget);
    expect(fake.sent('GET', '/api/activities/a1/eligibility'), isEmpty);
  });

  testWidgets('the athletic director certifies with a fresh sign-in and withdraws with a reason', (tester) async {
    tester.view.physicalSize = const Size(800, 2600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final fake = FakeServer({
      ...server(),
      'GET /api/activities/a1/attestations': (_) => {'data': {'signingConfigured': true,
            'agreements': [{'id': 'ag1', 'associationName': 'State Association', 'rosterSize': 2, 'consented': 1}],
            'attestations': [{'id': 'at1', 'agreementId': 'ag1', 'asOf': '2026-12-01', 'expiresOn': '2026-12-15', 'athletes': 1, 'withheld': 1}]}},
      'POST /api/signing/verifications': (_) => {'data': {'authorizeUrl': 'https://idp.example.test/authorize'}},
      'POST /api/activities/a1/attestations': (_) => {'attestation_id': 'at2'},
      'POST /api/attestations/at1/withdraw': (_) => {'data': {'withdrawn': true}},
    }, role: 'teacher');
    final kv = MemoryKeyValueStore();
    final sessions = SessionStore(kv);
    final url = Uri.parse('https://school.example.test/');
    await sessions.saveServer(url);
    await sessions.save(Session(serverUrl: url, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
    final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null,
        auth: AuthService(authenticate: ({required url, required callbackUrlScheme}) async => 'org.eduos.app:/oauth2redirect?verification=proof1'));
    addTearDown(app.dispose);
    await app.start();
    await tester.pumpWidget(EduOsApp(controller: app));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Open the athletics dashboard'), 300, scrollable: find.byType(Scrollable).first);
    await tester.ensureVisible(find.text('Open the athletics dashboard'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open the athletics dashboard'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Certify to the association'));
    await tester.pumpAndSettle();
    expect(find.text('1 of 2 on the roster agreed'), findsOneWidget);
    await tester.tap(find.text('Certify eligibility'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/activities/a1/attestations').single.body), {'agreementId': 'ag1', 'validDays': 14, 'verificationId': 'proof1'});
    await tester.tap(find.text('Withdraw'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Roster changed');
    await tester.tap(find.widgetWithText(FilledButton, 'Withdraw'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/attestations/at1/withdraw').single.body), {'reason': 'Roster changed'});
  });
}
