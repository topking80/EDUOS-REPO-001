// ATH-11: state championship entries. The superintendent confirms an entry
// with evidence (never one they entered) and records a final placing once the
// championship has ended; the athletic director withdraws an entry; a
// teacher who isn't the athletic director gets no way in.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/championships_screen.dart';
import 'package:eduos_mobile_branding/ui/widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const path = '/api/athletics/championships';
  const entries = '/api/athletics/championship-entries';
  Map<String, Object?> champ() => {'id': 'ch1', 'associationRef': 'us-tx-uil', 'activityTitle': 'Soccer', 'level': 'varsity', 'name': 'UIL State Soccer', 'format': 'single_elimination',
      'startsOn': '2026-04-01', 'endsOn': '2026-04-10', 'entryLimit': 16, 'sourceEvidence': 'UIL bracket notice', 'status': 'published', 'recordedBy': 'u8', 'recordedAt': now};
  Map<String, Object?> entered({String by = 'u9'}) => {'id': 'ce1', 'championshipId': 'ch1', 'schoolId': 's1', 'registrationId': 'tr1', 'qualificationBasis': 'automatic_bid',
      'status': 'entered', 'enteredBy': by, 'enteredAt': now, 'seed': 2};
  Map<String, Object?> confirmed() => {...entered(), 'id': 'ce2', 'registrationId': 'tr2', 'status': 'confirmed', 'confirmedBy': 'u8', 'confirmedAt': now, 'confirmationEvidence': 'UIL list', 'seed': 1};
  Map<String, Handler> server({required bool director, List<Map<String, Object?>>? list}) => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': director, 'coachOf': []}},
        'GET /api/activities': (_) => {'data': [
              {'id': 'a1', 'schoolId': 's1', 'kind': 'sport', 'title': 'Falcons Soccer', 'status': 'published'},
              {'id': 'a2', 'schoolId': 's1', 'kind': 'sport', 'title': 'Falcons JV Soccer', 'status': 'published'},
            ]},
        'GET /api/athletics/team-registrations': (_) => {'data': [
              {'id': 'tr1', 'activityId': 'a1', 'associationRef': 'us-tx-uil', 'level': 'varsity', 'status': 'approved'},
              {'id': 'tr2', 'activityId': 'a2', 'associationRef': 'us-tx-uil', 'level': 'varsity', 'status': 'approved'},
            ]},
        'GET $path': (_) => {'data': [champ()]},
        'GET $path/ch1/entries': (_) => {'data': list ?? [confirmed(), entered()]},
      };

  Future<void> openScreen(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Championship entries'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Championship entries'));
    await tester.pumpAndSettle();
  }

  testWidgets('superintendent confirms an entry and records a final placing', (tester) async {
    final fake = FakeServer({
      ...server(director: false),
      'POST $entries/ce1/confirm': (_) => {'data': {...entered(), 'status': 'confirmed'}},
      'POST $entries/ce2/placement': (_) => {'data': {...confirmed(), 'finalPlacement': 1}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('#1 Falcons JV Soccer'), findsOneWidget);
    expect(find.text('#2 Falcons Soccer'), findsOneWidget);
    expect(find.text('Automatic bid'), findsNWidgets(2));

    await tester.ensureVisible(find.text('Confirm'));
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Confirmation evidence'), 'UIL entry list');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm').last);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$entries/ce1/confirm').single.body), {'confirmationEvidence': 'UIL entry list'});

    await tester.ensureVisible(find.text('Record placing'));
    await tester.tap(find.text('Record placing'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Final placing'), '1');
    await tester.tap(find.widgetWithText(FilledButton, 'Record'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$entries/ce2/placement').single.body), {'finalPlacement': 1});
  });

  testWidgets('superintendent sees no Confirm on an entry they made', (tester) async {
    final fake = FakeServer(server(director: false, list: [entered(by: 'u1')]), role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('#2 Falcons Soccer'), findsOneWidget);
    expect(find.text('Confirm'), findsNothing);
  });

  testWidgets('the athletic director withdraws an entry and cannot confirm or place', (tester) async {
    final fake = FakeServer({...server(director: true), 'POST $entries/ce1/withdraw': (_) => {'data': {...entered(), 'status': 'withdrawn'}}}, role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Confirm'), findsNothing);
    expect(find.text('Record placing'), findsNothing);
    expect(find.text('Cancel championship'), findsNothing);
    final withdraw = find.descendant(of: find.widgetWithText(SectionCard, '#2 Falcons Soccer'), matching: find.text('Withdraw'));
    await tester.ensureVisible(withdraw);
    await tester.tap(withdraw);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'Team injured');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$entries/ce1/withdraw').single.body), {'reason': 'Team injured'});
  });

  testWidgets('a teacher who is not the athletic director gets no way in', (tester) async {
    final fake = FakeServer(server(director: false), role: 'teacher');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Championship entries'), findsNothing);
    expect(find.byType(ChampionshipsEntry), findsOneWidget);
    expect(fake.sent('GET', path), isEmpty);
  });
}
