// TRN-09: during a live incident a safety lead sees, for each bus run in
// progress, how many riders are accounted for: counts only, as the API returns
// them. A role the API refuses (a teacher, a counselor) sees nothing and asks nothing.
import 'package:eduos_mobile_branding/ui/widgets.dart' show StatTile;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, incident, launch, now;

void main() {
  const path = '/api/safety/incidents/$incident/transport-accountability';
  const title = 'Bus runs in progress';
  Map<String, Object?> live(String status) =>
      {'id': incident, 'status': status, 'kind': 'lockdown', 'isDrill': true, 'schoolName': 'Maple Elementary', 'startedAt': now, 'message': 'Drill.'};
  Map<String, Handler> runs(List<Map<String, Object?>> list) => {
        'GET $path': (_) => {'data': {'incidentId': incident, 'schoolId': 's1', 'runs': list}},
      };
  const north = {
    'routeId': 'rt1', 'routeName': 'North', 'busLabel': 'Bus 12', 'direction': 'pm',
    'counts': {'riders': 4, 'boarded': 2, 'alighted': 1, 'notRiding': 0, 'onBoard': 2, 'expected': 1},
  };

  testWidgets('a principal sees the counts for each run in progress during a lockdown', (tester) async {
    final fake = FakeServer(runs([north]), role: 'principal', canLead: true, incidents: [live('active')]);
    await launch(tester, fake);
    expect(find.text(title), findsOneWidget);
    expect(find.text('North · Bus 12 · afternoon run'), findsOneWidget);
    expect(find.text('4 riders assigned'), findsOneWidget);
    for (final label in ['on the bus', 'off the bus', 'not riding today', 'not checked in yet']) {
      expect(find.text(label), findsOneWidget);
    }
    Finder tile(int value, String label) => find.byWidgetPredicate((w) => w is StatTile && w.value == value && w.label == label);
    expect(tile(2, 'on the bus'), findsOneWidget);
    expect(tile(1, 'off the bus'), findsOneWidget);
    expect(tile(0, 'not riding today'), findsOneWidget);
    expect(tile(1, 'not checked in yet'), findsOneWidget);
    expect(fake.sent('GET', path), hasLength(1));
  });

  testWidgets('a vice principal sees it in reunification; no runs in progress says so', (tester) async {
    await launch(tester, FakeServer(runs([]), role: 'vice_principal', canLead: true, incidents: [live('reunification')]));
    expect(find.text(title), findsOneWidget);
    expect(find.text('No bus runs are in progress at this school.'), findsOneWidget);
  });

  testWidgets('a teacher, whom the API refuses, sees no bus counts and asks for none', (tester) async {
    final fake = FakeServer(runs([north]), role: 'teacher', incidents: [live('active')]);
    await launch(tester, fake);
    expect(find.text(title), findsNothing);
    expect(find.text('on the bus'), findsNothing);
    expect(fake.sent('GET', path), isEmpty);
  });

  testWidgets('a counselor, whom the API refuses, sees no bus counts and asks for none', (tester) async {
    final fake = FakeServer(runs([north]), role: 'counselor', incidents: [live('reunification')]);
    await launch(tester, fake);
    expect(find.text(title), findsNothing);
    expect(fake.sent('GET', path), isEmpty);
  });

  testWidgets('when the API refuses, no counts are shown', (tester) async {
    await launch(tester, FakeServer({'GET $path': (_) => http.Response('{"error":"forbidden"}', 403)}, role: 'principal', canLead: true, incidents: [live('active')]));
    expect(find.text('on the bus'), findsNothing);
    expect(find.text('North · Bus 12 · afternoon run'), findsNothing);
  });

  testWidgets('no incident, no bus counts', (tester) async {
    final fake = FakeServer(runs([north]), role: 'principal', canLead: true);
    await launch(tester, fake);
    expect(find.text(title), findsNothing);
    expect(fake.sent('GET', path), isEmpty);
  });
}
