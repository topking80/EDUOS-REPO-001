// APP-13 (1.4): maintenance parts and facilities work-order assignment.
// Principals and maintenance keep the school's parts; stock moves only as
// received, used on a facilities work order, or counted. A principal assigns
// open facilities work to maintenance staff at their own school. District roles
// read and change nothing. (A vice principal signs in with the principal's role.)
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab;

void main() {
  Map<String, Handler> api() => {
        'GET /api/facilities/assets': (_) => {'data': []},
        'GET /api/facilities/inspections': (_) => {'data': []},
        'GET /api/school-operations/schedules': (_) => {'data': []},
        'GET /api/facilities/parts': (_) => {'data': [
              {'id': 'pt1', 'school_id': 's1', 'name': 'Furnace filter', 'unit': 'each', 'reorder_at': 4, 'on_hand': 3, 'low': true, 'created_at': now},
              {'id': 'pt2', 'school_id': 's2', 'name': 'Light bulb', 'unit': 'box', 'reorder_at': 1, 'on_hand': 6, 'low': false, 'created_at': now},
            ]},
        'POST /api/facilities/parts': (_) => {'data': {'id': 'pt3'}},
        'PATCH /api/facilities/parts/pt1': (_) => {'data': {'id': 'pt1'}},
        'GET /api/facilities/parts/pt1/movements': (_) => {'data': [
              {'id': 'm1', 'change': 5, 'reason': 'received', 'recorded_at': now},
              {'id': 'm2', 'change': -2, 'reason': 'used', 'work_id': 'w9', 'note': 'Gym unit', 'recorded_at': now},
            ]},
        'POST /api/facilities/parts/pt1/movements': (r) {
          final b = jsonDecode(r.body) as Map<String, dynamic>;
          if (3 + (b['change'] as int) < 0) return http.Response('{"error":"not_enough_stock"}', 409);
          return {'data': {'id': 'm3', 'on_hand': 3 + (b['change'] as int)}};
        },
        'GET /api/school-operations/command-center': (_) => {'data': {'summary': [], 'work': [
              {'id': 'w9', 'school_id': 's1', 'domain': 'facilities', 'kind': 'repair', 'status': 'open', 'priority': 'high', 'summary': 'Gym door sticks', 'escalation_level': 0, 'created_at': now},
              {'id': 'w8', 'school_id': 's1', 'domain': 'health_office', 'kind': 'supply', 'status': 'open', 'priority': 'normal', 'summary': 'Restock first-aid kits', 'escalation_level': 0, 'created_at': now},
            ]}},
        'GET /api/substitute-coverage/staff': (_) => {'data': [
              {'userId': 'u7', 'displayName': 'Sam Fix', 'role': 'maintenance', 'schoolId': 's1'},
              {'userId': 'u8', 'displayName': 'Other School Tech', 'role': 'maintenance', 'schoolId': 's2'},
              {'userId': 'u9', 'displayName': 'Tess Teacher', 'role': 'teacher', 'schoolId': 's1'},
            ]},
        'POST /api/school-operations/facilities/w9/assign': (_) => {'data': {'id': 'w9', 'assigned_to': 'u7'}},
        'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple Elementary'}, {'id': 's2', 'name': 'Oak Middle'}]},
      };
  Object? body(FakeServer fake, String method, String path) => jsonDecode(fake.sent(method, path).single.body);

  Future<void> open(WidgetTester tester, FakeServer fake) async {
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.ensureVisible(find.text('Open parts and work orders'));
    await tester.tap(find.text('Open parts and work orders'));
    await tester.pumpAndSettle();
  }

  Future<void> tapIt(WidgetTester tester, Finder f) async {
    await tester.ensureVisible(f);
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  Future<void> pick(WidgetTester tester, String label, String option) async {
    await tapIt(tester, find.widgetWithText(DropdownButtonFormField<String>, label));
    await tester.tap(find.text(option).last);
    await tester.pumpAndSettle();
  }

  Future<void> save(WidgetTester tester, FakeServer fake, String amount) async {
    fake.requests.clear();
    // Clear the last toast so each check reads only this save's message.
    ScaffoldMessenger.of(tester.element(find.widgetWithText(FilledButton, 'Save'))).clearSnackBars();
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, amount);
    await tapIt(tester, find.widgetWithText(FilledButton, 'Save'));
  }

  testWidgets('maintenance receives, uses and counts parts', (tester) async {
    final fake = FakeServer(api(), role: 'maintenance');
    await open(tester, fake);
    expect(find.text('Low'), findsOneWidget);
    expect(find.text('Facilities work orders'), findsNothing, reason: 'maintenance sees its queue on the Facilities tab');

    await save(tester, fake, '5');
    expect(body(fake, 'POST', '/api/facilities/parts/pt1/movements'), {'reason': 'received', 'change': 5});
    expect(find.text('Saved. 8 each of Furnace filter on hand.'), findsOneWidget);

    await pick(tester, 'What happened', 'Used on a work order');
    expect(find.text('Restock first-aid kits'), findsNothing, reason: 'only facilities work orders');
    await save(tester, fake, '2');
    expect(body(fake, 'POST', '/api/facilities/parts/pt1/movements'), {'reason': 'used', 'change': -2, 'workId': 'w9'});

    await save(tester, fake, '9');
    expect(fake.sent('POST', '/api/facilities/parts/pt1/movements'), hasLength(1), reason: 'the server decides what is on hand');
    expect(find.text('That\'s more than is on hand.'), findsOneWidget);

    await pick(tester, 'What happened', 'Counted on hand');
    await save(tester, fake, '3');
    expect(fake.sent('POST', '/api/facilities/parts/pt1/movements'), isEmpty, reason: 'the count matches');
    expect(find.text('That matches what\'s on hand.'), findsOneWidget);
    await save(tester, fake, '1');
    expect(body(fake, 'POST', '/api/facilities/parts/pt1/movements'), {'reason': 'correction', 'change': -2});
  });

  testWidgets('a work order that closed since it was picked is not used', (tester) async {
    var open2 = true;
    Map<String, Object?> work(String id, String summary) => {'id': id, 'school_id': 's1', 'domain': 'facilities', 'kind': 'repair', 'status': 'open', 'priority': 'high', 'summary': summary, 'escalation_level': 0, 'created_at': now};
    final fake = FakeServer({
      ...api(),
      'GET /api/school-operations/command-center': (_) => {'data': {'summary': [], 'work': [work('w9', 'Gym door sticks'), if (open2) work('w7', 'Leaking tap')]}},
    }, role: 'maintenance');
    await open(tester, fake);
    await pick(tester, 'What happened', 'Used on a work order');
    await pick(tester, 'Work order', 'Leaking tap');
    open2 = false;
    await save(tester, fake, '1');
    expect(body(fake, 'POST', '/api/facilities/parts/pt1/movements'), {'reason': 'used', 'change': -1, 'workId': 'w7'});
    expect(tester.takeException(), isNull);
    await save(tester, fake, '1');
    expect(body(fake, 'POST', '/api/facilities/parts/pt1/movements'), {'reason': 'used', 'change': -1, 'workId': 'w9'}, reason: 'the first one still open');
  });

  testWidgets('a principal adds a part and sets a reorder level', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await open(tester, fake);
    await tapIt(tester, find.widgetWithText(OutlinedButton, 'Add a part'));
    await tester.enterText(find.widgetWithText(TextField, 'Part name'), 'Mop head');
    await tester.enterText(find.widgetWithText(TextField, 'Reorder when this many are left'), '2');
    await tester.tap(find.widgetWithText(FilledButton, 'Add part'));
    await tester.pumpAndSettle();
    expect(body(fake, 'POST', '/api/facilities/parts'), {'name': 'Mop head', 'unit': 'each', 'reorderAt': 2});
    expect(find.text('Part added.'), findsOneWidget);

    await tapIt(tester, find.text('Furnace filter'));
    expect(find.textContaining('Used on a work order · Gym unit'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Reorder level'), '6');
    await tester.tap(find.widgetWithText(FilledButton, 'Save reorder level'));
    await tester.pumpAndSettle();
    expect(body(fake, 'PATCH', '/api/facilities/parts/pt1'), {'reorderAt': 6});
  });

  testWidgets('a principal assigns work only to maintenance staff at their school', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await open(tester, fake);
    expect(find.text('Gym door sticks'), findsWidgets);
    expect(find.text('Restock first-aid kits'), findsNothing);
    await tapIt(tester, find.widgetWithText(OutlinedButton, 'Assign'));
    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Assign to'));
    await tester.pumpAndSettle();
    expect(find.text('Other School Tech'), findsNothing);
    expect(find.text('Tess Teacher'), findsNothing);
    await tester.tap(find.text('Sam Fix').last);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Assign'));
    await tester.pumpAndSettle();
    expect(body(fake, 'POST', '/api/school-operations/facilities/w9/assign'), {'assignedTo': 'u7'});
    expect(find.text('Assigned.'), findsOneWidget);
  });

  testWidgets('district IT reads every school and changes nothing', (tester) async {
    final fake = FakeServer(api(), role: 'it_admin');
    await open(tester, fake);
    expect(find.textContaining('Oak Middle'), findsOneWidget);
    expect(find.text('Gym door sticks'), findsOneWidget);
    expect(find.text('Record stock'), findsNothing);
    expect(find.text('Add a part'), findsNothing);
    expect(find.text('Assign'), findsNothing);
    expect(fake.sent('GET', '/api/substitute-coverage/staff'), isEmpty);
  });

  testWidgets('a counselor gets no parts entry', (tester) async {
    final fake = FakeServer(api(), role: 'counselor');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    expect(find.text('Open parts and work orders'), findsNothing);
  });
}
