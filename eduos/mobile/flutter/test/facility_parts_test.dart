// APP-13 (1.4): maintenance parts and facilities work-order assignment.
// Principals and maintenance keep the school's parts; stock moves only as
// received, used on a facilities work order, or counted. A principal assigns
// open facilities work to maintenance staff at their own school. District roles
// read and change nothing. (A vice principal signs in with the principal's role.)
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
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

  testWidgets('Facilities and parts request active repairs before the historical and mixed caps', (tester) async {
    final repair = {'id': 'w9', 'school_id': 's1', 'domain': 'facilities', 'status': 'open',
      'kind': 'repair', 'priority': 'normal', 'summary': 'Repair window', 'created_at': now};
    Map<String, Object?> page(http.Request request) {
      final center = request.url.path.endsWith('/command-center');
      final query = request.url.queryParameters;
      final source = [
        for (int i = 0; i < (center ? 250 : 100); i++)
          {...repair, 'id': 'old$i', 'priority': 'urgent', 'summary': 'Earlier job $i',
            if (center) 'domain': 'meal_service' else 'status': 'completed'},
        repair,
      ];
      final rows = source.where((row) =>
          (!center || query['domain'] == null || row['domain'] == query['domain']) &&
          (query['status'] != 'active' || row['status'] == 'open')).take(50).toList();
      return {
        'data': center ? {'summary': [], 'work': rows} : rows,
        'page': {'limit': 50, 'offset': 0, 'returned': rows.length, 'nextOffset': null},
      };
    }

    final fake = FakeServer({
      ...api(),
      'GET /api/school-operations/command-center': page,
      'GET /api/school-operations/facilities': page,
    }, role: 'maintenance');
    await launch(tester, fake);
    expect(find.text('Repair window'), findsOneWidget);
    expect(fake.sent('GET', '/api/school-operations/facilities').last.url.queryParameters['status'], 'active');
    await openTab(tester, 'Staffing');
    await tapIt(tester, find.text('Open parts and work orders'));
    await pick(tester, 'What happened', 'Used on a work order');
    expect(find.text('Repair window'), findsOneWidget);
    expect(fake.sent('GET', '/api/school-operations/command-center').last.url.queryParameters['domain'], 'facilities');
    expect(fake.requests.where((r) => r.method == 'POST' && r.url.path.startsWith('/api/facilities/')), isEmpty);
  });

  for (final switchProfile in [false, true]) {
    testWidgets(switchProfile ? 'discard work arriving after a membership switch' : 'retry the same facilities page', (tester) async {
      late AppController controller;
      final offsets = <String?>[];
      final fake = FakeServer({
        ...api(),
        'GET /api/school-operations/command-center': (r) {
          final query = r.url.queryParameters;
          offsets.add(query['offset']);
          final first = query['offset'] == '0';
          if (!first && switchProfile) {
            controller.currentContextMembershipId = 'other-school';
          } else if (!first && offsets.length == 2) {
            return http.Response('{}', 400);
          }
          return {
            'data': {'summary': [], 'work': [
              for (int i = first ? 0 : 50; i < (first ? 50 : 51); i++)
                {'id': !first && offsets.length == 3 ? 'job0' : 'job$i', 'school_id': 's1', 'domain': 'facilities', 'status': 'open', 'summary': 'Repair $i'},
            ]},
            'page': {'limit': 50, 'returned': first ? 50 : 1, 'offset': first ? 0 : 50, 'nextOffset': first ? 50 : null},
          };
        },
      }, role: 'maintenance');
      controller = await launch(tester, fake);
      await openTab(tester, 'Staffing');
      offsets.clear(); // Ignore the initial Facilities tab load.
      await tapIt(tester, find.text('Open parts and work orders'));
      await pick(tester, 'What happened', 'Used on a work order');
      await tapIt(tester, find.text('Load more work'));
      expect(find.textContaining('50 work items loaded.'), findsOneWidget);
      if (switchProfile) {
        expect(offsets, ['0', '50']);
        expect(find.textContaining('51 work items loaded.'), findsNothing);
        return;
      }
      await tapIt(tester, find.text('Retry loading work'));
      // The next attempt repeats an ID from page one after a reorder.
      expect(find.textContaining('50 work items loaded.'), findsOneWidget);
      await tapIt(tester, find.text('Retry loading work'));
      expect(offsets, ['0', '50', '50', '50']);
      expect(find.textContaining('51 work items loaded.'), findsOneWidget);
      expect(find.text('Load more work'), findsNothing);
      for (final r in fake.sent('GET', '/api/school-operations/command-center')) {
        expect(r.url.queryParameters['domain'], 'facilities');
        expect(r.url.queryParameters['status'], 'active');
      }
    });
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

  testWidgets('selected work ID survives a reordered refresh', (tester) async {
    var reverse = false;
    final repairs = [
      for (final id in ['first', 'second', 'third'])
        {'id': id, 'school_id': 's1', 'domain': 'facilities', 'status': 'open', 'summary': 'Repair $id'},
    ];
    final fake = FakeServer({
      ...api(),
      'GET /api/school-operations/command-center': (_) => {
        'data': {'summary': [], 'work': reverse ? [repairs[2], repairs[0], repairs[1]] : repairs},
        'page': {'limit': 50, 'offset': 0, 'returned': 3, 'nextOffset': null},
      },
    }, role: 'maintenance');
    await open(tester, fake);
    await pick(tester, 'What happened', 'Used on a work order');
    await pick(tester, 'Work order', 'Repair second');
    reverse = true;
    await save(tester, fake, '1');
    await save(tester, fake, '1');
    expect(body(fake, 'POST', '/api/facilities/parts/pt1/movements'), {'reason': 'used', 'change': -1, 'workId': 'second'});
  });

  testWidgets('a movement with no confirmed answer empties the entry and reloads', (tester) async {
    final fake = FakeServer({
      ...api(),
      'POST /api/facilities/parts/pt1/movements': (_) => http.Response('{"error":"unavailable"}', 503),
    }, role: 'maintenance');
    await open(tester, fake);
    await save(tester, fake, '5');
    expect(find.textContaining('couldn\'t confirm whether that stock change was saved'), findsOneWidget);
    expect(fake.sent('GET', '/api/facilities/parts'), isNotEmpty);
    expect(tester.widget<TextField>(find.byType(TextField).first).controller!.text, isEmpty);
  });

  testWidgets('the same entry sent again after a lost reply keeps its key', (tester) async {
    var lost = true;
    final fake = FakeServer({
      ...api(),
      'POST /api/facilities/parts/pt1/movements': (_) => lost
          ? http.Response('{"error":"unavailable"}', 503)
          : {'data': {'duplicate': true, 'on_hand': 8}},
    }, role: 'maintenance');
    await open(tester, fake);
    String? sentKey() => fake.sent('POST', '/api/facilities/parts/pt1/movements').single.headers['idempotency-key'];
    await save(tester, fake, '5');
    final first = sentKey();
    lost = false;
    // `save` clears the recorded requests, so each call shows only its own.
    await save(tester, fake, '5');
    expect(first, isNotNull);
    expect(sentKey(), first);
    expect(find.textContaining('already saved, so nothing was added'), findsOneWidget);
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
