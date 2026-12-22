// WATCH-01 slice 5: viewer accounts in the phone app. A viewer signs in with
// Google, Apple or Microsoft through the system browser (db/354), sees only
// the events schools opened to the public, buys a pass in the sandbox and
// asks to watch. The app never calls district routes for a viewer.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/core/auth_service.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/pkce.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/main.dart';
import 'package:eduos_mobile_branding/ui/stream_player.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, server;

final soon = DateTime.now().add(const Duration(days: 1)).toIso8601String();
final later = DateTime.now().add(const Duration(minutes: 15)).toIso8601String();

Map<String, Handler> viewerRoutes() => {
      'GET /api/viewer/me': (_) => {'data': {'displayName': 'Grandma Rose', 'email': 'rose@example.test', 'signedInWith': 'Google'}},
      'GET /api/viewer/events': (_) => {'data': [
            {'eventId': 'e1', 'title': 'Spring Concert', 'kind': 'concert', 'school': 'Maple High', 'startsAt': soon, 'live': false, 'access': 'paid_pass',
              'passes': [{'ticketTypeId': 't1', 'kind': 'stream_pass', 'priceCents': 500, 'currency': 'USD'}]},
          ]},
      'GET /api/viewer/passes': (_) => {'data': []},
      'GET /api/viewer/recordings': (_) => {'data': []},
      'GET /api/viewer/shows': (_) => {'data': {'popular': [], 'new': []}},
    };

Future<(AppController, FakeServer)> launchViewer(WidgetTester tester, Map<String, Handler> extra) async {
  tester.view.physicalSize = const Size(800, 2000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final fake = FakeServer({...viewerRoutes(), ...extra}, role: 'parent');
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8)), tenantKind: 'viewer'));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(EduOsApp(controller: app));
  await tester.pumpAndSettle();
  return (app, fake);
}

