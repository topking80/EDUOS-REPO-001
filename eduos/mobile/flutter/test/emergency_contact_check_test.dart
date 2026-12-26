// SAFE-08 (4.9): emergency contact checks. A school leader sees that a change
// lapsed a learner's last verification and records one; a family confirms a
// child's contacts; a teacher and a pupil, whom the API refuses, never see
// either screen or ask for a check.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/ui/screens/emergency_contact_check.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, openTab, now;

void main() {
  Map<String, Object?> status({bool verified = false, bool confirmed = false, bool lapsed = false}) => {'data': {
        'staffVerified': verified ? now : lapsed ? '2026-11-02T15:00:00Z' : null,
        'familyConfirmed': confirmed ? now : null,
        'contactsChangedAt': lapsed ? '2026-11-10T15:00:00Z' : null,
        'staffVerifiedCurrent': verified,
        'familyConfirmedCurrent': confirmed,
        'staffVerifiedLapsed': lapsed && !verified,
        'familyConfirmedLapsed': false,
      }};
  List<Object> asked(FakeServer f) => f.requests.where((r) => r.url.path.contains('emergency-contact-checks')).toList();

  testWidgets('a principal sees a lapsed verification and records one after a question', (tester) async {
    var verified = false;
    final fake = FakeServer({
      'GET /api/pickup/admin': (_) => {'data': {'pendingAdults': [], 'earlyDismissals': [], 'restrictions': []}},
      'GET /api/students': (_) => {'data': [{'id': 'st1', 'display_name': 'Ada Lovelace', 'grade_level': '4'}]},
      'GET /api/students/st1/emergency-contact-checks': (_) => status(verified: verified, lapsed: true),
      'POST /api/students/st1/emergency-contact-checks/verify': (_) {
        verified = true;
        return {'data': {'id': 'c1', 'kind': 'staff_verified', 'checkedAt': now}};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Pick-up');
    await tester.tap(find.text('Approvals'));
    await tester.pumpAndSettle();
    final picker = find.widgetWithText(DropdownButtonFormField<String>, 'Learner for emergency contact checks');
    await tester.ensureVisible(picker);
    expect(asked(fake), isEmpty, reason: 'nothing is asked until a learner is chosen');
    await tester.tap(picker);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Ada Lovelace (4)').last);
    await tester.pumpAndSettle();

    expect(find.text('Verified by the school'), findsOneWidget);
    expect(find.text('Contacts changed since'), findsOneWidget);
    expect(find.text('Confirmed by the family'), findsOneWidget);
    expect(find.text('Not yet'), findsOneWidget);
    expect(find.textContaining('Contacts last changed'), findsOneWidget);
    expect(find.text('Confirm emergency contacts'), findsNothing, reason: 'confirming is the family\'s');

    await tester.ensureVisible(find.text('Record that I verified them'));
    await tester.tap(find.text('Record that I verified them'));
    await tester.pumpAndSettle();
    expect(find.text('Record that you verified Ada Lovelace\'s emergency contacts?'), findsOneWidget);
    expect(fake.sent('POST', '/api/students/st1/emergency-contact-checks/verify'), isEmpty, reason: 'nothing is sent before the answer');
    await tester.tap(find.widgetWithText(FilledButton, 'Record'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/students/st1/emergency-contact-checks/verify').single.body), <String, Object?>{});
    expect(find.text('Verification recorded.'), findsOneWidget);
    expect(find.text('Contacts changed since'), findsNothing);
    expect(find.text('Up to date'), findsOneWidget);
  });

  testWidgets('a family confirms a child\'s emergency contacts after a question', (tester) async {
    var confirmed = false;
    final fake = FakeServer({
      'GET /api/home': (_) => {'data': {'children': [{'id': 'k1', 'display_name': 'Ava Lopez', 'grade_level': '7', 'school_name': 'Maple'}]}},
      'GET /api/family/children/k1/summary': (_) => {'attendance': []},
      'GET /api/students/k1/emergency-contact-checks': (_) => status(confirmed: confirmed),
      'POST /api/students/k1/emergency-contact-checks/confirm': (_) {
        confirmed = true;
        return {'data': {'id': 'c2', 'kind': 'family_confirmed', 'checkedAt': now}};
      },
    }, role: 'parent');
    await launch(tester, fake);
    expect(find.text('Emergency contacts'), findsOneWidget);
    expect(find.text('Let the school know the emergency contacts they have for Ava are still right.'), findsOneWidget);
    expect(find.text('Not yet'), findsNWidgets(2));
    expect(find.text('Record that I verified them'), findsNothing, reason: 'verifying is the school\'s');

    await tester.ensureVisible(find.text('Confirm emergency contacts'));
    await tester.tap(find.text('Confirm emergency contacts'));
    await tester.pumpAndSettle();
    expect(find.text('Confirm Ava Lopez\'s emergency contacts are current?'), findsOneWidget);
    expect(fake.sent('POST', '/api/students/k1/emergency-contact-checks/confirm'), isEmpty);
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/students/k1/emergency-contact-checks/confirm').single.body), <String, Object?>{});
    expect(find.text('Confirmed. Thank you.'), findsOneWidget);
    expect(find.text('Up to date'), findsOneWidget);
  });

  testWidgets('a refused confirmation says so and records nothing new', (tester) async {
    final fake = FakeServer({
      'GET /api/home': (_) => {'data': {'children': [{'id': 'k1', 'display_name': 'Ava Lopez', 'grade_level': '7', 'school_name': 'Maple'}]}},
      'GET /api/students/k1/emergency-contact-checks': (_) => status(),
      'POST /api/students/k1/emergency-contact-checks/confirm': (_) => http.Response('{"error":"check_refused"}', 403),
    }, role: 'parent');
    await launch(tester, fake);
    await tester.ensureVisible(find.text('Confirm emergency contacts'));
    await tester.tap(find.text('Confirm emergency contacts'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pumpAndSettle();
    expect(find.text('You can\'t record this check.'), findsOneWidget);
    expect(find.text('Up to date'), findsNothing);
  });

  testWidgets('a family member the API refuses sees no emergency contacts section', (tester) async {
    final fake = FakeServer({
      'GET /api/home': (_) => {'data': {'children': [{'id': 'k1', 'display_name': 'Ava Lopez', 'grade_level': '7', 'school_name': 'Maple'}]}},
    }, role: 'parent');
    await launch(tester, fake);
    expect(asked(fake), isNotEmpty);
    expect(find.text('Emergency contacts'), findsNothing);
    expect(find.text('Confirm emergency contacts'), findsNothing);
  });

  for (final role in ['teacher', 'pupil']) {
    testWidgets('$role: no tab shows emergency contact checks or asks for them', (tester) async {
      final fake = FakeServer(<String, Handler>{'GET /api/students/st1/emergency-contact-checks': (_) => status(lapsed: true)}, role: role);
      await launch(tester, fake);
      for (final tab in roleTabs[role]!) {
        await openTab(tester, tab.label);
        expect(find.byType(EmergencyContactCheck), findsNothing, reason: '$role/${tab.id}');
        expect(find.text('Emergency contact checks'), findsNothing, reason: '$role/${tab.id}');
        expect(find.text('Record that I verified them'), findsNothing, reason: '$role/${tab.id}');
        expect(find.text('Confirm emergency contacts'), findsNothing, reason: '$role/${tab.id}');
      }
      expect(asked(fake), isEmpty);
    });
  }
}
