// TRN-08 / SAFE-07 (0.9): the dismissal and transport crew screens. A
// principal names and removes crew members; the superintendent only looks; a
// named crew member gets a student lookup and the crew's screens.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/dismissal_crew_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, openTab, now;

void main() {
  final today = <String, Handler>{'GET /api/transport/today': (_) => {'data': {'routes': []}}};
  Map<String, Object?> sam() => {'id': 'dc1', 'schoolId': 's1', 'userId': 'u-sro', 'role': 'sro', 'addedBy': 'u1', 'addedAt': now, 'displayName': 'Sam Officer'};

  testWidgets('principal adds a counselor to the crew and removes the SRO with a reason', (tester) async {
    final crew = [sam()];
    final fake = FakeServer({
      ...today,
      'GET /api/dismissal-crew': (r) {
        expect(r.url.queryParameters, isEmpty);
        return {'data': {'crew': crew, 'eligible': [
          {'userId': 'u-sro', 'role': 'sro', 'displayName': 'Sam Officer'},
          {'userId': 'u-couns', 'role': 'counselor', 'displayName': 'Casey Counselor'},
        ]}};
      },
      'POST /api/dismissal-crew': (r) {
        crew.add({'id': 'dc2', 'schoolId': 's1', 'userId': 'u-couns', 'role': 'counselor', 'addedBy': 'u1', 'addedAt': now, 'displayName': 'Casey Counselor'});
        return {'data': crew.last};
      },
      'POST /api/dismissal-crew/dc1/remove': (r) {
        crew.removeWhere((m) => m['id'] == 'dc1');
        return {'data': {'id': 'dc1'}};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Transport');
    await tester.tap(find.text('Open dismissal crew'));
    await tester.pumpAndSettle();
    expect(find.byType(DismissalCrewScreen), findsOneWidget);
    expect(find.text('Sam Officer'), findsOneWidget);
    // Someone already on the crew in that role isn't offered again.
    expect(find.text('Casey Counselor (Counselor)'), findsOneWidget);
    expect(find.text('Sam Officer (School resource officer)'), findsNothing);

    await tester.tap(find.widgetWithText(FilledButton, 'Add to crew'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/dismissal-crew').single.body), {'userId': 'u-couns', 'role': 'counselor'});
    expect(find.text('Casey Counselor'), findsOneWidget);
    expect(find.text('Everyone at your school who can be named is on the crew.'), findsOneWidget);

    expect(tester.getSemantics(find.bySemanticsLabel('Remove Sam Officer from the crew')),
        containsSemantics(isButton: true, isEnabled: true, hasTapAction: true));
    await tester.tap(find.widgetWithText(OutlinedButton, 'Remove').first);
    await tester.pumpAndSettle();
    expect(find.text('Remove Sam Officer from the crew?'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'Moved to the middle school');
    await tester.tap(find.widgetWithText(FilledButton, 'Remove'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/dismissal-crew/dc1/remove').single.body), {'reason': 'Moved to the middle school'});
    expect(find.text('Sam Officer'), findsNothing);
  });

  testWidgets('superintendent picks a school and sees its crew, with no way to change it', (tester) async {
    final fake = FakeServer({
      ...today,
      'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple Elementary', 'status': 'active'}]},
      'GET /api/dismissal-crew': (r) {
        expect(r.url.queryParameters, {'schoolId': 's1'});
        return {'data': {'crew': [sam()], 'eligible': []}};
      },
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Transport');
    await tester.tap(find.text('Open dismissal crew'));
    await tester.pumpAndSettle();
    expect(find.text('Choose a school to see its crew.'), findsOneWidget);
    expect(fake.sent('GET', '/api/dismissal-crew'), isEmpty);

    await tester.tap(find.byType(DropdownButtonFormField<String?>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Maple Elementary').last);
    await tester.pumpAndSettle();
    expect(find.text('Sam Officer'), findsOneWidget);
    expect(find.text('Remove'), findsNothing);
    expect(find.text('Add to crew'), findsNothing);
  });

  testWidgets('a named counselor finds a student and sees the crew screens', (tester) async {
    final fake = FakeServer({
      'GET /api/dismissal-crew/me': (_) => {'data': {'onCrew': true}},
      'GET /api/dismissal-crew/learners': (r) {
        expect(r.url.queryParameters, {'q': 'Ali'});
        return {'data': [{'id': 'st1', 'displayName': 'Alice A', 'localStudentNumber': '10042', 'grade': '3'}]};
      },
    }, role: 'counselor');
    await launch(tester, fake);
    await openTab(tester, 'Dismissal');
    expect(find.byType(CrewMemberScreen), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Name or student number'), 'Ali');
    await tester.tap(find.widgetWithText(FilledButton, 'Search'));
    await tester.pumpAndSettle();
    expect(find.text('Alice A'), findsOneWidget);
    expect(find.text('Grade 3 · Student number 10042'), findsOneWidget);
    expect(find.text('Open pick-up desk'), findsOneWidget);
    expect(find.text('Open handoffs'), findsOneWidget);
  });

  testWidgets('a counselor who is not named sees why, and no lookup', (tester) async {
    final fake = FakeServer({'GET /api/dismissal-crew/me': (_) => {'data': {'onCrew': false}}}, role: 'counselor');
    await launch(tester, fake);
    await openTab(tester, 'Dismissal');
    expect(find.textContaining('hasn\'t named you'), findsOneWidget);
    expect(find.text('Find a student'), findsNothing);
    expect(find.text('Open pick-up desk'), findsNothing);
    expect(fake.sent('GET', '/api/dismissal-crew/learners'), isEmpty);
  });
}
