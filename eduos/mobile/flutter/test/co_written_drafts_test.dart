// APP-03 / TEACH-03: co-written drafts on the teacher's phone.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/ui/screens/co_written_drafts_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'teacher_screens_test.dart' show FakeServer, Handler, course, launch, now, openTab;

const draftId = 'ffffffff-0000-4000-8000-0000000000d1';
const unitId = 'ffffffff-0000-4000-8000-0000000000d2';
const path = '/api/drafts/$draftId';

Map<String, Object?> lessonBody([String content = 'Start here']) =>
    {'title': 'Fractions together', 'objective': 'Compare parts', 'content': content, 'standards': <Object?>[], 'sources': <Object?>[]};

Map<String, Object?> draft({String kind = 'lesson', int version = 1, Map<String, Object?>? body, String by = 'Ms. Rivera'}) => {
      'id': draftId, 'kind': kind, 'title': 'Fractions together', 'subject': kind == 'lesson' ? 'Math' : 'Soccer', 'gradeLevel': kind == 'lesson' ? '4' : 'JV',
      'body': body ?? lessonBody(), 'version': version, 'updatedBy': by,
      'editors': [{'user_id': 'u-t', 'name': 'Ms. Rivera', 'school': 'Maple Elementary'}],
      'revisions': [{'version': 1, 'edited_by': 'Ms. Rivera', 'edited_at': now, 'merged': false}],
    };

Map<String, Object?> listRow({String kind = 'lesson'}) => {
      'id': draftId, 'kind': kind, 'title': 'Fractions together', 'subject': 'Math', 'grade_level': '4', 'version': 1,
      'updated_at': now, 'updated_by': 'Ms. Rivera', 'with_names': null,
    };

Map<String, Handler> network() => {
      'GET /api/network/colleagues': (_) => {'data': {'colleagues': [
        {'user_id': 'u-t', 'name': 'Ms. Rivera', 'roles': ['teacher'], 'schools': [{'name': 'Maple Elementary'}]},
        {'user_id': 'u-2', 'name': 'Mr. Okafor', 'roles': ['teacher'], 'schools': [{'name': 'Oak Middle'}]},
      ], 'schools': []}},
      'GET /api/network/groups': (_) => {'data': []},
    };

Map<String, Object?> sentBody(http.Request r) => jsonDecode(r.body) as Map<String, Object?>;

Future<void> openList(WidgetTester tester) async {
  await openTab(tester, 'School day');
  await tester.tap(find.text('Colleagues'));
  await tester.pumpAndSettle();
  await tester.ensureVisible(find.text('Open co-written drafts'));
  await tester.tap(find.text('Open co-written drafts'));
  await tester.pumpAndSettle();
}

Future<void> openDraft(WidgetTester tester) async {
  await openList(tester);
  await tester.tap(find.text('Open'));
  await tester.pumpAndSettle();
}

Future<void> tapText(WidgetTester tester, String text) async {
  await tester.ensureVisible(find.text(text).last);
  await tester.tap(find.text(text).last);
  await tester.pumpAndSettle();
}

Finder field(String label) => find.widgetWithText(TextFormField, label);

