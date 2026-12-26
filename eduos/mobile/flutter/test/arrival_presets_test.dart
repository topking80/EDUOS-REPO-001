import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/bus_location_sharing.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/driver_route_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator_platform_interface/geolocator_platform_interface.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

// TRN-ETA slice A: the driver's preset arrival-notice picker on the run screen
// (PUT /api/transport/runs/:runId/arrival-alerts).

final server = Uri.parse('https://eduos.example.test');
const run = 'aaaaaaaa-0000-4000-8000-000000000001';
const presetsPath = '/api/transport/runs/$run/arrival-alerts';

/// Location is off on this phone: the picker never depends on it.
class NoLocation implements BusLocationSource {
  @override
  Future<LocationPermission> checkPermission() async => LocationPermission.denied;
  @override
  Future<LocationPermission> requestPermission() async => LocationPermission.denied;
  @override
  Future<LocationAccuracyStatus> accuracy() async => LocationAccuracyStatus.unknown;
  @override
  Stream<Position> positions() => const Stream.empty();
}

class FakeServer {
  FakeServer({this.runStatus = 'in_progress', this.presets = const [], this.substitute = false});
  String? runStatus;

  /// What the driver's own run read carries; null leaves the field out, as the server does for
  /// a substitute's or another driver's run.
  List<int>? presets;
  final bool substitute;
  http.Response? presetsReply;
  bool failHandoffs = false;
  final List<http.Request> requests = [];

  List<Object?> get sent => [for (final r in requests) if (r.method == 'PUT' && r.url.path == presetsPath) jsonDecode(r.body)];

  http.Client client() => MockClient((r) async {
        requests.add(r);
        final key = '${r.method} ${r.url.path}';
        if (failHandoffs && key == 'GET /api/transport/substitute-handoffs') return http.Response('{"error":"unavailable"}', 503);
        final Object? body = switch (key) {
          'GET /api/me' => {'userId': 'u-driver', 'displayName': 'Dee Driver', 'role': 'driver', 'districtId': 'd1', 'schoolId': 's1'},
          'GET /api/branding/current' => {'data': {'school': {'name': 'Maple Elementary'}, 'branding': {}}},
          'GET /api/safety/status' => {'data': {'incidents': []}},
          'GET /api/notifications' => {'data': {'unread': 0, 'items': []}},
          'GET /api/transport/substitute-handoffs' => {'data': [if (substitute) {'route_id': 'r1', 'status': 'active'}]},
          'GET /api/transport/today' => _today(),
          'PUT $presetsPath' => presetsReply ??
              () {
                final minutes = List<int>.from((jsonDecode(r.body) as Map)['minutes'] as List)..sort();
                presets = minutes;
                return {'data': {'minutes': minutes}};
              }(),
          _ => null,
        };
        if (body == null) return http.Response('{"error":"not_found"}', 404);
        if (body is http.Response) return body;
        return http.Response(jsonEncode(body), 200);
      });

  Map<String, Object?> _today() => {
        'data': {
          'routes': [
            {
              'id': 'r1', 'name': 'North loop', 'bus_label': 'Bus 4', 'direction': 'am', 'school_name': 'Maple Elementary',
              'run': runStatus == null
                  ? null
                  : {'id': run, 'status': runStatus, 'completed_at': null, if (presets != null) 'arrivalAlertMinutes': presets},
              'counts': {'onBoard': 0, 'expected': 0, 'alighted': 0},
              'stops': [
                {'id': 'st1', 'seq': 1, 'name': 'Elm & 9th', 'time': '07:42', 'is_school': false, 'riders': []},
              ],
            },
          ],
        },
      };
}

