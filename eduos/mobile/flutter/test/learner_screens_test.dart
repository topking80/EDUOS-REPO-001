import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:crypto/crypto.dart';
import 'package:eduos_mobile_branding/main.dart';
import 'package:eduos_mobile_branding/ui/screens/class_share_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/courses_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/student_help_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

final server = Uri.parse('https://eduos.example.test');
const skill = 'eeeeeeee-0000-4000-8000-000000000001';
const session = 'eeeeeeee-0000-4000-8000-000000000002';
const course = 'eeeeeeee-0000-4000-8000-000000000003';
const quiz = 'eeeeeeee-0000-4000-8000-000000000004';
const attempt = 'eeeeeeee-0000-4000-8000-000000000005';
const q1 = 'eeeeeeee-0000-4000-8000-0000000000a1';
const q2 = 'eeeeeeee-0000-4000-8000-0000000000a2';

typedef Handler = Object? Function(http.Request r);

Map<String, Object?> pathJson({String? active}) => {
      'data': {
        'learner': {'name': 'Ada', 'grade': '4'},
        'skills': [
          {'id': skill, 'title': 'Adding fractions', 'subject': 'Math', 'state': 'current', 'mastery': '42.5', 'standard_code': '4.NF.3', 'mastery_basis': 'standard'},
          {'id': 'x2', 'title': 'Place value', 'subject': 'Math', 'state': 'mastered', 'mastery': 91, 'mastery_basis': 'practice_estimate'},
        ],
        'activeSessionId': active,
      },
    };

class FakeServer {
  FakeServer(this.routes);
  final Map<String, Handler> routes;
  final List<http.Request> requests = [];

  List<http.Request> sent(String method, String path) => requests.where((r) => r.method == method && r.url.path == path).toList();

  http.Client client() => MockClient((r) async {
        requests.add(r);
        final key = '${r.method} ${r.url.path}';
        final common = <String, Handler>{
          'GET /api/me': (_) => {'userId': 'u-a', 'displayName': 'Ada Lovelace', 'role': 'pupil', 'districtId': 'd1', 'schoolId': 's1'},
          'GET /api/branding/current': (_) => {'data': {'school': {'name': 'Maple Elementary'}, 'branding': {}}},
          'GET /api/safety/status': (_) => {'data': {'incidents': [], 'canInitiate': false, 'canLead': false}},
          'GET /api/notifications': (_) => {'data': {'unread': 0, 'items': []}},
          'GET /api/christie/path': (_) => pathJson(),
          'GET /api/learning/courses': (_) => {'data': {'courses': [
            {'id': course, 'title': 'Grade 4 Math', 'teacher_name': 'Ms. Rivera', 'term': 'Fall', 'grade': {'letter': 'B', 'percent': '86.5'},
             'mastery': {'mastered': 2, 'total': 5, 'average': 61}, 'next': {'id': quiz, 'title': 'Fractions quiz', 'due_at': null}},
          ]}},
          'GET /api/transport/today': (_) => {'data': {'riders': [
            {'id': 's-ada', 'display_name': 'Ada Lovelace', 'direction': 'am', 'status': 'boarded', 'route_name': 'Route 7', 'bus_label': '12', 'stop_name': 'Oak & 3rd', 'stop_time': '07:42'},
          ]}},
          'GET /api/comms/announcements': (_) => {'data': [
            {'id': 'n1', 'title': 'Picture day', 'body': 'Friday, wear a smile.', 'scope': 'school', 'author_name': 'Pat Principal', 'created_at': DateTime.now().toIso8601String()},
          ]},
          'GET /api/home': (_) => {'data': {'youngLearner': false}},
        };
        final handler = routes[key] ?? common[key];
        final body = handler?.call(r);
        if (body == null) return http.Response('{"error":"not_found"}', 404);
        if (body is http.Response) return body;
        return http.Response(jsonEncode(body), r.method == 'POST' ? 201 : 200);
      });
}

