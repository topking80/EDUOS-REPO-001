// LRN-03: a course's staff read which standards of its approved state sets
// the course covers; a course that follows no approved set shows nothing.
import 'package:eduos_mobile_branding/ui/screens/courses_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'teacher_screens_test.dart' show FakeServer, Handler, course, launch, openTab;

void main() {
  Map<String, Handler> server({bool aligned = true}) => {
        'GET /api/learning/courses/$course': (_) => {'data': {
              'id': course, 'title': 'Grade 4 Math', 'subject': 'Math', 'gradeLevel': '4', 'term': 'Fall', 'teacher': 'Ms. Rivera',
              'canManage': true, 'grade': {}, 'mastery': {}, 'standards': [], 'units': [], 'assignments': [],
            }},
        'GET /api/learning/accommodations': (_) => {'data': []},
        'GET /api/learning/courses/$course/curriculum-coverage': (_) => {'data': {'course_id': course, 'sets': aligned
              ? [
                  {'alignment_id': 'ca1', 'state_standard_set_id': 'ss1', 'totals': {'standards': 2, 'covered': 1, 'gaps': 1}, 'standards': [
                    {'id': 'st1', 'code': '4.3A', 'grade_level': '4', 'description': 'Add fractions.', 'covered': true, 'lesson_count': 2, 'assignment_count': 1},
                    {'id': 'st2', 'code': '4.3B', 'grade_level': '4', 'description': 'Compare fractions.', 'covered': false, 'lesson_count': 0, 'assignment_count': 0},
                  ]},
                ]
              : []}},
        'GET /api/learning/state-standard-sets': (_) => {'data': [
              {'id': 'ss1', 'state_code': 'TX', 'subject': 'Math', 'title': 'TEKS Math', 'version': '2025', 'status': 'published'},
            ]},
      };

  Future<void> openCourse(WidgetTester tester) async {
    await openTab(tester, 'Courses');
    await tester.tap(find.text('Open course'));
    await tester.pumpAndSettle();
  }

  testWidgets('a teacher sees which state standards the course covers', (tester) async {
    final fake = FakeServer(server());
    await launch(tester, fake);
    await openCourse(tester);
    await tester.scrollUntilVisible(find.text('Compare fractions.'), 300, scrollable: find.descendant(of: find.byType(CourseScreen), matching: find.byType(Scrollable)).first);
    expect(find.text('TEKS Math (TX Math, 2025)'), findsOneWidget);
    expect(find.text('1 of 2 standards covered · 1 not covered yet'), findsOneWidget);
    expect(find.text('Add fractions.\n2 lessons, 1 assignment'), findsOneWidget);
    expect(find.text('Covered'), findsOneWidget);
    expect(find.text('Not covered'), findsOneWidget);
    expect(fake.requests.where((r) => r.method == 'POST'), isEmpty);
  });

  testWidgets('a course that follows no approved set shows no coverage', (tester) async {
    final fake = FakeServer(server(aligned: false));
    await launch(tester, fake);
    await openCourse(tester);
    expect(find.text('Not covered'), findsNothing);
    expect(fake.sent('GET', '/api/learning/state-standard-sets'), isEmpty);
  });
}
