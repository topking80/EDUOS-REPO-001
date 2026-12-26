// LRN-05: the district question bank on the phone. The superintendent
// approves another person's question and retires one; a teacher reads the bank
// with no way to approve; a family gets no way in.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const path = '/api/assessment-bank/items';
  Map<String, Handler> server() => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET $path': (r) => {'data': r.url.queryParameters['status'] == 'draft'
              ? [{'id': 'q1', 'subject': 'Math', 'grade_level': '3', 'kind': 'numeric', 'prompt': 'What is 6 × 7?', 'points': 1, 'answer_key': {'value': 42}, 'status': 'draft', 'authored_by': 'u9', 'authored_at': now}]
              : [{'id': 'q2', 'subject': 'Math', 'grade_level': '3', 'kind': 'mc', 'prompt': 'Which fraction is bigger?', 'choices': ['1/2', '1/3'], 'points': 2, 'answer_key': {'index': 0}, 'status': 'approved', 'authored_by': 'u7', 'authored_at': now}]},
      };

  Future<void> openScreen(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Open the question bank'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Open the question bank'));
    await tester.pumpAndSettle();
  }

  Future<void> pickStatus(WidgetTester tester, String label) async {
    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Which questions'));
    await tester.pumpAndSettle();
    await tester.tap(find.text(label).last);
    await tester.pumpAndSettle();
  }

  testWidgets('the superintendent retires an approved question and approves a draft', (tester) async {
    final fake = FakeServer({
      ...server(),
      'POST $path/q1/approve': (_) => {'data': {'id': 'q1', 'status': 'approved'}},
      'POST $path/q2/retire': (_) => {'data': {'id': 'q2', 'status': 'retired'}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Which fraction is bigger?'), findsOneWidget);
    expect(find.text('Multiple choice · Math grade 3 · 2 pts · 1/2 / 1/3 · Answer: 1/2'), findsOneWidget);
    expect(fake.sent('GET', path).last.url.queryParameters, {'status': 'approved'});
    await tester.tap(find.text('Retire'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'Replaced by a new item');
    await tester.tap(find.widgetWithText(FilledButton, 'Retire'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$path/q2/retire').single.body), {'retire_reason': 'Replaced by a new item'});

    await pickStatus(tester, 'Waiting for approval');
    expect(find.text('Number · Math grade 3 · 1 pt · Answer: 42'), findsOneWidget);
    await tester.tap(find.text('Approve'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$path/q1/approve').single.body), <String, Object?>{});
  });

  testWidgets('a teacher reads the bank with no way to approve or retire', (tester) async {
    final fake = FakeServer(server(), role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Which fraction is bigger?'), findsOneWidget);
    await pickStatus(tester, 'Your drafts');
    expect(find.text('What is 6 × 7?'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Retire'), findsNothing);
  });

  testWidgets('a family gets no way in', (tester) async {
    final fake = FakeServer(server(), role: 'parent');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Open the question bank'), findsNothing);
    expect(fake.sent('GET', path), isEmpty);
  });
}