Future<AppController> launch(WidgetTester tester, FakeServer fake) async {
  tester.view.physicalSize = const Size(800, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(EduOsApp(controller: app));
  await tester.pumpAndSettle();
  return app;
}

Map<String, Object?> attemptJson({required String status, String r1 = '', String r2 = ''}) => {
      'data': {
        'id': attempt, 'title': 'Fractions quiz', 'attemptNo': 1, 'maxAttempts': 2, 'attemptsUsed': 1, 'status': status,
        'deadlineAt': null, 'secondsLeft': status == 'in_progress' ? 600 : null, 'extraTimePct': 25, 'late': false,
        'totalPoints': status == 'in_progress' ? null : '2', 'possiblePoints': '2', 'autoPoints': '2', 'canRetake': status != 'in_progress', 'answersShown': false,
        'items': [
          {'id': q1, 'seq': 1, 'kind': 'mc', 'prompt': '1/4 + 2/4 = ?', 'choices': ['3/8', '3/4', '1/2'], 'points': 1, 'response': r1,
           if (status != 'in_progress') 'earned': 1},
          {'id': q2, 'seq': 2, 'kind': 'numeric', 'prompt': 'What is 1/2 of 10?', 'choices': null, 'points': 1, 'response': r2,
           if (status != 'in_progress') 'earned': 1},
        ],
      },
    };

void main() {
  testWidgets('learner home shows what to practise, courses, the bus and school news', (tester) async {
    await launch(tester, FakeServer({}));
    expect(find.text('Adding fractions'), findsOneWidget);
    expect(find.text('1 of 2 skills mastered'), findsOneWidget);
    expect(find.byWidgetPredicate((w) => w is Semantics && w.properties.label == 'Adding fractions: 43% mastery'), findsOneWidget);
    expect(find.text('Next: Fractions quiz'), findsOneWidget);
    expect(find.text('Route 7 · Bus 12'), findsOneWidget);
    expect(find.text('Picture day'), findsOneWidget);
    expect(find.byType(NavigationBar), findsOneWidget);
    for (final t in ['Home', 'My work', 'Schedule', 'Courses', 'More']) {
      expect(find.descendant(of: find.byType(NavigationBar), matching: find.text(t)), findsOneWidget, reason: t);
    }
  });

  testWidgets('APP-01 practice that fails to load is not shown as none assigned, and Retry loads it', (tester) async {
    var failing = true;
    await launch(tester, FakeServer({'GET /api/christie/path': (_) => failing ? http.Response('{"error":"internal_error"}', 500) : pathJson()}));
    expect(find.text('Practice didn’t load'), findsOneWidget);
    expect(find.text('No practice assigned yet'), findsNothing);
    failing = false;
    await tester.tap(find.text('Retry practice'));
    await tester.pumpAndSettle();
    expect(find.text('Adding fractions'), findsOneWidget);
    expect(find.text('Retry practice'), findsNothing);
  });

  testWidgets('APP-01 a sign-in with no student record is told who can fix it, with no Retry', (tester) async {
    await launch(tester, FakeServer({'GET /api/christie/path': (_) => http.Response('{"error":"no_linked_learner"}', 403)}));
    expect(find.text('Practice isn’t set up yet'), findsOneWidget);
    expect(find.textContaining('school office'), findsOneWidget);
    expect(find.text('Retry practice'), findsNothing);
  });

  testWidgets('APP-01 another feed saying unlinked does not hide failed practice or its Retry', (tester) async {
    var failing = true;
    await launch(tester, FakeServer({
      'GET /api/christie/path': (_) => failing ? http.Response('{"error":"internal_error"}', 500) : pathJson(),
      'GET /api/learning/courses': (_) => http.Response('{"error":"no_linked_learner"}', 403),
    }));
    expect(find.text('Practice didn’t load'), findsOneWidget);
    expect(find.text('Practice isn’t set up yet'), findsNothing);
    failing = false;
    await tester.tap(find.text('Retry practice'));
    await tester.pumpAndSettle();
    expect(find.text('Retry practice'), findsNothing);
  });

  testWidgets('APP-01 a path with no skills still says none is assigned', (tester) async {
    await launch(tester, FakeServer({'GET /api/christie/path': (_) => {'data': {'learner': {'grade': '4'}, 'skills': [], 'activeSessionId': null}}}));
    expect(find.text('No practice assigned yet'), findsOneWidget);
    expect(find.text('Retry practice'), findsNothing);
  });

  testWidgets('Home leads with Today at school: classes, club events, books due and my clubs', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/schedule': (_) => {'data': {'timezone': 'America/New_York', 'today': '2027-03-08', 'from': '2027-03-08', 'days': [
        {'date': '2027-03-08', 'calendar': {'kind': 'early_release', 'label': 'Early release'},
         'classes': [{'title': 'Grade 4 Math', 'starts': '08:30', 'ends': '09:00', 'room': 'Room 202', 'status': 'adjusted', 'note': null}],
         'events': [{'title': 'Robotics build night', 'activity': 'Robotics', 'starts': '18:00', 'status': 'published'}]}]}},
      'GET /api/library/my-loans': (_) => {'data': [
        {'title': 'Charlotte\'s Web', 'due_at': DateTime.now().subtract(const Duration(days: 1)).toIso8601String(), 'returned_at': null, 'overdue': true},
        {'title': 'Far future book', 'due_at': DateTime.now().add(const Duration(days: 30)).toIso8601String(), 'returned_at': null, 'overdue': false},
      ]},
      'GET /api/activities': (_) => {'data': [{'id': 'a1', 'title': 'Robotics', 'myStatus': 'active'}, {'id': 'a2', 'title': 'Chess', 'myStatus': null}]},
    });
    await launch(tester, fake);
    expect(find.text('Today at school'), findsOneWidget);
    expect(find.text('Early release: Early release'), findsOneWidget);
    expect(find.text('08:30 Grade 4 Math'), findsOneWidget);
    expect(find.text('New time today'), findsOneWidget);
    expect(find.text('18:00 Robotics build night · Robotics'), findsOneWidget);
    expect(find.text('Charlotte\'s Web'), findsOneWidget);
    expect(find.text('Overdue'), findsOneWidget);
    expect(find.text('Far future book'), findsNothing, reason: 'only books due soon');
    expect(find.text('Robotics'), findsOneWidget, reason: 'my clubs, not every club');
    expect(find.text('Chess'), findsNothing);
  });

  testWidgets('My Work combines due work, submissions and graded results across courses', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/courses/$course': (_) => {'data': {
        'id': course, 'title': 'Grade 4 Math',
        'assignments': [
          {'id': 'w1', 'title': 'Fractions practice', 'kind': 'work', 'points': 10, 'due_at': '2099-05-01T15:00:00.000Z',
            'mine': {'status': 'not_started', 'missing': false}},
          {'id': 'w2', 'title': 'Vocabulary review', 'kind': 'work', 'points': 5, 'due_at': '2099-05-02T15:00:00.000Z',
            'mine': {'status': 'submitted', 'missing': false}},
          {'id': 'w3', 'title': 'Unit check', 'kind': 'quiz', 'points': 20, 'due_at': '2099-04-30T15:00:00.000Z',
            'mine': {'status': 'graded', 'earned': 18, 'missing': false}},
        ],
      }},
    });
    await launch(tester, fake);
    await tester.tap(find.text('My work').first);
    await tester.pumpAndSettle();

    expect(find.text('Fractions practice'), findsOneWidget);
    expect(find.text('Vocabulary review'), findsOneWidget);
    expect(find.text('Unit check'), findsOneWidget);
    expect(find.textContaining('18 / 20 points'), findsOneWidget);
    expect(find.text('To do'), findsOneWidget);
    expect(find.text('Turned in'), findsOneWidget);
    expect(find.text('Graded'), findsNWidgets(2));

    await tester.tap(find.text('Fractions practice'));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/learning/courses/$course').length, greaterThanOrEqualTo(2));
  });

  testWidgets('Schedule shows the week in school time: changes, no-school days and club events', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/schedule': (r) => {'data': {
        'timezone': 'America/New_York', 'today': '2027-03-08', 'from': r.url.queryParameters['from'] ?? '2027-03-08', 'to': '2027-03-14',
        'updatedAt': '2027-03-07T15:00:00Z', 'generatedAt': '2027-03-08T12:00:00Z',
        'days': [
          {'date': '2027-03-08', 'weekday': 1, 'calendar': null,
           'classes': [{'courseId': course, 'title': 'Grade 4 Math', 'teacher': 'Ms. Rivera', 'period': 'Period 1', 'starts': '09:00', 'ends': '09:50', 'room': 'Room 202', 'status': 'changed', 'note': 'Library visit'}],
           'events': [{'id': 'e1', 'title': 'Robotics build night', 'activity': 'Robotics', 'kind': 'club', 'venue': 'Room 101', 'starts': '18:00', 'ends': '20:00', 'status': 'published'}]},
          {'date': '2027-03-10', 'weekday': 3, 'calendar': {'kind': 'no_school', 'label': 'Teacher workday'}, 'classes': [], 'events': []},
        ],
      }},
    });
    await launch(tester, fake);
    await tester.tap(find.text('Schedule').first);
    await tester.pumpAndSettle();
    expect(find.text('Today · Mon, Mar 8'), findsOneWidget);
    expect(find.text('09:00–09:50 Grade 4 Math'), findsOneWidget);
    expect(find.text('Period 1 · Room 202 · Ms. Rivera'), findsOneWidget);
    expect(find.text('Library visit'), findsOneWidget);
    expect(find.text('Changed'), findsOneWidget);
    expect(find.text('18:00–20:00 Robotics build night'), findsOneWidget);
    expect(find.text('No school: Teacher workday'), findsOneWidget);
    expect(find.text('No school today.'), findsOneWidget);
    expect(find.textContaining('America/New_York'), findsOneWidget);
    await tester.tap(find.text('Next week'));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/learning/schedule').last.url.queryParameters['from'], '2027-03-15');
  });

  testWidgets('Schedule offline says so and shows nothing saved', (tester) async {
    final fake = FakeServer({'GET /api/learning/schedule': (_) => throw http.ClientException('network down')});
    await launch(tester, fake);
    await tester.tap(find.text('Schedule').first);
    await tester.pumpAndSettle();
    expect(find.text('Something went wrong'), findsOneWidget);
    expect(find.textContaining('Grade 4 Math'), findsNothing);
  });

  testWidgets('My attendance: today and the totals on Home; each day and longer ranges on its own screen', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/attendance': (r) => {'data': {
        'studentId': 'c1', 'today': '2027-03-08', 'days': int.parse(r.url.queryParameters['days'] ?? '30'), 'todayStatus': 'tardy',
        'counts': {'present': 15, 'tardy': 1, 'absent': 2, 'excused': 0, 'other': 0, 'marked': 18},
        'marks': [{'date': '2027-03-08', 'status': 'tardy'}, {'date': '2027-03-05', 'status': 'absent'}, {'date': '2027-03-04', 'status': 'present'}],
      }},
    });
    await launch(tester, fake);
    expect(find.text('My attendance'), findsOneWidget);
    expect(find.text('Today: Late'), findsOneWidget);
    expect(find.text('Last 30 days: 15 present · 1 late · 2 absent · 0 excused'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('See my attendance'), 200);
    await tester.tap(find.text('See my attendance'));
    await tester.pumpAndSettle();
    expect(find.text('Fri, Mar 5'), findsOneWidget);
    expect(find.text('Absent'), findsOneWidget);
    expect(find.textContaining('Only school staff can change attendance'), findsOneWidget);
    await tester.tap(find.text('90 days'));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/learning/attendance').last.url.queryParameters['days'], '90');
    expect(find.text('Last 90 days'), findsOneWidget);
  });

  testWidgets('Grades says what each number is; missing and ungraded work is listed but not counted', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/progress': (_) => {'data': {
        'learner': {'id': 'c1', 'name': 'Ada', 'grade': '4'},
        'courses': [{'id': course, 'title': 'Grade 4 Math', 'teacher': 'Ms. Rivera', 'term': 'Fall',
          'grade': {'percent': 88, 'letter': 'B'}, 'mastery': {'mastered': 2, 'total': 5},
          'counts': {'graded': 1, 'waiting': 1, 'inProgress': 0, 'missing': 1, 'notStarted': 0},
          'work': [
            {'id': 'w1', 'title': 'Poster', 'kind': 'work', 'category': 'Classwork', 'points': 4, 'status': 'graded', 'earned': 4, 'feedback': 'Lovely poster.', 'missing': false, 'counted': true},
            {'id': 'w2', 'title': 'Reading log', 'kind': 'work', 'category': 'Classwork', 'points': 10, 'status': 'not_started', 'earned': null, 'feedback': null, 'missing': true, 'counted': false},
            {'id': quiz, 'title': 'Fractions quiz', 'kind': 'quiz', 'points': 5, 'status': 'needs_review', 'missing': false, 'counted': false, 'attempts': 1, 'maxAttempts': 2, 'retakePolicy': 'highest', 'canRetake': true},
          ]}],
        'finalGrades': [{'id': 'f2', 'course': 'Math 3', 'term': 'Spring', 'course_status': 'archived', 'percent': 88, 'letter': 'B', 'posted_at': '2026-06-01T12:00:00Z',
          'reason': 'Late work policy applied.', 'supersedes': 'f1', 'replaced_letter': 'A', 'replaced_percent': 92}],
        'credentials': [], 'practice': [{'skillId': 'sk1', 'title': 'Skip counting', 'subject': 'Math', 'estimate': 62, 'attempts': 4}],
      }},
    });
    await launch(tester, fake);
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Grades'));
    await tester.pumpAndSettle();
    expect(find.text('Current grade: B · 88%'), findsOneWidget);
    expect(find.textContaining('1 missing'), findsOneWidget);
    expect(find.text('Missing · not counted yet'), findsOneWidget);
    expect(find.text('Teacher: Lovely poster.'), findsOneWidget);
    expect(find.text('4 / 4 points'), findsOneWidget);
    expect(find.text('Quiz · attempt 1 of 2 · your best attempt counts'), findsOneWidget);
    expect(find.text('Corrected from A (92%): Late work policy applied.'), findsOneWidget);
    expect(find.textContaining('past course'), findsOneWidget);
    expect(find.text('about 62%'), findsOneWidget);
  });

  testWidgets('Help: who to ask, 988, and display settings saved with the account and applied', (tester) async {
    Map<String, Object?>? saved;
    final fake = FakeServer({
      'GET /api/resources': (_) => {'data': [{'id': 'r1', 'title': 'Fractions picture book', 'source': {'name': 'Open Library', 'url': 'https://example.org/f'},
        'futureField': 'Unknown metadata'},
        {'title': 'Archive images', 'source': {'name': 'School', 'url': 'https://example.org/images'},
          'provenance': {'source': 'National Archives', 'use': 'redistributable', 'checked': '2026-12-23',
            'rights': 'Credit <em>Archives</em>', 'rightsUrl': 'https://example.org/rights'}},
        {'title': 'Transcript', 'source': {'name': 'Archives', 'url': 'http://example.org'},
          'provenance': {'source': 'National Archives', 'use': 'link_only', 'checked': '2026-12-23',
            'rights': 'none on the page', 'rightsUrl': 'http://example.org/unsafe'}}]},
      'PUT /api/me/preferences': (r) { saved = jsonDecode(r.body) as Map<String, Object?>; return http.Response(jsonEncode({'data': saved}), 200); },
    });
    await launch(tester, fake);
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Help'));
    await tester.pumpAndSettle();
    expect(find.text('If you need help right now'), findsOneWidget);
    expect(find.textContaining('call or text 988'), findsOneWidget);
    expect(find.text('Ms. Rivera · Grade 4 Math'), findsOneWidget);
    expect(find.text('Fractions picture book'), findsOneWidget);
    expect(find.text('Open Library'), findsOneWidget);
    expect(find.textContaining('Unknown metadata'), findsNothing);
    final original = StudentHelpScreen.opener;
    addTearDown(() => StudentHelpScreen.opener = original);
    final opened = <Uri>[];
    StudentHelpScreen.opener = (u) async => opened.add(u);
    await tester.scrollUntilVisible(find.text('Rights page'), 100);
    expect(find.textContaining('National Archives · Checked 2026-12-23 · Redistributable\nCredit <em>Archives</em>'), findsOneWidget);
    expect(find.textContaining('agent source check, not a district approval'), findsNWidgets(2));
    expect(find.textContaining('Link only\nnone on the page'), findsOneWidget);
    expect(tester.widget<ListTile>(find.widgetWithText(ListTile, 'Transcript')).onTap, isNull);
    await tester.tap(find.text('Rights page'));
    expect(opened, [Uri.parse('https://example.org/rights')]);
    expect(find.textContaining('no student-to-student messaging'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Save settings'), 200);
    await tester.tap(find.text('Larger'));
    await tester.tap(find.text('High contrast'));
    await tester.tap(find.text('Reduce motion'));
    await tester.scrollUntilVisible(find.text('More space between lines and letters'), 100);
    await tester.tap(find.text('More space between lines and letters'));
    await tester.pump();
    await tester.scrollUntilVisible(find.text('Save settings'), 100);
    await tester.tap(find.text('Save settings'));
    await tester.pumpAndSettle();
    expect(saved, {'textSize': 'larger', 'theme': 'high_contrast', 'reduceMotion': true, 'readingSpacing': true, 'readAloud': false},
        reason: 'read aloud is a web setting the mobile app keeps as it is');
    final mq = MediaQuery.of(tester.element(find.text('Save settings')));
    expect(mq.highContrast, isTrue);
    expect(mq.disableAnimations, isTrue);
    expect(mq.textScaler.scale(10), closeTo(13, 0.01));
    final body = Theme.of(tester.element(find.text('Save settings'))).textTheme.bodyMedium!;
    expect(body.height, 1.5);
    expect(body.letterSpacing, closeTo((body.fontSize ?? 14) * 0.12, 0.001), reason: 'WCAG 1.4.12 text spacing');
    tester.view.physicalSize = const Size(390, 844);
    await tester.pumpAndSettle();
    tester.state<ScrollableState>(find.byType(Scrollable)).position.jumpTo(0);
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Rights page'), 200);
    await tester.pumpAndSettle();
    expect(find.textContaining('Credit <em>Archives</em>'), findsOneWidget);
  });

  testWidgets('Help: schedule reminders appear once the district offers them, and the choice is saved', (tester) async {
    Map<String, Object?>? saved;
    final fake = FakeServer({
      'GET /api/schedule-reminders/me': (_) => {'data': {'offered': true, 'on': false, 'quietStart': '20:00', 'quietEnd': '07:00'}},
      'PUT /api/schedule-reminders/me': (r) { saved = jsonDecode(r.body) as Map<String, Object?>; return {'data': {'offered': true, 'on': true, 'quietStart': '20:00', 'quietEnd': '07:00'}}; },
    });
    await launch(tester, fake);
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Help'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Tell me when my classes change'), 200);
    expect(find.textContaining('between 20:00 and 07:00'), findsOneWidget);
    await tester.tap(find.text('Tell me when my classes change'));
    await tester.pumpAndSettle();
    expect(saved, {'on': true});
    expect(tester.widget<SwitchListTile>(find.widgetWithText(SwitchListTile, 'Tell me when my classes change')).value, isTrue);
  });

  testWidgets('Help: no reminders switch while the district hasn\'t offered them', (tester) async {
    await launch(tester, FakeServer({'GET /api/schedule-reminders/me': (_) => {'data': {'offered': false, 'on': false, 'quietStart': '20:00', 'quietEnd': '07:00'}}}));
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Help'));
    await tester.pumpAndSettle();
    expect(find.text('Tell me when my classes change'), findsNothing);
  });

  testWidgets('practising with Christie: start, answer, ask, and finish', (tester) async {
    final fake = FakeServer({
      'POST /api/christie/sessions': (_) => {'data': {'session': {'id': session}, 'resumed': false}},
      'GET /api/christie/sessions/$session': (_) => {'data': {'id': session, 'skill': {'title': 'Adding fractions'}, 'mastery': 42,
        'turns': [{'speaker': 'christie', 'kind': 'item', 'text': 'What is 1/4 + 1/4?'}]}},
      'POST /api/christie/sessions/$session/turns': (r) {
        final kind = (jsonDecode(r.body) as Map)['kind'];
        return kind == 'attempt'
            ? {'data': {'replies': [{'speaker': 'christie', 'kind': 'feedback', 'text': 'Yes! 2/4 is the same as 1/2.'}], 'mastery': {'mastery': 55, 'mastered': false}}}
            : {'data': {'replies': [{'speaker': 'christie', 'kind': 'hint', 'hintLevel': 1, 'text': 'Add the tops, keep the bottom.'}]}};
      },
      'POST /api/christie/sessions/$session/end': (_) => {'data': {'ended': true}},
    });
    await launch(tester, fake);
    await tester.tap(find.text('Practice with Christie'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/christie/sessions').single.body), {'skillId': skill});
    expect(find.text('What is 1/4 + 1/4?'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextField, 'Your answer or question'), '2/4');
    await tester.tap(find.text('Check answer'));
    await tester.pumpAndSettle();
    expect(find.text('2/4'), findsOneWidget);
    expect(find.text('Yes! 2/4 is the same as 1/2.'), findsOneWidget);
    expect(find.text('Mastery: 55%'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextField, 'Your answer or question'), 'how do I add them?');
    await tester.testTextInput.receiveAction(TextInputAction.send);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/christie/sessions/$session/turns').last.body), {'kind': 'question', 'text': 'how do I add them?'});
    expect(find.text('Hint 1'), findsOneWidget);

    await tester.tap(find.text('Done'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/christie/sessions/$session/end'), hasLength(1));
    expect(find.text('Practice with Christie'), findsOneWidget, reason: 'back on Home');
  });

  testWidgets('taking a quiz saves answers as you go, then submits and shows the score', (tester) async {
    var submitted = false;
    final fake = FakeServer({
      'GET /api/learning/courses/$course': (_) => {'data': {
        'id': course, 'title': 'Grade 4 Math', 'subject': 'Math', 'gradeLevel': '4', 'term': 'Fall', 'teacher': 'Ms. Rivera',
        'grade': {'letter': 'B', 'percent': 86.5}, 'mastery': {'mastered': 2, 'total': 5, 'average': 61},
        'standards': [{'id': 'st1', 'code': '4.NF.3', 'description': 'Add fractions with like denominators', 'level': 'developing', 'mastery': 64}],
        'units': [{'seq': 1, 'title': 'Fractions', 'lessons': [{'id': 'l1', 'title': 'Like denominators', 'standards': ['4.NF.3'], 'sources': 0}]}],
        'assignments': [{'id': quiz, 'title': 'Fractions quiz', 'kind': 'quiz', 'points': 2, 'time_limit_minutes': 10, 'mine': null}]}},
      'GET /api/learning/assignments/$quiz': (_) => {'data': {
        'id': quiz, 'title': 'Fractions quiz', 'kind': 'quiz', 'points': 2, 'status': 'published', 'maxAttempts': 2, 'retakePolicy': 'highest',
        'timeLimitMinutes': 10, 'effectiveMinutes': 13, 'itemCount': 2, 'standards': [{'code': '4.NF.3'}],
        'accommodations': {'extraTimePct': 25, 'readAloud': false}, 'attempts': submitted ? [{'id': attempt, 'attempt_no': 1, 'status': 'scored', 'total': 2, 'possible': 2}] : []}},
      'POST /api/learning/quizzes/$quiz/attempts': (_) => {'data': {'attempt': {'id': attempt}, 'resumed': false}},
      'GET /api/learning/attempts/$attempt': (_) => attemptJson(status: submitted ? 'scored' : 'in_progress', r1: submitted ? '1' : '', r2: submitted ? '5' : ''),
      'PUT /api/learning/attempts/$attempt/responses/$q1': (_) => {'data': {'saved': true}},
      'PUT /api/learning/attempts/$attempt/responses/$q2': (_) => {'data': {'saved': true}},
      'POST /api/learning/attempts/$attempt/submit': (_) {
        submitted = true;
        return {'data': {'attempt': {}}};
      },
    });
    await launch(tester, fake);
    await tester.tap(find.text('Courses').last);
    await tester.pumpAndSettle();
    expect(find.text('2 of 5 standards mastered'), findsOneWidget);
    await tester.tap(find.text('Open course'));
    await tester.pumpAndSettle();
    expect(find.text('Grade so far: B · 86.5% · 2 of 5 standards mastered'), findsOneWidget);
    expect(find.text('Developing 64%'), findsOneWidget);
    await tester.tap(find.text('Fractions quiz'));
    await tester.pumpAndSettle();
    expect(find.text('• 13 minutes (includes your +25% extra time)'), findsOneWidget);
    await tester.tap(find.text('Start quiz'));
    await tester.pumpAndSettle();
    expect(find.textContaining(RegExp(r'^⏱ (10:00|9:5\d) left \(\+25% time\)$')), findsOneWidget);

    await tester.tap(find.text('3/4'));
    await tester.pump();
    expect(jsonDecode(fake.sent('PUT', '/api/learning/attempts/$attempt/responses/$q1').single.body), {'response': '1'});
    final put = fake.sent('PUT', '/api/learning/attempts/$attempt/responses/$q1').single;
    expect(put.headers['x-csrf-token'], 'csrf');

    await tester.enterText(find.widgetWithText(TextField, 'Your answer (a number or fraction)'), ' 5 ');
    await tester.tap(find.text('Submit quiz'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PUT', '/api/learning/attempts/$attempt/responses/$q2').single.body), {'response': '5'});
    expect(find.text('Submit your quiz?'), findsOneWidget);
    await tester.tap(find.text('Submit').last);
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/learning/attempts/$attempt/submit'), hasLength(1));
    expect(find.text('Score: 2 / 2'), findsOneWidget);
    expect(find.text('Submit quiz'), findsNothing);
    await tester.tap(find.text('Retake (1 left)'));
    await tester.pumpAndSettle();
    expect(find.text('Retake (1 left)'), findsOneWidget, reason: 'back on the quiz page, which now offers a retake');
    expect(find.text('Attempt 1'), findsOneWidget);
  });

  testWidgets('quiz answers are never queued offline: a failed save says so', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/attempts/$attempt': (_) => attemptJson(status: 'in_progress'),
      'PUT /api/learning/attempts/$attempt/responses/$q1': (_) => throw http.ClientException('network down'),
    });
    final app = await launch(tester, fake);
    // ignore: unawaited_futures
    tester.state<NavigatorState>(find.byType(Navigator).first).push(MaterialPageRoute<void>(builder: (_) => const AttemptScreen(attemptId: attempt)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('3/4'));
    await tester.pumpAndSettle();
    expect(find.textContaining('that answer isn\'t saved yet'), findsOneWidget);
    expect(app.queued, 0);
  });

  testWidgets('my path lists skills by subject; my library lists my loans', (tester) async {
    final fake = FakeServer({
      'GET /api/library/my-loans': (_) => {'data': [{'title': 'Charlotte\'s Web', 'due_at': DateTime.now().add(const Duration(days: 5)).toIso8601String(), 'overdue': false}]},
    });
    await launch(tester, fake);
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('My path'));
    await tester.pumpAndSettle();
    expect(find.text('Math'), findsOneWidget);
    expect(find.text('4.NF.3 · standard mastery'), findsOneWidget);
    expect(find.text('Practice again'), findsOneWidget);
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('My library'));
    await tester.pumpAndSettle();
    expect(find.text('Charlotte\'s Web'), findsOneWidget);
    expect(fake.sent('GET', '/api/library/my-loans'), hasLength(2), reason: 'Home (Today at school) and My library');
  });

  testWidgets('my library renews a loan that is on time, says why a refused one stays, and never offers an overdue one', (tester) async {
    var refuse = true;
    final soon = DateTime.now().add(const Duration(days: 5)).toIso8601String();
    final fake = FakeServer({
      'GET /api/library/my-loans': (_) => {'data': [
        {'id': 'l1', 'title': 'Charlotte\'s Web', 'due_at': soon, 'overdue': false},
        {'id': 'l2', 'title': 'Holes', 'due_at': '2026-01-05T12:00:00Z', 'overdue': true},
        {'id': 'l3', 'title': 'Hatchet', 'due_at': soon, 'returned_at': '2026-01-05T12:00:00Z', 'overdue': false},
      ]},
      'POST /api/library/loans/l1/renew': (_) => refuse
          ? http.Response('{"error":"item_has_waiting_reservation"}', 409, headers: {'content-type': 'application/json'})
          : {'data': {'id': 'l1', 'due_at': '2030-03-04T12:00:00Z', 'renewal_count': 1}},
    });
    await launch(tester, fake);
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('My library'));
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.autorenew), findsOneWidget);
    await tester.tap(find.byTooltip('Renew Charlotte\'s Web'));
    await tester.pumpAndSettle();
    expect(find.text('Someone is waiting for this book, so it can\'t be renewed.'), findsOneWidget);
    refuse = false;
    await tester.tap(find.byTooltip('Renew Charlotte\'s Web'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Renewed. Now due'), findsOneWidget);
    expect(fake.sent('POST', '/api/library/loans/l1/renew'), hasLength(2));
  });

  testWidgets('Class Share: join from Courses, accept a handout, open it only after its SHA-256 checks out', (tester) async {
    const cs = 'eeeeeeee-0000-4000-8000-0000000000c5';
    final notes = utf8.encode('Bring your library book on Friday.\n');
    final tampered = utf8.encode('Something else entirely.\n');
    final opened = <Uri>[];
    ClassShareScreen.opener = (u) async { opened.add(u); return true; };
    addTearDown(() => ClassShareScreen.opener = (u) async => false);
    var offered = true, reported = false;
    final files = <String, (String, List<int>, String)>{
      't-notes': ('notes.txt', notes, sha256.convert(notes).toString()),
      't-bad': ('quiz.txt', tampered, sha256.convert(notes).toString()),
      't-pdf': ('worksheet.pdf', notes, sha256.convert(notes).toString()),
    };
    Map<String, Object?> row(String id, String name, {String status = 'accepted', String? to}) =>
        {'id': id, 'fileName': name, 'sizeBytes': 2048, 'sender': 'Ms. Rivera', 'senderUserId': 'u-t', 'recipient': to == null ? null : 'Ada', 'recipientUserId': to, 'status': status, 'stored': true};
    final fake = FakeServer({
      'GET /api/class-share/my-sessions': (_) => {'data': [{'id': cs, 'courseId': course, 'course': 'Grade 4 Math', 'expiresAt': '2030-01-01T15:00:00Z', 'joined': false}]},
      'POST /api/class-share/sessions/$cs/join': (_) => {'data': {}},
      'GET /api/class-share/sessions/$cs': (_) => {'data': {'members': [
        {'userId': 'u-t', 'role': 'teacher', 'name': 'Ms. Rivera'}, {'userId': 'u-a', 'role': 'student', 'name': 'Ada'}, {'userId': 'u-b', 'role': 'student', 'name': 'Bo'}]}},
      'POST /api/class-share/transfers/t-peer/report': (_) { reported = true; return {'data': {}}; },
      'GET /api/class-share/sessions/$cs/transfers': (_) => {'data': [
        row('t-notes', 'notes.txt'), row('t-bad', 'quiz.txt'), row('t-pdf', 'worksheet.pdf'),
        row('t-mine', 'my chart.png', status: offered ? 'offered' : 'accepted', to: 'u-a'),
        row('t-gone', 'old.txt', status: 'removed'),
        {...row('t-peer', 'party.txt', status: reported ? 'reported' : 'offered', to: 'u-a'), 'sender': 'Bo', 'senderUserId': 'u-b'},
      ]},
      'POST /api/class-share/transfers/t-mine/decision': (_) { offered = false; return {'data': {}}; },
      for (final e in files.entries)
        'POST /api/class-share/transfers/${e.key}/link': (_) => {'data': {
          'url': '/api/class-share/files/tok-${e.key}', 'fileName': e.value.$1, 'sizeBytes': e.value.$2.length, 'sha256': e.value.$3,
          'mimeType': e.value.$1.endsWith('.pdf') ? 'application/pdf' : 'text/plain'}},
      for (final e in files.entries)
        'GET /api/class-share/files/tok-${e.key}': (_) => http.Response.bytes(e.value.$2, 200),
    });
    final app = await launch(tester, fake);
    await tester.tap(find.text('Courses').first);
    await tester.pumpAndSettle();
    expect(find.text('Class Share'), findsOneWidget);
    await tester.tap(find.bySemanticsLabel('Join Class Share: Grade 4 Math'));
    await tester.pumpAndSettle();
    final pin = jsonDecode(fake.sent('POST', '/api/class-share/sessions/$cs/join').single.body)['fingerprint'] as String;
    expect(pin, matches(RegExp(r'^[0-9a-f]{64}$')));
    expect(await app.classSharePin(), pin, reason: 'one pin per install');
    expect(find.text('old.txt'), findsNothing, reason: 'removed files are hidden');

    await tester.tap(find.bySemanticsLabel('Accept my chart.png'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/class-share/transfers/t-mine/decision').single.body), {'accept': true});
    expect(find.bySemanticsLabel('Open my chart.png'), findsOneWidget);
    expect(find.bySemanticsLabel('Report my chart.png'), findsNothing, reason: 'the teacher\'s handouts aren\'t reported here');

    // CS-03: a classmate's file can be reported; the teacher is told.
    await tester.tap(find.bySemanticsLabel('Report party.txt'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'It is mean about me');
    await tester.tap(find.widgetWithText(FilledButton, 'Report'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/class-share/transfers/t-peer/report').single.body), {'reason': 'It is mean about me'});
    expect(find.text('Reported'), findsOneWidget);
    expect(find.bySemanticsLabel('Open party.txt'), findsNothing);

    await tester.tap(find.bySemanticsLabel('Open notes.txt'));
    await tester.pumpAndSettle();
    expect(find.text('Bring your library book on Friday.\n'), findsOneWidget);
    expect(fake.sent('GET', '/api/class-share/files/tok-t-notes').single.headers['authorization'], isNull, reason: 'the link is the key');
    await tester.pageBack();
    await tester.pumpAndSettle();

    await tester.tap(find.bySemanticsLabel('Open quiz.txt'));
    await tester.pumpAndSettle();
    expect(find.textContaining('didn\'t match the file your teacher handed out'), findsOneWidget);
    expect(find.text('Something else entirely.\n'), findsNothing);

    await tester.tap(find.bySemanticsLabel('Open worksheet.pdf'));
    await tester.pumpAndSettle();
    expect(opened, [server.resolve('/api/class-share/files/tok-t-pdf')], reason: 'other kinds open in the browser with a fresh link');
  });
}

