import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch, now;

void main() {
  testWidgets('APP-03 a teacher sends a report and sees it listed', (tester) async {
    var sent = false, refuse = true;
    final fake = FakeServer({
      'GET /api/teacher/dashboard': (_) => {'data': {}},
      'GET /api/teacher/reports': (_) => {'data': [
            if (sent) {'id': 'r1', 'domain': 'facilities', 'kind': 'Window', 'status': 'open', 'priority': 'normal', 'summary': 'It will not latch', 'created_at': now},
          ], 'page': {'nextOffset': null}},
      'POST /api/school-operations/facilities': (_) {
        if (refuse) return http.Response('{"error":"report_text_not_allowed"}', 400);
        sent = true;
        return {'data': {'id': 'r1'}};
      },
    }, role: 'teacher');
    await launch(tester, fake);
    final open = find.text('Report a problem');
    await tester.ensureVisible(open);
    await tester.tap(open);
    await tester.pumpAndSettle();
    expect(find.text('You haven\'t sent any reports.'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextField, 'What it\'s about'), 'Window');
    await tester.enterText(find.widgetWithText(TextField, 'What\'s wrong'), 'It will not latch');
    final send = find.widgetWithText(FilledButton, 'Send report');
    await tester.ensureVisible(send);
    await tester.tap(send);
    await tester.pumpAndSettle();
    expect(find.text('This may name a student or include health, IEP or discipline details. Reword it.'), findsOneWidget);
    expect(find.text('It will not latch'), findsOneWidget, reason: 'the typed text is kept');

    refuse = false;
    ScaffoldMessenger.of(tester.element(send)).clearSnackBars();
    await tester.pumpAndSettle();
    await tester.tap(send);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/school-operations/facilities').last.body),
        {'kind': 'Window', 'summary': 'It will not latch', 'priority': 'normal'});
    expect(find.text('Report sent.'), findsOneWidget);
    expect(find.textContaining('Building or equipment · Window'), findsOneWidget);
  });
}
