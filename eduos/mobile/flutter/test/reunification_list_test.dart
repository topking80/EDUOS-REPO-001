// During reunification a school lead sees who is still with the school and who left with whom. A teacher, whom the API
// refuses, sees no list and asks for none, and there is no list before reunification starts.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, incident, launch, now;

void main() {
  const path = '/api/safety/incidents/$incident/reunification-manifest';
  Map<String, Object?> live(String status) =>
      {'id': incident, 'status': status, 'kind': 'lockdown', 'isDrill': true, 'schoolName': 'Maple Elementary', 'startedAt': now, 'message': 'Drill.'};
  final routes = <String, Handler>{
    'GET $path': (_) => {
          'data': {
            'summary': {'enrolled': 3, 'accountedFor': 2, 'missing': 1, 'injured': 0, 'awaitingRollcall': 1, 'released': 1, 'awaitingGuardianRelease': 2},
            'learners': [
              {'studentId': 'c1', 'name': 'Alice A', 'grade': '3', 'rollcallStatus': 'present', 'eligibleGuardians': 2, 'releasedAt': now, 'releasedTo': 'Pat Parent'},
              {'studentId': 'c2', 'name': 'Ben A', 'grade': '7', 'rollcallStatus': 'missing', 'eligibleGuardians': 0, 'releasedAt': null, 'releasedTo': null},
              {'studentId': 'c3', 'name': 'Cleo C', 'grade': '3', 'rollcallStatus': null, 'eligibleGuardians': 1, 'releasedAt': null, 'releasedTo': null},
            ],
          }
        },
  };

  testWidgets('a principal sees who is still at the school and who left with whom', (tester) async {
    await launch(tester, FakeServer(routes, role: 'principal', canLead: true, incidents: [live('reunification')]));
    expect(find.text('Reunification list'), findsOneWidget);
    expect(find.text('Ben A · grade 7'), findsOneWidget);
    expect(find.text('Reported missing'), findsOneWidget);
    expect(find.textContaining('No parent or guardian is linked in EduOS.'), findsOneWidget);
    expect(find.text('Not reported yet'), findsWidgets);
    expect(find.textContaining('To Pat Parent'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Find a student'), 'cleo');
    await tester.pumpAndSettle();
    expect(find.text('Cleo C · grade 3'), findsOneWidget);
    expect(find.text('Ben A · grade 7'), findsNothing);
  });

  testWidgets('no list before reunification starts, and none for a teacher', (tester) async {
    for (final (role, lead, status) in [('principal', true, 'active'), ('teacher', false, 'reunification')]) {
      final fake = FakeServer(routes, role: role, canLead: lead, incidents: [live(status)]);
      await launch(tester, fake);
      expect(find.text('Reunification list'), findsNothing, reason: role);
      expect(fake.sent('GET', path), isEmpty, reason: role);
      await tester.pumpWidget(const SizedBox.shrink());
    }
  });
}
