// FIN-13: the second person on a refund, on the phone. Only someone who may
// confirm sees Confirm, the asker only Withdraw, and nothing is sent unconfirmed.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'leader_screens_test.dart' show FakeServer, launch;

Map<String, Object?> _request(String id, {bool canConfirm = false, bool mine = false}) => {
      'id': id, 'title': 'Spring concert', 'payer': 'Gran Lee', 'amountCents': 800, 'currency': 'USD',
      'requestedBy': 'Pat Principal', 'requestedAt': '2027-01-01T12:00:00Z', 'canConfirm': canConfirm, 'mine': mine,
    };

FakeServer _server(String role, List<Map<String, Object?>> waiting) => FakeServer({
      'GET /api/me': (_) => {'userId': 'u-1', 'displayName': 'Staff Person', 'role': role, 'districtId': 'd1', 'schoolId': 's1'},
      'GET /api/memberships': (_) => {'data': []},
      'GET /api/commerce/refund-requests': (_) => {'data': waiting},
    }, role: role);

Future<void> _open(WidgetTester tester, FakeServer fake) async {
  await launch(tester, fake);
  tester.view.physicalSize = const Size(800, 4000);
  await tester.tap(find.byTooltip('Account'));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Refunds waiting'));
  await tester.pumpAndSettle();
}

Iterable<String> _writes(FakeServer fake) => fake.requests.where((r) => r.method != 'GET').map((r) => '${r.method} ${r.url.path} ${r.body}');

void main() {
  testWidgets('a delegate confirms only after saying yes', (tester) async {
    final fake = _server('school_secretary', [_request('r1', canConfirm: true)]);
    fake.routes['POST /api/commerce/refund-requests/r1/decision'] = (_) => {'data': {'status': 'succeeded'}};
    await _open(tester, fake);
    expect(find.text('Withdraw'), findsNothing);
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(_writes(fake), isEmpty);
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Refund'));
    await tester.pumpAndSettle();
    expect(_writes(fake), ['POST /api/commerce/refund-requests/r1/decision {"decision":"approved"}']);
    expect(find.text('Refunded.'), findsOneWidget);
  });

  testWidgets('the asker can only withdraw', (tester) async {
    final fake = _server('principal', [_request('r2', mine: true)]);
    fake.routes['POST /api/commerce/refund-requests/r2/decision'] = (_) => {'data': {'withdrawn': true}};
    await _open(tester, fake);
    expect(find.text('Confirm'), findsNothing);
    expect(find.text('Decline'), findsNothing);
    expect(find.textContaining('Asked by you'), findsOneWidget);
    await tester.tap(find.text('Withdraw'));
    await tester.pumpAndSettle();
    expect(_writes(fake), ['POST /api/commerce/refund-requests/r2/decision {"decision":"withdrawn"}']);
  });

  testWidgets('a double tap declines once, and a refusal does not talk about confirming', (tester) async {
    final fake = _server('principal', [_request('r4', canConfirm: true)]);
    fake.routes['POST /api/commerce/refund-requests/r4/decision'] = (_) => http.Response('{"error":"refund_confirm_not_allowed"}', 403);
    await _open(tester, fake);
    // Both presses before the screen rebuilds. Two awaited taps let the fake server answer in between.
    final press = tester.widget<OutlinedButton>(find.widgetWithText(OutlinedButton, 'Decline')).onPressed!;
    press();
    press();
    await tester.pumpAndSettle();
    expect(_writes(fake), hasLength(1));
    expect(find.text('You can\'t change this request.'), findsOneWidget);
  });

  testWidgets('a server failure never claims the refund failed', (tester) async {
    final fake = _server('principal', [_request('r3', canConfirm: true)]);
    fake.routes['POST /api/commerce/refund-requests/r3/decision'] = (_) => http.Response('{"error":"internal_error"}', 500);
    await _open(tester, fake);
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Refund'));
    await tester.pumpAndSettle();
    expect(find.text('We couldn\'t confirm whether that went through. Check the list before trying again.'), findsOneWidget);
  });
}
