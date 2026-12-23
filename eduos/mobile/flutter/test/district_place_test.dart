import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/main.dart';
import 'package:eduos_mobile_branding/ui/screens/account_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/district_place_screen.dart';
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
          'GET /api/health/settings': (_) => {'data': {'retentionSet': true, 'visitRetentionDays': 3650, 'physicalFormRetentionDays': 365, 'reasonCategories': ['illness', 'injury', 'other']}},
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

// db/213: the district's location and time zone, and the server's clock, natively in Flutter.
// (Harness copied from operations_screens_test.dart.)

Future<void> push(WidgetTester tester, Widget screen) async {
  Navigator.of(tester.element(find.byType(Scaffold).first)).push(MaterialPageRoute<void>(builder: (_) => screen));
  await tester.pumpAndSettle();
}

void main() {
  group('District location and time zone (db/213)', () {
    testWidgets('Account links it for the superintendent', (tester) async {
      await launch(tester, FakeServer({'GET /api/memberships': (_) => {'data': []}}, role: 'superintendent'));
      await push(tester, const AccountScreen());
      expect(find.text('Location and time zone'), findsOneWidget);
    });

    testWidgets('Account doesn\'t show it to a principal', (tester) async {
      await launch(tester, FakeServer({'GET /api/memberships': (_) => {'data': []}}, role: 'principal'));
      await push(tester, const AccountScreen());
      expect(find.text('Sign out'), findsOneWidget);
      expect(find.text('Location and time zone'), findsNothing);
    });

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
}
