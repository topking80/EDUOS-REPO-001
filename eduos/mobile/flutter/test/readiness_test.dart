// LRN-11: college and career milestones on the phone. A counselor reads the
// catalog and a milestone's records and voids one with a fixed reason; the
// superintendent reads the catalog from the overview; a vice principal gets the
// way in; a teacher and a family get none.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/ui/screens/readiness_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const path = '/api/learning/readiness-milestones';
  Map<String, Handler> server() => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/interventions/teams': (_) => {'data': []},
        'GET /api/interventions/referrals': (_) => {'data': []},
        'GET /api/interventions/plans': (_) => {'data': []},
        'GET /api/interventions/case-notes': (_) => {'data': []},
        'GET /api/interventions/people': (_) => {'data': {
              'students': [
                {'id': 'st1', 'displayName': 'Alice A', 'schoolId': 's1', 'grade': '11'},
                {'id': 'st2', 'displayName': 'Ben B', 'schoolId': 's1', 'grade': '12'},
              ],
              'staff': [],
            }},
        'GET $path': (_) => {'data': [
              {'id': 'rm1', 'code': 'fafsa_completed', 'category': 'financial_aid', 'label': 'Completed the FAFSA', 'grade_min': '11', 'grade_max': '12', 'status': 'published'},
              {'id': 'rm2', 'code': 'career_fair_attended', 'category': 'career_exploration', 'label': 'Attended a career fair', 'grade_min': '9', 'grade_max': '12', 'status': 'draft'},
            ]},
        'GET $path/rm1/records': (_) => {'data': [
              {'id': 'rr1', 'student_id': 'st1', 'school_id': 's1', 'milestone_id': 'rm1', 'school_year': '2026-2027', 'completed_on': '2026-10-02'},
              {'id': 'rr0', 'student_id': 'st2', 'school_id': 's1', 'milestone_id': 'rm1', 'school_year': '2026-2027', 'completed_on': '2026-09-20', 'voided_at': now, 'void_reason': 'duplicate'},
            ]},
      };

  Future<void> openScreen(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Open college and career milestones'), 300, scrollable: find.byType(Scrollable).first);
    await tester.ensureVisible(find.text('Open college and career milestones'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open college and career milestones'));
    await tester.pumpAndSettle();
  }

  testWidgets('a counselor reads a milestone\'s records and voids one with a fixed reason', (tester) async {
    final fake = FakeServer({
      ...server(),
      'POST /api/learning/readiness-records/rr1/void': (_) => {'data': {'id': 'rr1', 'void_reason': 'incorrect_record'}},
    }, role: 'counselor');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Completed the FAFSA'), findsOneWidget);
    expect(find.text('Grades 11–12'), findsOneWidget);
    expect(find.text('Draft'), findsOneWidget);
    expect(find.text('Records'), findsOneWidget); // a draft has no records yet
    await tester.tap(find.text('Records'));
    await tester.pumpAndSettle();
    expect(find.text('Alice A'), findsOneWidget);
    expect(find.text('Ben B'), findsOneWidget);
    expect(find.textContaining('Voided: Duplicate'), findsOneWidget);
    expect(find.text('Void'), findsOneWidget); // only the live record
    await tester.tap(find.text('Void'));
    await tester.pumpAndSettle();
    expect(find.text('Why void Alice A\'s record?'), findsOneWidget);
    await tester.tap(find.text('Incorrect record'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/learning/readiness-records/rr1/void').single.body), {'reason': 'incorrect_record'});

    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'School year'));
    await tester.pumpAndSettle();
    final d = DateTime.now();
    final start = d.month >= 7 ? d.year : d.year - 1;
    await tester.tap(find.text('${start - 1}-$start').last);
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '$path/rm1/records').last.url.queryParameters, {'school_year': '${start - 1}-$start'});
    expect(fake.sent('POST', path), isEmpty);
  });

  testWidgets('the superintendent reads the catalog from the overview', (tester) async {
    final fake = FakeServer(server(), role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Completed the FAFSA'), findsOneWidget);
    expect(find.text('Attended a career fair'), findsOneWidget);
    // The notice says "No scores"; no record or label shows a score.
    expect(find.textContaining(RegExp(r'\bscore\b', caseSensitive: false)), findsNothing);
  });

  Future<void> pumpEntry(WidgetTester tester, String role) async {
    final app = await launch(tester, FakeServer(server(), role: role));
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: ReadinessEntry()))));
    await tester.pumpAndSettle();
  }

  testWidgets('a vice principal gets the way in', (tester) async {
    await pumpEntry(tester, 'vice_principal');
    expect(find.text('Open college and career milestones'), findsOneWidget);
  });

  for (final role in ['teacher', 'parent']) {
    testWidgets('a $role gets no way in', (tester) async {
      await pumpEntry(tester, role);
      expect(find.text('Open college and career milestones'), findsNothing);
    });
  }
}
