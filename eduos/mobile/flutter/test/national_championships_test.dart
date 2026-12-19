// ATH-12: national championship entries, shown on the ATH-11 screen in its
// national mode. The superintendent confirms an entry (never one they
// entered) and records a placing; entries name the team through its state
// entry; nobody gets a Withdraw, because national entries can't be withdrawn.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/championships_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const path = '/api/athletics/national-championships';
  const entries = '/api/athletics/national-championship-entries';
  Map<String, Object?> champ() => {'id': 'nc1', 'associationRef': 'us-nfhs', 'activityTitle': 'Soccer', 'level': 'varsity', 'name': 'National Soccer Finals', 'format': 'single_elimination',
      'startsOn': '2026-05-01', 'endsOn': '2026-05-05', 'entryLimit': 8, 'sourceEvidence': 'Governing body notice', 'status': 'published', 'recordedBy': 'u8', 'recordedAt': now};
  Map<String, Object?> entered({String by = 'u9', String status = 'entered'}) => {'id': 'ne1', 'championshipId': 'nc1', 'schoolId': 's1', 'stateEntryId': 'ce1',
      'qualificationBasis': 'state_finish', 'status': status, 'enteredBy': by, 'enteredAt': now};
  Map<String, Handler> server({required bool director, List<Map<String, Object?>>? list}) => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': director, 'coachOf': []}},
        'GET /api/activities': (_) => {'data': [{'id': 'a1', 'schoolId': 's1', 'kind': 'sport', 'title': 'Falcons Soccer', 'status': 'published'}]},
        'GET /api/athletics/team-registrations': (_) => {'data': [{'id': 'tr1', 'activityId': 'a1', 'associationRef': 'us-tx-uil', 'level': 'varsity', 'status': 'approved'}]},
        'GET /api/athletics/championships': (_) => {'data': [{'id': 'ch1', 'name': 'UIL State Soccer', 'level': 'varsity', 'status': 'published'}]},
        'GET /api/athletics/championships/ch1/entries': (_) => {'data': [{'id': 'ce1', 'registrationId': 'tr1', 'status': 'confirmed', 'finalPlacement': 1}]},
        'GET $path': (_) => {'data': [champ()]},
        'GET $path/nc1/entries': (_) => {'data': list ?? [entered()]},
      };

  Future<void> openScreen(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('National championship entries'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('National championship entries'));
    await tester.pumpAndSettle();
  }

  testWidgets('superintendent confirms a national entry named through its state entry', (tester) async {
    final fake = FakeServer({...server(director: false), 'POST $entries/ne1/confirm': (_) => {'data': entered(status: 'confirmed')}}, role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('National Soccer Finals'), findsWidgets);
    expect(find.text('Falcons Soccer'), findsOneWidget);
    expect(find.text('State championship finish'), findsOneWidget);
    expect(find.text('Withdraw'), findsNothing);
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Confirmation evidence'), 'Governing body list');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm').last);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$entries/ne1/confirm').single.body), {'confirmationEvidence': 'Governing body list'});
  });

  testWidgets('superintendent records a placing once the national championship has ended', (tester) async {
    final fake = FakeServer({...server(director: false, list: [entered(status: 'confirmed')]), 'POST $entries/ne1/placement': (_) => {'data': entered(status: 'confirmed')}},
        role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    await tester.tap(find.text('Record placing'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Final placing'), '3');
    await tester.tap(find.widgetWithText(FilledButton, 'Record'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$entries/ne1/placement').single.body), {'finalPlacement': 3});
  });

  testWidgets('superintendent sees no Confirm on an entry they made', (tester) async {
    final fake = FakeServer(server(director: false, list: [entered(by: 'u1')]), role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Confirm'), findsNothing);
  });

  testWidgets('the athletic director reads entries with no change buttons', (tester) async {
    final fake = FakeServer(server(director: true), role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Falcons Soccer'), findsOneWidget);
    expect(find.text('Confirm'), findsNothing);
    expect(find.text('Withdraw'), findsNothing);
    expect(find.text('Record placing'), findsNothing);
  });
}
