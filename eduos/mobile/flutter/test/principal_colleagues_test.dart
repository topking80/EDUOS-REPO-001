// APP-04: Colleagues for principals on the phone (TEACH-01..03), the same
// network, shared materials and co-written drafts a teacher has under School day.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/ui/screens/co_written_drafts_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/shared_materials_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'teacher_screens_test.dart' show FakeServer, Handler, launch, now, openTab;

const groupId = 'ffffffff-0000-4000-8000-0000000000c1';
const newGroup = 'ffffffff-0000-4000-8000-0000000000c2';
const materialId = 'ffffffff-0000-4000-8000-0000000000c3';
const draftId = 'ffffffff-0000-4000-8000-0000000000c4';

Map<String, Object?> thread(String id, String subject) => {'data': {
      'id': id, 'subject': subject, 'kind': 'network', 'status': 'open', 'messages': [],
      'participants': [{'user_id': 'u-t', 'name': 'Ms. Rivera'}, {'user_id': 'u-2', 'name': 'Mr. Okafor'}],
    }};

Map<String, Handler> network({List<Object?>? groups}) => {
      'GET /api/network/colleagues': (_) => {'data': {'colleagues': [
        {'user_id': 'u-2', 'name': 'Mr. Okafor', 'roles': ['teacher'], 'schools': [{'name': 'Oak Middle'}]},
        {'user_id': 'u-3', 'name': 'Dr. Chen', 'roles': ['principal'], 'schools': [{'name': 'Pine High'}]},
      ], 'schools': []}},
      'GET /api/network/groups': (_) => {'data': groups ?? []},
    };

Object? body(http.Request r) => jsonDecode(r.body);

Future<void> openColleagues(WidgetTester tester) async {
  await openTab(tester, 'Colleagues');
  // The principal's tab is the network alone, without the teacher's School day switch.
  expect(find.text('School day'), findsNothing);
  expect(find.text('Educator network'), findsOneWidget);
}

Future<void> tapText(WidgetTester tester, String text) async {
  await tester.ensureVisible(find.text(text).last);
  await tester.tap(find.text(text).last);
  await tester.pumpAndSettle();
}

