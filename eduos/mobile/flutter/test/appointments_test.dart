import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/children_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/overview_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch, openTab;

const _slot = {
  'startsAt': '2030-01-08T20:00:00Z',
  'place': 'Room 12',
  'school': 'Maple',
  'teacher': 'Ms Reed',
  'local': {'day': '2030-01-08', 'starts': '15:00', 'ends': '15:15', 'zone': 'EST'},
};
const _booked = {..._slot, 'timeId': 't1', 'bookingId': 'b1', 'status': 'booked', 'studentId': 'c1', 'student': 'Alice', 'guardian': 'Pat'};

Future<void> _tap(WidgetTester tester, Finder what) async {
  await tester.ensureVisible(what);
  await tester.tap(what);
  await tester.pumpAndSettle();
}

/// The entry button, scrolled to on a long screen.
Future<void> _open(WidgetTester tester, [Type? screen]) async {
  final entry = find.text('Appointments');
  if (screen != null) {
    await tester.scrollUntilVisible(entry, 400, scrollable: find.descendant(of: find.byType(screen), matching: find.byType(Scrollable)).first);
  }
  await _tap(tester, entry);
}

void main() {
  testWidgets('APP-02 a guardian sees the school\'s time, books, and cancels after confirming', (tester) async {
    var booked = false, taken = true;
    final fake = FakeServer({
      'GET /api/home': (_) => {'data': {'children': [{'id': 'c1', 'display_name': 'Alice', 'grade_level': '3', 'school_name': 'Maple'}]}},
      'GET /api/appointments': (_) => {'data': [if (booked) _booked]},
      'GET /api/appointments/open': (_) => {'data': [if (!booked) {..._slot, 'timeId': 't1'}]},
      'POST /api/appointments': (_) {
        if (taken) return http.Response('{"error":"time_taken"}', 409);
        booked = true;
        return {'data': {'bookingId': 'b1', 'created': true}};
      },
      'POST /api/appointments/b1/cancel': (_) {
        booked = false;
        return {'data': {'bookingId': 'b1'}};
      },
    }, role: 'parent');
    await launch(tester, fake);
    await _open(tester, ChildrenScreen);
    expect(find.text('You have no appointments.'), findsOneWidget);
    expect(find.text('Tue, Jan 8, 3:00 PM to 3:15 PM EST'), findsOneWidget);

    final book = find.widgetWithText(OutlinedButton, 'Book');
    await _tap(tester, book);
    expect(find.text('Someone else just booked that time.'), findsOneWidget);

    taken = false;
    ScaffoldMessenger.of(tester.element(book)).clearSnackBars();
    await tester.pumpAndSettle();
    await _tap(tester, book);
    expect(jsonDecode(fake.sent('POST', '/api/appointments').last.body), {'timeId': 't1', 'studentId': 'c1'});
    expect(find.text('Ms Reed about Alice'), findsOneWidget);

    await _tap(tester, find.widgetWithText(OutlinedButton, 'Cancel booking'));
    await _tap(tester, find.text('Keep it'));
    expect(fake.sent('POST', '/api/appointments/b1/cancel'), isEmpty);
    await _tap(tester, find.widgetWithText(OutlinedButton, 'Cancel booking'));
    await _tap(tester, find.widgetWithText(FilledButton, 'Cancel booking'));
    expect(fake.sent('POST', '/api/appointments/b1/cancel'), hasLength(1));
    expect(find.text('You have no appointments.'), findsOneWidget);
  });

  testWidgets('APP-02 a teacher offers a time and can cancel or withdraw', (tester) async {
    final fake = FakeServer({
      'GET /api/teacher/dashboard': (_) => {'data': {}},
      'GET /api/appointments': (_) => {'data': [_booked]},
      'POST /api/appointments/times': (_) => {'data': {'timeId': 't2'}},
    }, role: 'teacher');
    await launch(tester, fake);
    await _open(tester);
    expect(find.text('Pat about Alice'), findsOneWidget);
    expect(find.widgetWithText(OutlinedButton, 'Cancel booking'), findsOneWidget);
    expect(find.widgetWithText(OutlinedButton, 'Withdraw time'), findsOneWidget);

    await _tap(tester, find.widgetWithText(FilledButton, 'Offer this time'));
    expect(fake.sent('POST', '/api/appointments/times'), isEmpty, reason: 'nothing is chosen yet');
    for (final pick in ['Choose date', 'Choose start', 'Choose end']) {
      await _tap(tester, find.widgetWithText(OutlinedButton, pick));
      await _tap(tester, find.text('OK'));
    }
    await tester.enterText(find.byType(TextField), 'Room 12');
    await _tap(tester, find.widgetWithText(FilledButton, 'Offer this time'));
    final sent = jsonDecode(fake.sent('POST', '/api/appointments/times').single.body) as Map<String, dynamic>;
    expect([sent['starts'], sent['ends'], sent['place']], ['15:00', '15:15', 'Room 12']);
    expect(sent['day'], matches(r'^\d{4}-\d{2}-\d{2}$'));
  });

  testWidgets('APP-02 a vice principal sees the school\'s bookings and can only cancel', (tester) async {
    final fake = FakeServer({
      'GET /api/home': (_) => {'data': {}},
      'GET /api/appointments': (_) => {'data': [_booked]},
    }, role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'School');
    await _open(tester, OverviewScreen);
    expect(find.text('Ms Reed with Pat about Alice'), findsOneWidget);
    expect(find.widgetWithText(OutlinedButton, 'Withdraw time'), findsNothing);
    expect(find.text('Offer a time'), findsNothing);
    expect(fake.sent('GET', '/api/appointments/open'), isEmpty);
  });
}
