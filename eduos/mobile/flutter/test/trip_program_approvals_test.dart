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
}
