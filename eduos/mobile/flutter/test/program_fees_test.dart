// OPS-11 on the phone: a lead sets a fee and waives it; a family sees what is owed,
// and is told when it couldn't be read.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/program_fees.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch, openTab;

const program = {'id': 'p1', 'school_id': 's1', 'title': 'Homework club', 'status': 'published', 'days': ['mon'], 'starts_at': '15:00', 'ends_at': '16:00', 'capacity': 10, 'enrolled': 1};

Future<void> press(WidgetTester tester, Finder what) async {
  await tester.ensureVisible(what);
  await tester.tap(what);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('a principal sets a fee and waives part of it', (tester) async {
    var amount = 0;
    final fake = FakeServer({
      'GET /api/programs': (_) => {'data': [program]},
      'GET /api/field-trips': (_) => {'data': []},
      'GET /api/programs/p1/fee': (_) => amount == 0 ? http.Response('{"error":"fee_not_set"}', 404) : {'data': {'amountCents': amount}},
      'GET /api/programs/p1/waivers': (_) => {'data': []},
      'GET /api/programs/p1/enrollments': (_) => {'data': [{'id': 'e1', 'student_id': 'k1', 'display_name': 'Ava Lopez', 'status': 'active'}]},
      'PUT /api/programs/p1/fee': (_) {
        amount = 2500;
        return {'data': {'amountCents': 2500}};
      },
      'POST /api/programs/p1/waivers': (_) => {'data': {'id': 'w1'}},
    }, role: 'principal');
    await launch(tester, fake);
    tester.state<NavigatorState>(find.byType(Navigator).first).push(MaterialPageRoute<void>(builder: (_) => const FeeActivitiesScreen()));
    await tester.pumpAndSettle();
    await press(tester, find.text('Homework club'));
    await tester.enterText(find.byType(TextField).first, '25');
    await press(tester, find.text('Save fee'));
    expect(jsonDecode(fake.sent('PUT', '/api/programs/p1/fee').single.body), {'amountCents': 2500});
    await press(tester, find.text('Waive for'));
    await press(tester, find.text('Ava Lopez').last);
    await tester.enterText(find.widgetWithText(TextField, 'Amount to waive in dollars'), '40');
    await press(tester, find.text('Save waiver'));
    expect(fake.sent('POST', '/api/programs/p1/waivers'), isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'Amount to waive in dollars'), '10');
    await press(tester, find.text('Save waiver'));
    expect(jsonDecode(fake.sent('POST', '/api/programs/p1/waivers').single.body), {'studentId': 'k1', 'waivedCents': 1000, 'reason': 'financial_need'});
  });

  for (final (name, waivers, shows) in <(String, Object, String)>[
    ('the amount left to pay', {'data': [{'studentId': 'k1', 'name': 'Ava Lopez', 'waivedCents': 1000, 'owedCents': 1500}]}, 'Ava Lopez: \$10.00 waived, \$15.00 to pay'),
    ('that a waiver could not be checked', http.Response('{"error":"oops"}', 500), 'Couldn\'t check for a waiver, so the amount to pay isn\'t confirmed.'),
  ]) {
    testWidgets('a family sees $name', (tester) async {
      final fake = FakeServer({
        'GET /api/programs': (_) => {'data': [program]},
        'GET /api/home': (_) => {'data': {'children': [{'id': 'k1', 'display_name': 'Ava Lopez', 'school_id': 's1'}]}},
        'GET /api/programs/p1/enrollments': (_) => {'data': []},
        'GET /api/programs/p1/fee': (_) => {'data': {'amountCents': 2500}},
        'GET /api/programs/p1/waivers': (_) => waivers,
      }, role: 'parent');
      await launch(tester, fake);
      await openTab(tester, 'Forms');
      expect(find.text('Fee: \$25.00'), findsOneWidget);
      expect(find.text(shows), findsOneWidget);
    });
  }
}
