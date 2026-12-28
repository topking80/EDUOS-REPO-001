import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'leader_screens_test.dart' show FakeServer, launch;

const _sale = {'paymentId': 'p1', 'title': 'Spring concert', 'payer': 'Gran Lee', 'amountCents': 800, 'currency': 'USD', 'status': 'succeeded', 'canRequest': true};
const _request = {'id': 'r1', 'title': 'Spring concert', 'payer': 'Gran Lee', 'amountCents': 800, 'currency': 'USD', 'requestedBy': 'Sam Teacher'};

FakeServer _server(String role) => FakeServer({
  'GET /api/me': (_) => {'userId': 'u-1', 'displayName': 'Staff Person', 'role': role, 'districtId': 'd1', 'schoolId': 's1'},
  'GET /api/memberships': (_) => {'data': []},
  'GET /api/commerce/viewer-sales': (_) => {'data': [_sale]},
  'GET /api/commerce/viewer-refund-requests': (_) => {'data': [_request]},
  'GET /api/commerce/viewer-refund-helpers': (_) => {'data': [{'userId': 'u-t', 'name': 'Sam Teacher'}]},
}, role: role);

Future<void> _open(WidgetTester tester) async {
  await tester.tap(find.byTooltip('Account'));
  await tester.pumpAndSettle();
  await tester.ensureVisible(find.text('Viewer refunds'));
  await tester.tap(find.text('Viewer refunds'));
  await tester.pumpAndSettle();
}

Iterable<String> _writes(FakeServer fake) => fake.requests.where((r) => r.method != 'GET').map((r) => '${r.method} ${r.url.path} ${r.body}');

void main() {
  testWidgets('a helper asks for a refund and never sees the principal lists', (tester) async {
    final fake = _server('teacher');
    fake.routes['POST /api/commerce/viewer-sales/p1/refund-request'] = (_) => {'data': {}};
    await launch(tester, fake);
    await _open(tester);
    await tester.tap(find.text('Ask for refund'));
    await tester.pumpAndSettle();
    expect(_writes(fake).single, startsWith('POST /api/commerce/viewer-sales/p1/refund-request'));
    expect(fake.requests.where((r) => r.url.path.contains('refund-requests') || r.url.path.contains('refund-helpers')), isEmpty);
  });

  testWidgets('someone the principal did not name is told so', (tester) async {
    final fake = _server('teacher');
    fake.routes['GET /api/commerce/viewer-sales'] = (_) => http.Response('{"error":"refund_helper_required"}', 403);
    await launch(tester, fake);
    await _open(tester);
    expect(find.text("You're not a refund helper. Your principal names helpers."), findsOneWidget);
    expect(find.text('Ask for refund'), findsNothing);
  });

  testWidgets('the principal confirms before refunding and can remove a helper', (tester) async {
    final fake = _server('principal');
    fake.routes['POST /api/commerce/viewer-refund-requests/r1/decision'] = (_) => {'data': {}};
    fake.routes['POST /api/commerce/viewer-refund-helpers/remove'] = (_) => {'data': {}};
    await launch(tester, fake);
    await _open(tester);
    await tester.tap(find.text('Refund'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(_writes(fake), isEmpty);
    await tester.tap(find.text('Refund'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Refund').last);
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Remove Sam Teacher as a refund helper'));
    await tester.pumpAndSettle();
    expect(_writes(fake), [
      'POST /api/commerce/viewer-refund-requests/r1/decision {"decision":"approved"}',
      'POST /api/commerce/viewer-refund-helpers/remove {"userId":"u-t"}',
    ]);
  });
}
