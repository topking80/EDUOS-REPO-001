// ROOM-02 on the phone: a learner joins a remote lesson from Home, and the
// class's teacher sets one up in the lesson planner. The link comes only from
// Join, which checks the learner in; the server decides who may do what.
import 'dart:convert';

import 'package:eduos_mobile_branding/core/format.dart';
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/ui/screens/remote_lessons.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'teacher_screens_test.dart' show FakeServer, Handler, course, launch, openTab;

const lessonId = 'ffffffff-0000-4000-8000-0000000000b1';
const remoteId = 'ffffffff-0000-4000-8000-0000000000b2';
final day = isoDate(DateTime.now());
const joinPath = '/api/remote-lessons/$remoteId/join';
final plan = '/api/courses/$course/remote-lessons/$day';

Map<String, Object?> remote({bool open = true, bool joined = false, String? url}) => {
      'id': remoteId, 'courseId': course, 'course': 'Grade 4 Math', 'date': day, 'starts': '08:00', 'ends': '09:00', 'provider': 'Zoom',
      'lessonId': lessonId, 'lesson': 'Halves', 'note': 'Have your workbook ready', 'today': true, 'open': open, 'joined': joined, 'joinUrl': url,
    };

List<Uri> watchLinks() {
  final opened = <Uri>[];
  final before = RemoteLessonsCard.opener;
  RemoteLessonsCard.opener = (u) async {
    opened.add(u);
    return true;
  };
  addTearDown(() => RemoteLessonsCard.opener = before);
  return opened;
}

Map<String, Handler> planner(List<Object?> Function() saved) => {
      'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 1}},
      'GET /api/class-plans': (_) => {'data': [
            {'course_id': course, 'title': 'Grade 4 Math', 'subject': 'Math', 'grade_level': '4', 'status': null, 'blocks': 0, 'minutes': 0},
          ]},
      'GET /api/class-plans/$course/$day': (_) => {'data': {
            'course': {'id': course, 'title': 'Grade 4 Math'}, 'date': day, 'plan': null,
            'choices': {'lessons': [{'id': lessonId, 'title': 'Halves'}], 'assignments': []},
          }},
      'GET /api/courses/$course/remote-lessons': (_) => {'data': saved()},
    };

Future<void> openPlanner(WidgetTester tester) async {
  await openTab(tester, 'Classes');
  await tester.tap(find.text('Plan lessons'));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Open plan'));
  await tester.pumpAndSettle();
}

