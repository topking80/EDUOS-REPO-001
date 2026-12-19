// LRN-13: a staff member reads their own verified continuing education
// credits from the Staffing tab; a coach gets no way in.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab;

void main() {
  const path = '/api/staff/continuing-education/me';
  final Map<String, Handler> me = {
    'GET $path': (_) => {'data': {
          'totals': [{'school_year': '2026-2027', 'credit_type': 'contact_hours', 'credit_type_label': 'Contact hours', 'credit_amount': '3'}],
          'completions': [
            {'id': 'cc0', 'completed_on': '2026-09-12', 'credit_type_label': 'Contact hours', 'credit_amount': '3', 'verification_label': 'Attendance roster verified'},
            {'id': 'cc9', 'completed_on': '2026-08-20', 'credit_type_label': 'Contact hours', 'credit_amount': '1', 'verification_label': 'Certificate viewed',
              'voided_at': now, 'void_reason_label': 'Duplicate record'},
          ],
        }},
  };

  testWidgets('a teacher reads their own verified credits', (tester) async {
    final fake = FakeServer(me, role: 'teacher');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.scrollUntilVisible(find.text('Open my continuing education'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Open my continuing education'));
    await tester.pumpAndSettle();
    expect(find.text('2026-2027: 3 contact hours'), findsOneWidget);
    expect(find.text('Sat, Sep 12, 2026 · 3 contact hours'), findsOneWidget);
    expect(find.text('Certificate viewed · Voided: Duplicate record'), findsOneWidget);
    expect(find.text('Verified'), findsOneWidget);
    expect(find.text('Voided'), findsOneWidget);
    expect(fake.requests.where((r) => r.method == 'POST'), isEmpty);
  });

  testWidgets('a coach gets no way in', (tester) async {
    final fake = FakeServer(me, role: 'coach');
    await launch(tester, fake);
    expect(find.text('Open my continuing education'), findsNothing);
    expect(fake.sent('GET', path), isEmpty);
  });
}
