import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/main.dart';
import 'package:eduos_mobile_branding/ui/screens/co_teachers_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/driver_assignments_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/employee_checklists_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/school_assets_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/transport_work_orders_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

final server = Uri.parse('https://eduos.example.test');
const incident = '99999999-0000-4000-8000-000000000001';
final now = DateTime.now().toIso8601String();
String today() => DateTime.now().toIso8601String().substring(0, 10);

typedef Handler = Object? Function(http.Request r);

/// The role fields of /api/me as the server sends them: a vice principal's
/// session acts as 'principal' and keeps the membership in membershipRole
/// (src/auth.js authorityRole).
Map<String, Object?> meRole(String role) => {'role': role == 'vice_principal' ? 'principal' : role, 'membershipRole': role};

class FakeServer {
  FakeServer(this.routes, {required this.role, this.incidents = const [], this.canLead = false});
  final Map<String, Handler> routes;
  final String role;
  final List<Map<String, Object?>> incidents;
  final bool canLead;
  final List<http.Request> requests = [];

  List<http.Request> sent(String method, String path) => requests.where((r) => r.method == method && r.url.path == path).toList();

  http.Client client() => MockClient((r) async {
        requests.add(r);
        final key = '${r.method} ${r.url.path}';
        final common = <String, Handler>{
          'GET /api/me': (_) => {'userId': 'u1', 'displayName': 'Staff Member', ...meRole(role), 'districtId': 'd1', 'schoolId': 's1'},
          'GET /api/branding/current': (_) => {'data': {'school': {'name': 'Maple Elementary'}, 'branding': {}}},
          'GET /api/safety/status': (_) => {'data': {'incidents': incidents, 'canInitiate': false, 'canLead': canLead}},
          'GET /api/district-calendar-notices': (_) => {'data': {'notices': []}},
          'GET /api/notifications': (_) => {'data': {'unread': 0, 'items': []}},
          'GET /api/staff-management': (_) => {'data': {'absences': [], 'shifts': [], 'coverage': [], 'staffing': []}},
          'GET /api/access-reviews': (_) => {'data': {'staff': [], 'windows': []}},
          'GET /api/employee-checklists': (_) => {'data': []},
          'GET /api/school-operations/command-center': (_) => {'data': {
            'summary': [{'domain': 'health_office', 'status': 'open', 'priority': 'urgent', 'count': 2, 'urgent': 2, 'overdue': 1},
                        {'domain': 'facilities', 'status': 'open', 'priority': 'normal', 'count': 3, 'urgent': 0, 'overdue': 0}],
            'work': [{'id': 'w9', 'domain': 'facilities', 'kind': 'repair', 'status': 'open', 'priority': 'high', 'summary': 'Gym door sticks', 'escalation_level': 1, 'created_at': now}]}},
          'GET /api/health/settings': (_) => {'data': {'retentionSet': true, 'visitRetentionDays': 3650, 'physicalFormRetentionDays': 365, 'reasonCategories': ['illness', 'injury', 'other']}},
          'GET /api/health/visits': (_) => {'data': {'day': today(), 'visits': []}},
          'GET /api/school-operations/health_office': (_) => {'data': [{'id': 'w1', 'domain': 'health_office', 'kind': 'supply', 'status': 'open', 'priority': 'urgent', 'summary': 'Restock first-aid kits', 'created_at': now}]},
        };
        final handler = routes[key] ?? common[key];
        var body = handler?.call(r);
        if (body is Future) body = await body; // a handler can hold its reply (in-flight tests)
        if (body == null) return http.Response('{"error":"not_found"}', 404);
        if (body is http.Response) return body;
        // UTF-8, as the server sends it (labels carry "·").
        return http.Response(jsonEncode(body), r.method == 'POST' ? 201 : 200, headers: {'content-type': 'application/json; charset=utf-8'});
      });
}

