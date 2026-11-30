import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/core/models.dart';
import 'package:eduos_mobile_branding/main.dart';
import 'package:eduos_mobile_branding/ui/screens/account_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/co_teachers_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/custody_scope_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/district_place_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/messages_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/teacher_screens.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

final server = Uri.parse('https://eduos.example.test');
const incident = '99999999-0000-4000-8000-000000000001';
final now = DateTime.now().toIso8601String();
String today() => DateTime.now().toIso8601String().substring(0, 10);

typedef Handler = Object? Function(http.Request r);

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
          'GET /api/me': (_) => {'userId': 'u1', 'displayName': 'Staff Member', 'role': role, 'districtId': 'd1', 'schoolId': 's1'},
          'GET /api/branding/current': (_) => {'data': {'school': {'name': 'Maple Elementary'}, 'branding': {}}},
          'GET /api/safety/status': (_) => {'data': {'incidents': incidents, 'canInitiate': false, 'canLead': canLead}},
          'GET /api/notifications': (_) => {'data': {'unread': 0, 'items': []}},
          'GET /api/school-operations/command-center': (_) => {'data': {
            'summary': [{'domain': 'health_office', 'status': 'open', 'priority': 'urgent', 'count': 2, 'urgent': 2, 'overdue': 1},
                        {'domain': 'facilities', 'status': 'open', 'priority': 'normal', 'count': 3, 'urgent': 0, 'overdue': 0}],
            'work': [{'id': 'w9', 'domain': 'facilities', 'kind': 'repair', 'status': 'open', 'priority': 'high', 'summary': 'Gym door sticks', 'escalation_level': 1, 'created_at': now}]}},
          'GET /api/health/settings': (_) => {'data': {'retentionSet': true, 'visitRetentionDays': 3650, 'reasonCategories': ['illness', 'injury', 'other']}},
          'GET /api/health/visits': (_) => {'data': {'day': today(), 'visits': []}},
          'GET /api/school-operations/health_office': (_) => {'data': [{'id': 'w1', 'domain': 'health_office', 'kind': 'supply', 'status': 'open', 'priority': 'urgent', 'summary': 'Restock first-aid kits', 'created_at': now}]},
        };
        final handler = routes[key] ?? common[key];
        var body = handler?.call(r);
        if (body is Future) body = await body; // a handler can hold its reply (in-flight tests)
        if (body == null) return http.Response('{"error":"not_found"}', 404);
        if (body is http.Response) return body;
        return http.Response(jsonEncode(body), r.method == 'POST' ? 201 : 200);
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
  if (find.descendant(of: find.byType(NavigationBar), matching: find.text(label)).evaluate().isEmpty) {
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
  }
  await tester.tap(find.text(label).last);
  await tester.pumpAndSettle();
}

// This session's follow-ups, natively in Flutter: custody-restriction settings
// (db/195), co-teachers (db/202), the grading queue showing only gradable work
// (db/196), and staff searching families (IMP-08).
// (Harness copied from operations_screens_test.dart.)

Future<void> push(WidgetTester tester, Widget screen) async {
  Navigator.of(tester.element(find.byType(Scaffold).first)).push(MaterialPageRoute<void>(builder: (_) => screen));
  await tester.pumpAndSettle();
}

