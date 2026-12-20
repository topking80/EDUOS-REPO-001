// LRN-10: programs of study on the phone. A counselor reads the catalog, a
// program's course sequence and its participants, and filters by status; a
// teacher gets no way in.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, openTab;

void main() {
  const path = '/api/learning/cte-programs';
  Map<String, Handler> server() => {
        'GET $path': (_) => {'data': [
              {'id': 'cp1', 'title': 'Health Science Pathway', 'career_cluster': 'healthcare_human_services', 'cip_code': '51.0000', 'status': 'published'},
              {'id': 'cp2', 'title': 'Welding Technology', 'career_cluster': 'advanced_manufacturing', 'status': 'draft'},
            ]},
        'GET $path/cp1': (_) => {'data': {'id': 'cp1', 'title': 'Health Science Pathway', 'status': 'published', 'courses': [
              {'course_id': 'k1', 'sequence_position': 1, 'course_role': 'introductory'},
              {'course_id': 'k9', 'sequence_position': 3, 'course_role': 'concentrator'},
            ]}},
        'GET /api/learning/courses': (_) => {'data': {'courses': [{'id': 'k1', 'title': 'Health Science I'}]}},
        'GET $path/cp1/participants': (_) => {'data': [
              {'id': 'pp1', 'student_id': 'st1', 'status': 'active', 'started_on': '2026-09-01', 'courses_completed': 2, 'is_concentrator': true},
              {'id': 'pp0', 'student_id': 'st2', 'status': 'withdrawn', 'started_on': '2026-08-20', 'end_reason': 'Moved to another program', 'courses_completed': 0, 'is_concentrator': false},
            ]},
        'GET /api/interventions/people': (_) => {'data': {'students': [{'id': 'st1', 'displayName': 'Alice A'}, {'id': 'st2', 'displayName': 'Ben B'}], 'staff': []}},
      };

  testWidgets('a counselor reads the catalog, a sequence and its participants, and filters by status', (tester) async {
    final fake = FakeServer(server(), role: 'counselor');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.scrollUntilVisible(find.text('Open programs of study'), 300, scrollable: find.byType(Scrollable).first);
    await tester.ensureVisible(find.text('Open programs of study'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open programs of study'));
    await tester.pumpAndSettle();
    expect(find.text('Health Science Pathway'), findsOneWidget);
    expect(find.text('Healthcare and human services · CIP 51.0000'), findsOneWidget);
    expect(find.text('Advanced manufacturing'), findsOneWidget);
    expect(find.text('Draft'), findsOneWidget);

    await tester.tap(find.text('Details').first);
    await tester.pumpAndSettle();
    expect(find.text('1. Health Science I'), findsOneWidget);
    expect(find.text('3. A course in the district'), findsOneWidget);
    expect(find.text('Concentrator'), findsWidgets);
    expect(find.text('2 participants · 1 concentrator'), findsOneWidget);
    expect(find.text('Alice A · started Tue, Sep 1, 2026'), findsOneWidget);
    expect(find.text('2 sequence courses completed'), findsOneWidget);
    expect(find.text('0 sequence courses completed · Reason: Moved to another program'), findsOneWidget);

    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Participation status'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Active').last);
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '$path/cp1/participants').last.url.queryParameters, {'status': 'active'});
    expect(fake.sent('POST', '$path/cp1/participants'), isEmpty); // read only
  });

  testWidgets('a teacher gets no way in', (tester) async {
    final fake = FakeServer(server(), role: 'teacher');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Open programs of study'), findsNothing);
    expect(fake.sent('GET', path), isEmpty);
  });
}