Future<AppController> launch(WidgetTester tester, FakeServer fake) async {
  tester.view.physicalSize = const Size(800, 2600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(EduOsApp(controller: app));
  await tester.pumpAndSettle();
  return app;
}

Future<void> openTab(WidgetTester tester, String label) async {
  if (find.byType(NavigationBar).evaluate().isEmpty) return; // one tab: it's already open
  if (find.descendant(of: find.byType(NavigationBar), matching: find.text(label)).evaluate().isEmpty) {
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
  }
  await tester.tap(find.text(label).last);
  await tester.pumpAndSettle();
}

void main() {
  test('every role tab is native now', () {
    final web = [for (final e in roleTabs.entries) for (final t in e.value) if (!t.native) '${e.key}/${t.id}'];
    expect(web, isEmpty);
  });

  testWidgets('principal opens and completes a staff onboarding checklist', (tester) async {
    var open = <Map<String, Object?>>[];
    final fake = FakeServer({
      'GET /api/staff-management': (_) => {'data': {'absences': [], 'shifts': [], 'coverage': [], 'staffing': []}},
      'GET /api/access-reviews': (_) => {'data': {'staff': [
        {'membership_id': 'm1', 'user_id': 'u-teacher', 'display_name': 'Taylor Teacher', 'role': 'teacher', 'school_id': 's1', 'membership_status': 'active'}
      ], 'windows': []}},
      'GET /api/employee-checklists': (_) => {'data': open},
      'POST /api/employee-checklists': (r) {
        expect(jsonDecode(r.body), {'userId': 'u-teacher', 'kind': 'onboarding'});
        open = [{
          'id': 'check-1', 'userId': 'u-teacher', 'kind': 'onboarding', 'openedAt': now,
          'items': [
            {'key': 'identity_verified', 'done': false},
            {'key': 'background_check_on_file', 'done': false},
          ]
        }];
        return {'data': {'id': 'check-1', 'kind': 'onboarding', 'items': open.single['items']}};
      },
      'POST /api/employee-checklists/check-1/items/identity_verified/done': (_) {
        final current = open.single;
        final items = (current['items'] as List)
            .map((item) => Map<String, Object?>.from(item as Map))
            .toList();
        items[0] = {'key': 'identity_verified', 'done': true};
        open = [{...current, 'items': items}];
        return {'data': {'key': 'identity_verified', 'done': true}};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    expect(find.text('Manage staff checklists'), findsOneWidget);
    await tester.tap(find.text('Manage staff checklists'));
    await tester.pumpAndSettle();
    expect(find.byType(EmployeeChecklistsScreen), findsOneWidget);
    expect(find.text('Taylor Teacher'), findsOneWidget);
    await tester.tap(find.text('Open checklist'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/employee-checklists').single.body),
        {'userId': 'u-teacher', 'kind': 'onboarding'});
    expect(find.text('Identity verified'), findsOneWidget);
    await tester.tap(find.byType(Checkbox).first);
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/employee-checklists/check-1/items/identity_verified/done'), hasLength(1));
    expect(tester.widget<Checkbox>(find.byType(Checkbox).first).value, isTrue);
    expect(find.textContaining('do not grant or remove access'), findsOneWidget);
  });

  testWidgets('principal manages staff credentials and expiry records', (tester) async {
    final credentials = <Map<String, Object?>>[];
    final fake = FakeServer({
      'GET /api/staff-credentials': (_) => {'data': credentials},
      'GET /api/access-reviews': (_) => {'data': {'staff': [
        {'user_id': 'u-teacher', 'display_name': 'Taylor Teacher', 'role': 'teacher', 'school_id': 's1', 'membership_status': 'active'}
      ]}},
      'POST /api/staff-credentials': (r) {
        final body = jsonDecode(r.body) as Map<String, dynamic>;
        expect(body['userId'], 'u-teacher');
        expect(body['kind'], 'teaching_license');
        expect(body['expiresOn'], isA<String>());
        credentials.add({
          'id': 'cred-1', 'userId': 'u-teacher', 'name': 'Taylor Teacher',
          'kind': 'teaching_license', 'expiresOn': today(), 'daysLeft': 0, 'status': 'expiring',
        });
        return {'data': {'id': 'cred-1'}};
      },
      'POST /api/staff-credentials/cred-1/renew': (_) => {'data': {'id': 'cred-2'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.tap(find.text('Open staff credentials'));
    await tester.pumpAndSettle();
    expect(find.text('Staff credentials and certifications'), findsOneWidget);
    await tester.tap(find.text('Staff member'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Taylor Teacher').last);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Add credential'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/staff-credentials'), hasLength(1));
    expect(
      find.descendant(of: find.byType(ListTile).last, matching: find.text('Teaching licence')),
      findsOneWidget,
    );
    expect(find.text('expiring'), findsOneWidget);
    expect(find.text('Renew'), findsOneWidget);
  });

  testWidgets('principal registers and updates school equipment assets', (tester) async {
    final assets = <Map<String, Object?>>[];
    final fake = FakeServer({
      'GET /api/facilities/assets': (_) => {'data': assets},
      'POST /api/facilities/assets': (r) {
        final body = jsonDecode(r.body) as Map<String, dynamic>;
        expect(body['tag'], 'AV-001');
        expect(body['name'], 'Library projector');
        expect(body['category'], 'audio_visual');
        expect(body['location'], 'Library');
        assets.add({
          'id': 'asset-1', 'tag': body['tag'], 'name': body['name'],
          'category': body['category'], 'location': 'Library',
          'condition': 'good', 'status': 'in_service',
        });
        return {'data': {'id': 'asset-1'}};
      },
      'PATCH /api/facilities/assets/asset-1': (r) {
        final body = jsonDecode(r.body) as Map<String, dynamic>;
        assets[0] = {...assets[0], ...body};
        return {'data': assets[0]};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.tap(find.text('Open asset register'));
    await tester.pumpAndSettle();
    expect(find.byType(SchoolAssetsScreen), findsOneWidget);
    await tester.enterText(find.byWidgetPredicate((w) => w is TextField && w.decoration?.labelText == 'Asset tag'), 'AV-001');
    await tester.enterText(find.byWidgetPredicate((w) => w is TextField && w.decoration?.labelText == 'Asset name'), 'Library projector');
    await tester.enterText(find.byWidgetPredicate((w) => w is TextField && w.decoration?.labelText == 'Location (optional)'), 'Library');
    await tester.tap(find.byType(DropdownButtonFormField<String>).first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Audio / visual').last);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Add asset'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/facilities/assets'), hasLength(1));
    expect(find.text('Library projector · AV-001'), findsOneWidget);
    expect(find.text('In service'), findsOneWidget);
    expect(find.text('Update asset'), findsOneWidget);

    await tester.tap(find.text('Update asset'));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<String>).last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Retired').last);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Save changes'));
    await tester.pumpAndSettle();
    expect(find.text('Retire AV-001?'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Retire asset'));
    await tester.pumpAndSettle();
    expect(fake.sent('PATCH', '/api/facilities/assets/asset-1'), hasLength(1));
    expect(jsonDecode(fake.sent('PATCH', '/api/facilities/assets/asset-1').single.body), {'status': 'retired'});
    expect(find.text('Retired'), findsOneWidget);
    expect(find.text('Update asset'), findsNothing);
  });

  testWidgets('vice principal can manage school equipment assets', (tester) async {
    final fake = FakeServer({
      'GET /api/facilities/assets': (_) => {'data': []},
    }, role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    expect(find.text('Open asset register'), findsOneWidget);
    await tester.tap(find.text('Open asset register'));
    await tester.pumpAndSettle();
    expect(find.byType(SchoolAssetsScreen), findsOneWidget);
    expect(find.text('Add an asset'), findsOneWidget);
    expect(fake.sent('GET', '/api/facilities/assets'), hasLength(1));
  });

  testWidgets('vice principal can renew credentials without the principal-only staff list', (tester) async {
    // Audit 12 December 2026: the screen asked a vice principal's session for the
    // principal-only access review, got a 403 and showed nothing.
    final fake = FakeServer({
      'GET /api/staff-credentials': (_) => {'data': [
        {'id': 'cred-1', 'userId': 'u-teacher', 'name': 'Taylor Teacher', 'kind': 'first_aid_cpr', 'expiresOn': today(), 'daysLeft': 0, 'status': 'expiring'}
      ]},
    }, role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    final before = fake.sent('GET', '/api/access-reviews').length;
    await tester.tap(find.text('Open staff credentials'));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/access-reviews'), hasLength(before));
    expect(find.text('First aid / CPR'), findsOneWidget);
    expect(find.text('Renew'), findsOneWidget);
    expect(find.text('Add credential'), findsNothing);
    expect(find.text('Your principal adds new credential records.'), findsOneWidget);
  });

  testWidgets('teacher can view own credentials but cannot manage them', (tester) async {
    final fake = FakeServer({
      'GET /api/staff-credentials': (_) => {'data': [
        {'id': 'cred-1', 'kind': 'first_aid_cpr', 'expiresOn': today(), 'daysLeft': 0, 'status': 'expiring'}
      ]},
    }, role: 'teacher');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.tap(find.text('Open staff credentials'));
    await tester.pumpAndSettle();
    expect(find.text('My credentials'), findsOneWidget);
    expect(find.text('First aid / CPR'), findsOneWidget);
    expect(find.text('Add credential'), findsNothing);
    expect(find.text('Renew'), findsNothing);
  });

  testWidgets('vice principal does not see the employee checklist workspace', (tester) async {
    final fake = FakeServer({
      'GET /api/staff-management': (_) => {'data': {'absences': [], 'shifts': [], 'coverage': [], 'staffing': []}},
    }, role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    expect(find.text('Manage staff checklists'), findsNothing);
  });

  testWidgets('nurse: health-office queue never sends free-text details; completes a task', (tester) async {
    final fake = FakeServer({
      'POST /api/school-operations/health_office': (_) => {'data': {'id': 'w2'}},
      'POST /api/school-operations/health_office/w1/status': (_) => {'data': {'ok': true}},
    }, role: 'nurse');
    await launch(tester, fake);
    await tester.tap(find.text('Open the work queue'));
    await tester.pumpAndSettle();
    expect(find.text('School Nurse Console'), findsOneWidget);
    expect(find.text('Restock first-aid kits'), findsOneWidget);
    expect(find.widgetWithText(TextField, 'Details (optional)'), findsNothing);
    expect(find.text('Escalate'), findsNothing, reason: 'only leaders escalate');
    await tester.enterText(find.widgetWithText(TextField, 'Summary'), 'Vision screening room setup');
    await tester.tap(find.text('Add work item'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/school-operations/health_office').single.body),
        {'kind': 'supply', 'priority': 'normal', 'summary': 'Vision screening room setup'});
    await tester.tap(find.text('Complete'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/school-operations/health_office/w1/status').single.body), {'status': 'completed'});
  });

  testWidgets('assignment owner adds and removes a co-teacher online', (tester) async {
    var current = <Map<String, Object?>>[];
    final fake = FakeServer({
      'GET /api/assignments/a1/co-teachers': (_) => {'data': current},
      'GET /api/comms/contacts': (_) => {'data': [
        {'user_id': 'u-r', 'name': 'Ms Rivera', 'role': 'teacher', 'student_id': null},
        {'user_id': 'u-g', 'name': 'A Guardian', 'role': 'parent', 'student_id': 's-a'},
      ], 'more': false},
      'POST /api/assignments/a1/co-teachers': (_) { current = [{'userId': 'u-r', 'name': 'Ms Rivera'}]; return {'data': current}; },
      'DELETE /api/assignments/a1/co-teachers/u-r': (_) { current = []; return {'data': current}; },
    }, role: 'teacher');
    await launch(tester, fake);
    Navigator.of(tester.element(find.byType(Scaffold).first)).push(MaterialPageRoute<void>(builder: (_) => const CoTeachersScreen(assignmentId: 'a1', title: 'Essay')));
    await tester.pumpAndSettle();
    expect(find.text('No co-teachers yet.'), findsOneWidget);
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    expect(find.text('A Guardian'), findsNothing);
    await tester.tap(find.text('Ms Rivera').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Add'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/assignments/a1/co-teachers').single.body), {'userId': 'u-r'});
    await tester.tap(find.byTooltip('Remove Ms Rivera'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Remove').last);
    await tester.pumpAndSettle();
    expect(fake.sent('DELETE', '/api/assignments/a1/co-teachers/u-r'), hasLength(1));
    expect(find.text('No co-teachers yet.'), findsOneWidget);
  });

  testWidgets('vice principal: operations across domains, escalate; attendance today', (tester) async {
    final fake = FakeServer({
      'POST /api/school-operations/facilities/w9/escalate': (_) => {'data': {'ok': true}},
      'POST /api/school-operations/meal_service': (_) => {'data': {'id': 'w3'}},
      'GET /api/attendance/day': (r) {
        expect(r.url.queryParameters['date'], 'today', reason: "the school's day, not this device's");
        return {'data': {'date': today(), 'counts': {'present': 411, 'absent': 1, 'tardy': 0, 'excused': 0},
          'exceptions': [{'student_id': 's1', 'status': 'absent', 'display_name': 'Bob B'}]}};
      },
    }, role: 'vice_principal');
    await launch(tester, fake);
    expect(find.text('Vice Principal Operations'), findsOneWidget);
    expect(find.textContaining('Facilities · repair · high · escalated ×1'), findsOneWidget);
    await tester.tap(find.text('Escalate'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/school-operations/facilities/w9/escalate'), hasLength(1));

    await tester.tap(find.text('Facilities').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Meal service').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Summary'), 'Dish machine leaking');
    await tester.enterText(find.widgetWithText(TextField, 'Details (optional)'), 'Back left corner');
    await tester.tap(find.text('Add work item'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/school-operations/meal_service').single.body),
        {'kind': 'supply', 'priority': 'normal', 'summary': 'Dish machine leaking', 'details': 'Back left corner'});

    await openTab(tester, 'Attendance');
    expect(find.text('Bob B'), findsOneWidget);
    expect(find.text('411'), findsOneWidget, reason: 'counts come from the server, not from a downloaded list');
    expect(find.text('No tardies marked today.'), findsOneWidget);
    expect(fake.sent('GET', '/api/attendance'), isEmpty, reason: 'no full attendance download');
  });

  Map<String, Object?> dayPage(int offset, {required int pages}) => {'data': {
        'date': today(), 'counts': {'present': 10, 'absent': pages, 'tardy': 0, 'excused': 0},
        'exceptions': [{'student_id': 's$offset', 'status': 'absent', 'display_name': 'Student ${offset.toString().padLeft(2, '0')}'}],
        'page': {'limit': 1, 'offset': offset, 'nextOffset': offset + 1 < pages ? offset + 1 : null}}};

  testWidgets('attendance today fetches every page, with no ceiling', (tester) async {
    final fake = FakeServer({
      'GET /api/attendance/day': (r) => dayPage(int.tryParse(r.url.queryParameters['offset'] ?? '0') ?? 0, pages: 30),
    }, role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Attendance');
    expect(fake.sent('GET', '/api/attendance/day'), hasLength(30), reason: 'all 30 pages, past the old 20-page stop');
    expect(find.textContaining("the rest didn't load"), findsNothing);
  });

  testWidgets('attendance today says so when a later page fails, instead of stopping short silently', (tester) async {
    final fake = FakeServer({
      'GET /api/attendance/day': (r) {
        final offset = int.tryParse(r.url.queryParameters['offset'] ?? '0') ?? 0;
        if (offset == 2) return http.Response('{"error":"unavailable"}', 503);
        return dayPage(offset, pages: 5);
      },
    }, role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Attendance');
    expect(find.text('Student 00'), findsOneWidget);
    expect(find.text('Student 01'), findsOneWidget);
    expect(find.textContaining("Showing 2 of 5 students who weren't present; the rest didn't load."), findsOneWidget);
  });

  testWidgets('going back to a tab shows it at once and refreshes it in the background', (tester) async {
    var loads = 0;
    final fake = FakeServer({
      'GET /api/attendance/day': (_) {
        loads++;
        return {'data': {'date': today(), 'counts': {'present': loads, 'absent': 1}, 'exceptions': [{'student_id': 's1', 'status': 'absent', 'display_name': 'Bob B'}]}};
      },
    }, role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Attendance');
    expect(loads, 1);
    await openTab(tester, 'Operations');
    await tester.tap(find.text('Attendance').last);
    await tester.pump();
    expect(find.text('Bob B'), findsOneWidget, reason: 'shown straight away, no spinner');
    expect(find.byType(CircularProgressIndicator), findsNothing);
    await tester.pumpAndSettle();
    expect(loads, 2, reason: 'and refreshed in the background');
    expect(find.text('2'), findsOneWidget, reason: 'with the fresh numbers');
  });

  testWidgets('librarian: scanner check-in returns the active loan; checkout looks up the borrower card', (tester) async {
    final fake = FakeServer({
      'GET /api/library/inventory': (_) => {'data': [
        {'id': 'i1', 'barcode': '3900001', 'title': 'Charlotte\'s Web'},
        {'id': 'i2', 'barcode': '3900002', 'title': 'Holes'},
      ]},
      'GET /api/library/loans': (_) => {'data': [{'id': 'l1', 'item_id': 'i1', 'title': 'Charlotte\'s Web', 'barcode': '3900001', 'due_at': now, 'returned_at': null, 'overdue': true}]},
      'GET /api/library/summary': (_) => {'data': {'totals': {'titles': 2, 'copies': 2, 'available': 1}}},
      'POST /api/library/loans/l1/return': (_) => {'data': {'ok': true}},
      'POST /api/library/borrower-cards/lookup': (_) => {'data': {'borrowerUserId': 'aaaaaaaa-0000-4000-8000-000000000001'}},
      'POST /api/library/loans/checkout': (_) => {'data': {'id': 'l2'}},
    }, role: 'librarian');
    await launch(tester, fake);
    expect(find.text('Overdue'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Book barcode for check-in'), '0000000');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(find.text('No matching book barcode in this school\'s inventory.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Book barcode for check-in'), '3900001');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/library/loans/l1/return').single.body), {'disposition': 'returned'});
    expect(find.text('Returned: Charlotte\'s Web'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextField, 'Book barcode for checkout'), '3900002');
    await tester.enterText(find.widgetWithText(TextField, 'Borrower card or account ID'), 'CARD-7781');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/library/borrower-cards/lookup').single.body), {'barcode': 'CARD-7781'});
    final out = jsonDecode(fake.sent('POST', '/api/library/loans/checkout').single.body) as Map;
    expect(out['itemId'], 'i2');
    expect(out['borrowerUserId'], 'aaaaaaaa-0000-4000-8000-000000000001');
    final due = DateTime.parse(out['dueAt'] as String).toLocal();
    expect(due.difference(DateUtils.dateOnly(DateTime.now())).inDays, 14);
    expect(find.text('Checked out: Holes'), findsOneWidget);
  });

  testWidgets('librarian renews a loan from the desk; an overdue one gets no button', (tester) async {
    final fake = FakeServer({
      'GET /api/library/inventory': (_) => {'data': []},
      'GET /api/library/loans': (_) => {'data': [
        {'id': 'l1', 'item_id': 'i1', 'title': 'Holes', 'barcode': '3900001', 'due_at': now, 'returned_at': null, 'overdue': false},
        {'id': 'l2', 'item_id': 'i2', 'title': 'Hatchet', 'barcode': '3900002', 'due_at': now, 'returned_at': null, 'overdue': true},
      ]},
      'GET /api/library/summary': (_) => {'data': {'totals': {}}},
      'POST /api/library/loans/l1/renew': (_) => {'data': {'id': 'l1', 'due_at': '2030-03-04T12:00:00Z', 'renewal_count': 1}},
    }, role: 'librarian');
    await launch(tester, fake);
    final button = find.byTooltip('Renew Holes');
    await tester.ensureVisible(button);
    expect(find.byIcon(Icons.autorenew), findsOneWidget);
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/library/loans/l1/renew'), hasLength(1));
  });

  testWidgets('SRO: limited workspace during an incident records their status', (tester) async {
    final fake = FakeServer({
      'GET /api/safety/incidents/$incident/sro-status': (_) => {'data': {'updates': [
        {'status': 'notified', 'officerName': 'Ofc. Diaz', 'unit': null, 'recordedAt': now}]}},
      'POST /api/safety/incidents/$incident/sro-status': (_) => {'data': {'ok': true}},
    }, role: 'sro', incidents: [
      {'id': incident, 'status': 'active', 'kind': 'lockdown', 'isDrill': false, 'schoolName': 'Maple Elementary', 'startedAt': now, 'message': 'Lock doors.'}
    ]);
    await launch(tester, fake);
    expect(find.text('SRO incident workspace'), findsOneWidget);
    expect(find.textContaining('Latest status: Notified · Ofc. Diaz'), findsOneWidget);
    expect(find.textContaining('does not show student rosters'), findsOneWidget);
    expect(find.text('All clear'), findsNothing, reason: 'no leader actions');
    await tester.enterText(find.widgetWithText(TextField, 'Officer name (optional)'), 'Ofc. Diaz');
    await tester.tap(find.text('Update SRO status'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/safety/incidents/$incident/sro-status').single.body),
        {'status': 'responding', 'officerName': 'Ofc. Diaz'});
  });

  testWidgets('SRO: an assigned officer sees the assignment and acknowledges it', (tester) async {
    final timeline = [
      {'type': 'sro_assignment', 'sroUserId': 'o1', 'assignedBy': 'p1', 'note': 'North doors', 'at': now}
    ];
    final fake = FakeServer({
      'GET /api/safety/incidents/$incident/sro-status': (_) => {'data': {'updates': []}},
      'GET /api/safety/incidents/$incident/sro-assignment': (_) => {'data': {'officers': [], 'timeline': timeline}},
      'POST /api/safety/incidents/$incident/sro-assignment-response': (_) {
        timeline.add({'type': 'sro_assignment_response', 'sroUserId': 'o1', 'response': 'acknowledged', 'at': now});
        return {'data': {'response': 'acknowledged'}};
      },
    }, role: 'sro', incidents: [
      {'id': incident, 'status': 'active', 'kind': 'lockdown', 'isDrill': false, 'schoolName': 'Maple Elementary', 'startedAt': now, 'message': 'Lock doors.'}
    ]);
    await launch(tester, fake);
    expect(find.textContaining('assigned to this alert: North doors'), findsOneWidget);
    expect(find.text('Assign officer'), findsNothing, reason: 'only the principal assigns');
    await tester.ensureVisible(find.text('Acknowledge'));
    await tester.tap(find.text('Acknowledge'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/safety/incidents/$incident/sro-assignment-response').single.body), {'response': 'acknowledged'});
    expect(find.textContaining('You acknowledged this assignment'), findsOneWidget);
    expect(find.text('Decline'), findsNothing);
  });

  for (final role in ['principal', 'vice_principal']) {
    testWidgets('$role: sees who is assigned; only the principal assigns', (tester) async {
      final fake = FakeServer({
        'GET /api/safety/incidents/$incident/sro-assignment': (_) => {'data': {
          'officers': [{'userId': 'o1', 'name': 'Officer Diaz'}, {'userId': 'o2', 'name': 'Officer Lee'}],
          'timeline': [
            {'type': 'sro_assignment', 'sroUserId': 'o2', 'note': null, 'at': now},
            {'type': 'sro_assignment_response', 'sroUserId': 'o2', 'response': 'declined', 'at': now},
          ]}},
        'POST /api/safety/incidents/$incident/sro-assignment': (_) => {'data': {'status': 'assigned'}},
      }, role: role, canLead: true, incidents: [
        {'id': incident, 'status': 'active', 'kind': 'lockdown', 'isDrill': false, 'schoolName': 'Maple Elementary', 'startedAt': now, 'message': 'Lock doors.'}
      ]);
      await launch(tester, fake);
      await tester.scrollUntilVisible(find.textContaining('Officer Lee · Declined'), 300, scrollable: find.byType(Scrollable).first);
      if (role != 'principal') {
        expect(find.text('Assign officer'), findsNothing);
        return;
      }
      await tester.ensureVisible(find.text('Assign officer'));
      await tester.pumpAndSettle();
      await tester.enterText(find.widgetWithText(TextField, 'Note for the officer (optional, no student details)'), 'North doors');
      await tester.tap(find.text('Assign officer'));
      await tester.pumpAndSettle();
      expect(jsonDecode(fake.sent('POST', '/api/safety/incidents/$incident/sro-assignment').single.body), {'sroUserId': 'o1', 'note': 'North doors'});
    });
  }

  testWidgets('superintendent: nodes overview and ending a failover', (tester) async {
    final fake = FakeServer({
      'GET /api/eden/tier': (_) => {'data': {'tier': 'district'}},
      'GET /api/eden/admin/overview': (_) => {'data': {
        'hub': {'rootFingerprint': 'ab:cd', 'districtCertExpires': now},
        'nodes': [
          {'id': 'n1', 'school_name': 'Maple', 'name': 'node-1', 'version': '37.4.0', 'online': false, 'status': 'active', 'last_seen_at': now, 'partner_node_id': 'n2'},
          {'id': 'n2', 'school_name': 'Oak', 'name': 'node-2', 'version': '37.4.0', 'online': true, 'status': 'active', 'last_seen_at': now, 'partner_node_id': 'n1'},
        ],
        'failovers': [{'id': 'f1', 'school_name': 'Maple', 'partner_node_id': 'n2', 'status': 'active', 'expires_at': now, 'authorized_by_name': 'Supt One'}],
        'schools': [], 'bundles': [], 'inbound': []}},
      'POST /api/eden/admin/failovers/f1/end': (_) => {'data': {'ok': true}},
      'GET /api/home': (_) => {'data': {'schools': 2, 'students': 10}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Nodes');
    expect(find.text('1 of 2 school nodes online'), findsOneWidget);
    expect(find.textContaining('Oak is covering'), findsOneWidget);
    await tester.tap(find.text('End failover'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('End failover').last);
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/eden/admin/failovers/f1/end'), hasLength(1));
  });

  testWidgets('nurse: check a learner in, write notes, check out; nothing waits offline', (tester) async {
    var visits = <Map<String, Object?>>[];
    final visit = {'id': 'v1', 'studentId': 's-a', 'student': 'Alice A', 'arrivedAt': now, 'reasonCategory': 'illness', 'outcome': null, 'leftAt': null,
      'assessment': null, 'careGiven': null, 'familyNote': null, 'updatedAt': now, 'versions': 0};
    var offline = false;
    final fake = FakeServer({
      'GET /api/health/visits': (_) => {'data': {'day': today(), 'visits': visits}},
      'GET /api/health/students': (r) => {'data': [{'id': 's-a', 'name': 'Alice A', 'grade': '3', 'studentNumber': 'S1-A', 'openVisitId': null}]},
      'POST /api/health/visits': (_) { visits = [visit]; return {'data': visit}; },
      'GET /api/health/visits/v1': (_) => {'data': visit},
      'PATCH /api/health/visits/v1': (_) => offline ? throw http.ClientException('network down') : {'data': visit},
      'POST /api/health/visits/v1/checkout': (_) { visit['outcome'] = 'sent_home'; visit['leftAt'] = now; return {'data': visit}; },
    }, role: 'nurse');
    final app = await launch(tester, fake);
    expect(find.text('Check a learner in'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Name or student number'), 'Ali');
    await tester.tap(find.text('Find'));
    await tester.pumpAndSettle();
    await tester.tap(find.bySemanticsLabel('Check in Alice A'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/health/visits').single.body), {'studentId': 's-a', 'reasonCategory': 'illness'});
    expect(find.text('Today (1)'), findsOneWidget);
    await tester.tap(find.text('Alice A'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Nurse notes (only nurses see these)'), 'Temp 38.9');
    await tester.enterText(find.widgetWithText(TextField, 'Note to the family'), 'Please pick her up.');
    // Offline: the save says so and nothing is queued.
    offline = true;
    await tester.tap(find.text('Save notes'));
    await tester.pumpAndSettle();
    expect(find.textContaining('wasn\'t saved'), findsOneWidget);
    expect(await app.queue.counts(app.queueOwner), (0, 0), reason: 'health records never wait in the offline queue');
    offline = false;
    ScaffoldMessenger.of(tester.element(find.text('Save notes'))).removeCurrentSnackBar();
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Sent home').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Check out'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PATCH', '/api/health/visits/v1').last.body),
        {'updatedAt': now, 'assessment': 'Temp 38.9', 'familyNote': 'Please pick her up.'},
        reason: 'send the opened version and only fields the nurse changed');
    expect(jsonDecode(fake.sent('POST', '/api/health/visits/v1/checkout').single.body), {'outcome': 'sent_home'});
    expect(find.text('Sent home'), findsOneWidget, reason: 'back on the day list');
  });

  testWidgets('nurse: a visit that can\'t be opened says why and offers Retry, never an endless spinner', (tester) async {
    final semantics = tester.ensureSemantics();
    final visit = {'id': 'v1', 'studentId': 's-a', 'student': 'Alice A', 'arrivedAt': now, 'reasonCategory': 'illness', 'outcome': null, 'leftAt': null,
      'assessment': 'Temp 38.9', 'careGiven': null, 'familyNote': null, 'updatedAt': now, 'versions': 0};
    Object? Function() answer = () => throw http.ClientException('network down');
    final fake = FakeServer({
      'GET /api/health/visits': (_) => {'data': {'day': today(), 'visits': [visit]}},
      'GET /api/health/visits/v1': (_) => answer(),
    }, role: 'nurse');
    await launch(tester, fake);
    await tester.tap(find.text('Alice A'));
    await tester.pumpAndSettle();
    const offline = 'You\'re offline. Health records need a connection.';
    expect(find.text(offline), findsOneWidget);
    expect(tester.getSemantics(find.text(offline)), isSemantics(isLiveRegion: true), reason: 'a screen reader hears it');
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(find.byType(TextField), findsNothing, reason: 'no blank notes to type over the real ones');

    answer = () => http.Response('{"error":"nurses_only"}', 403);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('You don\'t have access to this visit.'), findsOneWidget);

    answer = () => http.Response('{"error":"unavailable"}', 503);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('Couldn\'t open the visit.'), findsOneWidget);

    // A network's sign-in page answers 200 with something that isn't an answer.
    answer = () => http.Response('<html>', 200);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('Couldn\'t open the visit.'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsNothing);

    answer = () => {'data': visit};
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('Temp 38.9'), findsOneWidget);
    expect(find.text('Retry'), findsNothing);
    expect(fake.sent('GET', '/api/health/visits/v1'), hasLength(5));
    semantics.dispose();
  });

  testWidgets('nurse: until the district sets retention, no visits can be recorded', (tester) async {
    final fake = FakeServer({'GET /api/health/settings': (_) => {'data': {'retentionSet': false, 'physicalFormRetentionDays': null, 'reasonCategories': ['illness']}}}, role: 'nurse');
    await launch(tester, fake);
    expect(find.textContaining('hasn\'t set how long health records are kept'), findsOneWidget);
    expect(find.text('Check a learner in'), findsNothing);
    expect(find.text('Open the work queue'), findsOneWidget);
  });

  testWidgets('nurse: write a care plan, then activate it so the family is asked to review it', (tester) async {
    final plans = <Map<String, Object?>>[];
    final fake = FakeServer({
      'GET /api/health/students': (r) => {'data': [{'id': 's-a', 'name': 'Alice A', 'grade': '3', 'studentNumber': 'S1-A', 'openVisitId': null}]},
      'GET /api/health/students/s-a/care-plans': (_) => {'data': plans},
      'POST /api/health/students/s-a/care-plans': (r) {
        plans.add({...jsonDecode(r.body) as Map<String, Object?>, 'id': 'cp1', 'status': 'draft', 'sharedWithStaff': false});
        return {'data': plans.last};
      },
      'POST /api/health/care-plans/cp1/status': (r) { plans.last['status'] = 'active'; return {'data': {'id': 'cp1', 'status': 'active'}}; },
      'GET /api/health/students/s-a/reads': (_) => {'data': [{'user': 'Teacher One', 'role': 'teacher', 'recordType': 'card_list', 'rows': 1, 'readAt': '2026-12-01T15:00:00Z'}]},
    }, role: 'nurse');
    await launch(tester, fake);
    await tester.enterText(find.widgetWithText(TextField, 'Name or student number'), 'Ali');
    await tester.tap(find.text('Find'));
    await tester.pumpAndSettle();
    await tester.tap(find.bySemanticsLabel('Care plans for Alice A'));
    await tester.pumpAndSettle();
    expect(find.text('No care plans yet.'), findsOneWidget);
    await tester.tap(find.text('New care plan'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Condition, in plain words'), 'Severe peanut allergy');
    await tester.enterText(find.widgetWithText(TextField, 'What to do'), 'Use her EpiPen, call 911.');
    await tester.enterText(find.widgetWithText(TextField, 'Clinical details (nurses and the family only)'), 'Confirmed by her allergist.');
    await tester.tap(find.text('Save plan'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/health/students/s-a/care-plans').single.body),
        {'planType': 'allergy', 'conditionName': 'Severe peanut allergy', 'whatToDo': 'Use her EpiPen, call 911.', 'medicineLocation': '', 'whoToCall': '',
         'clinicalText': 'Confirmed by her allergist.'});
    expect(find.text('Draft'), findsOneWidget);
    await tester.tap(find.bySemanticsLabel('Activate Severe peanut allergy'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/health/care-plans/cp1/status').single.body), {'status': 'active'});
    expect(find.text('Waiting for the family'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Who read these records'), 200, scrollable: find.byType(Scrollable).last);
    await tester.tap(find.text('Who read these records'));
    await tester.pumpAndSettle();
    expect(find.text('Teacher One (Teacher)'), findsOneWidget);
    expect(find.textContaining('Card list'), findsOneWidget);
  });

  // TRN-02 (0.6): driver assignment and weekly plans. The API's own tests
  // (transport-driver-assignment, transport-driver-schedules) prove who may write.
  Map<String, Handler> transportRoutes(List<Map<String, Object?>> routes, List<Map<String, Object?>> plans) => {
        'GET /api/transport/today': (_) => {'data': {'routes': [
          {'id': 'rt1', 'name': 'North', 'bus_label': 'Bus 12', 'direction': 'am', 'school_id': 's1', 'school_name': 'Maple Elementary',
           'driver_name': 'Dana Driver', 'run': null, 'stops': [], 'counts': {'onBoard': 0, 'expected': 3, 'alighted': 0, 'notRiding': 0}}
        ], 'riders': []}},
        'GET /api/transport/routes': (_) => {'data': routes},
        'GET /api/transport/substitute-handoffs': (_) => {'data': []},
        'GET /api/substitute-coverage/shifts': (_) => {'data': []},
        'GET /api/transport/driver-schedules': (_) => {'data': plans},
        'GET /api/users': (r) {
          expect(r.url.queryParameters['role'], 'driver');
          return {'data': [
            {'id': 'u-d1', 'displayName': 'Dana Driver', 'status': 'active', 'memberships': [{'role': 'driver', 'schoolId': 's1', 'status': 'active'}]},
            {'id': 'u-d2', 'displayName': 'Sam Spare', 'status': 'active', 'memberships': [{'role': 'driver', 'schoolId': 's1', 'status': 'active'}]},
            {'id': 'u-d3', 'displayName': 'Other School Driver', 'status': 'active', 'memberships': [{'role': 'driver', 'schoolId': 's2', 'status': 'active'}]},
            {'id': 'u-d4', 'displayName': 'Left Driver', 'status': 'active', 'memberships': [{'role': 'driver', 'schoolId': 's1', 'status': 'inactive'}]},
          ]};
        },
      };

  const orders = [
    {'id': 'w1', 'school_id': 's1', 'school_name': 'Maple Elementary',
      'bus_label': 'Bus 12', 'title': 'Replace mirror', 'detail': 'Damaged glass',
      'status': 'open', 'opened_at': '2026-12-20T12:00:00Z'},
    {'id': 'w2', 'school_id': 's1', 'school_name': 'Maple Elementary',
      'bus_label': 'Bus 12', 'title': 'Renew seat cover', 'status': 'done',
      'resolution': 'Cover fitted', 'opened_at': '2026-12-20T12:00:00Z',
      'closed_at': '2026-12-21T12:00:00Z'},
    {'id': 'w3', 'school_id': 's2', 'school_name': 'Other School',
      'bus_label': 'Bus 9', 'title': 'Other school task', 'status': 'cancelled'},
  ];

  testWidgets('TRN-07 principal reads maintenance records, never another school or a write', (tester) async {
    final fake = FakeServer({
      ...transportRoutes([], []),
      'GET /api/transport/work-orders': (_) => {'data': orders},
      'GET /api/branding/current': (_) => {'data': {
        'school': {'name': 'Maple Elementary'}, 'branding': {},
        'preferences': {'textSize': 'larger', 'theme': 'high_contrast',
          'reduceMotion': true, 'readingSpacing': true},
      }},
    }, role: 'principal');
    await launch(tester, fake);
    tester.view.physicalSize = const Size(390, 1300);
    await tester.pumpAndSettle();
    await openTab(tester, 'Transport');
    final button = find.widgetWithText(FilledButton, 'View bus maintenance');
    expect(button, findsOneWidget);
    expect(tester.getSize(button).height, greaterThanOrEqualTo(44));
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(find.byType(TransportWorkOrdersScreen), findsOneWidget);
    expect(find.text('Replace mirror'), findsOneWidget);
    expect(find.text('Damaged glass'), findsOneWidget);
    expect(find.text('Renew seat cover'), findsOneWidget);
    expect(find.text('Resolution: Cover fitted'), findsOneWidget);
    expect(find.text('Other school task'), findsNothing);
    expect(find.text('Some records could not be shown.'), findsOneWidget);
    expect(fake.sent('GET', '/api/transport/work-orders'), hasLength(1));
    expect(fake.sent('POST', '/api/transport/work-orders'), isEmpty);
    expect(tester.takeException(), isNull);
  });

  testWidgets('TRN-07 superintendent retries a refused read, then sees district schools', (tester) async {
    var refused = true;
    final fake = FakeServer({
      ...transportRoutes([], []),
      'GET /api/transport/work-orders': (_) => refused
          ? http.Response('{"error":"forbidden"}', 403)
          : {'data': orders},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Transport');
    await tester.tap(find.text('View bus maintenance'));
    await tester.pumpAndSettle();
    expect(find.text('Retry'), findsOneWidget);
    expect(find.text('Replace mirror'), findsNothing);
    refused = false;
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('Replace mirror'), findsOneWidget);
    expect(find.text('Other school task'), findsOneWidget);
    expect(fake.sent('GET', '/api/transport/work-orders'), hasLength(2));
    expect(fake.requests.where((r) => r.url.path.startsWith('/api/transport/work-orders') && r.method != 'GET'), isEmpty);
  });

  testWidgets('TRN-07 vice principal receives an honest empty record list', (tester) async {
    final fake = FakeServer({
      ...transportRoutes([], []),
      'GET /api/transport/work-orders': (_) => {'data': []},
    }, role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Transport');
    await tester.tap(find.text('View bus maintenance'));
    await tester.pumpAndSettle();
    expect(find.text('No maintenance work orders are available.'), findsOneWidget);
    expect(fake.sent('GET', '/api/transport/work-orders'), hasLength(1));
    expect(tester.takeException(), isNull);
  });

  testWidgets('TRN-07 teacher cannot read even when maintenance screen is pushed', (tester) async {
    final fake = FakeServer({
      'GET /api/transport/work-orders': (_) => {'data': orders},
    }, role: 'teacher');
    await launch(tester, fake);
    expect(find.text('View bus maintenance'), findsNothing);
    tester.state<NavigatorState>(find.byType(Navigator).first).push(MaterialPageRoute<void>(
      builder: (_) => const TransportWorkOrdersScreen(),
    ));
    await tester.pumpAndSettle();
    expect(find.text('This record is not available in your current profile.'), findsOneWidget);
    expect(find.text('Replace mirror'), findsNothing);
    expect(fake.sent('GET', '/api/transport/work-orders'), isEmpty);
  });

  testWidgets('school-day coverage uses an assigned shift at the route school and omits blank notes', (tester) async {
    final fake = FakeServer({
      ...transportRoutes([
        {'id': 'rt1', 'name': 'North', 'bus_label': 'Bus 12', 'direction': 'am', 'school_id': 's1', 'status': 'active'}
      ], []),
      'GET /api/substitute-coverage/shifts': (r) {
        expect(r.url.queryParameters, {'mode': 'all'});
        return {'data': [
          for (final school in ['s1', 's2'])
            {'id': 'shift-$school', 'schoolId': school, 'status': 'assigned', 'roleNeeded': 'bus_driver',
             'shiftDate': '2026-12-22', 'shiftWindow': 'full_day', 'substituteUserId': 'u-d2', 'locationLabel': school}
        ]};
      },
      'GET /api/transport/substitute-handoffs': (_) => {'data': [
        {'id': 'h1', 'route_id': 'rt1', 'substitute_user_id': 'u-d2', 'service_date': '2026-12-21', 'status': 'active'},
        {'id': 'h2', 'route_id': 'rt1', 'substitute_user_id': 'u-d2', 'service_date': '2026-12-20', 'status': 'ended'},
      ]},
      'POST /api/transport/routes/rt1/substitute-handoff': (_) => {'data': {'id': 'h3'}},
      'POST /api/transport/substitute-handoffs/h1/end': (_) => {'data': {'status': 'revoked'}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Transport');
    await tester.tap(find.text('Manage bus drivers'));
    await tester.pumpAndSettle();
    Future<void> tap(Finder target) async {
      await tester.ensureVisible(target);
      await tester.tap(target);
      await tester.pumpAndSettle();
    }
    expect(find.text('End handoff'), findsOneWidget);
    await tap(find.text('Revoke handoff'));
    expect(jsonDecode(fake.sent('POST', '/api/transport/substitute-handoffs/h1/end').single.body), {'status': 'revoked'});
    await tap(find.text('Route to cover'));
    await tap(find.textContaining('Maple Elementary · Bus 12 · North').last);
    await tap(find.text('Assigned bus driver shift'));
    expect(find.textContaining('full day · s2'), findsNothing);
    await tap(find.textContaining('Sam Spare · full day · s1').last);
    await tester.enterText(find.byType(TextField).last, '   ');
    await tap(find.text('Create handoff'));
    expect(jsonDecode(fake.sent('POST', '/api/transport/routes/rt1/substitute-handoff').single.body), {'shiftId': 'shift-s1'});
  });

  testWidgets('principal changes a route driver and proposes a weekly plan, but cannot approve it', (tester) async {
    final routes = [
      {'id': 'rt1', 'name': 'North', 'bus_label': 'Bus 12', 'direction': 'am', 'school_id': 's1', 'driver_user_id': 'u-d1', 'driver_name': 'Dana Driver', 'status': 'active'}
    ];
    final plans = <Map<String, Object?>>[];
    final fake = FakeServer({
      ...transportRoutes(routes, plans),
      'PUT /api/transport/routes/rt1/driver': (r) {
        routes[0] = {...routes[0], 'driver_user_id': 'u-d2', 'driver_name': 'Sam Spare'};
        return {'data': {'id': 'rt1', 'driverUserId': 'u-d2', 'changed': true}};
      },
      'POST /api/transport/driver-schedules': (r) {
        plans.add({'id': 'ds1', 'school_id': 's1', 'route_id': 'rt1', 'route_name': 'North', 'bus_label': 'Bus 12', 'weekday': 3, 'direction': 'am',
          'driver_user_id': 'u-d2', 'status': 'proposed'});
        return {'data': plans.single};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Transport');
    await tester.tap(find.text('Manage bus drivers'));
    await tester.pumpAndSettle();
    expect(find.byType(DriverAssignmentsScreen), findsOneWidget);
    expect(find.text('Bus 12 · North'), findsOneWidget);

    await tester.tap(find.byType(DropdownButtonFormField<String?>).first);
    await tester.pumpAndSettle();
    // Only active drivers at the route's school are offered.
    expect(find.text('Other School Driver'), findsNothing);
    expect(find.text('Left Driver'), findsNothing);
    await tester.tap(find.text('Sam Spare').last);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(OutlinedButton, 'Save driver'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PUT', '/api/transport/routes/rt1/driver').single.body), {'driverUserId': 'u-d2'});
    expect(find.text('Morning · driven by Sam Spare'), findsOneWidget);

    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Send for approval'));
    await tester.tap(find.byType(DropdownButtonFormField<int>).first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Wednesday').last);
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<String?>).last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Sam Spare').last);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Send for approval'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/transport/driver-schedules').single.body), {'routeId': 'rt1', 'weekday': 3, 'driverUserId': 'u-d2'});
    expect(find.text('Wednesday · Bus 12 · North'), findsOneWidget);
    expect(find.text('Waiting for approval'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsOneWidget);
  });

  testWidgets('superintendent sees a coverage refusal, checks coverage by counts, then approves a plan', (tester) async {
    final routes = [
      {'id': 'rt1', 'name': 'North', 'bus_label': 'Bus 12', 'direction': 'am', 'school_id': 's1', 'driver_user_id': null, 'driver_name': null, 'status': 'active'}
    ];
    final plans = [
      {'id': 'ds1', 'school_id': 's1', 'route_id': 'rt1', 'route_name': 'North', 'bus_label': 'Bus 12', 'weekday': 1, 'direction': 'am',
        'driver_user_id': 'u-d1', 'status': 'proposed'}
    ];
    var refuse = true;
    final fake = FakeServer({
      ...transportRoutes(routes, plans),
      'POST /api/transport/driver-schedules/ds1/decision': (r) {
        if (refuse) {
          refuse = false;
          return http.Response('{"error":"coverage_gaps","gaps":[{"gap":"no_driver"}]}', 409, headers: {'content-type': 'application/json'});
        }
        plans[0] = {...plans[0], 'status': 'approved'};
        return {'data': plans[0]};
      },
      'GET /api/transport/driver-schedules/coverage': (r) {
        expect(r.url.queryParameters, {'weekday': '1', 'schoolId': 's1'});
        return {'data': {'schoolId': 's1', 'weekday': 1, 'covered': false, 'gaps': [
          {'routeId': 'rt1', 'routeName': 'North', 'busLabel': 'Bus 12', 'direction': 'am', 'gap': 'no_driver', 'riders': 3}
        ]}};
      },
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Transport');
    await tester.tap(find.text('Manage bus drivers'));
    await tester.pumpAndSettle();
    expect(find.text('Monday · Bus 12 · North'), findsOneWidget);
    expect(find.text('Morning · Dana Driver · Maple Elementary'), findsOneWidget);
    expect(find.text('Propose a weekly plan'), findsNothing);

    await tester.tap(find.widgetWithText(FilledButton, 'Approve'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Can\'t approve yet'), findsOneWidget);
    expect(find.text('Waiting for approval'), findsOneWidget);

    await tester.ensureVisible(find.widgetWithText(OutlinedButton, 'Check coverage'));
    await tester.tap(find.widgetWithText(OutlinedButton, 'Check coverage'));
    await tester.pumpAndSettle();
    expect(find.text('Bus 12 · North has riders and no driver: 3 riders.'), findsOneWidget);

    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Approve'));
    await tester.tap(find.widgetWithText(FilledButton, 'Approve'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/transport/driver-schedules/ds1/decision').map((r) => jsonDecode(r.body)).toList(),
        [{'decision': 'approved'}, {'decision': 'approved'}]);
    expect(find.text('Approved'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
  });
}
