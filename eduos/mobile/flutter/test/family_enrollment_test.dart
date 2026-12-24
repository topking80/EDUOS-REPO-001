// APP-02: a parent applies for a seat, sees the step and answers an offer.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, launch, openTab;

void main() {
  testWidgets('a parent reads an offer, accepts it and sends a new application', (tester) async {
    final fake = FakeServer({
      'GET /api/home': (_) => {'data': {'children': []}},
      'GET /api/enrollment/mine': (_) => {'data': {
            'stages': [{'id': 'applied'}, {'id': 'offered'}, {'id': 'accepted'}],
            'applications': [
              {'id': 'a1', 'child': {'firstName': 'Noa', 'lastName': 'Reed'}, 'schoolName': 'Maple', 'grade': 'K', 'schoolYear': '2027-28',
                'status': 'offered', 'statusLabel': 'Offered a seat', 'offerExpiresOn': '2027-03-01', 'files': [], 'nextActions': ['accepted', 'declined', 'withdrawn']},
            ]}},
      'GET /api/enrollment/options': (_) => {'data': {'schools': [{'id': 's1', 'name': 'Maple'}], 'schoolYears': ['2027-28'], 'grades': ['K', '1']}},
      'POST /api/enrollment/applications/a1/status': (_) => {'data': {'id': 'a1'}},
      'POST /api/enrollment/applications': (_) => {'data': {'id': 'a2'}},
    }, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Children');
    await tester.tap(find.text('Open enrollment'));
    await tester.pumpAndSettle();
    expect(find.text('Maple · Kindergarten · 2027-28'), findsOneWidget);
    expect(find.text('Step 2 of 3'), findsOneWidget);
    expect(find.text('Please answer by Mon, Mar 1.'), findsOneWidget);
    // Declining asks first; going back sends nothing.
    await tester.tap(find.text('Decline'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/enrollment/applications/a1/status'), isEmpty);
    await tester.tap(find.text('Accept the offer'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/enrollment/applications/a1/status').single.body), {'to': 'accepted'});

    await tester.tap(find.text('Send application'));
    await tester.pumpAndSettle();
    expect(find.text('Add the child\'s name, the school, the year and the grade.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Child\'s first name'), 'Kit');
    await tester.enterText(find.widgetWithText(TextField, 'Child\'s last name'), 'Reed');
    for (final (field, value) in [('School', 'Maple'), ('School year', '2027-28'), ('Grade', 'Grade 1')]) {
      await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, field));
      await tester.pumpAndSettle();
      await tester.tap(find.text(value).last);
      await tester.pumpAndSettle();
    }
    await tester.tap(find.text('Send application'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/enrollment/applications').single.body),
        {'schoolId': 's1', 'schoolYear': '2027-28', 'gradeLevel': '1', 'childFirstName': 'Kit', 'childLastName': 'Reed', 'childBirthDate': null});
  });
}
