// 37.7.0 commerce (sandbox): the native tickets screen. Guardians pay with
// the sandbox adapter and get their codes once; learners can't pay.
// 37.7.1: the district's payment options ("Pay with") and processor checkout.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/tickets_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, server;

final future = DateTime.now().add(const Duration(days: 2)).toIso8601String();
Map<String, Handler> routes({required bool enabled, required bool canPay}) => {
      'GET /api/commerce/status': (_) => {'data': {'provider': 'sandbox', 'enabled': enabled, 'live': false, 'canPay': canPay}},
      'GET /api/commerce/shop': (_) => {'data': {'events': [
        {'id': 'e1', 'title': 'Friday Night Football', 'startsAt': future, 'venue': 'Main field', 'school': 'Maple High', 'ticketTypes': [
          {'id': 'adult', 'name': 'Adult', 'priceCents': 1000, 'currency': 'USD', 'available': 3},
          {'id': 'student', 'name': 'Student', 'priceCents': 0, 'currency': 'USD', 'available': 50},
        ]},
      ]}},
      'GET /api/my/tickets': (_) => {'data': []},
      'GET /api/commerce/my': (_) => {'data': {'payments': []}},
    };

Future<FakeServer> pumpTickets(WidgetTester tester, String role, Map<String, Handler> extra, {required bool enabled}) async {
  tester.view.physicalSize = const Size(800, 2000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final fake = FakeServer({...routes(enabled: enabled, canPay: role == 'parent'), ...extra}, role: role);
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: TicketsScreen())));
  await tester.pumpAndSettle();
  return fake;
}

