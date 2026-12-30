// APP-13 (1.3): facilities inspections and preventive-maintenance schedules.
// Principals and maintenance record inspections; principals keep the schedules
// and create due work orders after a question; district roles read both and
// change neither. Maintenance gets no schedules, because the API refuses them.
// (A vice principal signs in with the principal's role.)
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab, today;

void main() {
  Map<String, Handler> api() => {
        'GET /api/facilities/assets': (_) => {'data': []},
        'GET /api/facilities/inspections': (_) => {'data': [
              {'id': 'i1', 'school_id': 's1', 'area': 'Gym', 'result': 'needs_work', 'note': 'Loose floor board', 'inspected_on': today(), 'work_id': 'w1', 'created_at': now},
              {'id': 'i2', 'school_id': 's2', 'area': 'Room 12', 'result': 'pass', 'inspected_on': today(), 'created_at': now},
            ]},
        'POST /api/facilities/inspections': (_) => {'data': {'id': 'i3'}},
        'GET /api/school-operations/schedules': (_) => {'data': [
              {'id': 'p1', 'school_id': 's1', 'domain': 'facilities', 'kind': 'repair', 'summary': 'Change HVAC filters', 'priority': 'normal', 'cadence': 'monthly', 'next_run_at': now, 'active': true},
              {'id': 'p2', 'school_id': 's1', 'domain': 'health_office', 'kind': 'supply', 'summary': 'Restock first-aid kits', 'priority': 'normal', 'cadence': 'weekly', 'next_run_at': now, 'active': true},
            ]},
        'POST /api/school-operations/schedules': (_) => {'data': {'id': 'p3'}},
        'POST /api/school-operations/schedules/p1/active': (_) => {'data': {'id': 'p1', 'active': false}},
        'POST /api/school-operations/schedules/run-due': (_) => {'data': {'generatedCount': 2, 'work': []}},
        'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple Elementary'}, {'id': 's2', 'name': 'Oak Middle'}]},
      };
  Object? body(FakeServer fake, String method, String path) => jsonDecode(fake.sent(method, path).single.body);

  Future<void> open(WidgetTester tester, FakeServer fake) async {
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.ensureVisible(find.text('Open inspections and maintenance'));
    await tester.tap(find.text('Open inspections and maintenance'));
    await tester.pumpAndSettle();
  }

  Future<void> tapButton(WidgetTester tester, Finder f) async {
    await tester.ensureVisible(f);
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  Future<void> pick(WidgetTester tester, String label, String option) async {
    await tapButton(tester, find.widgetWithText(DropdownButtonFormField<String>, label));
    await tester.tap(find.text(option).last);
    await tester.pumpAndSettle();
  }

  testWidgets('an inspection with no confirmed answer empties the entry and reloads', (tester) async {
    final fake = FakeServer({
      ...api(),
      'POST /api/facilities/inspections': (_) => http.Response('{"error":"unavailable"}', 503),
    }, role: 'principal');
    await open(tester, fake);
    fake.requests.clear();
    final area = find.widgetWithText(TextField, 'Area checked, like Gym or Room 12');
    await tester.enterText(area, 'Library');
    await tapButton(tester, find.widgetWithText(FilledButton, 'Record inspection'));
    expect(find.textContaining('couldn\'t confirm that was saved'), findsOneWidget);
    expect(fake.sent('POST', '/api/facilities/inspections'), hasLength(1));
    expect(fake.sent('GET', '/api/facilities/inspections'), isNotEmpty);
    expect(tester.widget<TextField>(area).controller!.text, isEmpty);
  });

  testWidgets('a principal records a pass and a needs-work inspection', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await open(tester, fake);
    expect(find.text('Gym'), findsOneWidget);
    expect(find.textContaining('Work order opened'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextField, 'Area checked, like Gym or Room 12'), 'Library');
    await tapButton(tester, find.widgetWithText(FilledButton, 'Record inspection'));
    expect(body(fake, 'POST', '/api/facilities/inspections'), {'area': 'Library', 'result': 'pass'});
    expect(find.text('Inspection recorded.'), findsOneWidget);

    fake.requests.clear();
    await tester.enterText(find.widgetWithText(TextField, 'Area checked, like Gym or Room 12'), 'Boiler room');
    await pick(tester, 'Result', 'Needs work');
    await pick(tester, 'Work order priority', 'Urgent');
    await tester.enterText(find.widgetWithText(TextField, 'Note (optional)'), 'Pilot light out');
    await tapButton(tester, find.widgetWithText(FilledButton, 'Record inspection'));
    expect(body(fake, 'POST', '/api/facilities/inspections'),
        {'area': 'Boiler room', 'result': 'needs_work', 'note': 'Pilot light out', 'priority': 'urgent'});
    expect(find.text('Inspection recorded. A work order is open for it.'), findsOneWidget);
  });

  testWidgets('an empty area is not sent', (tester) async {
    final fake = FakeServer(api(), role: 'maintenance');
    await open(tester, fake);
    await tapButton(tester, find.widgetWithText(FilledButton, 'Record inspection'));
    expect(fake.sent('POST', '/api/facilities/inspections'), isEmpty);
    expect(find.text('Add the area you checked.'), findsOneWidget);
  });

  testWidgets('a principal adds a schedule, pauses one and creates due work after a question', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await open(tester, fake);
    expect(find.text('Change HVAC filters'), findsOneWidget);
    expect(find.text('Restock first-aid kits'), findsNothing, reason: 'only facilities schedules show here');

    await tester.enterText(find.widgetWithText(TextField, 'Job, like Change HVAC filters'), 'Test fire doors');
    await pick(tester, 'How often', 'Every week');
    await tapButton(tester, find.widgetWithText(FilledButton, 'Add schedule'));
    final sent = body(fake, 'POST', '/api/school-operations/schedules') as Map<String, Object?>;
    expect({...sent}..remove('nextRunAt'),
        {'domain': 'facilities', 'kind': 'repair', 'summary': 'Test fire doors', 'cadence': 'weekly', 'priority': 'normal'});
    expect(DateTime.tryParse(sent['nextRunAt'] as String), isNotNull);
    expect(find.text('Schedule added.'), findsOneWidget);

    await tapButton(tester, find.widgetWithText(OutlinedButton, 'Pause'));
    expect(body(fake, 'POST', '/api/school-operations/schedules/p1/active'), {'active': false});

    await tapButton(tester, find.widgetWithText(OutlinedButton, 'Create due work orders'));
    expect(find.text('Create the work orders that are due?'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/school-operations/schedules/run-due'), isEmpty, reason: 'cancel sends nothing');

    await tapButton(tester, find.widgetWithText(OutlinedButton, 'Create due work orders'));
    await tester.tap(find.widgetWithText(FilledButton, 'Create work orders'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/school-operations/schedules/run-due'), hasLength(1));
    expect(find.text('2 work orders created.'), findsOneWidget);
  });

  testWidgets('maintenance records inspections but gets no schedules', (tester) async {
    final fake = FakeServer(api(), role: 'maintenance');
    await open(tester, fake);
    expect(find.text('Record inspection'), findsOneWidget);
    expect(find.text('Preventive maintenance'), findsNothing);
    expect(fake.sent('GET', '/api/school-operations/schedules'), isEmpty);
  });

  testWidgets('district IT reads every school and changes nothing', (tester) async {
    final fake = FakeServer(api(), role: 'it_admin');
    await open(tester, fake);
    expect(find.textContaining('Oak Middle'), findsOneWidget);
    expect(find.text('Change HVAC filters'), findsOneWidget);
    expect(find.text('Record inspection'), findsNothing);
    expect(find.text('Add schedule'), findsNothing);
    expect(find.text('Pause'), findsNothing);
    expect(find.text('Create due work orders'), findsNothing);
  });

  testWidgets('a counselor gets no inspections entry', (tester) async {
    final fake = FakeServer(api(), role: 'counselor');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    expect(find.text('Open inspections and maintenance'), findsNothing);
  });
}
