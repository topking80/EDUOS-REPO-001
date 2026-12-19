// LRN-02: the state standards crosswalk on the phone. A district leader sees
// coverage, approves another leader's proposed mapping (never their own) and
// retires a mapping; a principal gets no way in.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/state_standards_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const sets = '/api/learning/state-standard-sets';
  Map<String, Object?> mapping(String id, String status, {String by = 'u9'}) => {'id': id, 'learning_standard_id': 'ls1', 'state_standard_id': 'st1', 'relation': 'exact',
      'status': status, 'proposed_by': by, 'proposed_at': now};
  Map<String, Handler> server({List<Map<String, Object?>>? maps}) => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET $sets': (_) => {'data': [{'id': 'ss1', 'state_code': 'TX', 'subject': 'Math', 'title': 'TEKS Math', 'version': '2025', 'adopted_on': '2025-01-01', 'status': 'published'}]},
        'GET $sets/ss1': (_) => {'data': {'id': 'ss1', 'status': 'published', 'standards': [
              {'id': 'st1', 'code': '3.4A', 'grade_level': '3', 'description': 'Multiply within 100.'},
              {'id': 'st2', 'code': '3.4B', 'grade_level': '3', 'description': 'Divide within 100.'},
            ]}},
        'GET $sets/ss1/mappings': (_) => {'data': maps ?? [mapping('m1', 'proposed')]},
        'GET $sets/ss1/coverage': (_) => {'data': {'set_id': 'ss1', 'standards': [], 'covered': 0, 'uncovered': 2}},
        'GET /api/learning/standards': (_) => {'data': [{'id': 'ls1', 'code': 'D.3.1', 'description': 'Multiply facts'}]},
      };

  Future<void> openScreen(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Standards crosswalk'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Standards crosswalk'));
    await tester.pumpAndSettle();
  }

  testWidgets('a district leader approves a proposed mapping and retires one', (tester) async {
    final fake = FakeServer({
      ...server(),
      'POST /api/learning/standard-mappings/m1/approve': (_) => {'data': mapping('m1', 'approved')},
      'POST /api/learning/standard-mappings/m1/retire': (_) => {'data': mapping('m1', 'retired')},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('0 of 2 state standards covered by an approved mapping.'), findsOneWidget);
    expect(find.text('3.4A · grade 3'), findsOneWidget);
    expect(find.text('D.3.1 · Exact match'), findsOneWidget);
    expect(find.text('Waiting for approval'), findsOneWidget);
    await tester.tap(find.text('Approve'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/learning/standard-mappings/m1/approve').single.body), <String, Object?>{});

    await tester.tap(find.text('Retire'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'Replaced by a new mapping');
    await tester.tap(find.widgetWithText(FilledButton, 'Retire'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/learning/standard-mappings/m1/retire').single.body), {'retire_reason': 'Replaced by a new mapping'});
  });

  testWidgets('a district leader sees no Approve on a mapping they proposed', (tester) async {
    final fake = FakeServer(server(maps: [mapping('m1', 'proposed', by: 'u1')]), role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Waiting for approval'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
  });

  testWidgets('a principal gets no way in', (tester) async {
    final fake = FakeServer(server(), role: 'principal');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Standards crosswalk'), findsNothing);
    expect(fake.sent('GET', sets), isEmpty);
  });
}
