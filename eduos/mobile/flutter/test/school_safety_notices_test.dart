// SAFE-06 on the phone: a principal reads, sends and clears school notices and
// keeps the school's own messages; a teacher only reads; a failed read of the
// sending lists still shows what was received.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'leader_screens_test.dart' show FakeServer, launch;

const _notices = '/api/school-safety-notices';
const _district = '/api/district-alerts';

Map<String, Object?> _inbox(List<Object?> sent) => {
      'data': {
        'notices': [
          {'id': 'n1', 'createdAt': '2026-12-01T15:00:00Z', 'message': 'Your school received an administrative notice.'},
        ],
        'sent': sent,
      },
    };

final _sending = {
  'data': {
    'alerts': <Object?>[],
    'canSend': false,
    'fixedMessages': [
      {'code': 'weather', 'title': 'Severe weather'},
    ],
    'schoolMessages': [
      {'id': 'm1', 'code': 'gas_smell', 'label': 'Gas smell', 'active': true},
    ],
    'peerSchools': [
      {'id': 's2', 'name': 'Oak School'},
    ],
  },
};

Future<void> _tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await tester.pumpAndSettle();
}

Future<void> _open(WidgetTester tester, FakeServer fake) async {
  await launch(tester, fake);
  await tester.tap(find.byTooltip('Safety: start an alert'));
  await tester.pumpAndSettle();
  await _tap(tester, find.text('Notices between schools'));
}

Object? _body(FakeServer fake, String path) => jsonDecode(fake.posts(path).single.body);

