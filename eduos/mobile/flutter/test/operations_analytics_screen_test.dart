// OPS-16: the operations counts screen. A principal, vice principal or
// superintendent opens the counts the API returns; every other role gets no
// way in and never asks for them.
import 'package:eduos_mobile_branding/ui/screens/operations_analytics_screen.dart';
import 'package:eduos_mobile_branding/ui/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, openTab;

Finder tile(String label, int value) => find.byWidgetPredicate((w) => w is StatTile && w.label == label && w.value == value);

void main() {
  final home = <String, Handler>{'GET /api/home': (_) => {'data': {'students': 10, 'schools': 2}}};
  Map<String, Object?> facilities(String school, String name) =>
      {'schoolId': school, 'schoolName': name, 'domain': 'facilities', 'open': 3, 'inProgress': 1, 'completedLast30Days': 4, 'highPriorityOpen': 2, 'oldestOpenDays': 9};

  testWidgets('principal opens the counts from the school overview, as the API returns them', (tester) async {
    final fake = FakeServer({
      ...home,
      'GET /api/operations-analytics': (_) => {'data': [
        facilities('s1', 'Maple Elementary'),
        {'schoolId': 's1', 'schoolName': 'Maple Elementary', 'domain': 'meal_service', 'open': 0, 'inProgress': 0, 'completedLast30Days': 1, 'highPriorityOpen': 0},
        {'schoolId': 's1', 'schoolName': 'Maple Elementary', 'domain': 'supply_requests', 'open': 5, 'inProgress': 2, 'completedLast30Days': 0, 'oldestOpenDays': 3},
        {'schoolId': 's1', 'schoolName': 'Maple Elementary', 'domain': 'library_checkouts', 'weeks': [
          {'weekStart': '2026-12-14', 'checkouts': 7},
          {'weekStart': '2026-11-30', 'checkouts': 5},
        ]},
      ]},
    }, role: 'principal');
    await launch(tester, fake);
    expect(fake.sent('GET', '/api/operations-analytics'), isEmpty, reason: 'nothing is read until the screen opens');
    await tester.tap(find.text('Open operations counts'));
    await tester.pumpAndSettle();
    expect(find.byType(OperationsAnalyticsScreen), findsOneWidget);
    expect(fake.sent('GET', '/api/operations-analytics'), hasLength(1));
    expect(find.text('Maple Elementary'), findsOneWidget);
    expect(find.text('Facilities'), findsOneWidget);
    expect(find.text('Meal service'), findsOneWidget);
    expect(find.text('Supply requests'), findsOneWidget);
    expect(tile('open', 3), findsOneWidget);
    expect(tile('high or urgent', 2), findsOneWidget);
    expect(tile('days, oldest open', 9), findsOneWidget);
    expect(tile('approved', 2), findsOneWidget);
    // No open meal item, so the API sends no age, and none is made up.
    expect(find.byWidgetPredicate((w) => w is StatTile && w.label == 'days, oldest open'), findsNWidgets(2));
    // Supply rows carry no priority, so no high-or-urgent tile is shown for them.
    expect(find.byWidgetPredicate((w) => w is StatTile && w.label == 'high or urgent'), findsNWidgets(2));
    // Library checkouts: one tile per week the API sends; hidden weeks and totals are not made up.
    expect(find.text('Library checkouts'), findsOneWidget);
    expect(tile('week of Mon, Dec 14', 7), findsOneWidget);
    expect(tile('week of Mon, Nov 30', 5), findsOneWidget);
    expect(find.byWidgetPredicate((w) => w is StatTile && w.label.startsWith('week of')), findsNWidgets(2));
  });

  testWidgets('superintendent sees each school separately; a school under its supply minimum shows no supply counts', (tester) async {
    final fake = FakeServer({
      ...home,
      'GET /api/operations-analytics': (_) => {'data': [facilities('s1', 'Maple Elementary'), facilities('s2', 'Oak Middle')]},
    }, role: 'superintendent');
    await launch(tester, fake);
    await tester.tap(find.text('Open operations counts'));
    await tester.pumpAndSettle();
    expect(find.text('Maple Elementary'), findsOneWidget);
    expect(find.text('Oak Middle'), findsOneWidget);
    expect(find.text('Supply requests'), findsNothing);
  });

  testWidgets('vice principal opens the counts from Operations; an empty answer says so', (tester) async {
    final fake = FakeServer({'GET /api/operations-analytics': (_) => {'data': []}}, role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Operations');
    await tester.tap(find.text('Open operations counts'));
    await tester.pumpAndSettle();
    expect(find.textContaining('No operations counts yet.'), findsOneWidget);
  });

  // Each opens on its own work screen (the facilities and meal queues for maintenance and lunch staff).
  for (final role in ['teacher', 'maintenance', 'lunch_staff', 'nurse', 'counselor']) {
    testWidgets('$role, whom the API refuses, gets no operations counts screen', (tester) async {
      final fake = FakeServer({'GET /api/operations-analytics': (_) => http.Response('{"error":"forbidden"}', 403)}, role: role);
      await launch(tester, fake);
      expect(find.byType(OperationsAnalyticsEntry), findsNothing);
      expect(find.text('Open operations counts'), findsNothing);
      expect(find.byType(OperationsAnalyticsScreen), findsNothing);
      expect(fake.sent('GET', '/api/operations-analytics'), isEmpty);
    });
  }
}
