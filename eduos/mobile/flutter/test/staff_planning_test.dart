// Staff shifts and daily checklists on the phone. A principal schedules and cancels a shift and adds and stops a
// checklist; lunch staff tick an item off and get none of the leader's controls; a superintendent names the school first.
// The API's own tests (staffing) prove who may write what.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/staff_planning_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, server;

Future<FakeServer> _pump(WidgetTester tester, String role, Widget screen, {Map<String, Handler> more = const {}}) async {
  tester.view.physicalSize = const Size(800, 3000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  var shift = 'scheduled', stopped = false;
  String? done;
  final start = DateTime.now().add(const Duration(days: 1));
  final fake = FakeServer({
    'GET /api/staff-management': (_) => {
          'data': {
            'absences': [], 'coverage': [], 'staffing': [],
            'people': [
              {'user_id': 'u-teacher', 'display_name': 'Taylor Teacher', 'role': 'teacher', 'school_id': 's1'},
              {'user_id': 'u-far', 'display_name': 'Far Away', 'role': 'librarian', 'school_id': 's2'},
            ],
            'shifts': [
              {
                'id': 'sh1', 'staff_user_id': 'u-lunch', 'display_name': 'Lee Lunch', 'shift_date': start.toIso8601String(), 'starts_at': start.toIso8601String(),
                'ends_at': start.add(const Duration(hours: 1)).toIso8601String(), 'department': 'meal_service', 'assignment': 'Serving line', 'status': shift,
              }
            ],
          }
        },
    'GET /api/staff-workspace': (_) => {
          'data': {
            'checklists': [
              if (!stopped) {'id': 'dc1', 'title': 'Lunchroom opening', 'domain': 'meal_service', 'item_id': 'di1', 'label': 'Check the freezer log', 'completed_at': done},
            ]
          }
        },
    'POST /api/staff-management/shifts': (_) => {'data': {'id': 'sh2'}},
    'POST /api/staff-management/shifts/sh1/cancel': (_) {
      shift = 'cancelled';
      return {'data': {'id': 'sh1'}};
    },
    'POST /api/staff-workspace/checklists': (_) => {'data': {'id': 'dc2'}},
    'POST /api/staff-workspace/checklists/dc1/retire': (_) {
      stopped = true;
      return {'data': {'id': 'dc1'}};
    },
    'POST /api/staff-workspace/checklists/di1/complete': (_) {
      done = DateTime.now().toIso8601String();
      return {'data': {'id': 'run1'}};
    },
    ...more,
  }, role: role);
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(AppScope(controller: app, child: MaterialApp(home: Scaffold(body: screen))));
  await tester.pumpAndSettle();
  return fake;
}

Future<void> _tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.tap(f);
  await tester.pumpAndSettle();
}

void main() {
  test('shift and checklist writes are never queued offline', () {
    for (final p in ['/api/staff-management/shifts', '/api/staff-management/shifts/sh1/cancel', '/api/staff-workspace/checklists', '/api/staff-workspace/checklists/dc1/retire']) {
      expect(OfflineQueue.isQueueable('POST', p), isFalse, reason: p);
    }
  });

  testWidgets('a principal schedules and cancels a shift and adds and stops a checklist', (tester) async {
    final fake = await _pump(tester, 'principal', const StaffPlanningScreen());
    await _tap(tester, find.widgetWithText(DropdownButtonFormField<String>, 'Staff member'));
    await _tap(tester, find.text('Taylor Teacher · teacher').last);
    await tester.enterText(find.widgetWithText(TextField, 'Assignment (e.g. Morning library duty)'), 'Morning library duty');
    await _tap(tester, find.text('Schedule shift'));
    final body = jsonDecode(fake.sent('POST', '/api/staff-management/shifts').single.body) as Map<String, dynamic>;
    expect([body['staffUserId'], body['department'], body['assignment'], body.containsKey('schoolId')], ['u-teacher', 'instruction', 'Morning library duty', false]);
    expect(DateTime.parse(body['endsAt'] as String).difference(DateTime.parse(body['startsAt'] as String)), const Duration(hours: 1));

    await _tap(tester, find.text('Cancel shift'));
    expect(fake.sent('POST', '/api/staff-management/shifts/sh1/cancel'), hasLength(1));
    expect(find.text('Cancel shift'), findsNothing, reason: 'a cancelled shift stays cancelled');

    await tester.enterText(find.widgetWithText(TextField, 'Checklist name'), 'Bus lane check');
    await tester.enterText(find.widgetWithText(TextField, 'Items, one on each line'), 'Cones out\n\n Radio on ');
    await _tap(tester, find.text('Add checklist'));
    expect(jsonDecode(fake.sent('POST', '/api/staff-workspace/checklists').single.body),
        {'title': 'Bus lane check', 'domain': 'general', 'cadence': 'daily', 'items': ['Cones out', 'Radio on']});
    await _tap(tester, find.text('Stop using'));
    expect(fake.sent('POST', '/api/staff-workspace/checklists/dc1/retire'), hasLength(1));
    expect(find.text('No daily checklists.'), findsOneWidget);
  });

  testWidgets('lunch staff tick an item off and get no leader controls', (tester) async {
    final fake = await _pump(tester, 'lunch_staff', const StaffPlanningScreen());
    for (final t in ['Schedule a shift', 'Cancel shift', 'Stop using', 'Add a daily checklist']) {
      expect(find.text(t), findsNothing, reason: t);
    }
    await _tap(tester, find.text('Check the freezer log'));
    expect(fake.sent('POST', '/api/staff-workspace/checklists/di1/complete'), hasLength(1));
    expect(tester.widget<CheckboxListTile>(find.byType(CheckboxListTile)).value, isTrue);
  });

  testWidgets('a superintendent chooses the school before its staff', (tester) async {
    final fake = await _pump(tester, 'superintendent', const StaffPlanningScreen(), more: {
      'GET /api/me': (_) => {'userId': 'u1', 'displayName': 'Sam Super', 'role': 'superintendent', 'membershipRole': 'superintendent', 'districtId': 'd1', 'schoolId': null},
      'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple', 'status': 'active'}, {'id': 's2', 'name': 'Oak', 'status': 'active'}]},
    });
    expect(find.text('Add a daily checklist'), findsNothing, reason: 'a checklist belongs to one school');
    await _tap(tester, find.widgetWithText(DropdownButtonFormField<String>, 'School'));
    await _tap(tester, find.text('Oak').last);
    await _tap(tester, find.widgetWithText(DropdownButtonFormField<String>, 'Staff member'));
    expect(find.textContaining('Taylor Teacher'), findsNothing, reason: 'they work at another school');
    await _tap(tester, find.text('Far Away · librarian').last);
    await tester.enterText(find.widgetWithText(TextField, 'Assignment (e.g. Morning library duty)'), 'Book fair');
    await _tap(tester, find.text('Schedule shift'));
    expect((jsonDecode(fake.sent('POST', '/api/staff-management/shifts').single.body) as Map)['schoolId'], 's2');
  });

  testWidgets('a teacher gets no second way in; lunch staff do', (tester) async {
    await _pump(tester, 'teacher', const StaffPlanningEntry());
    expect(find.text('Open shifts and checklists'), findsNothing);
    await _pump(tester, 'lunch_staff', const StaffPlanningEntry());
    expect(find.text('Open shifts and checklists'), findsOneWidget);
  });
}
