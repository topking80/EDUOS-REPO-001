// OPS-11 on the phone: the volunteer's list, roll and drop-off, and the staff roll.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch;

Future<void> mark(WidgetTester tester, String label) async {
  await tester.tap(find.text('Not marked'));
  await tester.pumpAndSettle();
  await tester.tap(find.text(label).last);
  await tester.pumpAndSettle();
  await tester.tap(find.text('Save roll'));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('a volunteer opens their list, marks the roll and records a drop-off', (tester) async {
    final fake = FakeServer({
      'GET /api/volunteers/my-activities': (_) => {
            'data': [
              {'activityId': 'a1', 'title': 'Homework club', 'kind': 'program', 'meetsToday': true}
            ]
          },
      'GET /api/activities/a1/volunteer-roster': (_) => {
            'data': [
              {'studentId': 'k1', 'name': 'Ava Lopez', 'gradeLevel': '4', 'physicalOnFile': false, 'slips': {'total': 2, 'granted': 1}}
            ]
          },
      'PUT /api/activities/a1/volunteer-roll': (_) => {'data': {'recorded': 1}},
      'POST /api/activities/a1/volunteer-drop-offs': (_) => http.Response('{"error":"already_recorded"}', 409),
    }, role: 'volunteer');
    await launch(tester, fake);
    expect(find.byType(NavigationBar), findsNothing);
    await tester.tap(find.text('Open list'));
    await tester.pumpAndSettle();
    expect(find.text('Grade 4 · No sports physical on file · 1 of 2 slips signed'), findsOneWidget);
    // No pick-up by a volunteer (owner, 27 December): only guardians and adults the family named, released by staff.
    expect(find.textContaining(RegExp('pick', caseSensitive: false)), findsNothing);
    await mark(tester, 'Late');
    expect(jsonDecode(fake.sent('PUT', '/api/activities/a1/volunteer-roll').single.body), {
      'marks': [
        {'studentId': 'k1', 'status': 'late'}
      ]
    });
    await tester.tap(find.text('Dropped off'));
    await tester.pumpAndSettle();
    expect(find.text('That is already recorded.'), findsOneWidget);
    expect(fake.requests.where((r) => r.url.path.contains('pick')), isEmpty);
  });

  testWidgets("a teacher sees who is missing and saves today's roll", (tester) async {
    final today = DateTime.now().toIso8601String().substring(0, 10);
    final fake = FakeServer({
      'GET /api/field-trips': (_) => {
            'data': [
              {'id': 't1', 'title': 'Museum day', 'status': 'approved', 'trip_date': today}
            ]
          },
      'GET /api/activities/t1/roll': (_) => {
            'data': {
              'date': today,
              'learners': [
                {'studentId': 'k1', 'name': 'Ava Lopez'}
              ]
            }
          },
      'GET /api/activities/t1/missing-alerts': (_) => {
            'data': {
              'alerts': [
                {'name': 'Ben Ortiz', 'notifiedAt': today}
              ]
            }
          },
      'PUT /api/activities/t1/roll': (_) => {'data': {'marked': 1}},
    }, role: 'teacher');
    await launch(tester, fake);
    await tester.tap(find.text('Museum day'));
    await tester.pumpAndSettle();
    expect(find.text('Ben Ortiz'), findsOneWidget);
    expect(find.text('Parent told'), findsOneWidget);
    await mark(tester, 'Present');
    expect(jsonDecode(fake.sent('PUT', '/api/activities/t1/roll').single.body), {
      'marks': [
        {'studentId': 'k1', 'status': 'present'}
      ]
    });
  });
}
