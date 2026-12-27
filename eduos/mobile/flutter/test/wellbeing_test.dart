// Well-being on the phone: a learner's check-in with 988, and the counselor's
// crisis alerts and check-ins, reached from Counseling and from the bell.
import 'dart:convert';

import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/ui/screens/student_help_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/wellbeing_screens.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

const _support = {
  'title': 'You don\'t have to handle this alone',
  'lines': ['Call or text 988.', 'You can also talk to any adult you trust at school right now.'],
};
final _told = {
  ..._support,
  'lines': ['Call or text 988.', 'A counselor at your school has been told and will find you as soon as they can.'],
};

Map<String, Object?> _status({bool allowed = true}) => {'data': {
      'allowed': allowed, 'moods': ['okay', 'low'], 'needs': ['sleep', 'safety'], 'crisis': _support, 'privacy': 'Only school counselors read check-ins.',
      'recent': allowed ? [{'id': 'w0', 'mood': 'okay', 'at': now, 'seen': true}] : []}};

http.Response _error(int status, String error) => http.Response(jsonEncode({'error': error}), status);

Future<void> _show(WidgetTester tester, Widget screen) async {
  // ignore: unawaited_futures
  tester.state<NavigatorState>(find.byType(Navigator).first).push(MaterialPageRoute<void>(builder: (_) => screen));
  await tester.pumpAndSettle();
}

Future<void> _tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.tap(f);
  await tester.pumpAndSettle();
}

