// TRN-08: during a live incident the app shows the safety screen. Once
// reunification starts, releases resume, and a counselor, SRO or school secretary the principal
// named to the dismissal crew (db/227) gets the pick-up line, as a teacher does.
// Before reunification, or when not named, there is no pick-up line.
import 'dart:async';
import 'dart:convert';

import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/ui/screens/staff_pickup_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, incident, launch, now, openTab;

void main() {
  const pickupLine = 'Pick-up line: release to approved adults';
  Map<String, Object?> live(String status) =>
      {'id': incident, 'status': status, 'kind': 'lockdown', 'isDrill': true, 'schoolName': 'Maple Elementary', 'startedAt': now, 'message': 'Drill.'};
  Map<String, Handler> crew(bool on) => {
        'GET /api/dismissal-crew/me': (_) => {'data': {'onCrew': on}},
        'GET /api/pickup/queue': (_) => {'data': {'incident': {'status': 'reunification', 'kind': 'lockdown', 'isDrill': true},
          'waiting': [], 'released': [], 'blocked': 0, 'denied': 0, 'earlyDismissals': []}},
      };

  testWidgets('a named counselor opens the pick-up line once reunification starts', (tester) async {
    final fake = FakeServer(crew(true), role: 'counselor', incidents: [live('reunification')]);
    await launch(tester, fake);
    await tester.tap(find.text(pickupLine));
    await tester.pumpAndSettle();
    expect(find.byType(StaffPickupScreen), findsOneWidget);
    expect(fake.sent('GET', '/api/pickup/queue'), hasLength(1));
  });

  testWidgets('a named SRO gets the pick-up line in reunification too', (tester) async {
    await launch(tester, FakeServer(crew(true), role: 'sro', incidents: [live('reunification')]));
    expect(find.text(pickupLine), findsOneWidget);
  });

  test('a school secretary has the web tabs except gift accounts, which stay on the web', () {
    expect([for (final t in tabsFor('school_secretary')) t.id], ['staffing', 'crew', 'visitors', 'messages', 'school-notices']);
  });

  testWidgets('a named school secretary gets the pick-up line in reunification', (tester) async {
    final fake = FakeServer(crew(true), role: 'school_secretary', incidents: [live('reunification')]);
    await launch(tester, fake);
    await tester.tap(find.text(pickupLine));
    await tester.pumpAndSettle();
    expect(find.byType(StaffPickupScreen), findsOneWidget);
  });

  testWidgets('a school secretary who is not named gets no pick-up line', (tester) async {
    await launch(tester, FakeServer(crew(false), role: 'school_secretary', incidents: [live('reunification')]));
    expect(find.text(pickupLine), findsNothing);
  });

  testWidgets('no pick-up line while the alert is still active, when releases are paused', (tester) async {
    final fake = FakeServer(crew(true), role: 'counselor', incidents: [live('active')]);
    await launch(tester, fake);
    expect(find.text(pickupLine), findsNothing);
    expect(fake.sent('GET', '/api/dismissal-crew/me'), isEmpty);
  });

  testWidgets('a counselor who is not named gets no pick-up line in reunification', (tester) async {
    await launch(tester, FakeServer(crew(false), role: 'counselor', incidents: [live('reunification')]));
    expect(find.text(pickupLine), findsNothing);
  });

  testWidgets('a restriction typed for one learner never goes to another, and a newer entry outlives a save', (tester) async {
    var held = Completer<Map<String, Object?>>();
    final fake = FakeServer({
      'GET /api/pickup/admin': (_) => {'data': {'pendingAdults': [], 'earlyDismissals': [], 'restrictions': []}},
      'GET /api/students': (_) => {'data': [{'id': '201', 'display_name': 'Ada', 'grade_level': '4'}, {'id': '202', 'display_name': 'Ben', 'grade_level': '5'}]},
      'POST /api/pickup/restrictions': (_) => held.future,
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Pick-up');
    await tester.tap(find.text('Approvals'));
    await tester.pumpAndSettle();
    final detail = find.widgetWithText(TextField, 'Detail (e.g. court order number)');
    String typed() => tester.widget<TextField>(detail).controller!.text;
    Future<void> choose(String learner) async {
      await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Learner'));
      await tester.pumpAndSettle();
      await tester.tap(find.text(learner).last);
      await tester.pumpAndSettle();
    }

    await choose('Ada (4)');
    await tester.enterText(detail, 'Order 12');
    tester.widget<RefreshIndicator>(find.ancestor(of: detail, matching: find.byType(RefreshIndicator)).first).onRefresh();
    await tester.pumpAndSettle();
    await choose('Ada (4)');
    expect(typed(), 'Order 12', reason: 'the same learner keeps it through a reload');
    await choose('Ben (5)');
    expect(typed(), '', reason: 'another learner starts again');

    await tester.enterText(detail, 'Order 13');
    await tester.tap(find.text('Add restriction'));
    await tester.pump();
    await tester.enterText(detail, 'Order 13, sealed');
    held.complete({'data': {'id': 'r1'}});
    await tester.pumpAndSettle();
    final sent = jsonDecode(fake.sent('POST', '/api/pickup/restrictions').single.body) as Map<String, dynamic>;
    expect([sent['studentId'], sent['detail']], ['202', 'Order 13']);
    expect(typed(), 'Order 13, sealed', reason: 'typed after the save went out');

    // An older form's save lands after the same learner is chosen again: what follows is still that learner's.
    held = Completer();
    await choose('Ada (4)');
    await tester.enterText(detail, 'Order 14');
    await tester.tap(find.text('Add restriction'));
    await tester.pump();
    tester.widget<RefreshIndicator>(find.ancestor(of: detail, matching: find.byType(RefreshIndicator)).first).onRefresh();
    await tester.pumpAndSettle();
    await choose('Ada (4)');
    held.complete({'data': {'id': 'r2'}});
    await tester.pumpAndSettle();
    expect(typed(), '');
    await tester.enterText(detail, 'Order 15');
    await choose('Ben (5)');
    expect(typed(), '', reason: 'Ada\'s words stay with Ada');
  });

  testWidgets('both approval pickers recover from learner load and search errors', (tester) async {
    final fake = FakeServer({
      'GET /api/pickup/admin': (_) => {'data': {'pendingAdults': [], 'earlyDismissals': [], 'restrictions': []}},
      'GET /api/students': (r) {
        if (r.url.queryParameters['q'] != 'A&B') return null;
        expect(r.url.queryParameters['limit'], '50');
        return {'data': [{'id': '201', 'display_name': 'A&B', 'grade_level': '4'}]};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Pick-up');
    await tester.tap(find.text('Approvals'));
    await tester.pumpAndSettle();
    final error = find.text("Couldn't load learners. Try Find again.");
    expect(error, findsNWidgets(2));
    final inputs = find.widgetWithText(TextField, 'Find a learner by name or student number');
    for (var i = 0; i < 2; i++) {
      await tester.enterText(inputs.at(i), 'A&B');
      await tester.tap(find.text('Find').at(i));
      await tester.pumpAndSettle();
      expect(error, findsNWidgets(1 - i));
      final picker = find.widgetWithText(DropdownButtonFormField<String>, i == 0 ? 'Learner' : 'Learner for emergency contact checks');
      await tester.tap(picker);
      await tester.pumpAndSettle();
      await tester.tap(find.text('A&B (4)').last);
      await tester.pumpAndSettle();
    }
    await tester.enterText(inputs.first, 'offline');
    await tester.tap(find.text('Find').first);
    await tester.pumpAndSettle();
    expect(error, findsOneWidget);
    expect(fake.sent('GET', '/api/students'), hasLength(4));
  });
}