void main() {
  streamTests();
  testWidgets('a guardian buys a paid ticket in the sandbox and sees the code once', (tester) async {
    final fake = await pumpTickets(tester, 'parent', {
      'POST /api/events/e1/tickets': (_) => {'data': {'order': {'id': 'o1', 'status': 'payment_pending'}, 'tickets': [], 'replayed': false,
        'payment': {'id': 'p1', 'status': 'requires_confirmation', 'amountCents': 1000, 'currency': 'USD', 'holdExpiresAt': future}}},
      'POST /api/commerce/payments/p1/confirm': (_) => {'data': {'status': 'succeeded', 'receipt': {'id': 'r1', 'number': 'R-20261117-ABCDEF0123'},
        'tickets': [{'id': 't1', 'code': 'CODE-ONE-abcdefghijklmnopqrstuvwxyz', 'qr': ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111']}]}},
    }, enabled: true);
    expect(find.text('Sandbox payments: no real money moves and no card is charged.'), findsOneWidget);
    expect(find.text('Adult · \$10.00'), findsOneWidget);
    expect(find.text('Student · Free'), findsOneWidget);
    await tester.tap(find.text('Buy'));
    await tester.pumpAndSettle();
    final order = jsonDecode(fake.sent('POST', '/api/events/e1/tickets').single.body) as Map<String, Object?>;
    expect(order['ticketTypeId'], 'adult');
    expect(order['quantity'], 1);
    expect((order['idempotencyKey'] as String).length, 32);
    expect(find.text('Pay \$10.00'), findsOneWidget);
    await tester.tap(find.text('Pay (sandbox)'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/commerce/payments/p1/confirm').single.body), {'testOutcome': 'sandbox_success'});
    expect(find.text('Your tickets'), findsOneWidget);
    expect(find.text('CODE-ONE-abcdefghijklmnopqrstuvwxyz'), findsOneWidget);
  });

  testWidgets('APP-02: a guardian opens a receipt and sees where the money went', (tester) async {
    final fake = await pumpTickets(tester, 'parent', {
      'GET /api/commerce/my': (_) => {'data': {'payments': [
        {'id': 'p1', 'status': 'refunded', 'amountCents': 1000, 'currency': 'USD', 'title': 'Friday Night Football',
          'receipts': [{'id': 'r2', 'kind': 'refund', 'number': 'R-REFUND-2'}]},
      ]}},
      'GET /api/commerce/receipts/r2': (_) => {'data': {'id': 'r2', 'number': 'R-REFUND-2', 'kind': 'refund', 'amountCents': -1000, 'currency': 'USD',
        'description': 'Adult ticket', 'school': 'Maple High', 'issuedAt': future, 'stateFundLabel': 'Activity fund',
        'lines': [{'line': 'gross', 'amount': 1000}, {'line': 'school_share', 'amount': 900}, {'line': 'state_share', 'amount': 100}],
        'edal': {'seq': 7, 'entryHash': 'abcdef0123456789'}, 'note': 'Sandbox receipt: no real payment was taken.'}},
    }, enabled: true);
    await tester.tap(find.text('Refund receipt R-REFUND-2'));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/commerce/receipts/r2'), hasLength(1));
    expect(find.text('Refunded: \$10.00'), findsOneWidget);
    expect(find.text('School: \$9.00'), findsOneWidget);
    expect(find.text('Activity fund: \$1.00'), findsOneWidget);
    expect(find.textContaining('Paid:'), findsNothing);
    expect(find.text('Recorded in the district ledger (EDAL #7, abcdef012345…).'), findsOneWidget);
    expect(find.text('Sandbox receipt: no real payment was taken.'), findsOneWidget);
  });

  testWidgets('a decline releases the seats and charges nothing', (tester) async {
    final fake = await pumpTickets(tester, 'parent', {
      'POST /api/events/e1/tickets': (_) => {'data': {'order': {'id': 'o1'}, 'tickets': [], 'payment': {'id': 'p1', 'amountCents': 1000, 'currency': 'USD'}}},
      'POST /api/commerce/payments/p1/confirm': (_) => {'data': {'status': 'declined', 'declineCode': 'sandbox_card_declined'}},
    }, enabled: true);
    await tester.tap(find.text('Buy'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Simulate a decline'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/commerce/payments/p1/confirm').single.body), {'testOutcome': 'sandbox_decline'});
    expect(find.textContaining('Nothing was charged'), findsOneWidget);
  });

  testWidgets('learners never see a Buy button; free tickets still work', (tester) async {
    final fake = await pumpTickets(tester, 'pupil', {
      'POST /api/events/e1/tickets': (_) => {'data': {'order': {'id': 'o2', 'status': 'complimentary'}, 'tickets': [{'id': 't2', 'code': 'FREE-CODE-abcdefghijklmnopqrstuv'}]}},
    }, enabled: true);
    expect(find.text('Ask a parent or guardian to buy this.'), findsOneWidget);
    expect(find.text('Buy'), findsNothing);
    expect(fake.sent('GET', '/api/commerce/my'), isEmpty, reason: 'learners have no payments');
    await tester.tap(find.text('Get'));
    await tester.pumpAndSettle();
    expect(find.text('FREE-CODE-abcdefghijklmnopqrstuv'), findsOneWidget);
  });

  testWidgets('when commerce is off, paid tickets say so and nothing can be bought', (tester) async {
    await pumpTickets(tester, 'parent', {}, enabled: false);
    expect(find.text('Paid tickets are off. No payment is collected here.'), findsOneWidget);
    expect(find.text('Paid tickets are off'), findsOneWidget);
    expect(find.text('Buy'), findsNothing);
  });

  testWidgets('37.7.1: a guardian picks the district\'s payment option and finishes on the processor\'s page', (tester) async {
    var confirms = 0;
    final fake = await pumpTickets(tester, 'parent', {
      'GET /api/commerce/status': (_) => {'data': {'provider': 'paypal', 'enabled': true, 'live': false, 'sandbox': false, 'canPay': true,
        'note': 'Test mode: payments go to the processor\'s test system. No real money moves.', 'defaultMethod': 'paypal',
        'methods': [
          {'method': 'paypal', 'label': 'PayPal', 'processor': 'paypal', 'mode': 'test', 'default': true},
          {'method': 'cash_app', 'label': 'Cash App', 'processor': 'square', 'mode': 'test', 'default': false},
        ]}},
      'POST /api/events/e1/tickets': (_) => {'data': {'order': {'id': 'o1'}, 'tickets': [],
        'payment': {'id': 'p9', 'status': 'requires_confirmation', 'amountCents': 1000, 'currency': 'USD', 'provider': 'square', 'method': 'cash_app',
          'mode': 'test', 'test': true, 'redirectUrl': 'https://sandbox.square.link/u/abc'}}},
      'POST /api/commerce/payments/p9/confirm': (_) => (++confirms == 1)
          ? {'data': {'status': 'pending', 'payment': {'id': 'p9'}}}
          : {'data': {'status': 'succeeded', 'receipt': {'id': 'r9', 'number': 'R-20261117-0000000009'}, 'tickets': [{'id': 't9', 'code': 'CODE-NINE-abcdefghijklmnopqrstuvwx'}]}},
    }, enabled: true);
    expect(find.text('Test mode: payments go to the processor\'s test system. No real money moves.'), findsOneWidget);
    expect(find.text('Pay with'), findsOneWidget);
    await tester.tap(find.text('PayPal (test)'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cash App (test)').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Buy'));
    await tester.pumpAndSettle();
    final order = jsonDecode(fake.sent('POST', '/api/events/e1/tickets').single.body) as Map<String, Object?>;
    expect(order['paymentMethod'], 'cash_app');
    expect(find.text('Test mode: Square\'s test system. No real money moves.'), findsOneWidget);
    expect(find.text('Continue to Square'), findsOneWidget);
    expect(find.text('Pay (sandbox)'), findsNothing, reason: 'no sandbox outcome buttons for a processor payment');
    await tester.tap(find.text('I\'ve paid: check status'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/commerce/payments/p9/confirm').first.body), <String, Object?>{}, reason: 'no testOutcome for a processor');
    expect(find.textContaining('isn\'t finished yet'), findsOneWidget);
    await tester.tap(find.text('I\'ve paid: check status'));
    await tester.pumpAndSettle();
    expect(find.text('CODE-NINE-abcdefghijklmnopqrstuvwx'), findsOneWidget);
  });

  testWidgets('37.7.1: with one payment option there is no picker and the server default is used', (tester) async {
    final fake = await pumpTickets(tester, 'parent', {
      'POST /api/events/e1/tickets': (_) => {'data': {'order': {'id': 'o1'}, 'tickets': [], 'payment': {'id': 'p1', 'amountCents': 1000, 'currency': 'USD', 'provider': 'sandbox'}}},
    }, enabled: true);
    expect(find.text('Pay with'), findsNothing);
    await tester.tap(find.text('Buy'));
    await tester.pumpAndSettle();
    final order = jsonDecode(fake.sent('POST', '/api/events/e1/tickets').single.body) as Map<String, Object?>;
    expect(order.containsKey('paymentMethod'), isFalse);
    expect(find.text('Pay (sandbox)'), findsOneWidget);
  });
}

// Livestreams (db/154): passes are ticket types; "Watch stream" asks EduOS for access.
Map<String, Handler> streamShop({bool live = true}) => {
      'GET /api/commerce/shop': (_) => {'data': {'events': [
        {'id': 'e2', 'title': 'Spring Concert', 'startsAt': future, 'school': 'Maple High', 'hasStream': true, 'streamAccessMode': 'paid_pass',
          'streamLiveEnabled': live, 'ticketTypes': [
          {'id': 'sp', 'name': 'Concert stream', 'priceCents': 500, 'currency': 'USD', 'available': 40, 'passKind': 'stream_pass'},
          {'id': 'ssp', 'name': 'Season stream', 'priceCents': 2500, 'currency': 'USD', 'available': 90, 'passKind': 'season_stream_pass', 'streamSeasonTitle': 'Fall 2026'},
        ]},
      ]}},
    };

void streamTests() {
  testWidgets('stream passes are labelled and bought like tickets', (tester) async {
    final fake = await pumpTickets(tester, 'parent', {
      ...streamShop(),
      'POST /api/events/e2/tickets': (_) => {'data': {'order': {'id': 'o3'}, 'tickets': [],
        'payment': {'id': 'p3', 'status': 'requires_confirmation', 'amountCents': 2500, 'currency': 'USD'}}},
    }, enabled: true);
    expect(find.text('Livestream pass · 40 left'), findsOneWidget);
    expect(find.text('Season stream pass (Fall 2026) · 90 left'), findsOneWidget);
    expect(find.text('Needs a livestream pass or season pass'), findsOneWidget);
    await tester.tap(find.text('Buy').last);
    await tester.pumpAndSettle();
    expect((jsonDecode(fake.sent('POST', '/api/events/e2/tickets').single.body) as Map)['ticketTypeId'], 'ssp');
    expect(find.text('Pay \$25.00'), findsOneWidget);
  });

  testWidgets('with a pass, Watch stream confirms access and says the video waits for the school\'s streaming service', (tester) async {
    final fake = await pumpTickets(tester, 'parent', {
      ...streamShop(),
      'POST /api/events/e2/stream/access': (_) => {'data': {'playbackEnabled': true, 'streamId': 's1', 'eventId': 'e2', 'accessMode': 'paid_pass',
        'token': 'v1.secret-token', 'expiresAt': future, 'mediaPolicy': {'consentRequired': true, 'unconsentedExcludedOrBlurred': true, 'unconsentedCount': 2}}},
    }, enabled: true);
    await tester.tap(find.text('Watch stream'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/events/e2/stream/access'), hasLength(1));
    expect(find.text('Your pass works. The video plays here once the school connects its streaming service.'), findsOneWidget);
    expect(find.text('Students without media consent are hidden from the video.'), findsOneWidget);
    expect(find.textContaining('It renews while you watch.'), findsOneWidget);
    expect(find.textContaining('secret-token'), findsNothing, reason: 'the playback token is never shown');
  });

  testWidgets('a recorded show is listed and watched through its own access check (db/361)', (tester) async {
    final fake = await pumpTickets(tester, 'parent', {
      'GET /api/commerce/shop': (_) => {'data': {'events': [], 'recordings': [
        {'id': 'r1', 'eventKind': 'play', 'title': 'Winter Play', 'startsAt': '2026-12-18T23:00:00Z', 'school': 'Maple High',
          'availableUntil': null, 'streamAccessMode': 'paid_pass'},
      ]}},
      'POST /api/events/r1/recording/access': (_) => {'data': {'playbackEnabled': true, 'eventId': 'r1', 'accessMode': 'paid_pass',
        'token': 'x', 'expiresAt': future, 'mediaPolicy': {'unconsentedExcludedOrBlurred': false}}},
    }, enabled: true);
    expect(find.text('Recorded shows'), findsOneWidget);
    await tester.tap(find.text('Watch recording'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/events/r1/recording/access'), hasLength(1));
    expect(fake.sent('POST', '/api/events/r1/stream/access'), isEmpty);
    expect(find.text('Winter Play: recording'), findsOneWidget);
  });

  testWidgets('a family member rates a recorded show (db/365)', (tester) async {
    final fake = await pumpTickets(tester, 'parent', {
      'GET /api/commerce/shop': (_) => {'data': {'events': [], 'recordings': [
        {'id': 'r1', 'eventKind': 'play', 'title': 'Winter Play', 'startsAt': '2026-12-18T23:00:00Z', 'school': 'Maple High',
          'availableUntil': null, 'streamAccessMode': 'paid_pass'},
      ]}},
      'PUT /api/events/r1/rating': (_) => {'data': {'stars': 4}},
    }, enabled: true);
    await tester.tap(find.byTooltip('Rate Winter Play'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('★★★★ 4 of 5'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PUT', '/api/events/r1/rating').single.body), {'stars': 4});
    expect(find.text('Thanks. You gave Winter Play 4 of 5 stars.'), findsOneWidget);
  });

  testWidgets('without a pass, or when paused for media consent, Watch stream says why', (tester) async {
    var reply = 'stream_pass_required';
    await pumpTickets(tester, 'parent', {
      ...streamShop(),
      'POST /api/events/e2/stream/access': (_) => http.Response(jsonEncode({'error': reply}), reply == 'stream_pass_required' ? 403 : 409),
    }, enabled: true);
    await tester.tap(find.text('Watch stream'));
    await tester.pumpAndSettle();
    expect(find.text('This stream needs a livestream pass or a season pass.'), findsOneWidget);
    expect(find.textContaining('Your pass works.'), findsNothing);
    reply = 'media_consent_masking_required';
    ScaffoldMessenger.of(tester.element(find.byType(TicketsBody))).removeCurrentSnackBar();
    await tester.pumpAndSettle();
    await tester.tap(find.text('Watch stream'));
    await tester.pumpAndSettle();
    expect(find.text('The stream is paused until students without media consent are hidden.'), findsOneWidget);
  });

  testWidgets('when the district turns livestreams off, there is no Watch button', (tester) async {
    final fake = await pumpTickets(tester, 'parent', streamShop(live: false), enabled: true);
    expect(find.text('Off right now'), findsOneWidget);
    expect(find.text('Watch stream'), findsNothing);
    expect(fake.sent('POST', '/api/events/e2/stream/access'), isEmpty);
  });

  testWidgets('a learner can watch a stream but not buy a paid pass', (tester) async {
    await pumpTickets(tester, 'pupil', {
      ...streamShop(),
      'POST /api/events/e2/stream/access': (_) => {'data': {'expiresAt': future, 'mediaPolicy': {'unconsentedExcludedOrBlurred': false}}},
    }, enabled: true);
    expect(find.text('Buy'), findsNothing);
    expect(find.text('Livestream pass · Ask a parent or guardian to buy this.'), findsOneWidget);
    await tester.tap(find.text('Watch stream'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Your pass works.'), findsOneWidget);
  });
}
