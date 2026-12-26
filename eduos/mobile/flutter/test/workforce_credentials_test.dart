// LRN-12: workforce credentials on the phone. A counselor reads the catalog
// and a credential's records, filters by school year and voids one with a
// reason code; a teacher gets no way in.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab;

void main() {
  const path = '/api/learning/workforce-credentials';
  Map<String, Handler> server() => {
        'GET $path': (_) => {'data': [
              {'id': 'wc1', 'credential_code': 'osha_10_general_industry', 'category': 'safety', 'label': 'OSHA 10-Hour General Industry', 'status': 'published'},
              {'id': 'wc2', 'credential_code': 'comptia_a_plus', 'category': 'information_technology', 'label': 'CompTIA A+', 'status': 'draft'},
            ]},
        'GET $path/wc1/attainments': (_) => {'data': [
              {'id': 'sa1', 'student_id': 'st1', 'credential_id': 'wc1', 'school_year': '2026-2027', 'earned_on': '2026-10-01', 'verification_code': 'certificate_viewed'},
              {'id': 'sa0', 'student_id': 'st2', 'credential_id': 'wc1', 'school_year': '2026-2027', 'earned_on': '2026-09-01', 'verification_code': 'issuer_report_received',
                'voided_at': now, 'void_reason_code': 'wrong_credential'},
            ]},
        'GET /api/interventions/people': (_) => {'data': {'students': [{'id': 'st1', 'displayName': 'Alice A'}, {'id': 'st2', 'displayName': 'Ben B'}], 'staff': []}},
        'POST /api/learning/workforce-credential-attainments/sa1/void': (_) => {'data': {'id': 'sa1'}},
      };

  testWidgets('a counselor reads the catalog and records, filters by school year and voids one', (tester) async {
    final fake = FakeServer(server(), role: 'counselor');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.scrollUntilVisible(find.text('Open workforce credentials'), 300, scrollable: find.byType(Scrollable).first);
    await tester.ensureVisible(find.text('Open workforce credentials'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open workforce credentials'));
    await tester.pumpAndSettle();
    expect(find.text('OSHA 10-Hour General Industry'), findsOneWidget);
    expect(find.text('Information technology'), findsOneWidget);
    expect(find.text('Draft'), findsOneWidget);
    expect(find.text('Records'), findsOneWidget); // a draft has no records

    await tester.tap(find.text('Records'));
    await tester.pumpAndSettle();
    expect(find.text('Alice A · earned Thu, Oct 1, 2026'), findsOneWidget);
    expect(find.text('2026-2027 · Certificate viewed'), findsOneWidget);
    expect(find.text('2026-2027 · Issuer report received · Voided: Wrong credential'), findsOneWidget);
    expect(find.text('Void'), findsOneWidget); // only the live record

    final today = DateTime.now();
    final start = today.month >= 7 ? today.year : today.year - 1;
    final year = '$start-${start + 1}';
    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'School year'));
    await tester.pumpAndSettle();
    await tester.tap(find.text(year).last);
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '$path/wc1/attainments').last.url.queryParameters, {'school_year': year});

    await tester.tap(find.text('Void'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Wrong student'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/learning/workforce-credential-attainments/sa1/void').single.body), {'reason_code': 'wrong_student'});
  });

  testWidgets('a teacher gets no way in', (tester) async {
    final fake = FakeServer(server(), role: 'teacher');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Open workforce credentials'), findsNothing);
    expect(fake.sent('GET', path), isEmpty);
  });
}
