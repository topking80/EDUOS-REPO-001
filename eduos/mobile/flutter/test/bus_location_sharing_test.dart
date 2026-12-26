import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/bus_location_sharing.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/driver_route_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator_platform_interface/geolocator_platform_interface.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

// TRN-GPS slice 2: acceptance table rows 1-11 and 13 of
// eduos/docs/TRN-GPS-DRIVER-SHARING-REQUIREMENTS.md (row 12 is
// eduos/test/trn-gps-foreground-only.test.js).

final server = Uri.parse('https://eduos.example.test');
const run = 'aaaaaaaa-0000-4000-8000-000000000001';
const ben = 'dddddddd-0000-4000-8000-000000000002';
const homeStop = 'bbbbbbbb-0000-4000-8000-000000000001';
const allowedKeys = {'lat', 'lng', 'accuracyM', 'headingDeg', 'speedMps'};

/// The fake clock every sharing decision reads.
DateTime clock = DateTime(2026, 12, 28, 7);

Position fix(double lat, double lng, {double accuracy = 8, double heading = 90, double speed = 10, bool hasAccuracy = true}) => Position(
      latitude: lat,
      longitude: lng,
      timestamp: DateTime.utc(2026, 12, 28, 12),
      accuracy: accuracy,
      altitude: 0,
      altitudeAccuracy: 0,
      heading: heading,
      headingAccuracy: 0,
      speed: speed,
      speedAccuracy: 0,
      hasAccuracy: hasAccuracy,
      hasHeading: true,
      hasSpeed: true,
    );

class FakeLocation implements BusLocationSource {
  LocationPermission permission = LocationPermission.whileInUse;
  LocationPermission onRequest = LocationPermission.whileInUse;
  LocationAccuracyStatus status = LocationAccuracyStatus.precise;
  int checks = 0, requests = 0;
  final _fixes = StreamController<Position>.broadcast();

  bool get listening => _fixes.hasListener;
  void emit(Position p) => _fixes.add(p);

  @override
  Future<LocationPermission> checkPermission() async {
    checks++;
    return permission;
  }

  @override
  Future<LocationPermission> requestPermission() async {
    requests++;
    return permission = onRequest;
  }

  @override
  Future<LocationAccuracyStatus> accuracy() async => status;

  @override
  Stream<Position> positions() => _fixes.stream;
}

class FakeServer {
  FakeServer({this.runStatus = 'in_progress', this.runId = run, this.substitute = false, this.sharingEndsAt});
  String? runStatus;
  DateTime? sharingEndsAt;
  final String runId;
  final bool substitute;
  bool offline = false;
  http.Response? locationReply;
  final List<http.Request> requests = [];

  List<Map<String, Object?>> get positions => [
        for (final r in requests)
          if (r.method == 'POST' && r.url.path == '/api/transport/runs/$runId/bus-location') Map<String, Object?>.from(jsonDecode(r.body) as Map),
      ];

  http.Client client() => MockClient((r) async {
        requests.add(r);
        final key = '${r.method} ${r.url.path}';
        if (offline && key.endsWith('/bus-location')) throw const SocketException('no signal');
        final Object? body = switch (key) {
          'GET /api/me' => {'userId': 'u-driver', 'displayName': 'Dee Driver', 'role': 'driver', 'districtId': 'd1', 'schoolId': 's1'},
          'GET /api/branding/current' => {'data': {'school': {'name': 'Maple Elementary'}, 'branding': {}}},
          'GET /api/safety/status' => {'data': {'incidents': []}},
          'GET /api/notifications' => {'data': {'unread': 0, 'items': []}},
          'GET /api/transport/substitute-handoffs' => {'data': [if (substitute) {'route_id': 'r1', 'status': 'active'}]},
          'GET /api/transport/today' => _today(),
          'POST /api/transport/routes/r1/inspections' => {'data': {'result': 'pass'}},
          'POST /api/transport/runs' => () {
              runStatus = 'in_progress';
              return {'data': {'id': runId}};
            }(),
          _ when key == 'POST /api/transport/runs/$run/checkins' => {'data': {'id': 'c1'}},
          _ when key == 'POST /api/transport/runs/$runId/complete' => () {
              runStatus = 'completed';
              return {'data': {'id': runId}};
            }(),
          _ when key == 'POST /api/transport/runs/$runId/bus-location' =>
            locationReply ?? {'data': {'recordedAt': clock.toUtc().toIso8601String(), 'alertsSent': 0}},
          _ => null,
        };
        if (body == null) return http.Response('{"error":"not_found"}', 404);
        if (body is http.Response) return body;
        return http.Response(jsonEncode(body), r.method == 'POST' ? 201 : 200);
      });