void main() {
  group('Viewer sign-in', () {
    test('builds the viewer login URL with the app\'s own PKCE challenge', () {
      final p = Pkce.generate();
      final u = AuthService.viewerLoginUrl(server, 'google', p);
      expect(u.path, '/auth/viewer/google/login');
      expect(u.queryParameters, {'next': 'native', 'app_challenge': p.challenge, 'app_challenge_method': 'S256', 'app_redirect': nativeRedirectUri});
    });

    test('redeems the code at the viewer token route and keeps the session as a viewer', () async {
      final pkce = Pkce.generate();
      late Map<String, dynamic> redeemed;
      final auth = AuthService(
        authenticate: ({required url, required callbackUrlScheme}) async {
          expect(Uri.parse(url).path, '/auth/viewer/apple/login');
          return 'org.eduos.app:/oauth2redirect?code=handoff-9';
        },
        httpClient: MockClient((r) async {
          expect(r.url.path, '/auth/viewer/native/token');
          redeemed = jsonDecode(r.body) as Map<String, dynamic>;
          return http.Response(jsonEncode({'tokenType': 'Bearer', 'sessionToken': 'V', 'csrfToken': 'C', 'expiresAt': '2030-01-01T00:00:00Z', 'kind': 'viewer'}), 200);
        }),
      );
      final s = await auth.signInViewer(server, 'apple', pkce: pkce);
      expect(redeemed, {'code': 'handoff-9', 'code_verifier': pkce.verifier});
      expect([s.token, s.tenantKind], ['V', 'viewer']);
      expect(Session.fromJson(s.toJson())!.tenantKind, 'viewer', reason: 'a reopened app still knows it is a viewer');
    });

    test('lists the server\'s viewer options, and none when the server can\'t say', () async {
      final ok = AuthService(httpClient: MockClient((r) async {
        expect(r.url.path, '/api/viewer/providers');
        return http.Response(jsonEncode({'data': [{'id': 'google', 'label': 'Google'}, {'id': 'microsoft', 'label': 'Microsoft'}]}), 200);
      }));
      expect((await ok.viewerProviders(server)).map((p) => p.label), ['Google', 'Microsoft']);
      final down = AuthService(httpClient: MockClient((_) async => http.Response('nope', 503)));
      expect(await down.viewerProviders(server), isEmpty);
    });

    testWidgets('the sign-in screen offers viewer sign-in and opens the viewer screens', (tester) async {
      tester.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(disableAnimations: true);
      addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
      final fake = FakeServer(viewerRoutes(), role: 'parent');
      final kv = MemoryKeyValueStore();
      await SessionStore(kv).saveServer(server);
      final auth = AuthService(
        authenticate: ({required url, required callbackUrlScheme}) async => 'org.eduos.app:/oauth2redirect?code=h',
        httpClient: MockClient((r) async => r.url.path == '/api/viewer/providers'
            ? http.Response(jsonEncode({'data': [{'id': 'google', 'label': 'Google'}]}), 200)
            : http.Response(jsonEncode({'sessionToken': 'V', 'csrfToken': 'C', 'expiresAt': DateTime.now().add(const Duration(hours: 8)).toIso8601String()}), 200)),
      );
      final app = AppController(store: kv, auth: auth, httpClientFactory: fake.client, safetyPollInterval: null);
      addTearDown(app.dispose);
      await app.start();
      await tester.pumpWidget(EduOsApp(controller: app));
      await tester.pumpAndSettle();
      expect(find.text('Sign in with your school account'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('Continue with Google'), 100);
      await tester.tap(find.text('Continue with Google'));
      await tester.pumpAndSettle();
      expect(app.isViewer, isTrue);
      expect(find.text('School streams'), findsOneWidget);
      expect(find.text('Spring Concert'), findsOneWidget);
      expect(kv.values['eduos.session'], contains('"tenantKind":"viewer"'));
      expect(fake.sent('GET', '/api/me'), isEmpty, reason: 'a viewer never loads a district profile');
    });
  });

  testWidgets('a viewer buys an event pass in the sandbox and sees it as paid', (tester) async {
    var paid = false;
    final (_, fake) = await launchViewer(tester, {
      'GET /api/viewer/passes': (_) => {'data': [
            if (paid) {'orderId': 'o1', 'status': 'paid', 'passKind': 'stream_pass', 'eventId': 'e1', 'title': 'Spring Concert', 'school': 'Maple High', 'totalCents': 500, 'currency': 'USD'},
          ]},
      'POST /api/viewer/passes': (_) => {'data': {'order': {'id': 'o1', 'status': 'payment_pending'}, 'replayed': false,
            'payment': {'id': 'p1', 'provider': 'sandbox', 'sandbox': true, 'amountCents': 500, 'currency': 'USD', 'holdExpiresAt': later}}},
      'POST /api/viewer/passes/o1/confirm': (_) {
        paid = true;
        return {'data': {'status': 'succeeded', 'receipt': {'number': 'R-20261221-ABCDEF0123'}}};
      },
    });
    expect(find.text('Signed in as Grandma Rose with Google'), findsOneWidget);
    expect(find.textContaining('Maple High'), findsWidgets);
    expect(find.text('No passes yet.'), findsOneWidget);
    expect(find.bySemanticsLabel('Buy event pass, \$5.00, for Spring Concert'), findsOneWidget);
    await tester.tap(find.text('Buy event pass, \$5.00'));
    await tester.pumpAndSettle();
    final order = jsonDecode(fake.sent('POST', '/api/viewer/passes').single.body) as Map<String, Object?>;
    expect(order.keys.toSet(), {'ticketTypeId', 'idempotencyKey'});
    expect(order['ticketTypeId'], 't1');
    expect((order['idempotencyKey'] as String).length, greaterThanOrEqualTo(16));
    expect(find.text('Pay \$5.00'), findsOneWidget);
    await tester.tap(find.text('Pay (sandbox)'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/viewer/passes/o1/confirm').single.body), {'testOutcome': 'sandbox_success'});
    expect(fake.sent('POST', '/api/commerce/payments/p1/confirm'), isEmpty, reason: 'a viewer confirms through its own route');
    expect(find.text('Your tickets'), findsNothing, reason: 'a stream pass has no gate code');
    expect(find.text('Paid'), findsOneWidget);
    for (final path in ['/api/me', '/api/safety/status', '/api/notifications', '/api/branding/current']) {
      expect(fake.sent('GET', path), isEmpty, reason: '$path is a district route');
    }
  });

  testWidgets('Watch shows the school\'s answer: a working pass, or why not', (tester) async {
    var allowed = false;
    final (_, fake) = await launchViewer(tester, {
      'POST /api/viewer/events/e1/access': (_) => allowed
          ? {'data': {'playbackEnabled': true, 'eventId': 'e1', 'accessMode': 'paid_pass', 'token': 'x', 'expiresAt': later}}
          : http.Response('{"error":"stream_pass_required"}', 403),
    });
    await tester.tap(find.text('Watch'));
    await tester.pumpAndSettle();
    expect(find.text('You need a pass to watch this event.'), findsOneWidget);
    allowed = true;
    await tester.pumpAndSettle(const Duration(seconds: 5));
    await tester.tap(find.text('Watch'));
    await tester.pumpAndSettle();
    expect(find.text('Your pass works. The video plays here once the school connects its streaming service.'), findsOneWidget);
    expect(fake.sent('POST', '/api/viewer/events/e1/access'), hasLength(2));
  });

  testWidgets('Watch plays the signed address, and a refund stops it when the view renews', (tester) async {
    final played = <String>[];
    StreamWatchSheet.player = (url, onError) {
      played.add('$url');
      return Text('Playing $url');
    };
    addTearDown(() => StreamWatchSheet.player = (url, onError) => StreamVideo(url: url, onError: onError));
    var refunded = false;
    final (_, fake) = await launchViewer(tester, {
      'POST /api/viewer/events/e1/access': (_) => refunded
          ? http.Response('{"error":"stream_pass_required"}', 403)
          : {'data': {'playbackEnabled': true, 'eventId': 'e1', 'accessMode': 'paid_pass', 'token': 'x', 'expiresAt': later,
              'playback': {'provider': 'mux', 'hlsUrl': 'https://stream.mux.com/concert01.m3u8?token=a.b.c', 'expiresAt': later}, 'playbackReason': null}},
    });
    await tester.tap(find.text('Watch'));
    await tester.pumpAndSettle();
    expect(played, ['https://stream.mux.com/concert01.m3u8?token=a.b.c']);
    expect(find.textContaining('It renews while you watch.'), findsOneWidget);
    refunded = true;
    await tester.pump(const Duration(minutes: 15));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/viewer/events/e1/access'), hasLength(2), reason: 'the view asked the school again before it ran out');
    expect(find.text('You need a pass to watch this event.'), findsOneWidget);
    expect(find.textContaining('Playing'), findsNothing, reason: 'the video stops');
  });

  testWidgets('a recorded show plays through its own access check', (tester) async {
    final played = <String>[];
    StreamWatchSheet.player = (url, onError) {
      played.add('$url');
      return Text('Playing $url');
    };
    addTearDown(() => StreamWatchSheet.player = (url, onError) => StreamVideo(url: url, onError: onError));
    final (_, fake) = await launchViewer(tester, {
      'GET /api/viewer/recordings': (_) => {'data': [
            {'eventId': 'r1', 'title': 'Winter Play', 'kind': 'play', 'school': 'Maple High', 'startsAt': '2026-12-18T23:00:00Z',
              'availableUntil': '2027-01-31T00:00:00Z', 'access': 'free', 'passes': []},
          ]},
      'POST /api/viewer/events/r1/recording/access': (_) => {'data': {'playbackEnabled': true, 'eventId': 'r1', 'accessMode': 'free', 'token': 'x',
            'expiresAt': later, 'playback': {'provider': 'mux', 'hlsUrl': 'https://stream.mux.com/winterPlayRec01.m3u8?token=a.b.c', 'expiresAt': later},
            'playbackReason': null}},
    });
    expect(find.text('Recorded shows'), findsOneWidget);
    expect(find.textContaining('Recorded '), findsWidgets);
    await tester.tap(find.text('Watch recording'));
    await tester.pumpAndSettle();
    expect(played, ['https://stream.mux.com/winterPlayRec01.m3u8?token=a.b.c']);
    expect(find.textContaining('Recording of Winter Play'), findsOneWidget);
    expect(fake.sent('POST', '/api/viewer/events/r1/recording/access'), hasLength(1));
    expect(fake.sent('POST', '/api/viewer/events/r1/access'), isEmpty, reason: 'a recording never asks for the live stream');
  });

  testWidgets('a pass holder rates a show; everyone sees the stars and the Popular list (db/365)', (tester) async {
    final event = {'eventId': 'e1', 'title': 'Spring Concert', 'kind': 'concert', 'school': 'Maple High', 'startsAt': soon, 'live': false,
      'access': 'paid_pass', 'passes': [], 'rating': {'average': 4.5, 'count': 2}};
    final (_, fake) = await launchViewer(tester, {
      'GET /api/viewer/events': (_) => {'data': [event]},
      'GET /api/viewer/shows': (_) => {'data': {'popular': [{...event, 'recorded': false}], 'new': []}},
      'GET /api/viewer/passes': (_) => {'data': [
            {'orderId': 'o1', 'status': 'paid', 'passKind': 'stream_pass', 'eventId': 'e1', 'title': 'Spring Concert', 'school': 'Maple High',
              'startsAt': soon, 'totalCents': 500, 'currency': 'USD'},
          ]},
      'PUT /api/viewer/events/e1/rating': (_) => {'data': {'stars': 5}},
    });
    expect(find.text('Popular this month'), findsOneWidget);
    expect(find.textContaining('★ 4.5 (2 ratings)'), findsWidgets);
    await tester.tap(find.byTooltip('5 of 5 stars for Spring Concert').first);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PUT', '/api/viewer/events/e1/rating').single.body), {'stars': 5});
    expect(find.text('Thanks. You gave Spring Concert 5 of 5 stars.'), findsOneWidget);
  });

  testWidgets('without a paid pass there is nothing to rate', (tester) async {
    await launchViewer(tester, {});
    expect(find.byIcon(Icons.star_border), findsNothing);
    expect(find.text('Popular this month'), findsNothing);
  });

  testWidgets('signing out ends the viewer session on the server and on the phone', (tester) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    final (app, fake) = await launchViewer(tester, {'POST /auth/logout': (_) => {'ok': true}});
    await tester.tap(find.text('Sign out'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/auth/logout'), hasLength(1));
    expect(app.isViewer, isFalse);
    expect(app.stage, AppStage.signedOut);
  });
}
