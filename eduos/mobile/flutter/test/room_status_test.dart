// SAFE-01 on the phone: during a live incident every adult in a room reports how it
// stands, with or without signal; leads and the school resource officer see each room.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/room_status_card.dart';
import 'package:eduos_mobile_branding/ui/widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const incident = '11111111-2222-4333-8444-555555555555';
  const base = '/api/safety/incidents/$incident';
  const room = 'r0000000-0000-4000-8000-000000000001';
  final live = {'id': incident, 'status': 'active', 'kind': 'shelter', 'isDrill': true, 'schoolName': 'Maple Elementary', 'startedAt': now, 'message': 'Drill.'};
  Map<String, Handler> routes({Handler? myRoom, Handler? send}) => {
        'GET $base/my-room': myRoom ??
            (_) => {'data': {
                  'incidentId': incident, 'live': true, 'hazard': 'tornado', 'hazardLabel': 'Tornado', 'defaultArea': null,
                  'rooms': [{'id': room, 'name': 'Room 12', 'building': 'Main', 'shelter': {'area': 'Interior hallway', 'route': null}}],
                  'suggestedRoomId': room, 'last': null,
                }},
        'POST $base/room-status': send ?? (_) => {'data': {'id': 'x1'}},
        'GET $base/rooms': (_) => {'data': {
              'totals': {'rooms': 2, 'reported': 1, 'secured': 0, 'not_secured': 0, 'needs_help': 1, 'moved': 0, 'waiting': 1},
              'rooms': [
                {'roomId': room, 'name': 'Room 12', 'building': 'Main', 'report': {'status': 'needs_help', 'need': 'medical', 'students': 21, 'adults': 1, 'by': 'Casey Counselor', 'at': now, 'note': null}},
                {'roomId': 'r2', 'name': 'Room 14', 'building': null, 'report': null},
              ],
            }},
      };

  testWidgets('a counselor reports that their room needs help, with their shelter area in view', (tester) async {
    final fake = FakeServer(routes(), role: 'counselor', incidents: [live]);
    await launch(tester, fake);
    expect(find.text('Tornado: your shelter area is Interior hallway.'), findsOneWidget);
    expect(find.byType(RoomBoardCard), findsNothing, reason: 'the API refuses a counselor the board');
    await tester.tap(find.text('Send room status'));
    await tester.pumpAndSettle();
    expect(find.text('Choose how your room stands.'), findsOneWidget);
    expect(fake.sent('POST', '$base/room-status'), isEmpty);
    await tester.tap(find.widgetWithText(ChoiceChip, 'Needs help'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Students with me'), '21');
    await tester.tap(find.text('Send room status'));
    await tester.pumpAndSettle();
    final post = fake.sent('POST', '$base/room-status').single;
    expect(jsonDecode(post.body), {'status': 'needs_help', 'need': 'medical', 'students': 21, 'roomId': room});
    expect(post.headers['idempotency-key'], isNotNull);
    expect(find.textContaining('Send again whenever it changes.'), findsOneWidget);
  });

  testWidgets('with no signal, someone can still say where they are; it is kept on the phone', (tester) async {
    Never offline(http.Request _) => throw http.ClientException('no signal');
    final app = await launch(tester, FakeServer(routes(myRoom: offline, send: offline), role: 'librarian', incidents: [live]));
    await tester.tap(find.widgetWithText(ChoiceChip, 'Secured'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send room status'));
    await tester.pumpAndSettle();
    expect(find.text('Say where you are.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Where are you?'), 'Gym');
    await tester.tap(find.text('Send room status'));
    await tester.pumpAndSettle();
    expect(app.queued, 1);
    final kept = (await app.queue.entries()).single;
    expect([kept.path, kept.body], ['$base/room-status', {'status': 'secured', 'place': 'Gym'}]);
  });

  testWidgets('a principal sees every room, the one that needs help and the one not heard from', (tester) async {
    await launch(tester, FakeServer(routes(), role: 'principal', canLead: true, incidents: [live]));
    expect(find.text('1 of 2 rooms reported'), findsOneWidget);
    expect(find.text('Needs help: Medical'), findsOneWidget);
    expect(find.widgetWithText(StatusChip, 'Not heard from'), findsOneWidget);
    expect(find.byType(RoomStatusCard), findsOneWidget, reason: 'a principal is in a room too');
  });

  testWidgets('families and learners get neither card, and nothing is asked for', (tester) async {
    for (final role in ['parent', 'pupil']) {
      final fake = FakeServer(routes(), role: role, incidents: [live]);
      await launch(tester, fake);
      expect(find.byType(RoomStatusCard), findsNothing);
      expect(find.byType(RoomBoardCard), findsNothing);
      expect(fake.requests.where((r) => r.url.path.startsWith(base)), isEmpty);
    }
  });
}