void main() {
  test('a check-in is never kept to send later', () {
    expect(OfflineQueue.isQueueable('POST', '/api/wellbeing/checkins'), isFalse);
    expect(OfflineQueue.isQueueable('POST', '/api/wellbeing/alerts/a1/ack'), isFalse);
  });

  testWidgets('a learner opens Check in from Help and sends one', (tester) async {
    final fake = FakeServer({
      'GET /api/wellbeing/status': (_) => _status(),
      'POST /api/wellbeing/checkins': (_) => {'data': {'id': 'w1', 'stored': true, 'crisis': false, 'message': 'Thanks for checking in. A counselor will read this.'}},
    }, role: 'pupil');
    await launch(tester, fake);
    await _show(tester, const Scaffold(body: StudentHelpScreen()));
    await _tap(tester, find.text('Check in with a counselor'));
    expect(find.text('A counselor saw it'), findsOneWidget);

    await _tap(tester, find.text('Send to a counselor'));
    expect(find.text('Pick how you\'re feeling.'), findsOneWidget);
    expect(fake.sent('POST', '/api/wellbeing/checkins'), isEmpty);

    await _tap(tester, find.widgetWithText(ChoiceChip, 'Low'));
    await _tap(tester, find.text('Sleep'));
    await tester.enterText(find.byType(TextField), ' Tired all week ');
    await _tap(tester, find.text('Send to a counselor'));
    expect(jsonDecode(fake.sent('POST', '/api/wellbeing/checkins').single.body), {'mood': 'low', 'needs': ['sleep'], 'note': 'Tired all week'});
    expect(find.text('Thanks for checking in. A counselor will read this.'), findsOneWidget);
    expect(find.text('Tired all week'), findsNothing, reason: 'the words don\'t stay on the screen once sent');
    expect(find.text('Call 988'), findsNothing);
  });

  testWidgets('crisis words show 988 and who was told; a failed send says nobody has seen it and keeps the words', (tester) async {
    final original = StudentHelpScreen.opener;
    addTearDown(() => StudentHelpScreen.opener = original);
    final opened = <Uri>[];
    StudentHelpScreen.opener = (u) async => opened.add(u);
    var fails = true;
    final fake = FakeServer({
      'GET /api/wellbeing/status': (_) => _status(),
      'POST /api/wellbeing/checkins': (_) => fails ? _error(503, 'unavailable') : {'data': {'id': 'w1', 'stored': true, 'crisis': true, 'response': _told, 'alerted': true}},
    }, role: 'pupil');
    await launch(tester, fake);
    await _show(tester, const CheckInScreen());
    await _tap(tester, find.widgetWithText(ChoiceChip, 'Low'));
    await tester.enterText(find.byType(TextField), 'I want to die');
    await _tap(tester, find.text('Send to a counselor'));
    expect(find.textContaining('nobody at school has seen this'), findsOneWidget);
    expect(find.textContaining('has been told'), findsNothing);
    expect(find.text('I want to die'), findsOneWidget);
    await _tap(tester, find.text('Call 988'));
    expect(opened, [Uri.parse('tel:988')]);

    fails = false;
    await _tap(tester, find.text('Send to a counselor'));
    expect(find.textContaining('A counselor at your school has been told'), findsOneWidget);
    expect(find.text('Text 988'), findsOneWidget);
    expect(find.text('I want to die'), findsNothing);
  });

  testWidgets('a learner whose family hasn\'t opted in gets 988 and no form, and is not told that anyone knows', (tester) async {
    await launch(tester, FakeServer({'GET /api/wellbeing/status': (_) => _status(allowed: false)}, role: 'pupil'));
    await _show(tester, const CheckInScreen());
    expect(find.textContaining('Check-ins aren\'t turned on for you'), findsOneWidget);
    expect(find.text('Call 988'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
    expect(find.textContaining('has been told'), findsNothing);
  });

  Map<String, Object?> checkin(String id, String name, {bool crisis = false, String status = 'new'}) => {
        'id': id, 'student': {'id': 's-$id', 'name': name, 'grade': '7'}, 'mood': 'low', 'needs': ['safety'], 'note': 'Words of $name',
        'wantsTalk': false, 'crisis': crisis, 'status': status, 'assignedTo': null, 'createdAt': now, 'actions': []};

  Map<String, Handler> queue({required List<Map<String, Object?>> Function() alerts, required Object? Function() ack}) => {
        'GET /api/notifications': (_) => {'data': {'unread': 1, 'items': [
          {'id': 'n1', 'kind': 'wellbeing', 'title': 'Urgent: a student needs a counselor now', 'body': 'Open Well-being alerts.', 'created_at': now, 'read_at': null},
          {'id': 'n2', 'kind': 'transport', 'title': 'Bus 4 is late', 'body': null, 'created_at': now, 'read_at': now},
        ]}},
        'GET /api/wellbeing/queue': (_) => {'data': {'alerts': alerts(), 'now': [checkin('c1', 'Alice A', crisis: true)], 'today': [checkin('c2', 'Ben B')],
          'closed': [checkin('c3', 'Cy C', status: 'closed')], 'rule': 'Oldest first. No scores or rankings.'}},
        'POST /api/wellbeing/alerts/a1/ack': (_) => ack(),
        'POST /api/wellbeing/checkins/c2/actions': (_) => {'data': {'id': 'c2', 'status': 'in_progress'}},
      };

  testWidgets('a counselor opens the crisis alert from the bell and takes it', (tester) async {
    var open = true;
    final fake = FakeServer(queue(
      alerts: () => [if (open) {'id': 'a1', 'source': 'christie', 'at': now, 'student': {'name': 'Alice A', 'grade': '7'}}],
      ack: () { open = false; return {'data': {'id': 'a1', 'acknowledged': true}}; },
    ), role: 'counselor');
    await launch(tester, fake);
    await tester.tap(find.byTooltip('Alerts, 1 unread'));
    await tester.pumpAndSettle();
    expect(tester.widget<ListTile>(find.widgetWithText(ListTile, 'Bus 4 is late')).onTap, isNull);
    await _tap(tester, find.text('Urgent: a student needs a counselor now'));
    expect(find.text('Crisis words: Alice A'), findsOneWidget);
    expect(find.textContaining('In a Christie chat'), findsOneWidget);
    await _tap(tester, find.text('I\'m on it'));
    expect(fake.sent('POST', '/api/wellbeing/alerts/a1/ack'), hasLength(1));
    expect(find.text('Crisis words: Alice A'), findsNothing);
    expect(find.text('Words of Alice A'), findsOneWidget, reason: 'the check-in stays until someone closes it');
  });

  testWidgets('an alert a colleague took says so; a check-in takes an action; a closed one can be reopened', (tester) async {
    final fake = FakeServer(queue(
      alerts: () => [{'id': 'a1', 'source': 'checkin', 'at': now, 'student': {'name': 'Alice A', 'grade': '7'}}],
      ack: () => _error(404, 'not_found'),
    ), role: 'counselor');
    await launch(tester, fake);
    await _tap(tester, find.text('Crisis alerts and check-ins for your school'));
    await _tap(tester, find.text('I\'m on it'));
    expect(find.text('Another counselor already took this one.'), findsOneWidget);
    expect(find.bySemanticsLabel('Reopen: Cy C'), findsOneWidget);
    await _tap(tester, find.bySemanticsLabel('I\'ll take it: Ben B'));
    expect(jsonDecode(fake.sent('POST', '/api/wellbeing/checkins/c2/actions').single.body), {'action': 'assigned'});
  });

  testWidgets('nobody but a counselor gets a way in', (tester) async {
    final fake = FakeServer(queue(alerts: () => [], ack: () => null), role: 'principal');
    await launch(tester, fake);
    await tester.tap(find.byTooltip('Alerts, 1 unread'));
    await tester.pumpAndSettle();
    expect(tester.widget<ListTile>(find.widgetWithText(ListTile, 'Urgent: a student needs a counselor now')).onTap, isNull);
    expect(find.byType(WellbeingEntry), findsNothing);
    expect(fake.sent('GET', '/api/wellbeing/queue'), isEmpty);
  });
}
