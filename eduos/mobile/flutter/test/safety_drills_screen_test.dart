// SAFE-10: the drill schedule and school plans screens, opened from the Safety
// screen. A principal schedules, completes and cancels drills, sees counts that
// say they are no compliance certification, approves a plan and publishes a new
// version; a teacher reads plans only and never sees the drill schedule.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/safety_drills_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, today;

void main() {
  final plans = <String, Handler>{
    'GET /api/safety/plans': (_) => {'data': [
      {'id': 'pl-l2', 'schoolId': 's1', 'kind': 'lockdown', 'version': 2, 'title': 'Lockdown at Maple', 'body': 'Lock the door. Lights off.', 'createdAt': now, 'approved': false},
      {'id': 'pl-e1', 'schoolId': 's1', 'kind': 'evacuate', 'version': 1, 'title': 'Evacuate to the field', 'body': 'Nearest exit.', 'createdAt': now, 'approved': true, 'approvedAt': now},
    ]},
  };

  Future<void> openSafety(WidgetTester tester) async {
    await tester.tap(find.byTooltip('Safety: start an alert'));
    await tester.pumpAndSettle();
  }

  testWidgets('principal schedules, completes and cancels drills and sees counts that are no certification', (tester) async {
    final fake = FakeServer({
      'GET /api/safety/incidents': (_) => {'data': [
        {'id': 'inc9', 'schoolId': 's1', 'schoolName': 'Maple', 'kind': 'lockdown', 'label': 'Lockdown', 'isDrill': true, 'status': 'closed', 'startedAt': now, 'closedAt': now},
      ]},
      'GET /api/safety/drills': (_) => {'data': [
        {'id': 'dr1', 'schoolId': 's1', 'kind': 'lockdown', 'scheduledFor': '2099-01-15', 'status': 'scheduled', 'incidentId': null, 'createdAt': '2026-01-01T00:00:00.000Z'},
        {'id': 'dr2', 'schoolId': 's1', 'kind': 'hold', 'scheduledFor': '2026-01-02', 'status': 'scheduled', 'incidentId': null, 'createdAt': '2026-01-01T00:00:00.000Z'},
        {'id': 'dr3', 'schoolId': 's1', 'kind': 'evacuate', 'scheduledFor': '2026-02-01', 'status': 'completed', 'incidentId': 'inc8', 'createdAt': '2026-01-01T00:00:00.000Z'},
      ]},
      'GET /api/safety/drills/report': (r) {
        expect(r.url.queryParameters.keys, containsAll(['from', 'to']));
        return {'data': {'from': '2026-01-01', 'to': '2026-12-31',
          'completed': [{'schoolId': 's1', 'schoolName': 'Maple', 'kind': 'evacuate', 'completed': 2, 'lastOn': '2026-02-01'}],
          'overdue': [{'schoolId': 's1', 'kind': 'hold', 'overdue': 1}]}};
      },
      'POST /api/safety/drills': (_) => {'data': {'id': 'dr4', 'status': 'scheduled'}},
      'POST /api/safety/drills/dr1/complete': (_) => {'data': {'id': 'dr1', 'status': 'completed'}},
      'POST /api/safety/drills/dr2/cancel': (_) => {'data': {'id': 'dr2', 'status': 'cancelled'}},
    }, role: 'principal', canLead: true);
    await launch(tester, fake);
    await openSafety(tester);
    await tester.tap(find.text('Drill schedule'));
    await tester.pumpAndSettle();
    expect(find.byType(DrillScheduleScreen), findsOneWidget);
    expect(find.text('Overdue'), findsOneWidget);
    expect(find.textContaining('To mark it done, run it from Start an alert'), findsOneWidget, reason: 'the hold drill has no closed run yet');
    expect(find.text('Maple · Evacuate'), findsOneWidget);
    expect(find.text('2 completed · last on Sun, Feb 1'), findsOneWidget);
    expect(find.textContaining('This is not a compliance certification'), findsOneWidget);
    expect(find.textContaining('Overdue: Hold in rooms'), findsOneWidget);

    await tester.tap(find.text('Schedule drill'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/safety/drills').single.body), {'kind': 'lockdown', 'scheduledFor': today()});

    expect(find.text('Mark done'), findsOneWidget, reason: 'only the lockdown has a closed drill run to name');
    expect(tester.getSemantics(find.bySemanticsLabel('Mark done: Lockdown drill')),
        containsSemantics(isButton: true, isEnabled: true, hasTapAction: true));
    await tester.tap(find.text('Mark done'));
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining('Closed '));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/safety/drills/dr1/complete').single.body), {'incidentId': 'inc9'});

    expect(tester.getSemantics(find.bySemanticsLabel(RegExp(r'^Cancel: Hold in rooms drill on '))),
        containsSemantics(isButton: true, isEnabled: true, hasTapAction: true));
    await tester.tap(find.widgetWithText(OutlinedButton, 'Cancel').first); // the hold drill: the list runs by date
    await tester.pumpAndSettle();
    expect(find.text('Cancel this drill?'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Cancel drill'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/safety/drills/dr2/cancel'), hasLength(1));
    expect(fake.sent('POST', '/api/safety/drills/dr1/cancel'), isEmpty);
  });

  testWidgets('principal approves a plan and publishes a new version', (tester) async {
    final fake = FakeServer({
      ...plans,
      'POST /api/safety/plans/pl-l2/approve': (_) => {'data': {'approvedAt': now, 'approvedBy': 'u1'}},
      'POST /api/safety/plans': (_) => {'data': {'id': 'pl-l3', 'kind': 'lockdown', 'version': 3}},
    }, role: 'principal', canLead: true);
    await launch(tester, fake);
    await openSafety(tester);
    await tester.tap(find.text('School plans'));
    await tester.pumpAndSettle();
    expect(find.byType(SchoolPlansScreen), findsOneWidget);
    expect(find.text('Lockdown at Maple'), findsOneWidget);
    expect(find.text('Awaiting approval'), findsOneWidget);
    expect(find.text('Approved'), findsOneWidget);
    expect(find.text('No plan yet.'), findsNWidgets(2));

    expect(tester.getSemantics(find.bySemanticsLabel('Approve version 2 of the Lockdown plan')),
        containsSemantics(isButton: true, isEnabled: true, hasTapAction: true));
    await tester.tap(find.widgetWithText(FilledButton, 'Approve'));
    await tester.pumpAndSettle();
    expect(find.text('Approve version 2?'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Approve').last);
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/safety/plans/pl-l2/approve'), hasLength(1));

    await tester.tap(find.widgetWithText(OutlinedButton, 'New version').first);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Steps (procedure only, no student names)'), 'Lock the door. Lights off. Wait for the all clear.');
    await tester.tap(find.text('Publish version 3'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/safety/plans').single.body),
        {'kind': 'lockdown', 'title': 'Lockdown at Maple', 'body': 'Lock the door. Lights off. Wait for the all clear.'});
    expect(find.byType(SchoolPlansScreen), findsOneWidget);
  });

  testWidgets('a teacher reads plans only: no drill schedule, no approve or publish', (tester) async {
    final fake = FakeServer({
      ...plans,
      'GET /api/safety/status': (_) => {'data': {'incidents': [], 'canInitiate': true, 'canLead': false}},
    }, role: 'teacher');
    await launch(tester, fake);
    await openSafety(tester);
    expect(find.text('School plans'), findsOneWidget);
    expect(find.text('Drill schedule'), findsNothing);
    await tester.tap(find.text('School plans'));
    await tester.pumpAndSettle();
    expect(find.text('Lockdown at Maple'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('New version'), findsNothing);
    expect(find.text('Write plan'), findsNothing);
    expect(fake.requests.where((r) => r.url.path.startsWith('/api/safety/drills')), isEmpty);
    expect(fake.requests.where((r) => r.method == 'POST' && r.url.path.startsWith('/api/safety/plans')), isEmpty);
  });
}
