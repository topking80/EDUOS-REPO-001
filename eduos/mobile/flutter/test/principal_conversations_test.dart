// APP-04: managing a conversation in Messages on the phone, as on the web:
// adding colleagues to and leaving a network conversation (TEACH-01), and
// locking a conversation (comms:moderate: principals, vice principals and the
// superintendent; a teacher can't).
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'teacher_screens_test.dart' show FakeServer, Handler, launch, now, openTab;

const staffThread = 'ffffffff-0000-4000-8000-0000000000d1';
const groupThread = 'ffffffff-0000-4000-8000-0000000000d2';

Map<String, Object?> detail(String id, {String kind = 'staff', String status = 'open', bool discoverable = false, String? description}) => {'data': {
      'id': id, 'subject': kind == 'network' ? 'Grade 4 math' : 'Bus duty', 'kind': kind, 'status': status, 'lock_reason': status == 'locked' ? 'Resolved' : null,
      'discoverable': discoverable, 'description': description,
      'participants': [{'user_id': 'u-t', 'name': 'Ms. Rivera', 'role': 'principal'}, {'user_id': 'u-2', 'name': 'Mr. Okafor', 'role': 'teacher'}],
      'messages': [{'id': 'm1', 'author_user_id': 'u-2', 'author_name': 'Mr. Okafor', 'body': 'Who has Friday?', 'hidden': false, 'created_at': now, 'read_by': []}],
    }};

Map<String, Handler> inbox(String id, Map<String, Object?> Function() thread) => {
      'GET /api/comms/threads': (_) => {'data': [
        {'id': id, 'subject': str(thread()), 'with_names': 'Mr. Okafor', 'last_message_at': now, 'last_body': 'Who has Friday?', 'unread': 0, 'status': 'open'},
      ]},
      'GET /api/comms/threads/$id': (_) => thread(),
      'GET /api/network/colleagues': (_) => {'data': {'colleagues': [
        {'user_id': 'u-2', 'name': 'Mr. Okafor', 'roles': ['teacher'], 'schools': [{'name': 'Oak Middle'}]},
        {'user_id': 'u-3', 'name': 'Dr. Chen', 'roles': ['principal'], 'schools': [{'name': 'Pine High'}]},
      ], 'schools': []}},
    };

String str(Map<String, Object?> thread) => (thread['data'] as Map)['subject'] as String;

http.Response status(int code, String error) => http.Response(jsonEncode({'error': error}), code);

Object? body(http.Request r) => jsonDecode(r.body);

Future<void> openThread(WidgetTester tester, String subject) async {
  await openTab(tester, 'Messages');
  await tester.tap(find.text(subject));
  await tester.pumpAndSettle();
  expect(find.text('Conversation'), findsOneWidget);
}

Future<void> tapText(WidgetTester tester, String text) async {
  await tester.ensureVisible(find.text(text).last);
  await tester.tap(find.text(text).last);
  await tester.pumpAndSettle();
}

