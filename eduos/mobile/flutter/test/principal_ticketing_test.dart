// APP-04: a principal's Ticketing & revenue on the phone, matching what the web
// app's VIEWS.commerce offers a school leader, without any payment or refund.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/ui/screens/lead_ticketing_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'principal_clubs_sports_test.dart' show leadSchool, openClubs;
import 'teacher_screens_test.dart' show FakeServer, launch, openTab;

const season = 'ffffffff-0000-4000-8000-0000000000e1';
const payment = 'ffffffff-0000-4000-8000-0000000000e2';

Map<String, Object? Function(http.Request)> ticketing() => {
      ...leadSchool(),
      'GET /api/commerce/status': (_) => {'data': {
            'enabled': true, 'sandbox': true, 'live': false, 'note': 'Sandbox only: no real money moves and no card is charged.',
            'methods': [{'method': 'sandbox', 'label': 'Sandbox'}],
            'settings': {'networkFeeBps': 300, 'stateFundLabel': 'State education fund', 'split': {'schoolBps': 8500, 'districtBps': 1000, 'stateBps': 500}},
          }},
      'GET /api/commerce/report': (_) => {'data': {
            'scope': 'school',
            'totals': {'gross': 123456, 'processing_fee': -3610, 'state_share': 4321, 'marketplace_fee': 0},
            'bySchool': [{'id': 's1', 'name': 'Maple Elementary', 'totals': {'gross': 123456}}],
            'payments': [
              {'id': payment, 'title': 'Home game vs Central', 'quantity': 2, 'amountCents': 1000, 'currency': 'USD', 'payer': 'Alex Kim',
               'createdAt': '2026-12-20T18:00:00Z', 'status': 'succeeded', 'provider': 'sandbox', 'refundable': true,
               'breakdown': [
                 {'kind': 'sale', 'line': 'gross', 'amountCents': 1000},
                 {'kind': 'sale', 'line': 'school_share', 'amountCents': 803},
                 {'kind': 'refund', 'line': 'state_share', 'amountCents': -47},
               ]},
            ],
          }},
      'GET /api/stream-seasons': (_) => {'data': [
            {'id': season, 'title': 'Winter basketball', 'school_year': '2026-2027'},
          ]},
    };

Future<void> openTicketing(WidgetTester tester) async {
  await openClubs(tester);
  await tester.tap(find.text('Ticketing & revenue'));
  await tester.pumpAndSettle();
  expect(find.byType(LeadTicketingScreen), findsOneWidget);
}

Future<void> enter(WidgetTester tester, String label, String text) async {
  await tester.enterText(find.widgetWithText(TextField, label), text);
  await tester.pump();
}

/// Nothing that pays, refunds or checks out leaves the phone.
void expectNoMoney(FakeServer fake) {
  final paths = fake.requests.where((r) => r.method != 'GET').map((r) => r.url.path);
  expect(paths.where((p) => p.startsWith('/api/commerce/') || p.endsWith('/tickets')), isEmpty);
}

