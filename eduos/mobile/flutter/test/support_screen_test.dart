import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, launch;

// HD-03: a person's own support requests, from Account.

const _path = '/api/support/requests';
const _profiles = 'GET /api/memberships';

Map<String, Object?> request(String status, {List<Object?> replies = const []}) => {
      'id': 'r1', 'reference': 'HD-1', 'category': 'technical', 'impact': 'blocked', 'subject': 'Projector', 'status': status,
      'createdAt': '2026-12-23T12:00:00Z', 'description': 'Blank screen', 'replies': replies,
    };

/// The scrollable of the list on top (text fields have their own).
Finder page() => find.descendant(of: find.byType(ListView).last, matching: find.byType(Scrollable)).first;

Future<void> tapText(WidgetTester tester, String text) async {
  await tester.scrollUntilVisible(find.text(text), 150, scrollable: page());
  await tester.ensureVisible(find.text(text));
  await tester.pumpAndSettle();
  await tester.tap(find.text(text));
  await tester.pumpAndSettle();
}

Future<void> openHelp(WidgetTester tester) async {
  await tester.tap(find.byTooltip('Account'));
  await tester.pumpAndSettle();
  await tapText(tester, 'Help requests');
}

void main() {
  testWidgets('HD-02 requests past the first page are read too', (tester) async {
    Map<String, Object?> named(String subject) => {...request('new'), 'id': subject, 'subject': subject};
    final fake = FakeServer({
      _profiles: (_) => {'data': <Object?>[]},
      'GET $_path': (r) => r.url.queryParameters['offset'] == null
          ? {'data': [named('First page')], 'page': {'nextOffset': 100}}
          : {'data': [named('Second page')], 'page': {'nextOffset': null}},
    }, role: 'teacher');
    await launch(tester, fake);
    await openHelp(tester);
    await tester.scrollUntilVisible(find.text('Second page'), 150, scrollable: page());
    expect(find.textContaining('didn’t load'), findsNothing);
  });

  testWidgets('a teacher sends a request with exactly the four fields', (tester) async {
    var status = 'new';
    final fake = FakeServer({
      _profiles: (_) => {'data': <Object?>[]},
      'GET $_path': (_) => {'data': <Object?>[]},
      'POST $_path': (_) => {'data': request(status)},
      'GET $_path/r1': (_) => {'data': request(status)},
    }, role: 'teacher');
    await launch(tester, fake);
    await openHelp(tester);
    expect(find.textContaining('not for emergencies'), findsOneWidget);

    await tapText(tester, 'Send request');
    expect(fake.sent('POST', _path), isEmpty, reason: 'nothing goes out half filled in');

    await tester.tap(find.byType(DropdownButton<String>).first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Something is broken').last);
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButton<String>).last);
    await tester.pumpAndSettle();
    await tester.tap(find.text("I can't do my work").last);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Short title'), ' Projector ');
    await tester.enterText(find.widgetWithText(TextField, 'What happened?'), ' Blank screen ');
    await tapText(tester, 'Send request');

    expect(jsonDecode(fake.sent('POST', _path).single.body), {'category': 'technical', 'impact': 'blocked', 'subject': 'Projector', 'description': 'Blank screen'});
    expect(find.text('Help request'), findsOneWidget);
  });

  testWidgets('a resolved request can be replied to, reopened or closed; a closed one cannot', (tester) async {
    var status = 'resolved';
    final fake = FakeServer({
      _profiles: (_) => {'data': <Object?>[]},
      'GET $_path': (_) => {'data': [request(status)]},
      'GET $_path/r1': (_) => {'data': request(status)},
      'POST $_path/r1/replies': (_) => {'data': {'id': 'p1'}},
      'POST $_path/r1/close': (_) {
        status = 'closed';
        return {'data': request(status)};
      },
    }, role: 'teacher');
    await launch(tester, fake);
    await openHelp(tester);
    await tapText(tester, 'Projector');

    await tester.scrollUntilVisible(find.widgetWithText(TextField, 'Your reply'), 150, scrollable: page());
    await tester.enterText(find.widgetWithText(TextField, 'Your reply'), ' Still blank ');
    await tapText(tester, 'Send reply');
    expect(jsonDecode(fake.sent('POST', '$_path/r1/replies').single.body), {'body': 'Still blank'});

    await tester.scrollUntilVisible(find.text('Still not fixed: reopen'), 150, scrollable: page());
    await tapText(tester, 'Close request');
    await tester.tap(find.widgetWithText(FilledButton, 'Close request'));
    await tester.pumpAndSettle();

    expect(fake.sent('POST', '$_path/r1/close'), hasLength(1));
    expect(find.text('Send reply'), findsNothing);
    expect(find.text('Close request'), findsNothing);
  });

  testWidgets('a pupil gets no help requests', (tester) async {
    final fake = FakeServer({_profiles: (_) => {'data': <Object?>[]}}, role: 'pupil');
    await launch(tester, fake);
    await tester.tap(find.byTooltip('Account'));
    await tester.pumpAndSettle();
    await tester.drag(find.byType(Scrollable).last, const Offset(0, -2000));
    await tester.pumpAndSettle();
    expect(find.text('Help requests'), findsNothing);
    expect(fake.sent('GET', _path), isEmpty);
  });

  testWidgets('a principal triages, then sends a request to the district', (tester) async {
    const queue = '/api/support/queue';
    Object? escalatedAt;
    var status = 'new';
    Map<String, Object?> queued() => {...request(status), 'requesterName': 'Jordan', 'priority': null, 'assigneeUserId': null,
          'escalatedAt': escalatedAt, 'assignees': [{'userId': 'u2', 'name': 'Pat'}]};
    final fake = FakeServer({
      _profiles: (_) => {'data': <Object?>[]},
      'GET $queue': (_) => {'data': [queued()]},
      'GET $queue/r1': (_) => {'data': queued()},
      'POST $queue/r1': (r) {
        if ((jsonDecode(r.body) as Map).containsKey('escalate')) escalatedAt = '2026-12-23T12:00:00Z';
        return {'data': queued()};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await tester.tap(find.byTooltip('Account'));
    await tester.pumpAndSettle();
    await tapText(tester, 'Support queue');
    await tapText(tester, 'Projector');

    await tester.scrollUntilVisible(find.text('Save changes'), 150, scrollable: page());
    await tapText(tester, 'Save changes');
    expect(fake.sent('POST', '$queue/r1'), isEmpty, reason: 'nothing picked');

    await tester.tap(find.byType(DropdownButton<String>).at(0));
    await tester.pumpAndSettle();
    await tester.tap(find.text('High').last);
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButton<String>).at(2));
    await tester.pumpAndSettle();
    expect(find.text('Closed'), findsNothing, reason: 'a new request can only be triaged');
    await tester.tap(find.text('Being looked at').last);
    await tester.pumpAndSettle();
    await tapText(tester, 'Save changes');
    expect(jsonDecode(fake.sent('POST', '$queue/r1').single.body), {'status': 'triaged', 'priority': 'high'});

    await tapText(tester, 'Send to the district');
    await tester.tap(find.widgetWithText(FilledButton, 'Send to district'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$queue/r1').last.body), {'escalate': true});
    expect(find.text('Send to the district'), findsNothing);
  });

  testWidgets('a teacher gets no support queue', (tester) async {
    final fake = FakeServer({_profiles: (_) => {'data': <Object?>[]}}, role: 'teacher');
    await launch(tester, fake);
    await tester.tap(find.byTooltip('Account'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Help requests'), 150, scrollable: page());
    expect(find.text('Support queue'), findsNothing);
  });
}