void main() {
  group('Custody restrictions (db/195)', () {
    testWidgets('Account links it for school leaders', (tester) async {
      await launch(tester, FakeServer({'GET /api/memberships': (_) => {'data': []}}, role: 'principal'));
      await push(tester, const AccountScreen());
      expect(find.text('Custody restrictions'), findsOneWidget);
    });

    testWidgets('Account doesn\'t show it to teachers', (tester) async {
      await launch(tester, FakeServer({'GET /api/memberships': (_) => {'data': []}}, role: 'teacher'));
      await push(tester, const AccountScreen());
      expect(find.text('Sign out'), findsOneWidget);
      expect(find.text('Custody restrictions'), findsNothing);
    });

    testWidgets('a school follows the district or goes further, never less', (tester) async {
      final fake = FakeServer({
        'GET /api/custody-scope': (_) => {'data': {'district': {'parentApp': true, 'safetyAlerts': false}, 'school': {'parentApp': null, 'safetyAlerts': null}}},
        'PUT /api/custody-scope': (_) => {'data': {'level': 'school'}},
      }, role: 'principal');
      await launch(tester, fake);
      await push(tester, const CustodyScopeScreen());
      expect(find.text('Yes: the district requires it'), findsOneWidget, reason: 'the district turned the parent app on: locked');
      await tester.tap(find.text('No (follow the district)'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Yes, at this school').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
      expect(jsonDecode(fake.sent('PUT', '/api/custody-scope').single.body), {'level': 'school', 'parentApp': null, 'safetyAlerts': true});
    });

    testWidgets('the superintendent sets the district minimum', (tester) async {
      final fake = FakeServer({
        'GET /api/custody-scope': (_) => {'data': {'district': {'parentApp': false, 'safetyAlerts': false}, 'school': null}},
        'PUT /api/custody-scope': (_) => {'data': {'level': 'district'}},
      }, role: 'superintendent');
      await launch(tester, fake);
      await push(tester, const CustodyScopeScreen());
      await tester.tap(find.text('No').first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Yes, across the district').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
      expect(jsonDecode(fake.sent('PUT', '/api/custody-scope').single.body), {'level': 'district', 'parentApp': true, 'safetyAlerts': false});
    });
  });

  group('District location and time zone (db/204)', () {
    testWidgets('a district without one is asked for it; the clock warning shows; saving sends both', (tester) async {
      final fake = FakeServer({
        'GET /api/admin/district-place': (_) => {'data': {'location': null, 'timeZone': null, 'needsSetup': true,
          'clock': {'server': 'pool.ntp.org', 'ok': false, 'offsetMs': 45000, 'summary': 'The clock is 45.0 s behind pool.ntp.org. Turn on time sync on the host (chrony or systemd-timesyncd) and check again.'}}},
        'PUT /api/admin/district-place': (_) => {'data': {'location': 'Springfield, IL, US', 'timeZone': 'America/Chicago', 'needsSetup': false, 'schoolsMoved': 3, 'clock': {}}},
      }, role: 'superintendent');
      await launch(tester, fake);
      await push(tester, const DistrictPlaceScreen());
      expect(find.textContaining('Set where the district is'), findsOneWidget);
      expect(find.textContaining('45.0 s behind'), findsOneWidget);
      await tester.enterText(find.widgetWithText(TextField, 'Location'), 'Springfield, IL, US');
      await tester.enterText(find.widgetWithText(TextField, 'Time zone'), 'America/Chicago');
      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
      expect(jsonDecode(fake.sent('PUT', '/api/admin/district-place').single.body),
          {'location': 'Springfield, IL, US', 'timeZone': 'America/Chicago', 'applyToSchools': true});
    });
  });

  group('Co-teachers (db/202)', () {
    testWidgets('the owner adds a teacher at the school, and removes them', (tester) async {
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
      await push(tester, const CoTeachersScreen(assignmentId: 'a1', title: 'Persuasive essay'));
      expect(find.text('No co-teachers yet.'), findsOneWidget);
      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      expect(find.text('A Guardian'), findsNothing, reason: 'only teachers can be co-teachers');
      await tester.tap(find.text('Ms Rivera').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Add'));
      await tester.pumpAndSettle();
      expect(jsonDecode(fake.sent('POST', '/api/assignments/a1/co-teachers').single.body), {'userId': 'u-r'});
      expect(find.byTooltip('Remove Ms Rivera'), findsOneWidget);
      await tester.tap(find.byTooltip('Remove Ms Rivera'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Remove').last);
      await tester.pumpAndSettle();
      expect(fake.sent('DELETE', '/api/assignments/a1/co-teachers/u-r'), hasLength(1));
      expect(find.text('No co-teachers yet.'), findsOneWidget);
    });

    testWidgets('the grading queue shows only work this teacher grades, and lists their own for co-teachers', (tester) async {
      final fake = FakeServer({
        'GET /api/assignments': (_) => {'data': [
          {'id': 'mine', 'title': 'My essay', 'status': 'published', 'submission_count': 1, 'can_grade': true, 'is_owner': true},
          {'id': 'theirs', 'title': 'Colleague\'s lab', 'status': 'published', 'submission_count': 1, 'can_grade': false, 'is_owner': false},
        ]},
        'GET /api/assignments/mine/submissions': (_) => {'data': [{'id': 'sub1', 'display_name': 'Alice A', 'response_text': 'My answer', 'submitted_at': now, 'score': null}]},
        'GET /api/assignments/theirs/submissions': (_) => {'data': [{'id': 'sub2', 'display_name': 'Bob B', 'response_text': 'Lab notes', 'submitted_at': now, 'score': null}]},
        'POST /api/assignments/mine/submissions/sub1/grade': (_) => http.Response(jsonEncode({'error': 'not_your_assignment'}), 403),
      }, role: 'teacher');
      await launch(tester, fake);
      await push(tester, const Scaffold(body: GradingScreen()));
      expect(find.text('My answer'), findsOneWidget);
      expect(find.text('Lab notes'), findsNothing, reason: 'a colleague\'s assignment isn\'t in the queue');
      expect(fake.sent('GET', '/api/assignments/theirs/submissions'), isEmpty);
      expect(find.text('Co-teachers'), findsWidgets);
      await tester.enterText(find.widgetWithText(TextField, 'Score for Alice (0–100)'), '90');
      await tester.ensureVisible(find.text('Save grade'));
      await tester.tap(find.text('Save grade'));
      await tester.pumpAndSettle();
      expect(find.text('Only its teacher or a co-teacher grades this assignment.'), findsOneWidget);
    });
  });

  testWidgets('staff search families by name (IMP-08)', (tester) async {
    final fake = FakeServer({
      'GET /api/comms/contacts': (r) => r.url.queryParameters['q'] == 'Zed'
          ? {'data': [{'user_id': 'u-z', 'name': 'Zed Guardian', 'role': 'parent', 'student_id': 's-z', 'student_name': 'Zoe Z'}], 'more': false}
          : {'data': [{'user_id': 'u-a', 'name': 'Ann Guardian', 'role': 'parent', 'student_id': 's-a', 'student_name': 'Alice A'}], 'more': true},
    }, role: 'principal');
    await launch(tester, fake);
    await push(tester, const ComposeScreen());
    expect(find.text('Showing the first families. Search by name to find others.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Find a family'), 'Zed');
    await tester.tap(find.text('Find'));
    await tester.pumpAndSettle();
    expect(fake.requests.last.url.queryParameters['q'], 'Zed');
    expect(find.textContaining('Showing the first families'), findsNothing);
    await tester.tap(find.byType(DropdownButtonFormField<Contact>));
    await tester.pumpAndSettle();
    expect(find.textContaining('Zed Guardian'), findsWidgets);
  });
}
