// PARENT-08 (P8-4): a family opens a learner; a section that fails says so and leaves the rest.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, launch;

Future<FakeServer> openSam(WidgetTester tester, {required bool teach}) async {
    tester.view.physicalSize = const Size(400, 2600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final fake = FakeServer({
      'GET /api/homeschool/me': (_) => {
            'data': {
              'family': {'name': 'Oak House'},
              'role': 'owner',
              'familyEventsThisWeek': 0,
              'learners': [
                {'id': 'l1', 'displayName': 'Sam', 'authority': 'full'}
              ]
            }
          },
      'GET /api/homeschool/learners/l1/plan': (_) => {
            'data': {
              'canTeach': teach,
              'goals': [
                {'text': 'Read 20 books', 'status': 'active'}
              ]
            }
          },
      'GET /api/homeschool/learners/l1/progress': (_) => {
            'data': {
              'courses': [
                {'title': 'Fractions', 'subject': 'Math', 'school_year': '2026-2027', 'work_items': 2, 'percent': 90}
              ]
            }
          },
      'GET /api/homeschool/learners/l1/attendance': (_) => {
            'data': {
              'totals': {'instructionalDays': 3, 'hours': 7.5, 'absentDays': 1},
              'sessions': [
                {'day': '2026-12-01', 'kind': 'co_op', 'minutes': 90, 'voided': false},
                {'day': '2026-12-02', 'kind': 'field_trip', 'minutes': 60, 'voided': true}
              ]
            }
          },
      'GET /api/homeschool/learners/l1/work': (_) => {
            'data': [
              {'title': 'Volcano poster', 'doneOn': '2026-12-03', 'score': 9, 'maxScore': 10, 'voided': false}
            ]
          },
      'POST /api/homeschool/learners/l1/attendance': (_) => {'data': {'id': 'a1'}},
      'POST /api/homeschool/learners/l1/work': (_) => {'data': {'id': 'w1'}},
    }, role: 'family_member');
    await launch(tester, fake);
    await tester.tap(find.text('Sam'));
    await tester.pumpAndSettle();
    expect(find.text('Add a book'), findsNothing); // reading didn't answer, so no button
    return fake;
}

void main() {
  testWidgets('a learner shows courses, goals, attendance, work and reading', (tester) async {
    await openSam(tester, teach: false);
    expect(find.text('Log attendance'), findsNothing); // a view-only member can't record
    expect(find.text('Math · 2026-2027 · 2 pieces of work · 90%'), findsOneWidget);
    expect(find.text('Read 20 books'), findsOneWidget);
    expect(find.text('3 school days · 7.5 hours · 1 absent'), findsOneWidget);
    expect(find.text('Co-op · 90 minutes'), findsOneWidget);
    expect(find.textContaining('Field trip'), findsNothing);
    expect(find.text('Volcano poster'), findsOneWidget);
    expect(find.text('This couldn\'t be loaded. Pull down to try again.'), findsOneWidget); // reading isn't answered
  });

  testWidgets('someone who teaches the learner logs attendance and adds work', (tester) async {
    final fake = await openSam(tester, teach: true);
    await tester.tap(find.text('Log attendance'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(find.text('Enter the minutes, from 0 to 1440.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Minutes'), '45');
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    final day = DateTime.now().toIso8601String().substring(0, 10);
    expect(jsonDecode(fake.sent('POST', '/api/homeschool/learners/l1/attendance').single.body), {'day': day, 'kind': 'instruction', 'minutes': 45});
    await tester.tap(find.text('Add work'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Title'), 'Poem');
    await tester.enterText(find.widgetWithText(TextField, 'Score (optional)'), '8');
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/homeschool/learners/l1/work'), isEmpty); // a score needs a maximum
    await tester.enterText(find.widgetWithText(TextField, 'Out of (optional)'), '10');
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/homeschool/learners/l1/work').single.body),
        {'title': 'Poem', 'kind': 'assignment', 'doneOn': day, 'score': 8, 'maxScore': 10});
  });
}