Future<void> tapOn(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('a learner joins from Home: checked in first, then the call opens', (tester) async {
    final opened = watchLinks();
    var joined = false;
    final fake = FakeServer({
      'GET /api/my/remote-lessons': (_) => {'data': [remote(joined: joined)]},
      'POST $joinPath': (_) {
        joined = true;
        return {'data': {'joinUrl': 'https://us02web.zoom.us/j/123', 'already': false}};
      },
    }, role: 'pupil');
    await launch(tester, fake);
    expect(find.text('Remote lessons'), findsOneWidget);
    expect(find.text('Today 08:00–09:00'), findsOneWidget);
    expect(opened, isEmpty);
    await tapOn(tester, find.text('Join'));
    expect(fake.sent('POST', joinPath), hasLength(1));
    expect(opened, [Uri.parse('https://us02web.zoom.us/j/123')]);
    expect(find.text('Join again'), findsOneWidget);
    expect(find.text('Open plan'), findsNothing);
  });

  testWidgets('a learner Home: after the 500 error card, tapping Retry when the server now returns a lesson shows the lesson (and the error goes away)', (tester) async {
    var fail = true;
    final fake = FakeServer({
      'GET /api/my/remote-lessons': (_) => fail 
        ? http.Response('{"error":"internal_error"}', 500) 
        : {'data': [remote()]},
    }, role: 'pupil');
    await launch(tester, fake);
    expect(find.text('Couldn\'t load remote lessons.'), findsOneWidget);
    expect(find.text('Retry'), findsOneWidget);
    fail = false;
    await tapOn(tester, find.text('Retry'));
    expect(find.text('Couldn\'t load remote lessons.'), findsNothing);
    expect(find.text('Remote lessons'), findsOneWidget);
    expect(find.text('Join'), findsOneWidget);
  });

  testWidgets('a learner: empty list keeps the card hidden', (tester) async {
    await launch(tester, FakeServer({'GET /api/my/remote-lessons': (_) => {'data': []}}, role: 'pupil'));
    expect(find.text('Remote lessons'), findsNothing);
  });

  testWidgets('a learner: 403 keeps the card hidden', (tester) async {
    await launch(tester, FakeServer({'GET /api/my/remote-lessons': (_) => http.Response('{"error":"forbidden"}', 403)}, role: 'pupil'));
    expect(find.text('Remote lessons'), findsNothing);
    expect(find.text("Couldn't load remote lessons."), findsNothing);
    expect(find.text('Retry'), findsNothing);
  });

  testWidgets('a learner: 404 keeps the card hidden', (tester) async {
    await launch(tester, FakeServer({'GET /api/my/remote-lessons': (_) => http.Response('{"error":"not_found"}', 404)}, role: 'pupil'));
    expect(find.text('Remote lessons'), findsNothing);
    expect(find.text("Couldn't load remote lessons."), findsNothing);
    expect(find.text('Retry'), findsNothing);
  });

  testWidgets('teacher Dashboard: a 500 on GET /api/my/remote-lessons shows "Couldn\'t load remote lessons." and Retry', (tester) async {
    final fake = FakeServer({
      'GET /api/teacher/dashboard': (_) => {'data': {'school': {'name': 'Maple Elementary'}, 'overview': {}, 'classroom': {}, 'transportation': {}, 'workQueue': {}, 'connections': {}, 'alerts': {}}},
      'GET /api/my/remote-lessons': (_) => http.Response('{"error":"internal_error"}', 500),
    });
    await launch(tester, fake);
    expect(find.text('Couldn\'t load remote lessons.'), findsOneWidget);
    expect(find.text('Retry'), findsOneWidget);
  });

  testWidgets('the opener throws after a successful Join: the learner sees "You\'re checked in, but the call didn\'t open. Try again."', (tester) async {
    final before = RemoteLessonsCard.opener;
    RemoteLessonsCard.opener = (u) async { throw Exception('fail'); };
    addTearDown(() => RemoteLessonsCard.opener = before);
    final fake = FakeServer({
      'GET /api/my/remote-lessons': (_) => {'data': [remote()]},
      'POST $joinPath': (_) => {'data': {'joinUrl': 'https://us02web.zoom.us/j/123', 'already': false}},
    }, role: 'pupil');
    await launch(tester, fake);
    await tapOn(tester, find.text('Join'));
    expect(find.text('You\'re checked in, but the call didn\'t open. Try again.'), findsOneWidget);
  });

  testWidgets('the planner\'s "Open <provider>" button when the opener throws shows "Couldn\'t open the call. Check the link."', (tester) async {
    final before = RemoteLessonsCard.opener;
    RemoteLessonsCard.opener = (u) async { throw Exception('fail'); };
    addTearDown(() => RemoteLessonsCard.opener = before);
    final fake = FakeServer({
      ...planner(() => [{...remote(url: 'https://us02web.zoom.us/j/123')}]),
      'GET /api/my/remote-lessons': (_) => {'data': [remote(url: 'https://us02web.zoom.us/j/123')]},
    });
    await launch(tester, fake);
    await openPlanner(tester);
    await tapOn(tester, find.text('Open Zoom'));
    await tester.pump();
    expect(find.text('Couldn\'t open the call. Check the link.'), findsOneWidget);
  });

  testWidgets('the planner shows the school-local localAt when present', (tester) async {
    final fake = FakeServer({
      ...planner(() => [{...remote(), 'joined': [{'name': 'Ada Lovelace', 'at': '${day}T08:01:00', 'localAt': '11:01 AM'}]}]),
      'GET /api/my/remote-lessons': (_) => {'data': [remote()]},
    });
    await launch(tester, fake);
    await openPlanner(tester);
    expect(find.text('Joined: Ada Lovelace (11:01 AM)'), findsOneWidget);
  });

  testWidgets('a learner has no Join button outside the lesson\'s time', (tester) async {
    await launch(tester, FakeServer({'GET /api/my/remote-lessons': (_) => {'data': [remote(open: false)]}}, role: 'pupil'));
    expect(find.text('Join'), findsNothing);
    expect(find.text('You can join from ten minutes before the start until the end.'), findsOneWidget);
  });

  testWidgets('a refused join says why and opens nothing', (tester) async {
    final opened = watchLinks();
    final fake = FakeServer({
      'GET /api/my/remote-lessons': (_) => {'data': [remote()]},
      'POST $joinPath': (_) => http.Response('{"error":"not_found"}', 404),
    }, role: 'pupil');
    await launch(tester, fake);
    await tapOn(tester, find.text('Join'));
    expect(find.text('This remote lesson isn\'t on any more.'), findsOneWidget);
    expect(opened, isEmpty);
  });

  testWidgets('a link that isn\'t https is never opened', (tester) async {
    final opened = watchLinks();
    final fake = FakeServer({
      'GET /api/my/remote-lessons': (_) => {'data': [remote()]},
      'POST $joinPath': (_) => {'data': {'joinUrl': 'tel:911', 'already': false}},
    }, role: 'pupil');
    await launch(tester, fake);
    await tapOn(tester, find.text('Join'));
    expect(opened, isEmpty);
    expect(find.text('You\'re checked in, but the call didn\'t open. Try again.'), findsOneWidget);
  });

  test('joining is never kept to send later', () => expect(OfflineQueue.isQueueable('POST', joinPath), isFalse));

  testWidgets('Home opens with the card when remote lessons can\'t be read, and shows Retry', (tester) async {
    await launch(tester, FakeServer({'GET /api/my/remote-lessons': (_) => http.Response('{"error":"internal_error"}', 500)}, role: 'pupil'));
    expect(find.text('School news'), findsOneWidget);
    expect(find.text('Remote lessons'), findsOneWidget);
    expect(find.text('Couldn\'t load remote lessons.'), findsOneWidget);
    expect(find.text('Retry'), findsOneWidget);
  });

  testWidgets('the teacher\'s Dashboard opens the plan for that class', (tester) async {
    final fake = FakeServer({
      ...planner(() => [{...remote(url: 'https://us02web.zoom.us/j/123'), 'joined': [{'name': 'Ada Lovelace', 'at': '${day}T08:01:00'}]}]),
      'GET /api/my/remote-lessons': (_) => {'data': [remote(url: 'https://us02web.zoom.us/j/123')]},
    });
    await launch(tester, fake);
    expect(find.text('Join'), findsNothing);
    await tapOn(tester, find.text('Open plan'));
    expect(find.text('Joined: Ada Lovelace (8:01 AM)'), findsOneWidget);
    expect(find.text('Change remote lesson'), findsOneWidget);
  });

  testWidgets('the teacher adds a remote lesson: a refused link stays in the form, and the corrected one saves', (tester) async {
    var saved = <Object?>[];
    final fake = FakeServer({
      ...planner(() => saved),
      'PUT $plan': (r) {
        final body = jsonDecode(r.body) as Map<String, dynamic>;
        if (!'${body['joinUrl']}'.contains('zoom.us')) return http.Response('{"error":"meeting_link_not_allowed"}', 400);
        final s = {...remote(url: '${body['joinUrl']}'), 'joined': <Object?>[]};
        saved = [s];
        return {'data': s};
      },
    });
    await launch(tester, fake);
    await openPlanner(tester);
    await tapOn(tester, find.text('Add remote lesson'));
    await tester.enterText(find.widgetWithText(TextField, 'Video call link'), 'https://example.org/meet');
    await tester.enterText(find.widgetWithText(TextField, 'Note for learners (optional)'), 'Have your workbook ready');
    await tapOn(tester, find.widgetWithText(DropdownButtonFormField<String>, 'Lesson for learners at home'));
    await tester.tap(find.text('Halves').last);
    await tester.pumpAndSettle();
    await tapOn(tester, find.text('Save remote lesson'));
    expect(find.text('Use a Google Meet, Zoom, Microsoft Teams or Webex link.'), findsOneWidget);
    expect(find.text('https://example.org/meet'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Video call link'), 'https://us02web.zoom.us/j/123');
    await tapOn(tester, find.text('Save remote lesson'));
    expect(jsonDecode(fake.sent('PUT', plan).last.body), {
      'starts': '08:00', 'ends': '09:00', 'joinUrl': 'https://us02web.zoom.us/j/123', 'lessonId': lessonId, 'note': 'Have your workbook ready',
    });
    expect(find.text('Change remote lesson'), findsOneWidget);
  });

  testWidgets('the teacher cancels only after confirming; a lesson missing from the list still opens the form', (tester) async {
    var saved = <Object?>[{...remote(url: 'https://us02web.zoom.us/j/123'), 'lessonId': 'gone', 'lesson': 'Old lesson', 'joined': <Object?>[]}];
    final fake = FakeServer({
      ...planner(() => saved),
      'POST /api/remote-lessons/$remoteId/cancel': (_) {
        saved = [];
        return {'data': {'cancelled': true}};
      },
    });
    await launch(tester, fake);
    await openPlanner(tester);
    await tapOn(tester, find.text('Change remote lesson'));
    expect(find.text('Old lesson'), findsOneWidget);
    await tester.tapAt(const Offset(10, 10));
    await tester.pumpAndSettle();
    await tapOn(tester, find.text('Cancel remote lesson'));
    await tester.tap(find.text('Keep it'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/remote-lessons/$remoteId/cancel'), isEmpty);
    await tapOn(tester, find.text('Cancel remote lesson'));
    await tester.tap(find.text('Cancel it'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/remote-lessons/$remoteId/cancel'), hasLength(1));
    expect(find.text('Add remote lesson'), findsOneWidget);
  });

  testWidgets('when the day\'s remote lesson can\'t be read, the planner says so and offers no form', (tester) async {
    final fake = FakeServer({...planner(() => []), 'GET /api/courses/$course/remote-lessons': (_) => http.Response('{"error":"internal_error"}', 500)});
    await launch(tester, fake);
    await openPlanner(tester);
    expect(find.text('Couldn\'t load this.'), findsOneWidget);
    expect(find.text('Add remote lesson'), findsNothing);
  });
}
