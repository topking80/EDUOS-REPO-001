// TRN-01: route and stop editing on the phone. A principal adds a route,
// reorders, edits, adds and retires stops, reads the history and its comments,
// renames with a comment and retires the route with a reason; no rider is named. The superintendent picks the school for a new
// route. A dismissal crew member reading bus status gets no way in.
// TRN-ETA: the stop dialog takes a typed latitude and longitude, or clears both; lists say only whether one is set.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab;

void main() {
  const base = '/api/transport/routes';
  List<Map<String, Object?>> stops() => [
        {'id': 'sp1', 'seq': 1, 'name': 'Oak St', 'time': '07:10', 'is_school': false, 'lat': 40.71234, 'lng': -74.00561, 'riders': [
          {'studentId': 'st1', 'name': 'Alice A', 'grade': '3', 'status': 'expected', 'at': null}
        ]},
        {'id': 'sp2', 'seq': 2, 'name': 'Elm Ave', 'time': null, 'is_school': false, 'riders': []},
        {'id': 'sp3', 'seq': 3, 'name': 'Maple School', 'time': '07:45', 'is_school': true, 'riders': []},
      ];
  Map<String, Handler> server(List<Map<String, Object?>> routeStops) => {
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET $base': (_) => {'data': [
              {'id': 'rt1', 'name': 'North', 'bus_label': 'Bus 12', 'direction': 'am', 'school_id': 's1', 'status': 'active', 'stops': routeStops},
              {'id': 'rt0', 'name': 'Old South', 'bus_label': 'Bus 3', 'direction': 'pm', 'school_id': 's1', 'status': 'retired', 'stops': []},
            ]},
        'GET /api/schools': (_) => {'data': [
              {'id': 's1', 'name': 'Maple Elementary', 'status': 'active'},
              {'id': 's2', 'name': 'Oak Middle', 'status': 'active'},
            ]},
        'GET $base/rt1/history': (_) => {'data': [
              {'id': 'c3', 'kind': 'stop_edited', 'stopId': 'sp1', 'changes': {'location': 'changed'}, 'changedAt': now, 'changedBy': 'Pat Principal'},
              {'id': 'c2', 'kind': 'stops_reordered', 'stopId': 'sp2', 'changes': {'position': {'from': 3, 'to': 2}}, 'changedAt': now, 'changedBy': 'Pat Principal'},
              {'id': 'c1', 'kind': 'route_edited', 'stopId': null, 'changes': {'name': {'from': 'Northside', 'to': 'North'}}, 'comment': 'Matches the new subdivision', 'changedAt': now, 'changedBy': 'Pat Principal'},
            ]},
      };

  Future<void> openRoutes(WidgetTester tester) async {
    await openTab(tester, 'Transport');
    await tester.tap(find.text('Manage routes and stops'));
    await tester.pumpAndSettle();
  }

  Future<void> tapVisible(WidgetTester tester, Finder f) async {
    await tester.ensureVisible(f);
    await tester.pumpAndSettle();
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  testWidgets('a principal lists routes with no rider named and adds a route', (tester) async {
    final fake = FakeServer({
      ...server(stops()),
      'POST $base': (_) => {'data': {'id': 'rt9'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openRoutes(tester);
    expect(find.text('Bus 12 · North'), findsOneWidget);
    expect(find.text('Morning · 3 stops'), findsOneWidget);
    expect(find.text('Bus 3 · Old South'), findsOneWidget);
    expect(find.text('Retired'), findsOneWidget);
    expect(find.textContaining('Alice A'), findsNothing);
    expect(find.text('School'), findsNothing);
    expect(fake.sent('GET', '/api/schools'), isEmpty);

    await tester.enterText(find.widgetWithText(TextField, 'Route name'), 'East');
    await tester.enterText(find.widgetWithText(TextField, 'Bus'), 'Bus 7');
    await tester.enterText(find.widgetWithText(TextField, 'First stop'), 'Cedar Ln');
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Add route'));
    expect(jsonDecode(fake.sent('POST', base).single.body), {
      'name': 'East', 'busLabel': 'Bus 7', 'direction': 'am', 'stops': [{'name': 'Cedar Ln'}],
    });
    expect(find.text('Route added.'), findsOneWidget);
  });

  testWidgets('a principal reorders, edits, adds and retires stops, reads the history and retires the route', (tester) async {
    var routeStops = stops();
    final fake = FakeServer({
      ...server(routeStops),
      // The list reads the current order each time it loads.
      'GET $base': (_) => {'data': [
            {'id': 'rt1', 'name': 'North', 'bus_label': 'Bus 12', 'direction': 'am', 'school_id': 's1', 'status': 'active', 'stops': routeStops},
          ]},
      'PUT $base/rt1/stops/order': (r) {
        final ids = (jsonDecode(r.body)['stopIds'] as List).cast<String>();
        routeStops = [for (final id in ids) routeStops.firstWhere((s) => s['id'] == id)];
        return {'data': {'count': ids.length}};
      },
      'PATCH $base/rt1/stops/sp2': (_) => {'data': {'id': 'sp2', 'changed': true}},
      'POST $base/rt1/stops': (_) => {'data': {'id': 'sp4', 'position': 4}},
      'POST $base/rt1/stops/sp3/retire': (_) => {'data': {'id': 'sp3', 'active': false}},
      'PATCH $base/rt1': (_) => {'data': {'id': 'rt1', 'changed': true}},
      'POST $base/rt1/retire': (_) => http.Response('{"error":"route_has_riders"}', 409, headers: {'content-type': 'application/json'}),
    }, role: 'principal');
    await launch(tester, fake);
    await openRoutes(tester);
    await tester.tap(find.text('Bus 12 · North'));
    await tester.pumpAndSettle();
    expect(find.text('1. Oak St'), findsOneWidget);
    expect(find.text('2. Elm Ave'), findsOneWidget);
    expect(find.text('No time · No location'), findsOneWidget);
    expect(find.text('07:45 · School · No location'), findsOneWidget);
    expect(find.text('07:10 · Location set'), findsOneWidget);
    expect(find.textContaining('40.71'), findsNothing);
    expect(find.textContaining('Alice A'), findsNothing);
    // The first stop can't move up and the last can't move down.
    expect(tester.widget<TextButton>(find.widgetWithText(TextButton, 'Move up').first).onPressed, isNull);
    expect(tester.widget<TextButton>(find.widgetWithText(TextButton, 'Move down').last).onPressed, isNull);

    await tapVisible(tester, find.bySemanticsLabel('Move down: Oak St'));
    expect(jsonDecode(fake.sent('PUT', '$base/rt1/stops/order').single.body), {'stopIds': ['sp2', 'sp1', 'sp3']});
    expect(find.text('1. Elm Ave'), findsOneWidget);
    expect(find.text('2. Oak St'), findsOneWidget);

    await tapVisible(tester, find.bySemanticsLabel('Edit stop Elm Ave'));
    await tester.enterText(find.widgetWithText(TextField, 'Time (optional)'), '7:2');
    await tester.tap(find.widgetWithText(FilledButton, 'Save stop'));
    await tester.pumpAndSettle();
    expect(find.text('Enter a time like 07:30, or leave it blank.'), findsOneWidget);
    expect(fake.sent('PATCH', '$base/rt1/stops/sp2'), isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'Time (optional)'), '07:20');
    await tester.tap(find.widgetWithText(FilledButton, 'Save stop'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PATCH', '$base/rt1/stops/sp2').single.body), {'name': 'Elm Ave', 'time': '07:20'});

    await tapVisible(tester, find.widgetWithText(FilledButton, 'Add a stop'));
    await tester.enterText(find.widgetWithText(TextField, 'Stop name'), 'Pine Rd');
    await tester.tap(find.widgetWithText(FilledButton, 'Add stop'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$base/rt1/stops').single.body), {'name': 'Pine Rd'});

    await tapVisible(tester, find.bySemanticsLabel('Retire stop Maple School'));
    expect(find.text('Retire the stop Maple School?'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Retire stop'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '$base/rt1/stops/sp3/retire'), hasLength(1));

    await tapVisible(tester, find.widgetWithText(OutlinedButton, 'Show history'));
    expect(find.text('Stop Elm Ave moved from position 3 to 2'), findsOneWidget);
    expect(find.text('Route renamed from Northside to North'), findsOneWidget);
    expect(find.text('Stop Oak St location changed'), findsOneWidget); // a word, never the numbers (db/403)
    expect(find.textContaining('Comment: Matches the new subdivision'), findsOneWidget);

    await tapVisible(tester, find.widgetWithText(OutlinedButton, 'Rename or change bus'));
    await tester.enterText(find.widgetWithText(TextField, 'Route name'), 'North Loop');
    expect(find.text('A note for staff about the route. Don\'t name riders or students.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Comment (optional)'), ' Longer loop for the new houses ');
    await tester.tap(find.widgetWithText(FilledButton, 'Save route'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PATCH', '$base/rt1').single.body), {'name': 'North Loop', 'busLabel': 'Bus 12', 'comment': 'Longer loop for the new houses'});

    await tapVisible(tester, find.widgetWithText(OutlinedButton, 'Retire route'));
    // A reason is needed: an empty one sends nothing.
    await tester.tap(find.widgetWithText(FilledButton, 'Retire route'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '$base/rt1/retire'), isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'Why is it being retired?'), 'Replaced by the East route');
    await tester.tap(find.widgetWithText(FilledButton, 'Retire route'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$base/rt1/retire').single.body), {'comment': 'Replaced by the East route'});
    expect(find.text('This route still has riders. Move them to another route first.'), findsOneWidget);
  });

  testWidgets('a principal types a stop location, is told what to fix, and clears one', (tester) async {
    final fake = FakeServer({
      ...server(stops()),
      'PATCH $base/rt1/stops/sp1': (_) => {'data': {'id': 'sp1', 'changed': true}},
      'PATCH $base/rt1/stops/sp2': (_) => {'data': {'id': 'sp2', 'changed': true}},
    }, role: 'principal');
    await launch(tester, fake);
    await openRoutes(tester);
    await tester.tap(find.text('Bus 12 · North'));
    await tester.pumpAndSettle();

    await tapVisible(tester, find.bySemanticsLabel('Edit stop Elm Ave'));
    expect(find.text('Type the stop\'s latitude and longitude, for example from a map app. Arrival notices for this stop start once it has a location.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Latitude (optional)'), '41.5');
    await tester.tap(find.widgetWithText(FilledButton, 'Save stop'));
    await tester.pumpAndSettle();
    expect(find.text('Type both the latitude and the longitude, or clear both.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Longitude (optional)'), '-200');
    await tester.tap(find.widgetWithText(FilledButton, 'Save stop'));
    await tester.pumpAndSettle();
    expect(find.text('Type a latitude from -90 to 90 and a longitude from -180 to 180.'), findsOneWidget);
    expect(fake.sent('PATCH', '$base/rt1/stops/sp2'), isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'Longitude (optional)'), '-73.25');
    await tester.tap(find.widgetWithText(FilledButton, 'Save stop'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PATCH', '$base/rt1/stops/sp2').single.body), {'name': 'Elm Ave', 'time': null, 'lat': 41.5, 'lng': -73.25});

    await tapVisible(tester, find.bySemanticsLabel('Edit stop Oak St'));
    expect(tester.widget<TextField>(find.widgetWithText(TextField, 'Latitude (optional)')).controller!.text, '40.71234');
    expect(tester.widget<TextField>(find.widgetWithText(TextField, 'Longitude (optional)')).controller!.text, '-74.00561');
    await tester.tap(find.widgetWithText(TextButton, 'Clear location'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Save stop'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PATCH', '$base/rt1/stops/sp1').single.body), {'name': 'Oak St', 'time': '07:10', 'lat': null, 'lng': null});
  });

  testWidgets('the superintendent chooses the school for a new route', (tester) async {
    final fake = FakeServer({
      ...server(stops()),
      'POST $base': (_) => {'data': {'id': 'rt9'}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openRoutes(tester);
    expect(find.text('Morning · 3 stops · Maple Elementary'), findsOneWidget);
    await tapVisible(tester, find.widgetWithText(DropdownButtonFormField<String>, 'School'));
    await tester.tap(find.text('Oak Middle').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Route name'), 'West');
    await tester.enterText(find.widgetWithText(TextField, 'Bus'), 'Bus 9');
    await tester.enterText(find.widgetWithText(TextField, 'First stop'), 'Birch Ct');
    await tester.enterText(find.widgetWithText(TextField, 'First stop time (optional)'), '15:40');
    await tapVisible(tester, find.widgetWithText(FilledButton, 'Add route'));
    expect(jsonDecode(fake.sent('POST', base).single.body), {
      'name': 'West', 'busLabel': 'Bus 9', 'direction': 'am', 'stops': [{'name': 'Birch Ct', 'time': '15:40'}], 'schoolId': 's2',
    });
  });

  testWidgets('a crew member who opens bus status gets no route editing', (tester) async {
    final fake = FakeServer({
      'GET /api/transport/today': (_) => {'data': {'routes': []}},
      'GET /api/dismissal-crew/me': (_) => {'data': {'onCrew': true}},
    }, role: 'counselor');
    await launch(tester, fake);
    await openTab(tester, 'Dismissal');
    await tester.tap(find.text('Open bus status'));
    await tester.pumpAndSettle();
    expect(find.text('Transport status'), findsOneWidget);
    expect(find.text('Manage routes and stops'), findsNothing);
    expect(fake.sent('GET', base), isEmpty);
  });
}