void main() {
  testWidgets('a principal sends a notice, clears it, and adds a school message', (tester) async {
    var sent = <Object?>[];
    final fake = FakeServer({
      'GET $_notices': (_) => _inbox(sent),
      'GET $_district': (_) => _sending,
      'POST $_notices': (_) {
        sent = [
          {'id': 'x1', 'code': 'weather', 'createdAt': '2026-12-02T15:00:00Z', 'schools': 1},
        ];
        return {'data': {'id': 'x1'}};
      },
      'POST $_notices/x1/clear': (_) {
        sent = [];
        return {'data': {'id': 'x1', 'cleared': true}};
      },
      'POST /api/school-safety-messages': (_) => {'data': {'id': 'm2'}},
    });
    await _open(tester, fake);

    expect(find.text('Your school received an administrative notice.'), findsOneWidget);
    final send = find.widgetWithText(FilledButton, 'Send notice');
    expect(tester.widget<FilledButton>(send).onPressed, isNull, reason: 'no school chosen yet');
    await _tap(tester, find.text('Oak School'));
    await _tap(tester, send);
    expect(_body(fake, _notices), {'code': 'weather', 'schoolIds': ['s2']});
    expect(find.textContaining('· 1 school'), findsOneWidget);

    // The received notice has no Clear for a principal; only the sent one does.
    await _tap(tester, find.widgetWithText(OutlinedButton, 'Clear'));
    await _tap(tester, find.widgetWithText(FilledButton, 'Clear'));
    expect(fake.posts('$_notices/x1/clear'), hasLength(1));
    expect(find.textContaining('· 1 school'), findsNothing);

    await tester.enterText(find.byType(TextField), '2nd boiler!');
    await _tap(tester, find.text('Add message'));
    expect(_body(fake, '/api/school-safety-messages'), {'code': 'm_2nd_boiler', 'label': '2nd boiler!'});
  });

  // SAFE-06: synthetic faults only. The server may have kept the notice when its answer is lost.
  final uncertain = find.text('Delivery uncertain');
  final sendButton = find.widgetWithText(FilledButton, 'Send notice');
  final resume = find.text('I\'ve checked. Let me send again');
  final row = {'id': 'x1', 'code': 'weather', 'createdAt': '2026-12-02T15:00:00Z', 'schools': 1};

  Future<void> sendOne(WidgetTester tester) async {
    await _tap(tester, find.text('Oak School'));
    await _tap(tester, sendButton);
  }

  for (final (name, lost) in <(String, Object Function())>[
    ('no answer', () => throw http.ClientException('connection lost')),
    ('a 503', () => http.Response('{"error":"unavailable"}', 503)),
  ]) {
    testWidgets('a notice kept by the server but followed by $name stays uncertain and is not sent again', (tester) async {
      var sent = <Object?>[];
      final fake = FakeServer({
        'GET $_notices': (_) => _inbox(sent),
        'GET $_district': (_) => _sending,
        'POST $_notices': (_) {
          sent = [row];
          return lost();
        },
      });
      await _open(tester, fake);
      await sendOne(tester);
      expect(uncertain, findsOneWidget);
      expect(find.textContaining('hasn\'t confirmed your notice “Severe weather” to Oak School'), findsOneWidget);
      expect(find.textContaining('· 1 school'), findsOneWidget, reason: 'the sent list was read again');
      expect(find.textContaining('may be yours or a colleague\'s'), findsOneWidget);
      expect(find.textContaining('You\'re offline'), findsNothing);
      expect(find.text('Notice sent.'), findsNothing);

      // Choosing a school again doesn't bring Send back, nor does leaving the screen.
      await _tap(tester, find.text('Oak School'));
      expect(tester.widget<FilledButton>(sendButton).onPressed, isNull);
      await tester.pageBack();
      await tester.pumpAndSettle();
      await _tap(tester, find.text('Notices between schools'));
      expect(uncertain, findsOneWidget);
      expect(fake.posts(_notices), hasLength(1));

      // The person decides; that alone sends nothing.
      await _tap(tester, resume);
      expect(uncertain, findsNothing);
      expect(fake.posts(_notices), hasLength(1));
      await _tap(tester, find.text('Oak School'));
      expect(tester.widget<FilledButton>(sendButton).onPressed, isNotNull);
    });
  }

  testWidgets('a lost answer and a failed readback says the list could not be read', (tester) async {
    var down = false;
    final fake = FakeServer({
      'GET $_notices': (_) => down ? http.Response('{"error":"unavailable"}', 503) : _inbox([]),
      'GET $_district': (_) => _sending,
      'POST $_notices': (_) {
        down = true;
        return http.Response('{"error":"unavailable"}', 503);
      },
    });
    await _open(tester, fake);
    await sendOne(tester);
    expect(uncertain, findsOneWidget);
    expect(find.textContaining('The sent list couldn\'t be read again'), findsOneWidget);
    expect(resume, findsNothing);
    expect(sendButton, findsNothing);

    // Back online: still uncertain, but now there is a list to check.
    down = false;
    await _tap(tester, find.text('Check the sent list again'));
    expect(uncertain, findsOneWidget);
    expect(resume, findsOneWidget);
    expect(fake.posts(_notices), hasLength(1));
  });

  testWidgets('a refused notice is a definite refusal', (tester) async {
    final fake = FakeServer({
      'GET $_notices': (_) => _inbox([]),
      'GET $_district': (_) => _sending,
      'POST $_notices': (_) => http.Response('{"error":"forbidden"}', 403),
    });
    await _open(tester, fake);
    await sendOne(tester);
    expect(find.text('Couldn\'t send it.'), findsOneWidget);
    expect(uncertain, findsNothing);
    expect(tester.widget<FilledButton>(sendButton).onPressed, isNotNull);
  });

  testWidgets('a teacher reads notices and is offered nothing to send', (tester) async {
    final fake = FakeServer({
      'GET $_notices': (_) => _inbox([]),
      'GET $_district': (_) => {'data': {'alerts': <Object?>[], 'canSend': false}},
    }, role: 'teacher', canLead: false);
    await _open(tester, fake);
    expect(find.text('Your school received an administrative notice.'), findsOneWidget);
    expect(find.text('Send a notice to other schools'), findsNothing);
    expect(find.text('Add message'), findsNothing);
    expect(find.widgetWithText(OutlinedButton, 'Clear'), findsNothing);
  });

  testWidgets('a failed read of the sending lists still shows the received notices', (tester) async {
    final fake = FakeServer({'GET $_notices': (_) => _inbox([]), 'GET $_district': (_) => http.Response('{"error":"unavailable"}', 503)});
    await _open(tester, fake);
    expect(find.text('Your school received an administrative notice.'), findsOneWidget);
    expect(find.textContaining('Couldn\'t load the sending options'), findsOneWidget);
    expect(find.text('Send notice'), findsNothing);
  });
}
