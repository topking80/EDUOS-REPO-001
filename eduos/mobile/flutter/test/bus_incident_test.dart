// TRN-05 (4.3): bus incident reports. A driver reports from their route with
// no student named; a principal follows a report up and closes it. A crew
// member who opens bus status sees no incident reports.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/bus_incident_screens.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, openTab, now;

void main() {
  Map<String, Object?> report(String id, String status, {String? note}) => {
        'id': id, 'schoolId': 's1', 'routeId': 'rt1', 'kind': 'breakdown', 'summary': 'Flat tyre on Oak St', 'ridersOnBoard': 14,
        'occurredAt': now, 'reportedBy': 'u-d1', 'reportedAt': now, 'status': status, if (note != null) 'followUpNote': note,
      };
  final driverToday = <String, Handler>{
    'GET /api/transport/today': (_) => {'data': {'routes': [
      {'id': 'rt1', 'name': 'North', 'bus_label': 'Bus 12', 'direction': 'am', 'school_name': 'Maple Elementary',
       'run': {'id': 'run1', 'status': 'in_progress'}, 'stops': [], 'counts': {'onBoard': 0, 'expected': 0, 'alighted': 0}},
    ]}},
  };

  testWidgets('driver reports a breakdown from the route, with the run and riders on board', (tester) async {
    final reports = <Map<String, Object?>>[];
    final fake = FakeServer({
      ...driverToday,
      'GET /api/transport/incident-reports': (_) => {'data': reports},
      'POST /api/transport/incident-reports': (r) {
        reports.add(report('ti1', 'open'));
        return {'data': reports.last};
      },
    }, role: 'driver');
    await launch(tester, fake);
    await tester.tap(find.text('Report an incident'));
    await tester.pumpAndSettle();
    expect(find.byType(BusIncidentReportScreen), findsOneWidget);
    expect(find.text('You haven\'t sent any reports.'), findsOneWidget);

    // Nothing goes without a summary.
    await tester.tap(find.text('Send report'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/transport/incident-reports'), isEmpty);

    await tester.enterText(find.widgetWithText(TextField, 'What happened'), 'Flat tyre on Oak St');
    await tester.tap(find.text('Send report'));
    await tester.pumpAndSettle();
    final body = jsonDecode(fake.sent('POST', '/api/transport/incident-reports').single.body) as Map<String, Object?>;
    expect(body.keys.toSet(), {'routeId', 'runId', 'kind', 'summary', 'ridersOnBoard', 'occurredAt'});
    expect([body['routeId'], body['runId'], body['kind'], body['summary'], body['ridersOnBoard']], ['rt1', 'run1', 'breakdown', 'Flat tyre on Oak St', 0]);
    expect(DateTime.parse(body['occurredAt'] as String).isBefore(DateTime.now()), isTrue);
    expect(find.text('Report sent to your school.'), findsOneWidget);
    expect(find.textContaining('Flat tyre on Oak St'), findsOneWidget);
    // A driver can't follow up or close.
    expect(find.text('Follow up'), findsNothing);
    expect(find.text('Close'), findsNothing);
  });

  testWidgets('a summary the server refuses for a student name keeps the text and says what to leave out', (tester) async {
    final fake = FakeServer({
      ...driverToday,
      'GET /api/transport/incident-reports': (_) => {'data': []},
      'POST /api/transport/incident-reports': (_) => http.Response('{"error":"note_not_allowed","kind":"student_name","message":"Remove the student\'s name."}', 400),
    }, role: 'driver');
    await launch(tester, fake);
    await tester.tap(find.text('Report an incident'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'What happened'), 'Alice fell on the steps');
    await tester.tap(find.text('Send report'));
    await tester.pumpAndSettle();
    expect(find.text('Leave out student names and health, IEP or discipline details.'), findsOneWidget);
    expect(find.text('Alice fell on the steps'), findsOneWidget);
  });

  testWidgets('principal follows up an open report, then closes a followed-up one', (tester) async {
    final reports = [report('ti1', 'open'), report('ti2', 'followed_up', note: 'Families told')];
    final fake = FakeServer({
      'GET /api/transport/today': (_) => {'data': {'routes': []}},
      'GET /api/transport/routes': (_) => {'data': [{'id': 'rt1', 'name': 'North', 'bus_label': 'Bus 12', 'direction': 'am', 'school_id': 's1', 'status': 'active'}]},
      'GET /api/transport/incident-reports': (_) => {'data': reports},
      'POST /api/transport/incident-reports/ti1/follow-up': (r) {
        reports[0] = report('ti1', 'followed_up', note: (jsonDecode(r.body) as Map)['note'] as String);
        return {'data': reports[0]};
      },
      'POST /api/transport/incident-reports/ti2/close': (_) {
        reports[1] = report('ti2', 'closed', note: 'Families told');
        return {'data': reports[1]};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Transport');
    await tester.tap(find.text('Open incident reports'));
    await tester.pumpAndSettle();
    expect(find.byType(BusIncidentsScreen), findsOneWidget);
    expect(find.text('Breakdown · Bus 12 · North'), findsNWidgets(2));
    expect(find.textContaining('Follow-up: Families told'), findsOneWidget);
    expect(find.text('No closed reports.'), findsOneWidget);

    // Only the followed-up report can be closed.
    await tester.tap(find.widgetWithText(OutlinedButton, 'Close'));
    await tester.pumpAndSettle();
    expect(find.text('Close this report?'), findsOneWidget);
    await tester.tap(find.text('Close report'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/transport/incident-reports/ti2/close'), hasLength(1));
    expect(find.text('No closed reports.'), findsNothing);

    await tester.tap(find.widgetWithText(OutlinedButton, 'Follow up'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Follow-up note'), 'Spare bus sent');
    await tester.tap(find.text('Save follow-up'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/transport/incident-reports/ti1/follow-up').single.body), {'note': 'Spare bus sent'});
    expect(find.textContaining('Follow-up: Spare bus sent'), findsOneWidget);
    expect(find.widgetWithText(OutlinedButton, 'Close'), findsOneWidget);
  });

  testWidgets('a report on a route no longer listed still shows, as "A route"', (tester) async {
    final fake = FakeServer({
      'GET /api/transport/today': (_) => {'data': {'routes': []}},
      'GET /api/transport/routes': (_) => {'data': []},
      'GET /api/transport/incident-reports': (_) => {'data': [report('ti1', 'open')]},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Transport');
    await tester.tap(find.text('Open incident reports'));
    await tester.pumpAndSettle();
    expect(find.text('Breakdown · A route'), findsOneWidget);
  });

  testWidgets('a principal and a driver see an open report on the second page', (tester) async {
    Object? pages(http.Request r) => r.url.queryParameters['offset'] == '200'
        ? {'data': [report('ti-old', 'open')..['summary'] = 'Old open report'], 'page': {'nextOffset': null}}
        : {'data': [report('ti-new', 'open')], 'page': {'nextOffset': 200}};
    final lead = FakeServer({
      'GET /api/transport/today': (_) => {'data': {'routes': []}},
      'GET /api/transport/routes': (_) => {'data': []},
      'GET /api/transport/incident-reports': pages,
    }, role: 'principal');
    await launch(tester, lead);
    await openTab(tester, 'Transport');
    await tester.tap(find.text('Open incident reports'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Flat tyre on Oak St'), findsOneWidget);
    expect(find.textContaining('Old open report'), findsOneWidget);
    expect(find.widgetWithText(OutlinedButton, 'Follow up'), findsNWidgets(2));
    expect(find.textContaining('The rest didn\'t load.'), findsNothing);

    final driver = FakeServer({...driverToday, 'GET /api/transport/incident-reports': pages}, role: 'driver');
    await tester.pumpWidget(const SizedBox());
    await launch(tester, driver);
    await tester.tap(find.text('Report an incident'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Old open report'), findsOneWidget);
  });

  testWidgets('a second page that fails shows an error and Retry, not a complete list', (tester) async {
    var fail = true;
    final fake = FakeServer({
      'GET /api/transport/today': (_) => {'data': {'routes': []}},
      'GET /api/transport/routes': (_) => {'data': []},
      'GET /api/transport/incident-reports': (r) => r.url.queryParameters['offset'] == null
          ? {'data': [report('ti-new', 'open')], 'page': {'nextOffset': 200}}
          : fail
              ? http.Response('{"error":"unavailable"}', 503)
              : {'data': [report('ti-old', 'open')], 'page': {'nextOffset': null}},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Transport');
    await tester.tap(find.text('Open incident reports'));
    await tester.pumpAndSettle();
    expect(find.text('Something went wrong'), findsOneWidget);
    expect(find.text('Follow up'), findsNothing);
    fail = false;
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(OutlinedButton, 'Follow up'), findsNWidgets(2));
  });

  testWidgets('a full list from a server without pages says the rest didn\'t load', (tester) async {
    final fake = FakeServer({
      ...driverToday,
      // Short rows: a response of 48 KB or more is decoded in an isolate, which a widget test can't wait for.
      'GET /api/transport/incident-reports': (_) => {'data': [for (var i = 0; i < 200; i++) {'id': 'ti$i', 'status': 'closed', 'kind': 'delay', 'summary': 'x', 'occurredAt': now}]},
    }, role: 'driver');
    await launch(tester, fake);
    await tester.tap(find.text('Report an incident'));
    await tester.pumpAndSettle();
    expect(find.text('Showing 200 reports. The rest didn\'t load.'), findsOneWidget);
  });

  testWidgets('a crew member who opens bus status sees no incident reports', (tester) async {
    final fake = FakeServer({
      'GET /api/transport/today': (_) => {'data': {'routes': []}},
      'GET /api/dismissal-crew/me': (_) => {'data': {'onCrew': true}},
    }, role: 'counselor');
    await launch(tester, fake);
    await openTab(tester, 'Dismissal');
    await tester.tap(find.text('Open bus status'));
    await tester.pumpAndSettle();
    expect(find.text('Transport status'), findsOneWidget);
    expect(find.text('Open incident reports'), findsNothing);
    expect(fake.sent('GET', '/api/transport/incident-reports'), isEmpty);
  });
}
