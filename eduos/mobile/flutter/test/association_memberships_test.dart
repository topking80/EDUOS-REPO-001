// ATH-03: a school's athletic-association memberships. The athletic director
// asks for one and withdraws one; the superintendent picks a school and
// approves with evidence; the principal only reads; a teacher or vice
// principal who isn't the athletic director gets no way in.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/association_memberships_screen.dart';
import 'package:eduos_mobile_branding/ui/widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const path = '/api/athletics/association-memberships';
  Map<String, Object?> uil() => {'id': 'am1', 'schoolId': 's1', 'associationRef': 'us-tx-uil', 'associationName': 'University Interscholastic League',
      'activityScope': ['a1'], 'effectiveFrom': '2026-08-01', 'effectiveTo': '2027-06-30', 'status': 'requested', 'requestedBy': 'u9', 'requestedAt': now, 'membershipClass': '4A'};
  Map<String, Object?> tapps() => {'id': 'am2', 'schoolId': 's1', 'associationRef': 'us-tx-tapps', 'associationName': 'Texas Private Schools Association',
      'activityScope': ['a1', 'a2'], 'effectiveFrom': '2025-08-01', 'effectiveTo': '2026-06-30', 'status': 'active', 'requestedBy': 'u9', 'requestedAt': now,
      'approvedBy': 'u8', 'approvedAt': now, 'approvalEvidence': 'Board minutes 42'};
  Map<String, Handler> server({required bool director, List<Map<String, Object?>>? memberships}) => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': director, 'coachOf': []}},
        'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple Elementary'}, {'id': 's2', 'name': 'Oak Middle'}]},
        'GET /api/activities': (_) => {'data': [
              {'id': 'a1', 'schoolId': 's1', 'kind': 'sport', 'title': 'Falcons Soccer', 'status': 'published'},
              {'id': 'a2', 'schoolId': 's1', 'kind': 'sport', 'title': 'Falcons Track', 'status': 'published'},
              {'id': 'c1', 'schoolId': 's1', 'kind': 'club', 'title': 'Chess Club', 'status': 'published'},
              {'id': 'a9', 'schoolId': 's2', 'kind': 'sport', 'title': 'Oak Volleyball', 'status': 'published'},
            ]},
        'GET $path': (r) => {'data': r.url.queryParameters['schoolId'] == 's1' ? (memberships ?? [uil(), tapps()]) : []},
      };

  Future<void> openMemberships(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Association memberships'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Association memberships'));
    await tester.pumpAndSettle();
  }

  testWidgets('superintendent picks a school and approves a request with evidence; no request form', (tester) async {
    final fake = FakeServer({
      ...server(director: false),
      'POST $path/am1/approve': (_) => {'data': {...uil(), 'status': 'active'}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openMemberships(tester);

    expect(fake.sent('GET', path).single.url.queryParameters, {'schoolId': 's1'});
    expect(find.text('University Interscholastic League'), findsOneWidget);
    expect(find.text('Waiting for approval'), findsOneWidget);
    expect(find.textContaining('4A · '), findsOneWidget);
    expect(find.textContaining('Falcons Soccer'), findsWidgets);
    expect(find.textContaining('Falcons Soccer, Falcons Track'), findsOneWidget);
    expect(find.textContaining('Board minutes 42'), findsOneWidget);
    // Approve only on the waiting request; never the request form.
    expect(find.text('Approve'), findsOneWidget);
    expect(find.text('Withdraw'), findsNWidgets(2));
    expect(find.text('Ask for a membership'), findsNothing);
    expect(fake.sent('GET', '/api/sports/my-roles'), isEmpty);

    await tester.tap(find.text('Approve'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Approval evidence'), 'Board minutes 43');
    await tester.tap(find.widgetWithText(FilledButton, 'Approve').last);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$path/am1/approve').single.body), {'approvalEvidence': 'Board minutes 43'});
    expect(find.text('Approved. The membership is active.'), findsOneWidget);

    // Another school: its own list.
    await tester.tap(find.text('Maple Elementary').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Oak Middle').last);
    await tester.pumpAndSettle();
    expect(fake.sent('GET', path).last.url.queryParameters, {'schoolId': 's2'});
    expect(find.text('No association memberships yet.'), findsOneWidget);
  });

  testWidgets('superintendent sees no Approve on a request they made themselves', (tester) async {
    final fake = FakeServer(server(director: false, memberships: [{...uil(), 'requestedBy': 'u1'}]), role: 'superintendent');
    await launch(tester, fake);
    await openMemberships(tester);
    expect(find.text('University Interscholastic League'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsOneWidget);
  });

  testWidgets('a principal who is the athletic director asks for a membership and withdraws one', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'POST $path': (_) => {'data': {...uil(), 'id': 'am3'}},
      'POST $path/am2/withdraw': (_) => {'data': {...tapps(), 'status': 'withdrawn'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openMemberships(tester);

    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsNWidgets(2));
    expect(find.text('Chess Club'), findsNothing);
    expect(find.text('Oak Volleyball'), findsNothing);

    await tester.scrollUntilVisible(find.text('Ask for approval'), 300, scrollable: find.byType(Scrollable).last);
    await tester.enterText(find.widgetWithText(TextField, 'Association id'), 'us-tx-uil');
    await tester.enterText(find.widgetWithText(TextField, 'Association name'), 'University Interscholastic League');
    await tester.enterText(find.widgetWithText(TextField, 'Starts on'), '2027-08-01');
    await tester.enterText(find.widgetWithText(TextField, 'Ends on'), '2028-06-30');
    // No sport picked: nothing is sent.
    await tester.tap(find.text('Ask for approval'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', path), isEmpty);
    expect(find.text('Pick at least one sport.'), findsOneWidget);
    await tester.tap(find.widgetWithText(CheckboxListTile, 'Falcons Track'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Ask for approval'));
    await tester.tap(find.text('Ask for approval'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', path).single.body), {
      'schoolId': 's1', 'associationRef': 'us-tx-uil', 'associationName': 'University Interscholastic League',
      'activityScope': ['a2'], 'effectiveFrom': '2027-08-01', 'effectiveTo': '2028-06-30',
    });
    expect(find.text('Sent to the superintendent for approval.'), findsOneWidget);

    final withdrawTapps = find.descendant(of: find.widgetWithText(SectionCard, 'Texas Private Schools Association'), matching: find.text('Withdraw'));
    await tester.ensureVisible(withdrawTapps);
    await tester.pumpAndSettle();
    await tester.tap(withdrawTapps);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'School left the association');
    await tester.tap(find.widgetWithText(FilledButton, 'Withdraw'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$path/am2/withdraw').single.body), {'reason': 'School left the association'});
  });

  testWidgets('a principal who is not the athletic director only reads', (tester) async {
    final fake = FakeServer(server(director: false), role: 'principal');
    await launch(tester, fake);
    await openMemberships(tester);
    expect(find.text('University Interscholastic League'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsNothing);
    expect(find.text('Ask for a membership'), findsNothing);
    expect(find.byType(TextField), findsNothing);
  });

  testWidgets('a vice principal who is the athletic director gets the way in from Operations', (tester) async {
    final fake = FakeServer(server(director: true), role: 'vice_principal');
    await launch(tester, fake);
    await openMemberships(tester);
    expect(find.byType(AssociationMembershipsScreen), findsOneWidget);
    expect(find.text('Withdraw'), findsNWidgets(2));
    expect(find.text('Approve'), findsNothing);
  });

  testWidgets('a vice principal who is not the athletic director reads, as a principal does', (tester) async {
    final fake = FakeServer(server(director: false), role: 'vice_principal');
    await launch(tester, fake);
    await openMemberships(tester);
    expect(find.text('University Interscholastic League'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsNothing);
    expect(find.text('Ask for a membership'), findsNothing);
  });

  testWidgets('a teacher who is not the athletic director gets no way in', (tester) async {
    final fake = FakeServer(server(director: false), role: 'teacher');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/sports/my-roles'), isNotEmpty);
    expect(find.text('Association memberships'), findsNothing);
    expect(find.byType(AssociationMembershipsEntry), findsOneWidget);
    expect(fake.sent('GET', path), isEmpty);
  });
}
