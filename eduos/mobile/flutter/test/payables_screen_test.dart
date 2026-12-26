import 'dart:async';

import 'package:eduos_mobile_branding/ui/screens/payables_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch, openTab;

const agingPath = '/api/finance/accounts-payable/aging';
const futureAsOf = '2026-12-31';

Map<String, Object?> report({String asOf = futureAsOf, bool truncated = false}) => {
      'asOf': asOf,
      'totals': {
        'USD': {'currentCents': 4200, 'days31To60Cents': 2000, 'days61To90Cents': 2000, 'over90Cents': 1000, 'totalCents': 9200, 'invoiceCount': 2},
        'EUR': {'currentCents': 500, 'days31To60Cents': 0, 'days61To90Cents': 0, 'over90Cents': 0, 'totalCents': 500, 'invoiceCount': 1},
      },
      'vendors': [
        {'vendorId': 'v1', 'vendorName': 'Maple Supplies', 'totals': {
          'USD': {'currentCents': 4200, 'days31To60Cents': 2000, 'days61To90Cents': 2000, 'over90Cents': 1000, 'totalCents': 9200, 'invoiceCount': 2},
        }},
      ],
      'schools': [
        {'schoolId': 's1', 'schoolName': 'Maple', 'totals': {
          'USD': {'currentCents': 4200, 'days31To60Cents': 2000, 'days61To90Cents': 2000, 'over90Cents': 1000, 'totalCents': 9200, 'invoiceCount': 2},
        }},
      ],
      'invoices': [
        {'invoiceId': 'i1', 'invoiceNumber': 'INV-1001', 'purchaseOrderId': 'po1', 'purchaseOrderNumber': 'PO-1001',
          'vendorId': 'v1', 'vendorName': 'Maple Supplies', 'schoolId': 's1', 'schoolName': 'Maple', 'amountCents': 4200,
          'currency': 'USD', 'receivedAt': '2026-12-19T15:00:00Z', 'ageDays': 12, 'bucket': 'current', 'paymentStatus': 'submitted'},
      ],
      'invoicesTruncated': truncated,
    };

void main() {
  testWidgets('principal sees per-currency totals, vendors, schools and the invoice', (tester) async {
    final fake = FakeServer({
      'GET $agingPath': (_) => {'data': report()},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Payables');

    expect(find.byType(PayablesScreen), findsWidgets);
    expect(find.text('USD totals'), findsOneWidget);
    expect(find.text('EUR totals'), findsOneWidget);
    expect(find.text('Current (0–30 days)'), findsNWidgets(2));
    expect(find.text(r'$92.00'), findsWidgets);
    expect(find.text('EUR 5.00'), findsWidgets);
    expect(find.text('Total (2 invoices)'), findsOneWidget);
    expect(find.text('Total (1 invoice)'), findsOneWidget);
    expect(find.text('Maple Supplies'), findsWidgets);
    expect(find.text('By vendor'), findsOneWidget);
    expect(find.text('By school'), findsOneWidget);
    expect(find.text('Invoice INV-1001'), findsOneWidget);
    expect(find.textContaining('Submitted for payment'), findsOneWidget);
    expect(find.textContaining('· PO PO-1001'), findsOneWidget);
    expect(find.text('CSV download is on the web app.'), findsOneWidget);
    expect(find.text('Showing the first 200; download the CSV for all'), findsNothing);
    expect(fake.sent('GET', agingPath).single.url.queryParameters, isEmpty);
  });

  testWidgets('the report date rejects a bad day and then asks for the chosen one', (tester) async {
    final fake = FakeServer({
      'GET $agingPath': (r) => {'data': report(asOf: r.url.queryParameters['asOf'] ?? futureAsOf)},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Payables');

    await tester.enterText(find.widgetWithText(TextField, 'As of date'), '2026-13-01');
    await tester.tap(find.text('View report'));
    await tester.pump();
    expect(find.text('Enter a date like 2026-12-31, or leave it blank for today.'), findsOneWidget);
    expect(fake.sent('GET', agingPath), hasLength(1));

    await tester.enterText(find.widgetWithText(TextField, 'As of date'), futureAsOf);
    await tester.tap(find.text('View report'));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', agingPath).last.url.queryParameters['asOf'], futureAsOf);
    expect(find.textContaining('Open vendor invoices as of $futureAsOf'), findsOneWidget);
  });

  testWidgets('loading shows a spinner, then the report', (tester) async {
    final gate = Completer<void>();
    final fake = FakeServer({
      'GET $agingPath': (_) async {
        await gate.future;
        return {'data': report()};
      },
    }, role: 'principal');
    await launch(tester, fake);
    if (find.descendant(of: find.byType(NavigationBar), matching: find.text('Payables')).evaluate().isEmpty) {
      await tester.tap(find.text('More'));
      await tester.pumpAndSettle();
    }
    await tester.tap(find.text('Payables').last);
    await tester.pump();
    expect(find.byType(CircularProgressIndicator), findsWidgets);
    gate.complete();
    await tester.pumpAndSettle();
    expect(find.text('USD totals'), findsOneWidget);
  });

  testWidgets('an empty report says there are no open invoices', (tester) async {
    final fake = FakeServer({
      'GET $agingPath': (_) => {'data': report()..addAll({'totals': {}, 'vendors': [], 'schools': [], 'invoices': []})},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Payables');

    expect(find.text('No open vendor invoices as of this date.'), findsNWidgets(2));
    expect(find.text('USD totals'), findsNothing);
  });

  testWidgets('a capped list names the cap and points at the CSV', (tester) async {
    final fake = FakeServer({
      'GET $agingPath': (_) => {'data': report(truncated: true)},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Payables');
    expect(find.text('Showing the first 200; download the CSV for all'), findsOneWidget);
  });

  testWidgets('a 403 refusal is a plain message, not a retry loop', (tester) async {
    final fake = FakeServer({
      'GET $agingPath': (_) => http.Response('{"error":"forbidden"}', 403),
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Payables');

    expect(find.text("You don't have access to school money records."), findsOneWidget);
    expect(find.text('Retry'), findsNothing);
  });
}
