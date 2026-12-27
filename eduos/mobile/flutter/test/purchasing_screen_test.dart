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
  {...request('pr4', 'Art supplies', 'u1', 'submitted'), 'budgetLine': {'id': 'bl3', 'lineNo': 3, 'category': 'instruction', 'amountCents': 400000}},
  {...request('pr5', 'Gym mats', 'u9', 'approved'), 'amountCents': 50000},
];

Map<String, Object?> invoice(int n, String status, String receivedBy, [String? approvedBy]) => {
      'id': 'i$n', 'purchaseOrderId': 'po5', 'invoiceNumber': 'INV-$n', 'amountCents': 10000, 'currency': 'USD',
      'receivedBy': receivedBy, 'receivedAt': '2026-12-18T17:00:00Z', 'financialControlId': 'fc-i$n', 'controlStatus': status,
      if (approvedBy != null) 'approvedBy': approvedBy,
    };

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
      'GET $listPath/pr5/purchase-order': (_) => {'data': {
            'id': 'po5', 'orderNumber': 'PO-0000000005AB', 'requestId': 'pr5', 'quoteId': 'q5', 'vendorId': 'v1', 'financialControlId': 'fc-pr5',
            'currency': 'USD', 'totalCents': 50000, 'issuedBy': 'u9', 'issuedAt': '2026-12-18T16:30:00Z', 'lineItems': [],
          }},
      // The signed-in principal (u1) recorded INV-1 and approved INV-4.
      'GET $listPath/pr5/invoices': (_) => {'data': {
            'purchaseOrderId': 'po5', 'orderNumber': 'PO-0000000005AB', 'currency': 'USD', 'totalCents': 50000, 'invoicedCents': 50000, 'remainingCents': 0,
            'invoices': [
              invoice(1, 'submitted', 'u1'), invoice(2, 'submitted', 'u9'), invoice(3, 'approved', 'u9', 'u8'),
              invoice(4, 'executed', 'u9', 'u1'), invoice(5, 'executed', 'u9', 'u8'),
            ],
          }},
    };