void main() {
  testWidgets('APP-03 teacher starts a lesson draft, saves with a student-word warning, invites a colleague and views history', (tester) async {
    var current = draft();
    var started = false;
    final fake = FakeServer({
      ...network(),
      'GET /api/drafts': (_) => {'data': started ? [listRow()] : []},
      'POST /api/drafts': (_) {
        started = true;
        return {'data': {'id': draftId, 'version': 1}};
      },
      'GET $path': (_) => {'data': current},
      'PUT $path': (r) {
        final body = sentBody(r)['body'];
        current = {...current, 'version': 2, 'body': body};
        return {'data': {'version': 2, 'merged': false, 'body': body, 'warnings': ['Ada']}};
      },
      'POST $path/editors': (_) => {'data': {'added': 1}},
      'GET $path/revisions/1': (_) => {'data': {'version': 1, 'edited_by': 'Ms. Rivera', 'edited_at': now, 'merged': false, 'body': lessonBody()}},
    });
    await launch(tester, fake);
    await openList(tester);
    expect(find.text('No drafts yet. Start one below.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Title (optional)'), 'Fractions together');
    await tester.enterText(find.widgetWithText(TextField, 'Subject'), 'Math');
    await tester.enterText(find.widgetWithText(TextField, 'Grade'), '4');
    await tapText(tester, 'Start writing');
    expect(sentBody(fake.sent('POST', '/api/drafts').single), {'from': 'blank', 'kind': 'lesson', 'title': 'Fractions together', 'subject': 'Math', 'gradeLevel': '4'});
    expect(find.text('Writing together: Ms. Rivera (Maple Elementary)'), findsOneWidget);

    await tester.enterText(field('Lesson text'), 'Draw equal parts.');
    await tapText(tester, 'Save');
    final put = sentBody(fake.sent('PUT', path).single);
    expect(put.keys.toSet(), {'baseVersion', 'body'}); // nothing else about the teacher or a class goes with a save
    expect(put['baseVersion'], 1);
    expect((put['body'] as Map)['content'], 'Draw equal parts.');
    expect(find.text('Saved. These words match students in the district: Ada. Shared drafts must not name students.'), findsOneWidget);

    await tapText(tester, 'Invite colleagues');
    expect(find.text('Mr. Okafor'), findsOneWidget);
    expect(find.widgetWithText(CheckboxListTile, 'Ms. Rivera'), findsNothing); // already writing
    await tester.tap(find.text('Mr. Okafor'));
    await tester.pumpAndSettle();
    await tapText(tester, 'Invite');
    expect(sentBody(fake.sent('POST', '$path/editors').single), {'userIds': ['u-2']});
    expect(find.text('Invited 1'), findsOneWidget);

    await tapText(tester, 'History (1)');
    await tapText(tester, 'View');
    expect(find.text('Goal: Compare parts'), findsOneWidget);
    expect(find.text('Start here'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('APP-03 an edit conflict puts the colleague\'s text in the editor and keeps the teacher\'s beside it', (tester) async {
    var puts = 0;
    final fake = FakeServer({
      ...network(),
      'GET /api/drafts': (_) => {'data': [listRow()]},
      'GET $path': (_) => {'data': draft()},
      'PUT $path': (r) {
        if (++puts == 1) {
          return http.Response(jsonEncode({'error': 'edit_conflict', 'conflicts': ['content'],
            'current': {'version': 3, 'body': lessonBody('Their text'), 'updatedBy': 'Mr. Okafor'}}), 409);
        }
        return {'data': {'version': 4, 'merged': false, 'body': sentBody(r)['body'], 'warnings': []}};
      },
    });
    await launch(tester, fake);
    await openDraft(tester);
    await tester.enterText(field('Lesson text'), 'My text');
    await tapText(tester, 'Save');
    expect(find.textContaining('Mr. Okafor changed the same part while you were writing.'), findsOneWidget);
    expect(find.widgetWithText(TextFormField, 'Their text'), findsOneWidget);
    expect(find.text('Your text (not saved: copy what you need)'), findsOneWidget);
    expect(find.widgetWithText(SelectableText, 'My text'), findsOneWidget);
    await tapText(tester, 'Save');
    expect(sentBody(fake.sent('PUT', path).last)['baseVersion'], 3);
    expect(find.text('Saved.'), findsOneWidget);
    expect(find.text('Your text (not saved: copy what you need)'), findsNothing);
  });

  testWidgets('APP-03 a lost save answer is checked against the server before saying anything', (tester) async {
    var current = draft();
    var lostAfterSaving = false;
    final fake = FakeServer({
      ...network(),
      'GET /api/drafts': (_) => {'data': [listRow()]},
      'GET $path': (_) => {'data': current},
      'PUT $path': (r) {
        if (lostAfterSaving) current = {...current, 'version': 2, 'body': sentBody(r)['body']};
        return http.Response('{"error":"bad_gateway"}', 503);
      },
    });
    await launch(tester, fake);
    await openDraft(tester);
    await tester.enterText(field('Lesson text'), 'Kept text');
    await tapText(tester, 'Save');
    expect(find.text('We couldn\'t confirm whether your changes were saved. Check the draft before trying again.'), findsOneWidget);
    expect(find.widgetWithText(TextFormField, 'Kept text'), findsOneWidget);

    lostAfterSaving = true;
    await tapText(tester, 'Save');
    expect(find.text('Saved.'), findsOneWidget);
    expect(find.textContaining('version 2'), findsOneWidget);
  });

  testWidgets('APP-03 publishing asks first, then about words that match students; leaving asks first', (tester) async {
    final fake = FakeServer({
      ...network(),
      'GET /api/drafts': (_) => {'data': [listRow()]},
      'GET $path': (_) => {'data': draft()},
      'POST $path/publish': (r) => sentBody(r)['confirmNotStudents'] == true
          ? {'data': {'id': 'm1', 'version': 1}}
          : http.Response(jsonEncode({'error': 'may_mention_students', 'words': ['Lincoln']}), 409),
      'POST $path/leave': (_) => {'data': {'left': true}},
    });
    await launch(tester, fake);
    await openDraft(tester);
    await tapText(tester, 'Put in the library');
    expect(find.text('Put this in the library?'), findsOneWidget);
    await tapText(tester, 'Not yet');
    expect(fake.sent('POST', '$path/publish'), isEmpty);

    await tapText(tester, 'Put in the library');
    await tapText(tester, 'Put in the library');
    expect(find.textContaining('These words match students in the district: Lincoln.'), findsOneWidget);
    await tapText(tester, 'They aren\'t students: publish');
    expect(fake.sent('POST', '$path/publish').map((r) => sentBody(r)['confirmNotStudents']), [false, true]);
    expect(find.text('In the library for every school.'), findsOneWidget);

    await tester.enterText(field('Goal (what learners will be able to do)'), 'Order fractions');
    await tapText(tester, 'Put in the library');
    expect(find.text('Save your changes first. Copying and publishing use the saved draft.'), findsOneWidget);
    expect(fake.sent('POST', '$path/publish'), hasLength(2));

    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('Leave without saving?'), findsOneWidget);
    await tapText(tester, 'Keep writing');
    expect(find.text('Edit the draft'), findsOneWidget);

    await tapText(tester, 'Leave');
    await tapText(tester, 'Stay');
    expect(fake.sent('POST', '$path/leave'), isEmpty);
    await tapText(tester, 'Leave');
    await tapText(tester, 'Leave');
    expect(fake.sent('POST', '$path/leave'), hasLength(1));
    expect(find.text('Start a draft'), findsOneWidget);
  });

  testWidgets('APP-03 a lesson draft is copied into a chosen course and unit', (tester) async {
    final fake = FakeServer({
      ...network(),
      'GET /api/drafts': (_) => {'data': [listRow()]},
      'GET $path': (_) => {'data': draft()},
      'GET /api/learning/courses/$course': (_) => {'data': {'id': course, 'units': [{'id': unitId, 'seq': 1, 'title': 'Fractions'}]}},
      'POST $path/copy': (_) => {'data': {'kind': 'lesson', 'id': 'l1'}},
    });
    await launch(tester, fake);
    await openDraft(tester);
    await tapText(tester, 'Copy to my course');
    expect(find.text('Unit 1: Fractions'), findsOneWidget);
    await tapText(tester, 'Copy');
    expect(sentBody(fake.sent('POST', '$path/copy').single), {'courseId': course, 'unitId': unitId});
    expect(find.text('Copied into your course as a draft.'), findsOneWidget);
  });

  testWidgets('APP-03 a practice-plan draft edits drills, sends minutes as numbers and copies into plans', (tester) async {
    final plan = {'title': 'Passing', 'sport': 'Soccer', 'summary': null,
      'items': [{'kind': 'drill', 'title': 'Rondo', 'minutes': 10, 'description': '', 'equipment': 'Cones'}]};
    final fake = FakeServer({
      ...network(),
      'GET /api/drafts': (_) => {'data': [listRow(kind: 'practice')]},
      'GET $path': (_) => {'data': draft(kind: 'practice', body: plan)},
      'PUT $path': (r) => {'data': {'version': 2, 'merged': false, 'body': sentBody(r)['body'], 'warnings': []}},
      'POST $path/copy': (_) => {'data': {'kind': 'practice', 'id': 'p1'}},
    });
    await launch(tester, fake);
    await openDraft(tester);
    expect(find.text('Copy to my plans'), findsOneWidget);
    await tapText(tester, 'Add an item');
    await tester.enterText(field('Minutes').last, 'ten');
    await tapText(tester, 'Save');
    expect(find.text('Minutes must be a whole number from 0 to 240.'), findsOneWidget);
    expect(fake.sent('PUT', path), isEmpty);
    await tester.enterText(field('Minutes').last, '15');
    await tester.enterText(field('Title').last, 'Scrimmage');
    await tester.tap(find.byTooltip('Move item 2 up'));
    await tester.pumpAndSettle();
    await tapText(tester, 'Save');
    final items = ((sentBody(fake.sent('PUT', path).single)['body'] as Map)['items'] as List).cast<Map>();
    expect(items.map((i) => i['title']), ['Scrimmage', 'Rondo']);
    expect(items.map((i) => i['minutes']), [15, 10]);
    await tapText(tester, 'Copy to my plans');
    expect(sentBody(fake.sent('POST', '$path/copy').single), isEmpty);
    expect(find.text('Copied into your plans.'), findsOneWidget);
  });

  testWidgets('APP-03 a colleague\'s save is picked up while the teacher isn\'t typing', (tester) async {
    var current = draft();
    final fake = FakeServer({
      ...network(),
      'GET /api/drafts': (_) => {'data': [listRow()]},
      'GET $path': (_) => {'data': current},
    });
    await launch(tester, fake);
    await openDraft(tester);
    current = draft(version: 2, body: lessonBody('Okafor\'s text'), by: 'Mr. Okafor');
    await tester.pump(const Duration(seconds: 21));
    await tester.pumpAndSettle();
    expect(find.text('Mr. Okafor saved a newer version.'), findsOneWidget);
    expect(find.widgetWithText(TextFormField, 'Okafor\'s text'), findsOneWidget);
  });

  testWidgets('APP-03 co-written drafts are hidden from a pupil even if mounted', (tester) async {
    final fake = FakeServer({}, role: 'pupil');
    final app = await launch(tester, fake);
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: CoWrittenDraftsEntry()))));
    await tester.pumpAndSettle();
    expect(find.text('Open co-written drafts'), findsNothing);
    expect(fake.requests.where((r) => r.url.path.startsWith('/api/drafts')), isEmpty);
  });
}