void main() {
  for (final role in ['principal', 'vice_principal']) {
    testWidgets('APP-04 $role locks an open conversation after giving a reason', (tester) async {
      var locked = false;
      final fake = FakeServer({
        ...inbox(staffThread, () => detail(staffThread, status: locked ? 'locked' : 'open')),
        'POST /api/comms/threads/$staffThread/lock': (_) {
          locked = true;
          return {'data': {'locked': true}};
        },
      }, role: role);
      await launch(tester, fake);
      await openThread(tester, 'Bus duty');
      // A staff conversation has no network actions.
      expect(find.text('Add colleagues'), findsNothing);
      expect(find.text('Leave'), findsNothing);

      await tapText(tester, 'Lock conversation');
      expect(find.text('Lock this conversation?'), findsOneWidget);
      await tapText(tester, 'Cancel');
      expect(fake.sent('POST', '/api/comms/threads/$staffThread/lock'), isEmpty, reason: 'cancelling asks nothing of the server');

      await tapText(tester, 'Lock conversation');
      await tester.enterText(find.widgetWithText(TextField, 'Reason (shown to participants)'), 'Resolved');
      await tester.tap(find.widgetWithText(FilledButton, 'Lock conversation'));
      await tester.pumpAndSettle();
      expect(body(fake.sent('POST', '/api/comms/threads/$staffThread/lock').single), {'reason': 'Resolved'});
      expect(find.text('Conversation locked.'), findsOneWidget);
      expect(find.text('This conversation was locked by the school: Resolved.'), findsOneWidget);
      expect(find.text('Lock conversation'), findsNothing, reason: 'a locked conversation has nothing left to lock');
    });
  }

  testWidgets('APP-04 a teacher gets no Lock: the server does not let teachers moderate', (tester) async {
    final fake = FakeServer(inbox(groupThread, () => detail(groupThread, kind: 'network')), role: 'teacher');
    await launch(tester, fake);
    await openThread(tester, 'Grade 4 math');
    // A teacher is a member like anyone else, so adding and leaving are there.
    expect(find.text('Add colleagues'), findsOneWidget);
    expect(find.text('Leave'), findsOneWidget);
    expect(find.text('Lock conversation'), findsNothing);
  });

  testWidgets('APP-04 a lock refused with 404 says who can lock it', (tester) async {
    final fake = FakeServer({
      ...inbox(staffThread, () => detail(staffThread)),
      'POST /api/comms/threads/$staffThread/lock': (_) => status(404, 'thread_not_found'),
    }, role: 'principal');
    await launch(tester, fake);
    await openThread(tester, 'Bus duty');
    await tapText(tester, 'Lock conversation');
    await tester.enterText(find.widgetWithText(TextField, 'Reason (shown to participants)'), 'Off topic');
    await tester.tap(find.widgetWithText(FilledButton, 'Lock conversation'));
    await tester.pumpAndSettle();
    expect(find.text('Only the school that started this conversation, or the superintendent, can lock it.'), findsOneWidget);
  });

  testWidgets('APP-04 a lock whose answer never arrives says so and reads the conversation again', (tester) async {
    final fake = FakeServer({
      ...inbox(staffThread, () => detail(staffThread)),
      'POST /api/comms/threads/$staffThread/lock': (_) => throw http.ClientException('no network'),
    }, role: 'principal');
    await launch(tester, fake);
    await openThread(tester, 'Bus duty');
    final reads = fake.sent('GET', '/api/comms/threads/$staffThread').length;
    await tapText(tester, 'Lock conversation');
    await tester.enterText(find.widgetWithText(TextField, 'Reason (shown to participants)'), 'Off topic');
    await tester.tap(find.widgetWithText(FilledButton, 'Lock conversation'));
    await tester.pumpAndSettle();
    expect(find.text('We couldn\'t confirm whether the conversation was locked. Check it before trying again.'), findsOneWidget);
    expect(fake.sent('GET', '/api/comms/threads/$staffThread').length, reads + 1);
  });

  testWidgets('APP-04 principal adds a colleague to a network conversation; people already in it are not offered', (tester) async {
    final fake = FakeServer({
      ...inbox(groupThread, () => detail(groupThread, kind: 'network')),
      'POST /api/network/threads/$groupThread/participants': (_) => {'data': {'added': 1}},
    }, role: 'principal');
    await launch(tester, fake);
    await openThread(tester, 'Grade 4 math');
    expect(find.text('Colleagues · with Mr. Okafor'), findsOneWidget);
    await tapText(tester, 'Add colleagues');
    expect(find.widgetWithText(CheckboxListTile, 'Mr. Okafor'), findsNothing);
    await tester.tap(find.widgetWithText(CheckboxListTile, 'Dr. Chen'));
    await tester.pump();
    await tapText(tester, 'Add');
    expect(body(fake.sent('POST', '/api/network/threads/$groupThread/participants').single), {'userIds': ['u-3']});
    expect(find.text('Added 1'), findsOneWidget);
  });

  testWidgets('APP-04 adding to a conversation locked at the same time reads it again', (tester) async {
    final fake = FakeServer({
      ...inbox(groupThread, () => detail(groupThread, kind: 'network')),
      'POST /api/network/threads/$groupThread/participants': (_) => status(409, 'thread_locked'),
    }, role: 'principal');
    await launch(tester, fake);
    await openThread(tester, 'Grade 4 math');
    final reads = fake.sent('GET', '/api/comms/threads/$groupThread').length;
    await tapText(tester, 'Add colleagues');
    await tester.tap(find.widgetWithText(CheckboxListTile, 'Dr. Chen'));
    await tester.pump();
    await tapText(tester, 'Add');
    expect(find.text('Someone changed this conversation at the same time. Here is the latest.'), findsOneWidget);
    expect(fake.sent('GET', '/api/comms/threads/$groupThread').length, reads + 1);
  });

  testWidgets('APP-04 principal leaves an open group after confirming, and is back at the conversations', (tester) async {
    final fake = FakeServer({
      ...inbox(groupThread, () => detail(groupThread, kind: 'network', discoverable: true, description: 'Planning')),
      'POST /api/network/threads/$groupThread/leave': (_) => {'data': {'left': true}},
    }, role: 'principal');
    await launch(tester, fake);
    await openThread(tester, 'Grade 4 math');
    expect(find.text('Group · 2 members · Planning'), findsOneWidget);

    await tapText(tester, 'Leave');
    expect(find.text('Leave this group?'), findsOneWidget);
    expect(find.text('You can join again from Colleagues › Groups.'), findsOneWidget);
    await tapText(tester, 'Cancel');
    expect(fake.sent('POST', '/api/network/threads/$groupThread/leave'), isEmpty, reason: 'cancelling asks nothing of the server');

    final lists = fake.sent('GET', '/api/comms/threads').length;
    await tapText(tester, 'Leave');
    await tester.tap(find.widgetWithText(FilledButton, 'Leave'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/network/threads/$groupThread/leave'), hasLength(1));
    expect(find.text('You left.'), findsOneWidget);
    expect(find.text('Conversation'), findsNothing);
    expect(fake.sent('GET', '/api/comms/threads').length, lists + 1, reason: 'the list is read again');
  });

  testWidgets('APP-04 leaving a conversation with colleagues says a member can add you back', (tester) async {
    final fake = FakeServer(inbox(groupThread, () => detail(groupThread, kind: 'network')), role: 'principal');
    await launch(tester, fake);
    await openThread(tester, 'Grade 4 math');
    await tapText(tester, 'Leave');
    expect(find.text('Leave this conversation?'), findsOneWidget);
    expect(find.text('A member can add you back.'), findsOneWidget);
  });

  testWidgets('APP-04 a locked network conversation offers no add, leave or lock', (tester) async {
    final fake = FakeServer(inbox(groupThread, () => detail(groupThread, kind: 'network', status: 'locked', discoverable: true, description: 'Planning')), role: 'principal');
    await launch(tester, fake);
    await openThread(tester, 'Grade 4 math');
    expect(find.text('Group · 2 members · Planning'), findsOneWidget);
    expect(find.text('Add colleagues'), findsNothing);
    expect(find.text('Leave'), findsNothing);
    expect(find.text('Lock conversation'), findsNothing);
  });
}