  Map<String, Object?> _today() => {
        'data': {
          'routes': [
            {
              'id': 'r1', 'name': 'North loop', 'bus_label': 'Bus 4', 'direction': 'am', 'school_name': 'Maple Elementary',
              'run': runStatus == null
                  ? null
                  : {'id': runId, 'status': runStatus, 'completed_at': null, if (sharingEndsAt != null) 'sharingEndsAt': sharingEndsAt!.toUtc().toIso8601String()},
              'counts': {'onBoard': 0, 'expected': 1, 'alighted': 0},
              'stops': [
                {'id': homeStop, 'seq': 1, 'name': 'Elm & 9th', 'time': '07:42', 'is_school': false, 'riders': [
                  {'studentId': ben, 'name': 'Ben Okafor', 'grade': '3', 'status': 'expected'},
                ]},
              ],
            },
          ],
        },
      };
}

/// keepOn values the screen channel received.
final screenCalls = <Object?>[];

Future<AppController> openRunScreen(WidgetTester tester, FakeServer fake, FakeLocation location) async {
  tester.view.physicalSize = const Size(800, 2600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  screenCalls.clear();
  const screen = MethodChannel('eduos/screen');
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  messenger.setMockMethodCallHandler(screen, (call) async {
    screenCalls.add(call.arguments);
    return null;
  });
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
    child: MaterialApp(home: Scaffold(body: DriverRouteScreen(location: location, clock: () => clock))),
  ));
  await tester.pumpAndSettle();
  return app;
}

