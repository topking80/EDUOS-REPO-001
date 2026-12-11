// TRN-08: during a live incident the app shows the safety screen. Once
// reunification starts, releases resume, and a counselor or SRO the principal
// named to the dismissal crew (db/227) gets the pick-up line, as a teacher does.
// Before reunification, or when not named, there is no pick-up line.
import 'package:eduos_mobile_branding/ui/screens/staff_pickup_screen.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, incident, launch, now;

void main() {
  const pickupLine = 'Pick-up line: release to approved adults';
  Map<String, Object?> live(String status) =>
      {'id': incident, 'status': status, 'kind': 'lockdown', 'isDrill': true, 'schoolName': 'Maple Elementary', 'startedAt': now, 'message': 'Drill.'};
  Map<String, Handler> crew(bool on) => {
        'GET /api/dismissal-crew/me': (_) => {'data': {'onCrew': on}},
        'GET /api/pickup/queue': (_) => {'data': {'incident': {'status': 'reunification', 'kind': 'lockdown', 'isDrill': true},
          'waiting': [], 'released': [], 'blocked': 0, 'denied': 0, 'earlyDismissals': []}},
      };

  testWidgets('a named counselor opens the pick-up line once reunification starts', (tester) async {
    final fake = FakeServer(crew(true), role: 'counselor', incidents: [live('reunification')]);
    await launch(tester, fake);
    await tester.tap(find.text(pickupLine));
    await tester.pumpAndSettle();
    expect(find.byType(StaffPickupScreen), findsOneWidget);
    expect(fake.sent('GET', '/api/pickup/queue'), hasLength(1));
  });

  testWidgets('a named SRO gets the pick-up line in reunification too', (tester) async {
    await launch(tester, FakeServer(crew(true), role: 'sro', incidents: [live('reunification')]));
    expect(find.text(pickupLine), findsOneWidget);
  });

  testWidgets('no pick-up line while the alert is still active, when releases are paused', (tester) async {
    final fake = FakeServer(crew(true), role: 'counselor', incidents: [live('active')]);
    await launch(tester, fake);
    expect(find.text(pickupLine), findsNothing);
    expect(fake.sent('GET', '/api/dismissal-crew/me'), isEmpty);
  });

  testWidgets('a counselor who is not named gets no pick-up line in reunification', (tester) async {
    await launch(tester, FakeServer(crew(false), role: 'counselor', incidents: [live('reunification')]));
    expect(find.text(pickupLine), findsNothing);
  });
}