void main() {
  testWidgets('a principal sees the settings, revenue and each payment\'s breakdown exactly as the server sends them, with no refund', (tester) async {
    final fake = FakeServer(ticketing(), role: 'principal');
    await launch(tester, fake);
    await openTicketing(tester);
    expect(find.text('Sandbox only: no real money moves and no card is charged.'), findsOneWidget);
    expect(find.text('On (sandbox)'), findsOneWidget);
    expect(find.text('3%'), findsOneWidget);
    expect(find.text('85%'), findsOneWidget);
    expect(find.text('State education fund share of net'), findsOneWidget);
    expect(find.text('School revenue'), findsOneWidget);
    expect(find.text('\$1234.56'), findsOneWidget);
    expect(find.text('-\$36.10'), findsOneWidget, reason: 'refunds and fees keep their sign');
    expect(find.text('State education fund'), findsOneWidget, reason: 'the state share uses the district\'s fund name');
    expect(find.text('Marketplace fee'), findsNothing, reason: 'a zero line is left out, as on the web');
    expect(find.text('Home game vs Central × 2 · \$10.00'), findsOneWidget);
    expect(find.textContaining('Alex Kim'), findsOneWidget);

    await tester.tap(find.text('Home game vs Central × 2 · \$10.00'));
    await tester.pumpAndSettle();
    expect(find.text('School'), findsOneWidget);
    expect(find.text('\$8.03'), findsOneWidget);
    expect(find.text('Refund: State education fund'), findsOneWidget);
    expect(find.text('-\$0.47'), findsOneWidget);

    expect(find.text('Refund'), findsNothing, reason: 'refunds stay on the web');
    expect(find.text('To refund a payment, use Ticketing & revenue on the web.'), findsOneWidget);
    expect(find.text('Ticketing & revenue on the web'), findsOneWidget);
    expect(fake.requests.where((r) => r.method != 'GET'), isEmpty);
  });

  testWidgets('adding tickets checks the values first and sends exactly the ticket type; an answer that never came says so and reads again', (tester) async {
    var adds = 0;
    final fake = FakeServer({
      ...ticketing(),
      'POST /api/events/e2/ticket-types': (_) => ++adds == 1 ? {'data': {'id': 't1'}} : http.Response('{"error":"internal_error"}', 503),
    }, role: 'principal');
    await launch(tester, fake);
    await openTicketing(tester);
    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Event').last);
    await tester.pumpAndSettle();
    expect(find.textContaining('Home game vs Central ·'), findsWidgets);
    expect(find.textContaining('Practice ·'), findsNothing, reason: 'past events are not offered');
    await tester.tap(find.textContaining('Home game vs Central ·').last);
    await tester.pumpAndSettle();

    await enter(tester, 'How many', '0');
    await tester.tap(find.text('Add tickets'));
    await tester.pumpAndSettle();
    expect(find.text('Check the name, price and capacity.'), findsOneWidget);
    expect(fake.sent('POST', '/api/events/e2/ticket-types'), isEmpty);

    await enter(tester, 'How many', '250');
    await enter(tester, 'Price (\$, 0 for free)', '7.5');
    await enter(tester, 'Ticket or pass name', '  Adult  ');
    await tester.tap(find.text('Add tickets'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/events/e2/ticket-types').single.body),
        {'name': 'Adult', 'passKind': 'admission', 'priceCents': 750, 'capacity': 250, 'salesOpen': true});
    expect(find.text('Tickets added'), findsOneWidget);

    // A season pass needs its season.
    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Pass type'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Season livestream pass').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Add tickets'));
    await tester.pumpAndSettle();
    expect(find.text('Pick a stream season for a season pass.'), findsOneWidget);
    expect(fake.sent('POST', '/api/events/e2/ticket-types'), hasLength(1));

    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Stream season'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Winter basketball (2026-2027)').last);
    await tester.pumpAndSettle();
    await tester.tap(find.byType(SwitchListTile));
    await tester.pumpAndSettle();
    final reads = fake.sent('GET', '/api/commerce/report').length;
    await tester.tap(find.text('Add tickets'));
    await tester.pumpAndSettle();
    final body = jsonDecode(fake.sent('POST', '/api/events/e2/ticket-types').last.body) as Map;
    expect(body['passKind'], 'season_stream_pass');
    expect(body['streamSeasonId'], season);
    expect(body['salesOpen'], false);
    expect(body.keys, isNot(contains('currency')), reason: 'the server sets dollars, as from the web');
    expect(find.text('We couldn\'t confirm whether that ticket was saved. Check before trying again.'), findsOneWidget);
    expect(fake.sent('GET', '/api/commerce/report').length, reads + 1);
    expectNoMoney(fake);
  });

  testWidgets('gate check-in sends the code for the chosen event and says plainly when a ticket was already used', (tester) async {
    var scans = 0;
    final fake = FakeServer({
      ...ticketing(),
      'POST /api/events/e2/check-in': (_) =>
          ++scans == 1 ? {'data': {'id': 'k', 'status': 'checked_in'}} : http.Response('{"error":"ticket_not_checkin_eligible"}', 409),
    }, role: 'principal');
    await launch(tester, fake);
    await openTicketing(tester);
    await enter(tester, 'Ticket code (type or paste)', 'short');
    await tester.tap(find.text('Check in'));
    await tester.pumpAndSettle();
    expect(find.text('Type or paste the whole ticket code.'), findsOneWidget);
    expect(fake.sent('POST', '/api/events/e2/check-in'), isEmpty);

    const code = 'abcdefghijklmnopqrstuvwxyz012345';
    await enter(tester, 'Ticket code (type or paste)', ' $code ');
    await tester.tap(find.text('Check in'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/events/e2/check-in').single.body), {'ticketCode': code});
    expect(find.text('✓ Admitted.'), findsOneWidget);

    await enter(tester, 'Ticket code (type or paste)', code);
    await tester.tap(find.text('Check in'));
    await tester.pumpAndSettle();
    expect(find.text('That ticket was already used or refunded.'), findsOneWidget);
    expectNoMoney(fake);
  });

  testWidgets('a vice principal, who signs in as a principal, gets the same screen', (tester) async {
    final fake = FakeServer(ticketing(), role: 'vice_principal');
    await launch(tester, fake);
    await openTicketing(tester);
    expect(find.text('School revenue'), findsOneWidget);
    expect(find.text('Add tickets or stream passes'), findsOneWidget);
  });

  testWidgets('a teacher sees no ticket setup or revenue and never asks for the report', (tester) async {
    final fake = FakeServer(ticketing());
    await launch(tester, fake);
    await openClubs(tester);
    expect(find.text('Ticketing & revenue'), findsNothing);
    expect(find.text('Ticketing & revenue is on the web.'), findsOneWidget);
    expect(find.byType(LeadTicketingScreen), findsNothing);
    expect(fake.sent('GET', '/api/commerce/report'), isEmpty);
    expect(fake.sent('GET', '/api/stream-seasons'), isEmpty);
  });

  testWidgets('a family\'s Clubs & Sports has no ticket setup or revenue', (tester) async {
    // APP-02 (#1178) gave families their own Clubs & Sports tab.
    final fake = FakeServer({...ticketing(), 'GET /api/activities': (_) => {'data': []}, 'GET /api/events': (_) => {'data': []}}, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Clubs & Sports');
    expect(find.textContaining('Ticketing & revenue'), findsNothing);
    expect(find.text('Add tickets'), findsNothing);
    expect(find.byType(LeadTicketingScreen), findsNothing);
    expect(fake.sent('GET', '/api/commerce/report'), isEmpty);
  });

  testWidgets('a student\'s Clubs & Sports has no ticket setup or revenue', (tester) async {
    final fake = FakeServer({...ticketing(), 'GET /api/my/sports-clearance': (_) => {'data': []}}, role: 'pupil');
    await launch(tester, fake);
    await openTab(tester, 'Clubs & Sports');
    expect(find.textContaining('Ticketing & revenue'), findsNothing);
    expect(find.text('Add tickets'), findsNothing);
    expect(find.byType(LeadTicketingScreen), findsNothing);
    expect(fake.sent('GET', '/api/commerce/report'), isEmpty);
  });
}
