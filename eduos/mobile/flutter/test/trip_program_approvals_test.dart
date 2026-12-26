// OPS-10/OPS-11: a principal approves a trip and answers a program request.
import 'package:eduos_mobile_branding/ui/screens/trip_program_approvals_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, launch;

void main() {
  testWidgets('cancel asks first; approve and decline send the decision', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final fake = FakeServer({
      'GET /api/field-trips': (_) => {'data': [
        {'id': 't1', 'title': 'Museum', 'destination': 'City Museum', 'trip_date': '2099-05-01', 'departs_at': '09:00', 'returns_at': '14:00', 'status': 'planned'},
        {'id': 't0', 'title': 'Old trip', 'trip_date': '2000-01-01', 'status': 'planned'},
      ]},
      'GET /api/programs': (_) => {'data': [{'id': 'p1', 'title': 'Homework club', 'enrolled': 2, 'capacity': 10}]},
      'GET /api/programs/p1/enrollments': (_) => {'data': [
        {'id': 'e1', 'display_name': 'Ava Morgan', 'status': 'requested'},
        {'id': 'e2', 'display_name': 'Noa Reed', 'status': 'active'},
      ]},
      'POST /api/field-trips/t1/decision': (_) => {'data': {}},
      'POST /api/programs/enrollments/e1/decision': (_) => {'data': {}},
    }, role: 'principal');
    await launch(tester, fake);
    final nav = tester.state<NavigatorState>(find.byType(Navigator).first);
    nav.push(MaterialPageRoute<void>(builder: (_) => const TripProgramApprovalsScreen()));
    await tester.pumpAndSettle();
    expect(find.text('Museum'), findsOneWidget);
    expect(find.text('Old trip'), findsNothing);
    expect(find.text('Noa Reed'), findsNothing);
    await tester.tap(find.text('Cancel trip'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel').last);
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/field-trips/t1/decision'), isEmpty);
    await tester.tap(find.widgetWithText(FilledButton, 'Approve').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Decline'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/field-trips/t1/decision'), hasLength(1));
    expect(fake.sent('POST', '/api/programs/enrollments/e1/decision'), hasLength(1));
  });

  testWidgets('TRN-GPS: a bus is put on a trip and taken off it from the trip\'s Buses screen', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    var linked = true;
    final fake = FakeServer({
      'GET /api/field-trips': (_) => {'data': [
        {'id': 't1', 'title': 'Museum', 'destination': 'City Museum', 'trip_date': '2099-05-01', 'departs_at': '09:00', 'returns_at': '14:00', 'status': 'planned'},
      ]},
      'GET /api/programs': (_) => {'data': []},
      'GET /api/field-trips/t1/buses': (_) => {'data': [
        {'route_id': 'r1', 'name': 'North loop', 'bus_label': 'Bus 4', 'direction': 'am', 'linked': linked},
        {'route_id': 'r2', 'name': 'South loop', 'bus_label': 'Bus 7', 'direction': 'pm', 'linked': false},
      ]},
      'POST /api/field-trips/t1/buses': (_) => {'data': {'route_id': 'r2'}},
      'DELETE /api/field-trips/t1/buses/r1': (_) { linked = false; return {'data': {'routeId': 'r1', 'linked': false}}; },
    }, role: 'principal');
    await launch(tester, fake);
    final nav = tester.state<NavigatorState>(find.byType(Navigator).first);
    nav.push(MaterialPageRoute<void>(builder: (_) => const TripProgramApprovalsScreen()));
    await tester.pumpAndSettle();
    await tester.tap(find.bySemanticsLabel('Buses: Museum'));
    await tester.pumpAndSettle();
    expect(find.text('Bus 4'), findsOneWidget);
    expect(find.text('South loop · Afternoon'), findsOneWidget);
    final switches = find.byType(SwitchListTile);
    expect(tester.widget<SwitchListTile>(switches.first).value, isTrue);
    expect(tester.getSize(switches.first).height, greaterThanOrEqualTo(44));
    await tester.tap(find.text('Bus 7'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/field-trips/t1/buses').single.body, '{"routeId":"r2"}');
    await tester.tap(find.text('Bus 4'));
    await tester.pumpAndSettle();
    expect(fake.sent('DELETE', '/api/field-trips/t1/buses/r1'), hasLength(1));
    expect(tester.widget<SwitchListTile>(find.byType(SwitchListTile).first).value, isFalse);
  });
}