void main() {
  test('APP-04 principals and vice principals have a Colleagues tab; no other role does (a teacher has it under School day)', () {
    expect(tabsFor('principal').map((t) => t.id), contains('network'));
    expect(tabsFor('vice_principal').map((t) => t.id), contains('network'));
    for (final role in roleTabs.keys.where((r) => r != 'principal' && r != 'vice_principal')) {
      expect(tabsFor(role).map((t) => t.id), isNot(contains('network')), reason: role);
    }
  });

  for (final role in ['principal', 'vice_principal']) {
    testWidgets('APP-04 $role messages several colleagues at once', (tester) async {
      final fake = FakeServer({
        ...network(),
        'POST /api/network/threads': (_) => {'data': {'id': newGroup}},
        'GET /api/comms/threads/$newGroup': (_) => thread(newGroup, 'Shared planning'),
      }, role: role);
      await launch(tester, fake);
      await openColleagues(tester);
      expect(find.text('Browse shared materials'), findsOneWidget);
      expect(find.text('Open co-written drafts'), findsOneWidget);
      await tapText(tester, 'Message several colleagues');
      await tester.tap(find.widgetWithText(CheckboxListTile, 'Mr. Okafor'));
      await tester.tap(find.widgetWithText(CheckboxListTile, 'Dr. Chen'));
      await tester.pump();
      await tapText(tester, 'Next');
      await tester.enterText(find.widgetWithText(TextField, 'Subject'), 'Shared planning');
      await tester.enterText(find.widgetWithText(TextField, 'Message'), 'Can we meet Friday?');
      await tapText(tester, 'Send');
      final sent = body(fake.sent('POST', '/api/network/threads').single) as Map<String, Object?>;
      expect(sent['subject'], 'Shared planning');
      expect(sent['body'], 'Can we meet Friday?');
      expect((sent['participantIds'] as List).toSet(), {'u-2', 'u-3'});
      expect(find.text('Conversation'), findsOneWidget);
    });
  }

  testWidgets('APP-04 principal starts a group and opens one already joined', (tester) async {
    final fake = FakeServer({
      ...network(groups: [
        {'id': groupId, 'name': 'Grade 4 math', 'description': 'Planning', 'members': 3, 'started_at_school': 'Oak Middle', 'joined': true, 'last_message_at': now},
      ]),
      'POST /api/network/groups': (_) => {'data': {'id': newGroup}},
      'GET /api/comms/threads/$newGroup': (_) => thread(newGroup, 'School leaders'),
      'GET /api/comms/threads/$groupId': (_) => thread(groupId, 'Grade 4 math'),
    }, role: 'principal');
    await launch(tester, fake);
    await openColleagues(tester);
    await tapText(tester, 'Open');
    expect(find.text('Conversation'), findsOneWidget);
    expect(fake.sent('POST', '/api/network/groups/$groupId/join'), isEmpty);
    await tester.pageBack();
    await tester.pumpAndSettle();

    await tapText(tester, 'Start a group');
    await tester.enterText(find.widgetWithText(TextField, 'Group name'), 'School leaders');
    await tapText(tester, 'Start a group');
    expect(body(fake.sent('POST', '/api/network/groups').single), {'name': 'School leaders', 'description': null});
    expect(find.text('Conversation'), findsOneWidget);
    expect(find.text('School leaders'), findsOneWidget);
  });

  testWidgets('APP-04 a group start whose answer never arrives says so and reads the groups again', (tester) async {
    final fake = FakeServer({
      ...network(),
      'POST /api/network/groups': (_) => throw http.ClientException('no network'),
    }, role: 'principal');
    await launch(tester, fake);
    await openColleagues(tester);
    final reads = fake.sent('GET', '/api/network/groups').length;
    await tapText(tester, 'Start a group');
    await tester.enterText(find.widgetWithText(TextField, 'Group name'), 'School leaders');
    await tester.enterText(find.widgetWithText(TextField, 'Description (optional)'), 'For principals');
    await tapText(tester, 'Start a group');
    expect(body(fake.sent('POST', '/api/network/groups').single), {'name': 'School leaders', 'description': 'For principals'});
    expect(find.text('We couldn\'t confirm whether the group was started. Check the groups before trying again.'), findsOneWidget);
    expect(fake.sent('GET', '/api/network/groups').length, reads + 1);
  });

  testWidgets('APP-04 principal co-writes from a shared material', (tester) async {
    final fake = FakeServer({
      ...network(),
      'GET /api/materials': (_) => {'data': [
        {'id': materialId, 'kind': 'lesson', 'title': 'Fraction models', 'subject': 'Math', 'grade_level': '4', 'status': 'shared',
         'version': 1, 'author': 'Mr. Okafor', 'school': 'Oak Middle', 'mine': false, 'copies': 0},
      ]},
      'POST /api/drafts': (_) => {'data': {'id': draftId}},
      'GET /api/drafts/$draftId': (_) => {'data': {
        'id': draftId, 'kind': 'lesson', 'title': 'Fraction models', 'subject': 'Math', 'gradeLevel': '4', 'version': 1, 'updatedBy': 'Ms. Rivera',
        'body': {'title': 'Fraction models', 'objective': 'Compare parts', 'content': 'Draw parts.', 'standards': [], 'sources': []},
        'editors': [{'user_id': 'u-t', 'name': 'Ms. Rivera', 'school': 'Maple Elementary'}], 'revisions': [],
      }},
    }, role: 'principal');
    await launch(tester, fake);
    await openColleagues(tester);
    await tapText(tester, 'Browse shared materials');
    expect(find.text('Copy to my course'), findsOneWidget);
    await tapText(tester, 'Co-write from');
    expect(body(fake.sent('POST', '/api/drafts').single), {'from': 'material', 'sourceId': materialId});
    expect(find.text('Invite colleagues'), findsOneWidget);
  });

  testWidgets('APP-04 a superintendent, who reads the network but does not write in it, gets no materials or drafts entry', (tester) async {
    final fake = FakeServer({}, role: 'superintendent');
    final app = await launch(tester, fake);
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: Column(children: [SharedMaterialsEntry(), CoWrittenDraftsEntry()])))));
    await tester.pumpAndSettle();
    expect(find.text('Browse shared materials'), findsNothing);
    expect(find.text('Open co-written drafts'), findsNothing);
    expect(fake.requests.where((r) => r.url.path.startsWith('/api/materials') || r.url.path.startsWith('/api/drafts')), isEmpty);
  });
}
