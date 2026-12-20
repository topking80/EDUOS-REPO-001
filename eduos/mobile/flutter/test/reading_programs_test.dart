// LRN-09: a counselor reads the district's reading programs with their bands
// from the Staffing tab, reads a program's results with the band label,
// filters by window and voids one with a reason; a teacher gets no way in.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab;

void main() {
  const base = '/api/learning/reading-programs';
  final Map<String, Handler> server = {
    'GET $base': (_) => {'data': [
          {'id': 'rp1', 'name': 'Phonics Check', 'screener_name': 'Letter Sounds', 'grade_min': 'K', 'grade_max': '3', 'status': 'published'},
        ]},
    'GET $base/rp1': (_) => {'data': {'id': 'rp1', 'name': 'Phonics Check', 'screener_name': 'Letter Sounds', 'grade_min': 'K', 'grade_max': '3', 'status': 'published', 'bands': [
          {'id': 'b1', 'label': 'Needs support', 'min_score': '0', 'max_score': '40'},
          {'id': 'b2', 'label': 'On benchmark', 'min_score': '40', 'max_score': '100'},
        ]}},
    'GET $base/rp1/results': (_) => {'data': [
          {'id': 'rr1', 'student_id': 'st1', 'band_id': 'b2', 'score': '52', 'screening_window': 'fall', 'school_year': '2026-2027', 'administered_on': '2026-09-15'},
          {'id': 'rr2', 'student_id': 'st2', 'band_id': 'b1', 'score': '31', 'screening_window': 'fall', 'school_year': '2026-2027', 'administered_on': '2026-09-14',
            'voided_at': now, 'void_reason': 'Wrong student'},
        ]},
    'GET /api/interventions/people': (_) => {'data': {'students': [
          {'id': 'st1', 'displayName': 'Alice A', 'schoolId': 's1', 'grade': '2'},
          {'id': 'st2', 'displayName': 'Ben B', 'schoolId': 's1', 'grade': '3'},
        ], 'staff': []}},
    'POST /api/learning/reading-results/rr1/void': (_) => {'data': {'id': 'rr1'}},
  };

  testWidgets('a counselor reads bands and results and voids a result', (tester) async {
    final fake = FakeServer(server, role: 'counselor');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.scrollUntilVisible(find.text('Open reading screening'), 300, scrollable: find.byType(Scrollable).first);
    await tester.ensureVisible(find.text('Open reading screening'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open reading screening'));
    await tester.pumpAndSettle();
    expect(find.text('Letter Sounds · grades K to 3'), findsOneWidget);
    expect(find.text('Needs support: from 0 up to 40'), findsOneWidget);
    expect(find.text('Published'), findsOneWidget);

    await tester.tap(find.text('Results for Phonics Check'));
    await tester.pumpAndSettle();
    expect(find.text('Alice A · 52 · On benchmark'), findsOneWidget);
    expect(find.text('Ben B · 31 · Needs support'), findsOneWidget);
    expect(find.text('Fall 2026-2027 · Mon, Sep 14, 2026 · Voided: Wrong student'), findsOneWidget);
    expect(find.text('Voided'), findsOneWidget);
    expect(find.text('Void'), findsOneWidget);

    await tester.tap(find.text('Void'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'Scored the wrong form');
    await tester.tap(find.widgetWithText(FilledButton, 'Void'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/learning/reading-results/rr1/void').single.body), {'reason': 'Scored the wrong form'});

    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Screening window'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Winter').last);
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '$base/rp1/results').last.url.queryParameters, {'window': 'winter'});
  });

  testWidgets('a teacher gets no way in', (tester) async {
    final fake = FakeServer(server, role: 'teacher');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Open reading screening'), findsNothing);
    expect(fake.sent('GET', base), isEmpty);
  });
}
