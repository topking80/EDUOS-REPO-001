// ATH-09: team season registrations. A principal registers a team and
// withdraws one; the superintendent approves with evidence (never their own
// request); a teacher who isn't the athletic director gets no way in.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/team_registrations_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const path = '/api/athletics/team-registrations';
  Map<String, Object?> asked() => {'id': 'tr1', 'schoolId': 's1', 'activityId': 'a1', 'associationRef': 'us-tx-uil', 'membershipId': 'am1', 'level': 'varsity',
      'effectiveFrom': '2026-08-01', 'effectiveTo': '2027-06-30', 'status': 'requested', 'requestedBy': 'u9', 'requestedAt': now};
  Map<String, Handler> server({required bool director, List<Map<String, Object?>>? list}) => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': director, 'coachOf': []}},
        'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple Elementary'}]},
        'GET /api/activities': (_) => {'data': [{'id': 'a1', 'schoolId': 's1', 'kind': 'sport', 'title': 'Falcons Soccer', 'status': 'published'}]},
        'GET /api/athletics/association-memberships': (_) => {'data': [{'id': 'am1', 'schoolId': 's1', 'associationRef': 'us-tx-uil', 'associationName': 'University Interscholastic League',
              'activityScope': ['a1'], 'effectiveFrom': '2026-08-01', 'effectiveTo': '2099-06-30', 'status': 'active', 'requestedBy': 'u9', 'requestedAt': now}]},
        'GET /api/athletics/competition-placements': (_) => {'data': []},
        'GET $path': (_) => {'data': list ?? [asked()]},
      };

  Finder screenList() => find.descendant(of: find.byType(TeamRegistrationsScreen), matching: find.byType(Scrollable)).first;

  Future<void> openScreen(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Register teams'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Register teams'));
    await tester.pumpAndSettle();
  }

  testWidgets('superintendent approves a registration with evidence; no request form', (tester) async {
    final fake = FakeServer({...server(director: false), 'POST $path/tr1/approve': (_) => {'data': {...asked(), 'status': 'approved'}}}, role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Falcons Soccer (Maple Elementary), Varsity'), findsOneWidget);
    expect(find.text('Waiting for approval'), findsOneWidget);
    expect(find.text('Register a team'), findsNothing);
    await tester.tap(find.text('Approve'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Approval evidence'), 'UIL confirmation 55');
    await tester.tap(find.widgetWithText(FilledButton, 'Approve').last);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$path/tr1/approve').single.body), {'approvalEvidence': 'UIL confirmation 55'});
    expect(find.text('Approved. The team is registered.'), findsOneWidget);
  });

  testWidgets('superintendent sees no Approve on a request they made themselves', (tester) async {
    final fake = FakeServer(server(director: false, list: [{...asked(), 'requestedBy': 'u1'}]), role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsOneWidget);
  });

  testWidgets('a principal registers a team and withdraws one', (tester) async {
    final fake = FakeServer({
      ...server(director: false),
      'POST $path': (_) => {'data': {...asked(), 'id': 'tr2'}},
      'POST $path/tr1/withdraw': (_) => {'data': {...asked(), 'status': 'withdrawn'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Approve'), findsNothing);
    await tester.scrollUntilVisible(find.text('Ask for approval'), 300, scrollable: screenList());
    await tester.enterText(find.widgetWithText(TextField, 'Season starts on'), '2027-08-01');
    await tester.enterText(find.widgetWithText(TextField, 'Season ends on'), '2028-06-30');
    await tester.ensureVisible(find.text('Ask for approval'));
    await tester.tap(find.text('Ask for approval'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', path).single.body), {
      'activityId': 'a1', 'associationRef': 'us-tx-uil', 'membershipId': 'am1', 'level': 'varsity', 'effectiveFrom': '2027-08-01', 'effectiveTo': '2028-06-30',
    });
    expect(find.text('Sent to the superintendent for approval.'), findsOneWidget);

    await tester.ensureVisible(find.text('Withdraw'));
    await tester.tap(find.text('Withdraw'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'Team folded');
    await tester.tap(find.widgetWithText(FilledButton, 'Withdraw').last);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$path/tr1/withdraw').single.body), {'reason': 'Team folded'});
  });

  testWidgets('a teacher who is not the athletic director gets no way in', (tester) async {
    final fake = FakeServer(server(director: false), role: 'teacher');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Register teams'), findsNothing);
    expect(find.byType(TeamRegistrationsEntry), findsOneWidget);
    expect(fake.sent('GET', path), isEmpty);
  });
}