/// A tall screen so the whole detail list is built without scrolling.
void tallView(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 4000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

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

  testWidgets('a linked budget line shows and the link control is gone', (tester) async {
    final fake = FakeServer(routes(), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Purchasing');
    await tapText(tester, 'Art supplies');

    expect(find.text('Linked to line 3 · instruction · \$4000.00'), findsOneWidget);
    expect(find.text('Choose a budget line'), findsNothing);
  });

  testWidgets('the recorder gets no approve on their own invoice payment, and the approver no reconcile', (tester) async {
    tallView(tester);
    final fake = FakeServer({
      ...routes(),
      'POST /api/finance/controls/fc-i2/decision': (_) => {'data': {'id': 'fc-i2', 'status': 'approved'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Purchasing');
    await tapText(tester, 'Gym mats');

    expect(find.textContaining("They don't pay the vendor, move money or contact a bank or payment provider."), findsOneWidget);
    expect(find.text('You recorded this invoice, so another school or district leader must approve its payment.'), findsOneWidget);
    expect(find.text('Approve payment'), findsOneWidget, reason: 'only INV-2, which another leader recorded');
    expect(find.bySemanticsLabel('Approve payment for invoice INV-1'), findsNothing);
    expect(find.bySemanticsLabel('Approve payment for invoice INV-2'), findsOneWidget);
    expect(find.text('You approved this payment, so a third leader must reconcile it.'), findsOneWidget);
    expect(find.text('Reconcile'), findsOneWidget, reason: 'only INV-5, which someone else approved');
    expect(find.bySemanticsLabel('Reconcile invoice INV-5'), findsOneWidget);
    expect(find.text('Mark paid'), findsOneWidget);

    await tapText(tester, 'Approve payment');
    await tester.tap(inDialog('Approve payment'));
    await tester.pumpAndSettle();
    final sent = fake.sent('POST', '/api/finance/controls/fc-i2/decision');
    expect(sent, hasLength(1));
    expect(jsonDecode(sent.single.body), {'approve': true});
    expect(fake.sent('POST', '/api/finance/controls/fc-i1/decision'), isEmpty);
  });

  testWidgets('an approved invoice is marked paid with a payment reference', (tester) async {
    tallView(tester);
    final fake = FakeServer({
      ...routes(),
      'POST /api/finance/controls/fc-i3/execution': (_) => {'data': {'id': 'fc-i3', 'status': 'executed'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Purchasing');
    await tapText(tester, 'Gym mats');

    await tapText(tester, 'Mark paid');
    expect(find.descendant(of: find.byType(AlertDialog), matching: find.textContaining("EduOS doesn't send money.")), findsOneWidget);
    await tester.enterText(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), 'CHQ-2041');
    await tester.tap(inDialog('Mark paid'));
    await tester.pumpAndSettle();
    final sent = fake.sent('POST', '/api/finance/controls/fc-i3/execution');
    expect(sent, hasLength(1));
    expect(jsonDecode(sent.single.body), {'externalReference': 'CHQ-2041'});
  });

  testWidgets('a delivery is recorded and a mistake is taken back with a reason', (tester) async {
    tallView(tester);
    final receipts = '$listPath/pr5/receipts';
    final order = {'id': 'po5', 'orderNumber': 'PO-0000000005AB', 'requestId': 'pr5', 'currency': 'USD', 'totalCents': 50000, 'issuedBy': 'u9', 'issuedAt': '2026-12-18T16:30:00Z',
      'lineItems': [{'position': 1, 'description': 'Tumbling mat', 'quantity': 4, 'unitPriceCents': 10000, 'lineTotalCents': 40000}]};
    final fake = FakeServer({
      ...routes(),
      'GET $listPath/pr5/purchase-order': (_) => {'data': order},
      'GET $listPath/pr5/invoices': (_) => {'data': {'currency': 'USD', 'totalCents': 50000, 'invoicedCents': 10000, 'remainingCents': 40000,
            'invoices': [{...invoice(2, 'submitted', 'u9'), 'matchStatus': 'partly_received'}]}},
      'GET $receipts': (_) => {'data': {'currency': 'USD', 'totalCents': 50000, 'receivedCents': 20000, 'receipts': [
            {'id': 'gr1', 'position': 1, 'quantity': 3, 'recordedAt': '2026-12-19T16:30:00Z', 'reversalOf': null, 'reason': null},
            {'id': 'gr2', 'position': 1, 'quantity': -1, 'recordedAt': '2026-12-19T17:30:00Z', 'reversalOf': 'gr1', 'reason': 'One was torn'},
          ]}},
      'POST $receipts': (_) => {'data': {'id': 'gr3'}},
      'POST $receipts/gr1/reversal': (_) => {'data': {'id': 'gr4'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Purchasing');
    await tapText(tester, 'Gym mats');
    expect(find.text('2 of 4 received'), findsOneWidget);
    expect(find.text('Tumbling mat · 1 taken back: One was torn'), findsOneWidget);
    expect(find.textContaining('only part of the goods received'), findsOneWidget);
    expect(find.text('Approve payment'), findsNothing, reason: 'its goods are not all here');
    expect(find.text("Its payment can't be approved until all of its goods are recorded as received."), findsOneWidget);
    expect(find.text('Reject payment'), findsOneWidget);

    Future<void> deliver(String n) async {
      await tapText(tester, 'Record delivery');
      await tester.enterText(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), n);
      await tester.tap(inDialog('Record delivery'));
      await tester.pumpAndSettle();
    }

    await deliver('3');
    expect(fake.sent('POST', receipts), isEmpty, reason: 'only 2 are still to come');
    await deliver('2');
    final body = jsonDecode(fake.sent('POST', receipts).single.body) as Map<String, dynamic>;
    expect([body['position'], body['quantity'], (body['idempotencyKey'] as String).length], [1, 2, 32]);

    await tapText(tester, 'Take back');
    await tester.enterText(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), 'Counted twice');
    await tester.tap(inDialog('Take back'));
    await tester.pumpAndSettle();
    final back = jsonDecode(fake.sent('POST', '$receipts/gr1/reversal').single.body) as Map<String, dynamic>;
    expect([back['quantity'], back['reason']], [2, 'Counted twice'], reason: 'what is still standing of that delivery');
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