Future<void> openRunScreen(WidgetTester tester, FakeServer fake) async {
  tester.view.physicalSize = const Size(800, 2600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  const screen = MethodChannel('eduos/screen');
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  messenger.setMockMethodCallHandler(screen, (call) async => null);
  addTearDown(() => messenger.setMockMethodCallHandler(screen, null));
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(AppScope(
    controller: app,
    child: MaterialApp(home: Scaffold(body: DriverRouteScreen(location: NoLocation(), clock: () => DateTime(2026, 12, 28, 7)))),
  ));
  await tester.pumpAndSettle();
}

Finder chip(int minutes) => find.widgetWithText(FilterChip, '$minutes minutes');
final save = find.widgetWithText(FilledButton, 'Save arrival notices');

Future<void> tapSave(WidgetTester tester) async {
  await tester.tap(save);
  await tester.pumpAndSettle();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('shown only on the driver\'s own open run', () {
    testWidgets('the open run shows the three choices, the current choice and what families get', (tester) async {
      await openRunScreen(tester, FakeServer(presets: [5, 10]));
      expect(find.text('Arrival notices'), findsOneWidget);
      expect(find.text('Now: when the bus is about 5 and 10 minutes away.'), findsOneWidget);
      expect(find.text(arrivalNoticesFamilies), findsOneWidget);
      for (final m in arrivalNoticeChoices) {
        expect(chip(m), findsOneWidget);
      }
      expect(tester.widget<FilterChip>(chip(2)).selected, isFalse);
      expect(tester.widget<FilterChip>(chip(5)).selected, isTrue);
      expect(tester.widget<FilterChip>(chip(10)).selected, isTrue);
    });

    for (final status in [null, 'completed']) {
      testWidgets('no picker when the run is ${status ?? 'not started'}', (tester) async {
        await openRunScreen(tester, FakeServer(runStatus: status, presets: status == null ? null : [5]));
        expect(find.text('Arrival notices'), findsNothing);
        expect(save, findsNothing);
        expect(find.text(arrivalNoticesSubstitute), findsNothing);
      });
    }

    testWidgets('a substitute run shows no picker and says notices are off', (tester) async {
      await openRunScreen(tester, FakeServer(substitute: true, presets: null));
      expect(find.text('Arrival notices'), findsNothing);
      expect(save, findsNothing);
      expect(find.text(arrivalNoticesSubstitute), findsOneWidget);
    });

    testWidgets('no picker when the server leaves the presets out (not this driver\'s own run)', (tester) async {
      await openRunScreen(tester, FakeServer(presets: null));
      expect(find.text('Arrival notices'), findsNothing);
      expect(save, findsNothing);
    });

    testWidgets('no picker when substitute coverage couldn\'t be checked', (tester) async {
      await openRunScreen(tester, FakeServer(presets: [5])..failHandoffs = true);
      expect(find.text('Couldn’t check substitute coverage. Reload to try again.'), findsOneWidget);
      expect(find.text('Arrival notices'), findsNothing);
    });
  });

  group('saving', () {
    testWidgets('Save sends exactly the picked minutes, sorted', (tester) async {
      final fake = FakeServer();
      await openRunScreen(tester, fake);
      expect(find.text('Now: off. Families get no arrival notices for this run.'), findsOneWidget);
      await tester.tap(chip(10));
      await tester.pump();
      await tester.tap(chip(2));
      await tester.pump();
      await tapSave(tester);
      expect(fake.sent, [
        {'minutes': [2, 10]},
      ]);
      expect(find.text('Arrival notices saved.'), findsOneWidget);
      expect(find.text('Now: when the bus is about 2 and 10 minutes away.'), findsOneWidget);
    });

    testWidgets('turning every choice off and saving sends an empty list', (tester) async {
      final fake = FakeServer(presets: [5]);
      await openRunScreen(tester, fake);
      await tester.tap(chip(5));
      await tester.pump();
      await tapSave(tester);
      expect(fake.sent, [
        {'minutes': <int>[]},
      ]);
      expect(find.text('Arrival notices turned off.'), findsOneWidget);
      expect(find.text('Now: off. Families get no arrival notices for this run.'), findsOneWidget);
    });

    testWidgets('no more than three can be picked', (tester) async {
      // A fourth value the server already holds (set before this screen offered fixed choices).
      final fake = FakeServer(presets: [2, 5, 15]);
      await openRunScreen(tester, fake);
      expect(chip(15), findsOneWidget);
      expect(tester.widget<FilterChip>(chip(10)).onSelected, isNull);
      await tester.tap(chip(15));
      await tester.pump();
      expect(tester.widget<FilterChip>(chip(10)).onSelected, isNotNull);
      await tester.tap(chip(10));
      await tester.pump();
      await tapSave(tester);
      expect(fake.sent, [
        {'minutes': [2, 5, 10]},
      ]);
    });

    for (final (status, error, message) in [
      (409, 'run_not_in_progress', 'This run isn\'t open any more. Arrival notices weren\'t changed.'),
      (403, 'not_your_run', 'EduOS didn\'t accept arrival notices for this run. Nothing changed.'),
    ]) {
      testWidgets('a $status refusal shows an error and changes nothing', (tester) async {
        final fake = FakeServer(presets: [5])..presetsReply = http.Response('{"error":"$error"}', status);
        await openRunScreen(tester, fake);
        await tester.tap(chip(10));
        await tester.pump();
        await tapSave(tester);
        expect(fake.sent, [
          {'minutes': [5, 10]},
        ]);
        expect(find.text(message), findsOneWidget);
        expect(find.text('Now: when the bus is about 5 minutes away.'), findsOneWidget);
        expect(tester.widget<FilterChip>(chip(10)).selected, isFalse);
        expect(tester.widget<FilterChip>(chip(5)).selected, isTrue);
      });
    }
  });

  testWidgets('every control is labelled and at least 44 px', (tester) async {
    final handle = tester.ensureSemantics();
    await openRunScreen(tester, FakeServer(presets: [5]));
    for (final m in arrivalNoticeChoices) {
      final size = tester.getSize(chip(m));
      expect(size.height, greaterThanOrEqualTo(44), reason: '$m minutes');
      expect(size.width, greaterThanOrEqualTo(44), reason: '$m minutes');
      expect(tester.getSemantics(chip(m)), matchesSemantics(label: '$m minutes', isSelected: m == 5, hasSelectedState: true,
          isEnabled: true, hasEnabledState: true, isFocusable: true, hasTapAction: true, hasFocusAction: true, isButton: true));
    }
    expect(tester.getSize(save).height, greaterThanOrEqualTo(44));
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    handle.dispose();
  });
}