/// Moves the clock on and sends a fix far enough from the last one to be sent.
Future<void> later(WidgetTester tester, FakeLocation location, double lat, {Duration by = const Duration(seconds: 20)}) async {
  clock = clock.add(by);
  location.emit(fix(lat, -74.006));
  await tester.pumpAndSettle();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => clock = DateTime(2026, 12, 28, 7));

  group('send decision (row 2)', () {
    final now = DateTime(2026, 12, 28, 7);

    test('rounds to 4 decimals and whole metres, with only the five allowed keys', () {
      final body = busLocationBody(fix(40.712776, -74.005974, accuracy: 8.6, heading: 92.5, speed: 11.2), now: now)!;
      expect(body, {'lat': 40.7128, 'lng': -74.006, 'accuracyM': 9, 'headingDeg': 92.5, 'speedMps': 11.2});
      expect(allowedKeys.containsAll(body.keys), isTrue);
    });

    test('drops fixes worse than 100 m or without accuracy', () {
      expect(busLocationBody(fix(40.7128, -74.006, accuracy: 100), now: now), isNotNull);
      expect(busLocationBody(fix(40.7128, -74.006, accuracy: 100.5), now: now), isNull);
      expect(busLocationBody(fix(40.7128, -74.006, accuracy: -1), now: now), isNull);
      expect(busLocationBody(fix(40.7128, -74.006, hasAccuracy: false), now: now), isNull);
    });

    test('leaves out unknown heading and speed, and a heading of 360', () {
      expect(busLocationBody(fix(40.7128, -74.006, heading: -1, speed: -1), now: now)!.keys.toSet(), {'lat', 'lng', 'accuracyM'});
      expect(busLocationBody(fix(40.7128, -74.006, heading: 360), now: now)!.containsKey('headingDeg'), isFalse);
      expect(busLocationBody(fix(40.7128, -74.006, speed: 101), now: now)!.containsKey('speedMps'), isFalse);
    });

    test('at most one post every 15 seconds', () {
      final p = fix(40.7128, -74.006);
      expect(busLocationBody(p, now: now, lastPostAt: now.subtract(const Duration(seconds: 14))), isNull);
      expect(busLocationBody(p, now: now, lastPostAt: now.subtract(const Duration(seconds: 15))), isNotNull);
    });

    test('nothing under 25 m from the last position sent', () {
      const last = (lat: 40.7128, lng: -74.006);
      expect(busLocationBody(fix(40.7129, -74.006), now: now, lastSent: last), isNull, reason: 'about 11 m');
      expect(busLocationBody(fix(40.7131, -74.006), now: now, lastSent: last), isNotNull, reason: 'about 33 m');
    });
  });

  testWidgets('row 1: starting the run explains, asks, then posts only the five keys; the banner says so', (tester) async {
    final fake = FakeServer(runStatus: null);
    final location = FakeLocation()..permission = LocationPermission.denied;
    await openRunScreen(tester, fake, location);
    expect(find.textContaining('Sharing bus location'), findsNothing, reason: 'no run open yet');
    expect(location.checks, 0);

    await tester.tap(find.text('Pre-trip inspection & start run'));
    await tester.pumpAndSettle();
    for (var i = 0; i < 9; i++) {
      final pass = find.text('Pass').at(i);
      await tester.ensureVisible(pass);
      await tester.tap(pass);
      await tester.pumpAndSettle();
    }
    // Tapping the chosen answer again keeps it, and throws nothing.
    await tester.tap(find.text('Pass').at(8));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('Submit inspection'));
    await tester.pumpAndSettle();
    expect(find.text(busLocationExplanation), findsOneWidget, reason: 'one plain sentence before the system prompt');
    expect(location.requests, 0);
    await tester.tap(find.text('Continue'));
    await tester.pumpAndSettle();
    expect(location.requests, 1);
    expect(location.listening, isTrue);
    expect(find.text('Sharing bus location for this run'), findsOneWidget);
    expect(screenCalls, [true], reason: 'screen kept on while sharing');

    location.emit(fix(40.712776, -74.005974, accuracy: 8.4, heading: 92.5, speed: 11.2));
    await tester.pumpAndSettle();
    expect(fake.positions, [{'lat': 40.7128, 'lng': -74.006, 'accuracyM': 8, 'headingDeg': 92.5, 'speedMps': 11.2}]);
    final post = fake.requests.lastWhere((r) => r.url.path.endsWith('/bus-location'));
    expect(post.headers['idempotency-key'], isNull, reason: 'never an offline-queue write');
    expect(find.text('Sharing bus location for this run · last sent 7:00 AM'), findsOneWidget);
    expect(find.textContaining('40.71'), findsNothing, reason: 'no coordinates on screen');
  });

  testWidgets('row 2: approximate location only shares nothing and says precise location is needed', (tester) async {
    final fake = FakeServer();
    final location = FakeLocation()..status = LocationAccuracyStatus.reduced;
    await openRunScreen(tester, fake, location);
    expect(find.text(busLocationPreciseOff), findsOneWidget);
    expect(location.listening, isFalse);
    location.emit(fix(40.7128, -74.006));
    await tester.pumpAndSettle();
    expect(fake.positions, isEmpty);
  });

  testWidgets('row 2: the 15 s and 25 m gates hold on the screen too', (tester) async {
    final fake = FakeServer();
    final location = FakeLocation();
    await openRunScreen(tester, fake, location);
    expect(location.requests, 0, reason: 'already allowed: no prompt');
    location.emit(fix(40.7128, -74.006));
    await tester.pumpAndSettle();
    await later(tester, location, 40.7140, by: const Duration(seconds: 5)); // too soon
    await later(tester, location, 40.71285); // far enough in time, about 6 m away
    await later(tester, location, 40.7140); // 20 s on and about 130 m away
    await later(tester, location, 40.7150, by: Duration.zero); // too soon after the last post
    location.emit(fix(40.7160, -74.006, accuracy: 150)); // too vague
    await tester.pumpAndSettle();
    expect(fake.positions.map((p) => p['lat']), [40.7128, 40.714]);
  });

  testWidgets('row 3: Finish run stops sharing; nothing is posted after it', (tester) async {
    final fake = FakeServer();
    final location = FakeLocation();
    await openRunScreen(tester, fake, location);
    location.emit(fix(40.7128, -74.006));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Finish run'));
    await tester.pumpAndSettle();
    expect(fake.requests.any((r) => r.url.path == '/api/transport/runs/$run/complete'), isTrue);
    expect(location.listening, isFalse);
    expect(screenCalls, [true, false]);
    expect(find.textContaining('Sharing bus location'), findsNothing);
    await later(tester, location, 40.7200);
    expect(fake.positions, hasLength(1));
  });

  for (final (status, error) in [(409, 'run_not_in_progress'), (403, 'not_your_run'), (404, 'run_not_found'), (403, 'app_session_required')]) {
    testWidgets('rows 4-5: the server answers $error, so sharing stops for good', (tester) async {
      final fake = FakeServer();
      final location = FakeLocation();
      await openRunScreen(tester, fake, location);
      fake.locationReply = http.Response(jsonEncode({'error': error}), status);
      location.emit(fix(40.7128, -74.006));
      await tester.pumpAndSettle();
      expect(find.text(busLocationRefused), findsOneWidget);
      expect(location.listening, isFalse);
      expect(screenCalls.last, isFalse);
      expect(find.text('Resume sharing'), findsNothing);
      fake.locationReply = null;
      await later(tester, location, 40.7200);
      expect(fake.positions, hasLength(1), reason: 'only the refused one');
    });
  }

  testWidgets('row 11: the server 3-hour limit stops sharing with the finish-the-run message', (tester) async {
    final fake = FakeServer();
    final location = FakeLocation();
    await openRunScreen(tester, fake, location);
    fake.locationReply = http.Response(jsonEncode({'error': 'sharing_time_up'}), 409);
    location.emit(fix(40.7128, -74.006));
    await tester.pumpAndSettle();
    expect(find.text(busLocationTimeUp), findsOneWidget);
    expect(find.text(busLocationRefused), findsNothing);
    expect(location.listening, isFalse);
    expect(screenCalls.last, isFalse);
    fake.locationReply = null;
    await later(tester, location, 40.7200);
    expect(fake.positions, hasLength(1), reason: 'only the refused one');
  });

  testWidgets('row 6: a substitute run says sharing is off and never asks or posts', (tester) async {
    final fake = FakeServer(substitute: true);
    final location = FakeLocation();
    await openRunScreen(tester, fake, location);
    expect(find.text(busLocationSubstitute), findsOneWidget);
    expect(find.text('Resume sharing'), findsNothing);
    expect([location.checks, location.requests], [0, 0]);
    location.emit(fix(40.7128, -74.006));
    await tester.pumpAndSettle();
    expect(fake.positions, isEmpty);
    expect(screenCalls, isEmpty);
  });

  testWidgets('row 8: location declined: the message shows, nothing is posted, check-ins still work', (tester) async {
    final fake = FakeServer();
    final location = FakeLocation()
      ..permission = LocationPermission.denied
      ..onRequest = LocationPermission.denied;
    await openRunScreen(tester, fake, location);
    expect(location.requests, 0, reason: 'opening the screen mid-run never prompts');
    expect(find.text(busLocationOff), findsOneWidget);
    await tester.tap(find.bySemanticsLabel('Resume sharing bus location'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Continue'));
    await tester.pumpAndSettle();
    expect(location.requests, 1);
    expect(find.text(busLocationOff), findsOneWidget);
    expect(location.listening, isFalse);

    await tester.tap(find.bySemanticsLabel('Ben Okafor: on board'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.requests.lastWhere((r) => r.url.path == '/api/transport/runs/$run/checkins').body),
        {'studentId': ben, 'stopId': homeStop, 'event': 'boarded'});
    expect(fake.positions, isEmpty);
  });

  testWidgets('row 9: without signal a position is dropped, never queued; the next one after signal is sent', (tester) async {
    final fake = FakeServer()..offline = true;
    final location = FakeLocation();
    final app = await openRunScreen(tester, fake, location);
    location.emit(fix(40.7128, -74.006));
    await tester.pumpAndSettle();
    expect(find.text(busLocationNoSignal), findsOneWidget);
    expect(app.queued, 0);
    expect(await app.queue.entries(), isEmpty);
    expect(OfflineQueue.isQueueable('POST', '/api/transport/runs/$run/bus-location'), isFalse);
    expect(location.listening, isTrue, reason: 'still listening for the next fix');

    fake.offline = false;
    await later(tester, location, 40.7140);
    expect(fake.positions.map((p) => p['lat']), [40.7128, 40.714], reason: 'the dropped attempt, then the next fix');
    expect(find.text('Sharing bus location for this run · last sent 7:00 AM'), findsOneWidget);
    expect(await app.queue.entries(), isEmpty);
  });

  testWidgets('row 10: leaving the screen or locking the phone pauses; coming back resumes', (tester) async {
    final fake = FakeServer();
    final location = FakeLocation();
    await openRunScreen(tester, fake, location);
    location.emit(fix(40.7128, -74.006));
    await tester.pumpAndSettle();

    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    expect(location.listening, isFalse);
    expect(screenCalls.last, isFalse);
    await later(tester, location, 40.7140);
    expect(fake.positions, hasLength(1), reason: 'nothing while paused');

    // Coming back passes through inactive (frames run again): still paused.
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await tester.pump();
    expect(find.text(busLocationLocked), findsOneWidget);
    expect(location.listening, isFalse);

    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(location.listening, isTrue);
    expect(screenCalls.last, isTrue);
    expect(location.requests, 0, reason: 'resuming never prompts');
    await later(tester, location, 40.7150);
    expect(fake.positions, hasLength(2));
  });

  testWidgets('row 11: after 3 hours sharing stops and asks the driver to finish the run', (tester) async {
    const longRun = 'aaaaaaaa-0000-4000-8000-000000000011';
    final fake = FakeServer(runId: longRun);
    final location = FakeLocation();
    await openRunScreen(tester, fake, location);
    location.emit(fix(40.7128, -74.006));
    await tester.pumpAndSettle();
    await later(tester, location, 40.7200, by: const Duration(hours: 3));
    expect(fake.positions, hasLength(1));
    expect(find.text(busLocationTimeUp), findsOneWidget);
    expect(location.listening, isFalse);
    expect(screenCalls.last, isFalse);
    expect(find.text('Resume sharing'), findsNothing);
  });

  testWidgets('row 11: a field trip run shares until the server\'s sharingEndsAt, past 3 hours, then stops itself', (tester) async {
    const tripRun = 'aaaaaaaa-0000-4000-8000-000000000012';
    final fake = FakeServer(runId: tripRun, sharingEndsAt: clock.add(const Duration(hours: 9)));
    final location = FakeLocation();
    await openRunScreen(tester, fake, location);
    location.emit(fix(40.7128, -74.006));
    await tester.pumpAndSettle();
    await later(tester, location, 40.7200, by: const Duration(hours: 3, minutes: 1));
    expect(fake.positions, hasLength(2), reason: 'the trip end is later than 3 hours');
    expect(location.listening, isTrue);
    await later(tester, location, 40.7300, by: const Duration(hours: 5, minutes: 58));
    expect(fake.positions, hasLength(3), reason: 'a minute before the end');
    await later(tester, location, 40.7400, by: const Duration(minutes: 2));
    expect(fake.positions, hasLength(3), reason: 'nothing at or after the end');
    expect(find.text(busLocationTimeUp), findsOneWidget);
    expect(location.listening, isFalse);
    expect(screenCalls.last, isFalse);
    expect(find.text('Resume sharing'), findsNothing);
  });

  testWidgets('row 11: an end the server sends earlier than 3 hours stops sharing then', (tester) async {
    const shortRun = 'aaaaaaaa-0000-4000-8000-000000000013';
    final fake = FakeServer(runId: shortRun, sharingEndsAt: clock.add(const Duration(hours: 1)));
    final location = FakeLocation();
    await openRunScreen(tester, fake, location);
    location.emit(fix(40.7128, -74.006));
    await tester.pumpAndSettle();
    await later(tester, location, 40.7200, by: const Duration(hours: 1));
    expect(fake.positions, hasLength(1));
    expect(find.text(busLocationTimeUp), findsOneWidget);
    expect(location.listening, isFalse);
  });

  testWidgets('row 11: a run whose end has already passed never starts sharing', (tester) async {
    const pastRun = 'aaaaaaaa-0000-4000-8000-000000000014';
    final fake = FakeServer(runId: pastRun, sharingEndsAt: clock.subtract(const Duration(minutes: 1)));
    final location = FakeLocation();
    await openRunScreen(tester, fake, location);
    expect(find.text(busLocationTimeUp), findsOneWidget);
    expect(location.listening, isFalse);
    location.emit(fix(40.7128, -74.006));
    await tester.pumpAndSettle();
    expect(fake.positions, isEmpty);
  });

  testWidgets('row 13: the banner and Stop / Resume button are labelled and at least 44px tall', (tester) async {
    final fake = FakeServer();
    final location = FakeLocation();
    await openRunScreen(tester, fake, location);
    expect(find.bySemanticsLabel(RegExp(r'^Sharing bus location for this run')), findsOneWidget);
    final stop = find.bySemanticsLabel('Stop sharing bus location');
    expect(stop, findsOneWidget);
    expect(tester.getSize(find.widgetWithText(OutlinedButton, 'Stop sharing')).height, greaterThanOrEqualTo(44));

    await tester.tap(stop);
    await tester.pumpAndSettle();
    expect(find.bySemanticsLabel(busLocationStopped), findsOneWidget);
    expect(location.listening, isFalse);
    location.emit(fix(40.7128, -74.006));
    await tester.pumpAndSettle();
    expect(fake.positions, isEmpty, reason: 'nothing after Stop sharing');

    final resume = find.bySemanticsLabel('Resume sharing bus location');
    expect(tester.getSize(find.widgetWithText(FilledButton, 'Resume sharing')).height, greaterThanOrEqualTo(44));
    await tester.tap(resume);
    await tester.pumpAndSettle();
    expect(location.listening, isTrue);
    expect(find.text('Sharing bus location for this run'), findsOneWidget);
  });
}
