// APP-09 (1.2a, 1.2b): the library desk's hold queue and overdue notices.
// A hold goes waiting, ready, picked up, or is cancelled after a question.
// Notices are per school, so a district role with no school gets none.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab, today;

void main() {
  Map<String, Handler> desk() => {
        'GET /api/library/inventory': (_) => {'data': [{'id': 'i1', 'barcode': '3900001', 'title': 'Holes'}]},
        'GET /api/library/loans': (_) => {'data': []},
        'GET /api/library/summary': (_) => {'data': {'totals': {'titles': 1, 'copies': 1, 'available': 0}}},
        // The fake ignores ?status=, so both calls get both holds; the screen keeps each once.
        'GET /api/library/reservations': (_) => {'data': [
              {'id': 'h1', 'item_id': 'i1', 'title': 'Holes', 'status': 'queued', 'created_at': now},
              {'id': 'h2', 'item_id': 'i2', 'title': 'Wonder', 'status': 'ready', 'created_at': now, 'ready_at': now},
            ]},
        'GET /api/library/overdue': (_) => {'data': [{'id': 'l1', 'title': 'Matilda', 'barcode': '3900009', 'due_at': now}]},
        'GET /api/library/notices': (_) => {'data': [{'id': 'n1', 'notice_type': 'overdue_digest', 'notice_date': today(), 'title': 'Matilda'}]},
        'POST /api/library/reservations/h1/status': (_) => {'data': {'id': 'h1', 'status': 'ready'}},
        'POST /api/library/reservations/h2/status': (_) => {'data': {'id': 'h2', 'status': 'cancelled'}},
        'POST /api/library/notices/prepare-overdue': (_) => {'data': {'queued': 2, 'notified': 5, 'channel': 'in_app', 'noticeType': 'overdue_digest'}},
      };
  Object? body(FakeServer fake, String path) => jsonDecode(fake.sent('POST', path).single.body);

  testWidgets('a librarian marks a waiting hold ready for pick-up', (tester) async {
    final fake = FakeServer(desk(), role: 'librarian');
    await launch(tester, fake);
    expect(find.text('Holes'), findsOneWidget);
    expect(find.text('Wonder'), findsOneWidget);
    await tester.ensureVisible(find.text('Ready for pick-up'));
    await tester.tap(find.text('Ready for pick-up'));
    await tester.pumpAndSettle();
    expect(body(fake, '/api/library/reservations/h1/status'), {'status': 'ready'});
    expect(find.text('Marked ready for pick-up.'), findsOneWidget);
  });

  testWidgets('cancelling a hold asks first, and Keep sends nothing', (tester) async {
    final fake = FakeServer(desk(), role: 'librarian');
    await launch(tester, fake);
    // Ready holds come first, so the first Cancel is Wonder's.
    final cancelWonder = find.widgetWithText(OutlinedButton, 'Cancel').first;
    await tester.ensureVisible(cancelWonder);
    await tester.tap(cancelWonder);
    await tester.pumpAndSettle();
    expect(find.text('Cancel the hold on Wonder?'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/library/reservations/h2/status'), isEmpty);
    await tester.tap(cancelWonder);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel hold'));
    await tester.pumpAndSettle();
    expect(body(fake, '/api/library/reservations/h2/status'), {'status': 'cancelled'});
  });

  testWidgets('overdue notices are sent after a question, and the sent list shows', (tester) async {
    final fake = FakeServer(desk(), role: 'librarian');
    await launch(tester, fake);
    expect(find.text('Matilda'), findsNWidgets(2));
    expect(find.textContaining('Overdue notice · '), findsOneWidget);
    await tester.ensureVisible(find.text('Send overdue notices'));
    await tester.tap(find.text('Send overdue notices'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send overdue notices').last);
    await tester.pumpAndSettle();
    expect(body(fake, '/api/library/notices/prepare-overdue'), {'noticeType': 'overdue_digest'});
    expect(find.text('Sent for 2 books.'), findsOneWidget);
  });

  testWidgets('APP-09 failed loan and hold feeds are not shown as empty, and check-in waits', (tester) async {
    var failing = true;
    Object failed(Object data) => failing ? http.Response('{"error":"internal_error"}', 500) : {'data': data};
    final fake = FakeServer({
      ...desk(),
      'GET /api/library/loans': (_) => failed([]),
      'GET /api/library/reservations': (_) => failed([]),
      'GET /api/library/overdue': (_) => failed([]),
    }, role: 'librarian');
    await launch(tester, fake);
    expect(find.text('No active loans.'), findsNothing);
    expect(find.text('No one is waiting for a book.'), findsNothing);
    expect(find.text('No overdue books.'), findsNothing);
    await tester.enterText(find.widgetWithText(TextField, 'Book barcode for check-in'), '3900001');
    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Check in'));
    await tester.tap(find.widgetWithText(FilledButton, 'Check in'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Check-in stopped: loans couldn’t be loaded'), findsOneWidget);

    failing = false;
    await tester.ensureVisible(find.text('Retry loans'));
    await tester.tap(find.text('Retry loans'));
    await tester.pumpAndSettle();
    expect(find.text('No active loans.'), findsOneWidget);
    expect(find.text('No one is waiting for a book.'), findsOneWidget);
    expect(find.text('Retry loans'), findsNothing);
    expect(find.textContaining('Check-in stopped'), findsNothing);
  });

  testWidgets('a superintendent with no school sees holds but cannot send notices', (tester) async {
    final fake = FakeServer({
      ...desk(),
      'GET /api/me': (_) => {'userId': 'u1', 'displayName': 'Supt', 'role': 'superintendent', 'districtId': 'd1', 'schoolId': null},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Library');
    expect(find.text('Holes'), findsOneWidget);
    expect(find.text('Send overdue notices'), findsNothing);
    expect(find.text('Notices sent'), findsNothing);
    expect(fake.sent('GET', '/api/library/notices'), isEmpty);
  });
}
