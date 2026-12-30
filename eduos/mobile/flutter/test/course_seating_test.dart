import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/ui/screens/course_seating_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'teacher_screens_test.dart' show FakeServer, launch;

const path = '/api/learning/courses/c1/seating';

FakeServer seating({Object? Function(http.Request)? save}) => FakeServer({
      'GET $path': (_) => {'data': {
        'canManage': true,
        'chart': {'rowsCount': 3, 'colsCount': 4},
        'assignments': [{'studentId': 'a', 'row': 1, 'col': 1, 'label': 'Front'}],
        'students': [{'studentId': 'a', 'name': 'Alice A'}, {'studentId': 'b', 'name': 'Bob B'}],
      }},
      'PUT $path': save ?? (_) => {'data': {}},
    });

Future<void> open(WidgetTester tester, FakeServer fake) async {
  final app = await launch(tester, fake);
  await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: CourseSeatingScreen(courseId: 'c1')))));
  await tester.pumpAndSettle();
}

// Boxes in order: Alice's row and seat, then Bob's.
Future<void> seatBob(WidgetTester tester, String row, String seat) async {
  await tester.enterText(find.byType(TextField).at(2), row);
  await tester.enterText(find.byType(TextField).at(3), seat);
  await tester.tap(find.text('Save seating chart'));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('APP-03 saving from the phone keeps each seat label', (tester) async {
    final fake = seating();
    await open(tester, fake);
    await seatBob(tester, '2', '4');
    expect((jsonDecode(fake.sent('PUT', path).single.body) as Map)['assignments'], [
      {'studentId': 'a', 'row': 1, 'col': 1, 'label': 'Front'},
      {'studentId': 'b', 'row': 2, 'col': 4, 'label': ''},
    ]);
  });

  for (final (row, seat, message) in [
    ('two', 'one', 'Bob B: use a row from 1 to 3'),
    ('4', '1', 'Bob B: use a row from 1 to 3'),
    ('2', '', 'Bob B: use a row from 1 to 3'),
    ('1', '1', 'Alice A and Bob B have the same seat'),
  ]) {
    testWidgets('APP-03 a seat of "$row"/"$seat" is refused before anything is sent', (tester) async {
      final fake = seating();
      await open(tester, fake);
      await seatBob(tester, row, seat);
      expect(find.textContaining(message), findsOneWidget);
      expect(fake.sent('PUT', path), isEmpty);
    });
  }

  testWidgets('APP-03 a failed save keeps what was typed', (tester) async {
    final fake = seating(save: (_) => http.Response('{"error":"internal_error"}', 503));
    await open(tester, fake);
    await seatBob(tester, '2', '4');
    expect(find.widgetWithText(TextField, '2'), findsOneWidget);
    expect(find.widgetWithText(TextField, '4'), findsOneWidget);
  });
}
