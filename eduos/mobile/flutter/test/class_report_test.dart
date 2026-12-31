import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, launch;

void main() {
  testWidgets('APP-03 a teacher reads the class report', (tester) async {
    final fake = FakeServer({
      'GET /api/teacher/dashboard': (_) => {'data': {}},
      'GET /api/teacher/class-report': (_) => {'data': {'since': '2026-12-02', 'today': '2026-12-31', 'courses': [
            {'id': 'c1', 'title': 'Math', 'term': 'Year', 'students': 2,
              'attendance': {'present': 3, 'tardy': 1, 'absent': 0, 'excused': 0},
              'grades': {'average': null, 'below70': 0, 'ungraded': 2, 'missing': 1, 'toGrade': 2, 'toReview': 0},
              'support': {'students': 1, 'referrals': 2, 'cases': 0}},
          ]}},
    }, role: 'teacher');
    await launch(tester, fake);
    final open = find.text('Class report');
    await tester.ensureVisible(open);
    await tester.tap(open);
    await tester.pumpAndSettle();
    expect(find.text('3 present · 1 tardy · 0 absent · 0 excused'), findsOneWidget);
    expect(find.text('No graded work yet.'), findsOneWidget);
    expect(find.text('1 student with open support: 2 referrals, 0 cases'), findsOneWidget);
  });
}
