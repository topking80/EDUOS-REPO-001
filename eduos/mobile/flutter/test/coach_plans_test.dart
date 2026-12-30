// COACH-02: a coach reads their own plan on the phone and copies a shared one.
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch;

void main() {
  testWidgets('a coach reads a plan and copies one from the library', (tester) async {
    final body = {
      'summary': 'Passing under pressure',
      'items': [
        {'kind': 'drill', 'title': 'Rondo', 'minutes': 10, 'description': 'Five against two.', 'equipment': 'Cones'}
      ]
    };
    final fake = FakeServer({
      'GET /api/coach/teams': (_) => {'data': {'teams': [], 'elsewhere': []}},
      'GET /api/coaching/plans': (_) => {'data': [{'id': 'p1', 'kind': 'practice', 'title': 'Tuesday', 'sport': 'Soccer', 'items': 1, 'minutes': 10}]},
      'GET /api/coaching/plans/p1': (_) => {'data': {'id': 'p1', 'title': 'Tuesday', 'body': body}},
      'GET /api/coaching/library': (_) => {'data': [{'id': 'm1', 'kind': 'playbook', 'title': 'Corners', 'sport': 'Soccer', 'author': 'Sam Ray', 'school': 'Maple', 'body': body}]},
      'POST /api/coaching/library/m1/copy': (_) => {'data': {'id': 'p2'}},
    }, role: 'coach');
    await launch(tester, fake);
    await tester.tap(find.text('Open plans'));
    await tester.pumpAndSettle();
    expect(find.text('Practice plan · Soccer · 1 item · 10 min'), findsOneWidget);
    await tester.tap(find.text('Tuesday'));
    await tester.pumpAndSettle();
    expect(find.text('1. Rondo'), findsOneWidget);
    expect(find.text('Drill · 10 min'), findsOneWidget);
    expect(find.text('Equipment: Cones'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tester.tap(find.text('Corners'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Add to my plans'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/coaching/library/m1/copy'), hasLength(1));
    expect(fake.sent('GET', '/api/coaching/plans'), hasLength(2), reason: 'the list reloads with the copy');
  });

  for (final (status, unconfirmed) in [(503, true), (409, false)]) {
    testWidgets('APP-10 a copy answered $status ${unconfirmed ? 'returns to the plans' : 'can be tried again'}', (tester) async {
      final fake = FakeServer({
        'GET /api/coach/teams': (_) => {'data': {'teams': [], 'elsewhere': []}},
        'GET /api/coaching/plans': (_) => {'data': []},
        'GET /api/coaching/library': (_) => {'data': [{'id': 'm1', 'kind': 'playbook', 'title': 'Corners', 'sport': 'Soccer', 'author': 'Sam Ray', 'school': 'Maple', 'body': {'items': []}}]},
        'POST /api/coaching/library/m1/copy': (_) => http.Response('{"error":"nope"}', status),
      }, role: 'coach');
      await launch(tester, fake);
      await tester.tap(find.text('Open plans'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Corners'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Add to my plans'));
      await tester.pumpAndSettle();
      expect(find.textContaining("couldn't confirm the copy"), unconfirmed ? findsOneWidget : findsNothing);
      expect(find.text('Add to my plans'), unconfirmed ? findsNothing : findsOneWidget);
      expect(fake.sent('GET', '/api/coaching/plans'), hasLength(unconfirmed ? 2 : 1));
      expect(fake.sent('POST', '/api/coaching/library/m1/copy'), hasLength(1));
    });
  }
}
