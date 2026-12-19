// ATH-04: a school's team placements in its associations' conferences and
// leagues. The athletic director asks to place a team and withdraws one; the
// superintendent picks a school, approves (never their own request) and
// retires a grouping; the principal only reads; a teacher who isn't the
// athletic director gets no way in.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/competition_placements_screen.dart';
import 'package:eduos_mobile_branding/ui/widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const path = '/api/athletics/competition-placements';
  const groupingsPath = '/api/athletics/competition-groupings';
  Map<String, Object?> district() => {'id': 'g1', 'associationRef': 'us-tx-uil', 'groupingType': 'district', 'name': 'District 12-4A',
      'activityScope': ['a1', 'a2'], 'exclusive': true, 'effectiveFrom': '2026-08-01', 'effectiveTo': '2099-06-30', 'recognitionEvidence': 'UIL alignment 2026',
      'status': 'active', 'recordedBy': 'u8', 'recordedAt': now};
  Map<String, Object?> waiting() => {'id': 'p1', 'schoolId': 's1', 'groupingId': 'g1', 'activityId': 'a1', 'effectiveFrom': '2026-08-01', 'effectiveTo': '2027-06-30',
      'basis': 'alignment', 'basisEvidence': 'UIL letter 7', 'status': 'requested', 'requestedBy': 'u9', 'requestedAt': now};
  Map<String, Object?> placed() => {'id': 'p2', 'schoolId': 's1', 'groupingId': 'g1', 'activityId': 'a2', 'effectiveFrom': '2026-08-01', 'effectiveTo': '2027-06-30',
      'basis': 'conference_vote', 'basisEvidence': 'Vote of 3 May', 'status': 'active', 'requestedBy': 'u9', 'requestedAt': now, 'approvedBy': 'u8', 'approvedAt': now};
  Map<String, Handler> server({required bool director, List<Map<String, Object?>>? placements}) => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': director, 'coachOf': []}},
        'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple Elementary'}, {'id': 's2', 'name': 'Oak Middle'}]},
        'GET /api/activities': (_) => {'data': [
              {'id': 'a1', 'schoolId': 's1', 'kind': 'sport', 'title': 'Falcons Soccer', 'status': 'published'},
              {'id': 'a2', 'schoolId': 's1', 'kind': 'sport', 'title': 'Falcons Track', 'status': 'published'},
              {'id': 'a9', 'schoolId': 's2', 'kind': 'sport', 'title': 'Oak Volleyball', 'status': 'published'},
            ]},
        'GET /api/athletics/association-memberships': (r) => {'data': r.url.queryParameters['schoolId'] == 's1'
            ? [{'id': 'am1', 'schoolId': 's1', 'associationRef': 'us-tx-uil', 'associationName': 'University Interscholastic League', 'activityScope': ['a1', 'a2'],
                'effectiveFrom': '2026-08-01', 'effectiveTo': '2099-06-30', 'status': 'active', 'requestedBy': 'u9', 'requestedAt': now}]
            : []},
        'GET $groupingsPath': (r) => {'data': r.url.queryParameters['associationRef'] == 'us-tx-uil' ? [district()] : []},
        'GET $path': (r) => {'data': r.url.queryParameters['schoolId'] == 's1' ? (placements ?? [waiting(), placed()]) : []},
      };

  // The screen's own list, not a text field's scrollable inside it.
  Finder screenList() => find.descendant(of: find.byType(CompetitionPlacementsScreen), matching: find.byType(Scrollable)).first;

  Future<void> openPlacements(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Team placements'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Team placements'));
    await tester.pumpAndSettle();
  }

  testWidgets('superintendent approves a waiting placement and retires a grouping; no request form', (tester) async {
    final fake = FakeServer({
      ...server(director: false),
      'POST $path/p1/approve': (_) => {'data': {...waiting(), 'status': 'active'}},
      'POST $groupingsPath/g1/retire': (_) => {'data': {...district(), 'status': 'retired'}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openPlacements(tester);

    expect(fake.sent('GET', path).single.url.queryParameters, {'schoolId': 's1'});
    expect(fake.sent('GET', groupingsPath).single.url.queryParameters, {'associationRef': 'us-tx-uil'});
    expect(find.text('Falcons Soccer · District 12-4A (District)'), findsOneWidget);
    expect(find.text('Waiting for approval'), findsOneWidget);
    expect(find.textContaining('Association alignment: UIL letter 7'), findsOneWidget);
    expect(find.textContaining('Conference vote: Vote of 3 May'), findsOneWidget);
    expect(find.text('Approve'), findsOneWidget);
    expect(find.text('Withdraw'), findsNWidgets(2));
    expect(find.text('Place a team'), findsNothing);

    await tester.tap(find.text('Approve'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$path/p1/approve').single.body), <String, Object?>{});
    expect(find.text('Approved. The placement is active.'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Retire'), 300, scrollable: screenList());
    await tester.tap(find.text('Retire'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'Realigned for 2027');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$groupingsPath/g1/retire').single.body), {'reason': 'Realigned for 2027'});
  });

  testWidgets('superintendent sees no Approve on a request they made themselves', (tester) async {
    final fake = FakeServer(server(director: false, placements: [{...waiting(), 'requestedBy': 'u1'}]), role: 'superintendent');
    await launch(tester, fake);
    await openPlacements(tester);
    expect(find.text('Waiting for approval'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsOneWidget);
  });

  testWidgets('a principal who is the athletic director places a team and withdraws one', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'POST $path': (_) => {'data': {...waiting(), 'id': 'p3'}},
      'POST $path/p2/withdraw': (_) => {'data': {...placed(), 'status': 'withdrawn'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openPlacements(tester);

    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsNWidgets(2));
    expect(find.text('Retire'), findsNothing);

    await tester.scrollUntilVisible(find.text('Ask for approval'), 300, scrollable: screenList());
    await tester.enterText(find.widgetWithText(TextField, 'Starts on'), '2027-08-01');
    await tester.enterText(find.widgetWithText(TextField, 'Ends on'), '2028-06-30');
    // No evidence: nothing is sent.
    await tester.tap(find.text('Ask for approval'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', path), isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'Evidence (association letter, alignment list or vote)'), 'UIL alignment 2027');
    await tester.ensureVisible(find.text('Ask for approval'));
    await tester.tap(find.text('Ask for approval'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', path).single.body), {
      'schoolId': 's1', 'groupingId': 'g1', 'activityId': 'a1', 'effectiveFrom': '2027-08-01', 'effectiveTo': '2028-06-30',
      'basis': 'alignment', 'basisEvidence': 'UIL alignment 2027',
    });
    expect(find.text('Sent to the superintendent for approval.'), findsOneWidget);

    final withdrawTrack = find.descendant(of: find.widgetWithText(SectionCard, 'Falcons Track · District 12-4A (District)'), matching: find.text('Withdraw'));
    await tester.ensureVisible(withdrawTrack);
    await tester.pumpAndSettle();
    await tester.tap(withdrawTrack);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'Moved up a division');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$path/p2/withdraw').single.body), {'reason': 'Moved up a division'});
  });

  testWidgets('a principal who is not the athletic director only reads', (tester) async {
    final fake = FakeServer(server(director: false), role: 'principal');
    await launch(tester, fake);
    await openPlacements(tester);
    expect(find.text('Falcons Soccer · District 12-4A (District)'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsNothing);
    expect(find.text('Retire'), findsNothing);
    expect(find.text('Place a team'), findsNothing);
    expect(find.byType(TextField), findsNothing);
  });

  testWidgets('a teacher who is not the athletic director gets no way in', (tester) async {
    final fake = FakeServer(server(director: false), role: 'teacher');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/sports/my-roles'), isNotEmpty);
    expect(find.text('Team placements'), findsNothing);
    expect(find.byType(CompetitionPlacementsEntry), findsOneWidget);
    expect(fake.sent('GET', path), isEmpty);
  });
}
