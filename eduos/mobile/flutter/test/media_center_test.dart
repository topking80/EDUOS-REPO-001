// APP-09: the librarian sees who is checked in to the media center.
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, launch, openTab;

void main() {
  testWidgets('the librarian sees scheduled and walk-in check-ins', (tester) async {
    final fake = FakeServer({
      'GET /api/rooms': (_) => {'data': [{'id': 'r1', 'name': 'Library', 'kind': 'media_center'}]},
      'GET /api/rooms/r1/roll': (_) => {'data': {'id': 'r1', 'name': 'Library', 'date': '2026-12-24',
        'periods': [{'starts': '09:00', 'ends': '10:00', 'class': 'Research', 'roster': [{'name': 'Ava Morgan', 'checkedInAt': null}], 'others': []}],
        'unscheduled': [{'name': 'Noa Reed', 'at': '2026-12-24T12:00:00Z'}]}},
    }, role: 'librarian');
    await launch(tester, fake);
    await openTab(tester, 'Media center');
    expect(find.text('09:00–10:00 · Research'), findsOneWidget);
    expect(find.text('Not checked in'), findsOneWidget);
    expect(find.text('Noa Reed'), findsOneWidget);
  });
}
