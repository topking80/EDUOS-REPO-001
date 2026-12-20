import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/purchasing_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch, openTab;

const listPath = '/api/purchasing/requests';

Map<String, Object?> request(String id, String title, String requestedBy, String status) => {
      'id': id, 'schoolId': 's1', 'requestedBy': requestedBy, 'title': title, 'vendorName': 'Maple Supplies', 'vendorId': 'v1',
      'justification': 'Worn out', 'amountCents': 12500, 'currency': 'USD', 'financialControlId': 'fc-$id',
      'controlStatus': status, 'createdAt': '2026-12-18T15:00:00Z',
    };

final requests = [
  request('pr1', 'Classroom chairs', 'u1', 'submitted'),
  request('pr2', 'Science kits', 'u9', 'submitted'),
  request('pr3', 'Library shelves', 'u9', 'approved'),
];

Map<String, Object? Function(http.Request)> routes() => {
      'GET $listPath': (_) => {'data': requests},
      'GET /api/purchasing/vendors': (_) => {'data': [
            {'id': 'v1', 'name': 'Maple Supplies', 'status': 'active'},
            {'id': 'v2', 'name': 'Old Vendor', 'status': 'suspended'},
          ]},
      for (final r in requests) 'GET $listPath/${r['id']}': (_) => {'data': r},
      'GET $listPath/pr3/quote': (_) => {'data': {
            'id': 'q3', 'requestId': 'pr3', 'vendorId': 'v1', 'currency': 'USD', 'totalCents': 12500, 'capturedAt': '2026-12-18T16:00:00Z',
            'lineItems': [{'position': 1, 'description': 'Shelf', 'quantity': 5, 'unitPriceCents': 2500, 'lineTotalCents': 12500}],
          }},
    };

Future<void> tapText(WidgetTester tester, String text) async {
  final finder = find.text(text).last;
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

Finder inDialog(String text) => find.descendant(of: find.byType(AlertDialog), matching: find.text(text));

void main() {
  testWidgets('the requester sees no approve control on their own request', (tester) async {
    final fake = FakeServer(routes(), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Purchasing');

    expect(find.byType(PurchasingScreen), findsWidgets);
    expect(find.text('Classroom chairs'), findsOneWidget);
    expect(find.text('Old Vendor'), findsNothing);
    await tapText(tester, 'Classroom chairs');

    expect(find.text('You asked for this, so another school or district leader must approve it.'), findsOneWidget);
    expect(find.text('Approve request'), findsNothing);
    expect(find.text('Reject request'), findsNothing);
    expect(find.text('Cancel request'), findsOneWidget);
    expect(find.text('Choose a budget line'), findsOneWidget);
  });

  testWidgets("another leader's request is rejected with a reason", (tester) async {
    final fake = FakeServer({
      ...routes(),
      'POST /api/finance/controls/fc-pr2/decision': (_) => {'data': {'id': 'fc-pr2', 'status': 'rejected'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Purchasing');
    await tapText(tester, 'Science kits');

    expect(find.text('Approve request'), findsOneWidget);
    expect(find.text('Choose a budget line'), findsNothing);
    await tapText(tester, 'Reject request');
    await tester.enterText(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), 'Over the supply budget');
    await tester.tap(inDialog('Reject request'));
    await tester.pumpAndSettle();

    final sent = fake.sent('POST', '/api/finance/controls/fc-pr2/decision');
    expect(sent, hasLength(1));
    expect(jsonDecode(sent.single.body), {'approve': false, 'reason': 'Over the supply budget'});
    expect(find.text('Request rejected.'), findsOneWidget);
  });

  testWidgets("the server's refusal of a purchase order without a budget line is shown in plain words", (tester) async {
    final fake = FakeServer({
      ...routes(),
      'POST $listPath/pr3/purchase-order': (_) => http.Response('{"error":"purchase_order_requires_budget_line"}', 409),
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Purchasing');
    await tapText(tester, 'Library shelves');

    expect(find.text('Shelf · 5 × \$25.00 = \$125.00'), findsOneWidget);
    await tapText(tester, 'Issue purchase order');
    await tester.tap(inDialog('Issue purchase order'));
    await tester.pumpAndSettle();

    final sent = fake.sent('POST', '$listPath/pr3/purchase-order');
    expect(sent, hasLength(1));
    expect(jsonDecode(sent.single.body)['idempotencyKey'], matches(RegExp(r'^[0-9a-f]{32}$')));
    expect(find.textContaining('needs an approved budget line from the same school'), findsWidgets);
  });

  testWidgets('a new request sends what was typed, with a directory vendor', (tester) async {
    final fake = FakeServer({
      ...routes(),
      'POST $listPath': (_) => {'data': {'id': 'pr9'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Purchasing');

    await tester.enterText(find.widgetWithText(TextField, 'What to buy'), 'Paper');
    await tester.enterText(find.widgetWithText(TextField, "Why it's needed"), 'Term start');
    await tester.enterText(find.widgetWithText(TextField, 'Amount (USD)'), '40.50');
    await tapText(tester, 'Send for approval');

    final sent = fake.sent('POST', listPath);
    expect(sent, hasLength(1));
    final body = jsonDecode(sent.single.body) as Map<String, dynamic>;
    expect(body..remove('idempotencyKey'), {'title': 'Paper', 'justification': 'Term start', 'amountCents': 4050, 'vendorId': 'v1'});
  });

  testWidgets('a teacher gets no purchasing tab', (tester) async {
    final fake = FakeServer(routes(), role: 'teacher');
    await launch(tester, fake);
    expect(find.text('Purchasing'), findsNothing);
    if (find.text('More').evaluate().isNotEmpty) {
      await tester.tap(find.text('More'));
      await tester.pumpAndSettle();
    }
    expect(find.text('Purchasing'), findsNothing);
    expect(fake.sent('GET', listPath), isEmpty);
  });

  testWidgets('a 403 refusal is a plain message, not a retry loop', (tester) async {
    final fake = FakeServer({
      ...routes(),
      'GET $listPath': (_) => http.Response('{"error":"purchasing_role_required"}', 403),
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Purchasing');

    expect(find.text("You don't have access to purchasing."), findsOneWidget);
    expect(find.text('Retry'), findsNothing);
  });
}
