import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/ui/screens/courses_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/shared_materials_screen.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/format.dart';
import 'package:eduos_mobile_branding/core/models.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/main.dart';
import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'operations_screens_test.dart' show meRole;

final server = Uri.parse('https://eduos.example.test');
const course = 'ffffffff-0000-4000-8000-000000000001';
const attempt = 'ffffffff-0000-4000-8000-000000000002';
const essay = 'ffffffff-0000-4000-8000-000000000003';
const ada = 'ffffffff-0000-4000-8000-000000000004';
const q1 = 'ffffffff-0000-4000-8000-0000000000a1';
const q2 = 'ffffffff-0000-4000-8000-0000000000a2';
const session = 'ffffffff-0000-4000-8000-000000000005';

typedef Handler = Object? Function(http.Request r);
final now = DateTime.now().toIso8601String();

class FakeServer {
  FakeServer(this.routes, {this.role = 'teacher'});
  final Map<String, Handler> routes;
  final String role;
  final List<http.Request> requests = [];

  List<http.Request> sent(String method, String path) => requests.where((r) => r.method == method && r.url.path == path).toList();

  http.Client client() => MockClient((r) async {
        requests.add(r);
        final key = '${r.method} ${r.url.path}';
        final common = <String, Handler>{
          'GET /api/me': (_) => {'userId': 'u-t', 'displayName': 'Ms. Rivera', ...meRole(role), 'districtId': 'd1', 'schoolId': role == 'superintendent' ? null : 's1'},
          'GET /api/branding/current': (_) => {'data': {'school': {'name': 'Maple Elementary'}, 'branding': {}}},
          'GET /api/safety/status': (_) => {'data': {'incidents': [], 'canInitiate': false, 'canLead': false}},
          'GET /api/notifications': (_) => {'data': {'unread': 0, 'items': []}},
          'GET /api/rosters': (_) => {'data': []},
          'GET /api/attendance': (_) => {'data': []},
          'GET /api/arrival/today': (_) => {'data': []},
          'GET /api/learning/courses': (_) => {'data': {'courses': [
            {'id': course, 'title': 'Grade 4 Math', 'term': 'Fall', 'students': 2, 'lessons': 6, 'teacher_name': 'Ms. Rivera', 'to_review': 1, 'to_grade': 0},
          ]}},
          'GET /api/learning/courses/$course/gradebook': (_) => {'data': {
            'course': {'id': course, 'title': 'Grade 4 Math', 'term': 'Fall', 'gradeWeights': {'quiz': 40, 'work': 60}},
            'assignments': [
              {'id': 'qz', 'title': 'Quiz: Fractions', 'points': 2, 'has_rubric': false},
              {'id': essay, 'title': 'Explain your thinking', 'points': 8, 'has_rubric': true, 'due_at': null},
            ],
            'students': [
              {'id': ada, 'name': 'Ada Lovelace', 'grade': {'letter': 'B', 'percent': 86.5}, 'missing': 0, 'final': null,
               'cells': [{'earned': 2, 'status': 'graded'}, {'earned': null, 'status': 'submitted'}]},
              {'id': 'ben', 'name': 'Ben Ortiz', 'grade': {'letter': null, 'percent': null}, 'missing': 1, 'final': null,
               'cells': [{'earned': null, 'missing': true, 'status': 'not_started'}, {'earned': 6, 'status': 'graded'}]},
            ]}},
        };
        final handler = routes[key] ?? common[key];
        final body = handler?.call(r);
        if (body == null) return http.Response('{"error":"not_found"}', 404);
        if (body is http.Response) return body;
        return http.Response(jsonEncode(body), r.method == 'POST' ? 201 : 200);
      });
}

Future<AppController> launch(WidgetTester tester, FakeServer fake) async {
  tester.view.physicalSize = const Size(800, 2600);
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

Future<void> openTab(WidgetTester tester, String label) async {
  if (find.descendant(of: find.byType(NavigationBar), matching: find.text(label)).evaluate().isEmpty) {
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
  }
  await tester.tap(find.text(label).last);
  await tester.pumpAndSettle();
}

void main() {
  test('teacher dashboard is the first home destination', () {
    final tabs = tabsFor('teacher');
    expect(tabs.first.id, 'dashboard');
    expect(tabs.first.label, 'Dashboard');
    expect(tabs.first.native, isTrue);
  });

  testWidgets('dashboard loads teacher operations and renders its key metrics', (tester) async {
    final fake = FakeServer({
      'GET /api/home': (_) => {'data': {
        'school_name': 'Maple Elementary',
        'students': 23,
        'to_grade': 4,
        'open_assignments': 5,
        'draft_assignments': 2,
        'my_open_cases': 1,
        'absences_7d': 3,
      }},
      'GET /api/learning/courses': (_) => {'data': {'courses': [
        {'id': course, 'title': 'Grade 4 Math'},
      ]}},
      'GET /api/my/rooms': (_) => {'data': [
        {'id': 'room-1', 'name': 'Room 4', 'pairing': {'id': 'pair-1'}},
        {'id': 'room-2', 'name': 'Room 5', 'pairing': null},
      ]},
      'GET /api/staff-workspace': (_) => {'data': {
        'tasks': [
          {'id': 'task-1', 'status': 'open'},
          {'id': 'task-2', 'status': 'completed'},
        ],
        'checklists': [
          {'id': 'check-1', 'completed_at': null},
          {'id': 'check-2', 'completed_at': now},
        ],
        'handoffs': [{'id': 'handoff-1'}, {'id': 'handoff-2'}],
      }},
      'GET /api/arrival/today': (_) => {'data': [
        {'id': 'arrival-1', 'status': 'waiting'},
        {'id': 'arrival-2', 'status': 'received'},
      ]},
      'GET /api/pickup/queue': (_) => {'data': {
        'waiting': [{'id': 'pickup-1'}],
      }},
      'GET /api/transport/today': (_) => {'data': {
        'riders': [{'id': 'rider-1'}, {'id': 'rider-2'}, {'id': 'rider-3'}],
      }},
    });

    await launch(tester, fake);

    expect(find.text('Good day'), findsOneWidget);
    expect(find.text('Maple Elementary'), findsOneWidget);
    expect(find.text('Your day at a glance'), findsOneWidget);
    expect(find.text('Classroom operations'), findsOneWidget);
    expect(find.text('Teaching and grading'), findsOneWidget);
    expect(find.text('School-day coordination'), findsOneWidget);
    expect(find.text('Staff work queue'), findsOneWidget);
    expect(find.text('Stay connected'), findsOneWidget);
    expect(find.text('Learners'), findsOneWidget);
    expect(find.text('To grade'), findsWidgets);
    expect(find.text('Assigned rooms'), findsOneWidget);
    expect(find.text('Connected rooms'), findsOneWidget);
    expect(find.text('Bus riders'), findsOneWidget);
    expect(find.text('Open tasks'), findsOneWidget);
    expect(find.text('Checklist items'), findsOneWidget);
    expect(find.text('Staff handoffs'), findsOneWidget);
    expect(find.text('1 student support case(s) need follow-up.'), findsOneWidget);
    expect(find.text('3 absence event(s) across your roster in the last seven days.'), findsOneWidget);

    for (final path in [
      '/api/home',
      '/api/learning/courses',
      '/api/my/rooms',
      '/api/staff-workspace',
      '/api/arrival/today',
      '/api/pickup/queue',
      '/api/transport/today',
    ]) {
      expect(fake.sent('GET', path), hasLength(1), reason: 'dashboard must load $path');
    }
  });

  testWidgets('a dashboard that fails to load says so, and never looks like a quiet day', (tester) async {
    final fake = FakeServer({'GET /api/teacher/dashboard': (_) => http.Response('{"error":"internal_error"}', 500)});
    await launch(tester, fake);
    expect(find.text('Retry'), findsOneWidget);
    expect(find.text('Alerts and safety'), findsNothing);
    expect(fake.sent('GET', '/api/staff-workspace'), isEmpty);
  });

  testWidgets('dashboard uses unified /api/teacher/dashboard payload when available', (tester) async {
    final fake = FakeServer({
      'GET /api/teacher/dashboard': (_) => {'data': {
        'school': {'id': 's1', 'name': 'Maple Elementary', 'timezone': 'America/New_York'},
        'date': '2026-11-25',
        'overview': {
          'students': 24,
          'attendanceMarkedToday': 20,
          'absences7d': 1,
          'myOpenCases': 2,
          'coursesCount': 1,
          'courses': [{'id': course, 'title': 'Grade 4 Math', 'students': 24, 'seatedCount': 18}],
          'scheduleToday': [{'slotId': 'tt1', 'roomId': 'room-1', 'room': 'Room 101', 'starts': '08:00', 'ends': '09:00', 'label': 'Math Block', 'now': true}],
          'upcomingEvents': [{'id': 'ev1', 'title': 'Winter Concert', 'venue': 'Auditorium'}],
          'bellSchedule': {'id': 'bell1', 'name': 'Regular Day', 'dayType': 'regular', 'periods': [{'label': 'Period 1', 'kind': 'instruction', 'starts': '08:00', 'ends': '08:50'}]},
        },
        'activities': {
          'count': 1,
          'attendanceDue': 1,
          'items': [{'id': 'act1', 'kind': 'sport', 'title': 'Falcons Soccer', 'role': 'coach', 'attendanceDue': 1, 'nextEvent': {'id': 'ge1', 'title': 'Home game'}}],
        },
        'classroom': {'assignedRooms': 1, 'connectedRooms': 1, 'checkinsToday': 1, 'rooms': []},
        'transportation': {'busRidersCount': 4, 'arrivalsPending': 1, 'pickupWaitingCount': 3, 'pendingArrivals': [
          {'id': 'ah1', 'displayName': 'Ada Lovelace', 'gradeLevel': '3', 'method': 'bus', 'status': 'pending'},
        ]},
        'duties': [
          {'domain': 'library', 'label': 'Library / media center', 'shiftsToday': 1, 'checklistsTotal': 2, 'checklistsCompleted': 1, 'openTasks': 1},
          {'domain': 'meal_service', 'label': 'Lunchroom', 'shiftsToday': 0, 'checklistsTotal': 1, 'checklistsCompleted': 1, 'openTasks': 0},
          {'domain': 'transport', 'label': 'Transport', 'shiftsToday': 0, 'checklistsTotal': 0, 'checklistsCompleted': 0, 'openTasks': 0},
        ],
        'workQueue': {
          'toGrade': 5,
          'quizzesToReview': 2,
          'openAssignments': 6,
          'draftAssignments': 1,
          'tutoringFlagged': 1,
          'historyDrafts': 2,
          'openTasks': 3,
          'incompleteChecklists': 2,
          'pendingHandoffs': 1,
          'items': [
            {'kind': 'grading', 'title': 'Grade submitted work', 'detail': '5 submission(s) waiting', 'target': 'grading', 'priority': 'high'},
          ],
          'checklistItems': [
            {'itemId': 'cli1', 'title': 'Morning Library Check', 'label': 'Unlock media cart', 'domain': 'library'},
          ],
        },
        'connections': {
          'unreadMessages': 3,
          'pendingHandoffsCount': 1,
          'recentHandoffs': [{'id': 'h1', 'domain': 'library', 'summary': 'Cart ready', 'next_action': 'Shelve returns', 'acknowledged_at': null}],
          'recentAnnouncements': [{'id': 'sa1', 'title': 'Morning huddle', 'body': 'Library at 7:45'}],
        },
        'alerts': {
          'unreadNotifications': 2,
          'notifications': [{'id': 'n1', 'kind': 'safety', 'title': 'Bus 12 delayed', 'body': 'Arriving at 8:10', 'read_at': null}],
          'safetyIncidents': [],
          'urgentTasksCount': 0,
          'pendingArrivalsCount': 2,
          'weatherPassOn': true,
          'weatherAdvisories': [
            {'id': 'wx1', 'event': 'Winter Weather Advisory', 'level': 'advisory', 'headline': 'Snow expected this afternoon', 'expires': '2026-11-25T22:00:00-05:00'},
          ],
        },
      }},
    });

    await launch(tester, fake);

    expect(find.text('Alerts and safety'), findsOneWidget);
    expect(find.text('Weather advisories'), findsOneWidget);
    expect(find.text('Winter Weather Advisory'), findsOneWidget);
    final until = date('2026-11-25T22:00:00-05:00');
    expect(find.text('Snow expected this afternoon · Until ${fmtDay(until)}, ${fmtTime(until)}'), findsOneWidget, reason: 'in this phone\'s own time');
    expect(find.text('Bus 12 delayed'), findsOneWidget);
    expect(find.text('Attendance marked today: 20/24'), findsOneWidget);
    expect(find.text("Today's schedule"), findsOneWidget);
    expect(find.text('08:00–09:00 · Math Block'), findsOneWidget);
    expect(find.text('Bell: Regular Day'), findsOneWidget);
    expect(find.text('08:00–08:50 · Period 1'), findsOneWidget);
    expect(find.text('24 learner(s) · 18 seated'), findsOneWidget);
    expect(find.text('My clubs and teams'), findsOneWidget);
    expect(find.text('Falcons Soccer'), findsOneWidget);
    expect(find.text('Winter Concert'), findsOneWidget);
    expect(find.text('Library / media center'), findsOneWidget);
    expect(find.text('Grade submitted work'), findsOneWidget);
    expect(find.text('3 unread conversation message(s)'), findsOneWidget);
    expect(fake.sent('GET', '/api/teacher/dashboard'), hasLength(1));
    expect(fake.sent('GET', '/api/home'), isEmpty);
  });

  testWidgets('dashboard inline actions mark a notification, confirm an arrival, complete a checklist, and acknowledge a handoff', (tester) async {
    final fake = FakeServer({
      'GET /api/teacher/dashboard': (_) => {'data': {
        'school': {'id': 's1', 'name': 'Maple Elementary', 'timezone': 'America/New_York'},
        'date': '2026-11-25',
        'overview': {'students': 24, 'attendanceMarkedToday': 20, 'absences7d': 0, 'myOpenCases': 0, 'coursesCount': 0, 'courses': [], 'scheduleToday': [], 'upcomingEvents': []},
        'classroom': {'assignedRooms': 0, 'connectedRooms': 0, 'checkinsToday': 0, 'rooms': []},
        'transportation': {'busRidersCount': 0, 'arrivalsPending': 1, 'pickupWaitingCount': 0, 'pendingArrivals': [
          {'id': 'ah1', 'displayName': 'Ada Lovelace', 'gradeLevel': '3', 'method': 'bus', 'status': 'pending'},
        ]},
        'duties': [],
        'workQueue': {'toGrade': 0, 'quizzesToReview': 0, 'openAssignments': 0, 'draftAssignments': 0, 'tutoringFlagged': 0, 'historyDrafts': 0, 'openTasks': 0, 'incompleteChecklists': 1, 'pendingHandoffs': 1, 'items': [], 'checklistItems': [
          {'itemId': 'cli1', 'title': 'Morning Library Check', 'label': 'Unlock media cart', 'domain': 'library'},
        ]},
        'connections': {'unreadMessages': 0, 'pendingHandoffsCount': 1, 'recentHandoffs': [
          {'id': 'h1', 'from_user_id': 'u9', 'domain': 'library', 'summary': 'Cart ready', 'next_action': 'Shelve returns', 'acknowledged_at': null},
          {'id': 'h2', 'from_user_id': 'u-t', 'domain': 'general', 'summary': 'Room 12 projector out', 'next_action': null, 'acknowledged_at': null},
        ], 'recentAnnouncements': []},
        'alerts': {'unreadNotifications': 1, 'notifications': [
          {'id': 'n1', 'kind': 'safety', 'title': 'Bus 12 delayed', 'body': 'Arriving at 8:10', 'read_at': null},
        ], 'safetyIncidents': [], 'urgentTasksCount': 0, 'pendingArrivalsCount': 1},
      }},
      'POST /api/notifications/read': (_) => {'data': {'marked': 1}},
      'POST /api/arrival/handoffs/ah1/receive': (_) => {'data': {'id': 'ah1', 'status': 'received'}},
      'POST /api/staff-workspace/checklists/cli1/complete': (_) => {'data': {'item_id': 'cli1'}},
      'POST /api/staff-workspace/handoffs/h1/acknowledge': (_) => {'data': {'id': 'h1'}},
    });

    await launch(tester, fake);

    expect(find.text('Mark read'), findsOneWidget);
    await tester.tap(find.text('Mark read'));
    await tester.pump();
    expect(jsonDecode(fake.sent('POST', '/api/notifications/read').single.body), {'ids': ['n1']});
    expect(find.text('Notification marked read.'), findsOneWidget);

    await tester.tap(find.text('Confirm handoff'));
    await tester.pump();
    expect(fake.sent('POST', '/api/arrival/handoffs/ah1/receive'), hasLength(1));
    expect(find.text('Student handoff confirmed. Record first attendance in Classes.'), findsOneWidget);

    await tester.tap(find.text('Complete'));
    await tester.pump();
    expect(fake.sent('POST', '/api/staff-workspace/checklists/cli1/complete'), hasLength(1));
    expect(find.text('Checklist item completed.'), findsOneWidget);

    expect(find.text('Left by you'), findsOneWidget, reason: 'no Acknowledge on the teacher\'s own handoff');
    await tester.tap(find.text('Acknowledge'));
    await tester.pump();
    expect(fake.sent('POST', '/api/staff-workspace/handoffs/h1/acknowledge'), hasLength(1));
    expect(find.text('Handoff acknowledged.'), findsOneWidget);
  });

  testWidgets('grading: review a quiz\'s open answer, grade with a rubric, and score a hand-in', (tester) async {
    final fake = FakeServer({
      'GET /api/assignments': (_) => {'data': [{'id': 'hw1', 'title': 'Reading log', 'status': 'published', 'submission_count': 1}]},
      'GET /api/assignments/hw1/submissions': (_) => {'data': [{'id': 'sub1', 'display_name': 'Cy Ramos', 'score': null, 'response_text': 'I read 20 pages.', 'submitted_at': now}]},
      'POST /api/assignments/hw1/submissions/sub1/grade': (_) => {'data': {'ok': true}},
      'GET /api/learning/review': (_) => {'data': {'attempts': [
        {'id': attempt, 'display_name': 'Ada Lovelace', 'title': 'Quiz: Fractions', 'course': 'Grade 4 Math', 'attempt_no': 1, 'submitted_at': now, 'late': false, 'status': 'needs_review'}]}},
      'GET /api/learning/attempts/$attempt': (_) => {'data': {'id': attempt, 'title': 'Quiz: Fractions', 'attemptNo': 1, 'maxAttempts': 2, 'attemptsUsed': 1, 'status': 'needs_review', 'extraTimePct': 25,
        'items': [
          {'id': q1, 'seq': 1, 'kind': 'mc', 'prompt': '1/4 + 2/4 = ?', 'choices': ['3/8', '3/4'], 'response': '1', 'points': 1, 'earned': 1, 'autoCorrect': true, 'answerKey': {'index': 1}},
          {'id': q2, 'seq': 2, 'kind': 'short', 'prompt': 'Explain why.', 'choices': null, 'response': 'Same bottoms, add tops.', 'points': 2, 'earned': null, 'autoCorrect': null, 'answerKey': {'accepted': []}},
        ]}},
      'POST /api/learning/attempts/$attempt/review': (_) => {'data': {'ok': true}},
      'GET /api/learning/assignments/$essay': (_) => {'data': {'id': essay, 'title': 'Explain your thinking', 'kind': 'work', 'points': 8, 'canManage': true,
        'rubric': [
          {'id': 'c1', 'title': 'Reasoning', 'levels': [{'points': 4, 'label': 'Clear'}, {'points': 2, 'label': 'Partly'}]},
          {'id': 'c2', 'title': 'Accuracy', 'levels': [{'points': 4, 'label': 'Correct'}, {'points': 0, 'label': 'Not yet'}]},
        ],
        'submissions': [{'student_id': ada, 'response_text': 'Because the pieces are the same size.'}]}},
      'POST /api/learning/assignments/$essay/grade': (_) => {'data': {'earned': 6, 'possible': 8}},
    });
    await launch(tester, fake);
    await openTab(tester, 'Grading');
    expect(find.text('1 quiz to review · 1 rubric task · 1 hand-in to grade · 0 graded'), findsOneWidget);

    await tester.tap(find.text('Review'));
    await tester.pumpAndSettle();
    expect(find.text('Attempt 1 · had +25% time'), findsOneWidget);
    expect(find.text('Auto-scored: 1/1'), findsOneWidget);
    expect(find.text('Key: (teacher judgement)'), findsOneWidget);
    await tester.tap(find.text('Return to learner'));
    await tester.pump();
    expect(fake.sent('POST', '/api/learning/attempts/$attempt/review'), isEmpty, reason: 'open answers need points first');
    await tester.enterText(find.widgetWithText(TextField, 'Points for question 2 (0–2)'), '1.5');
    await tester.enterText(find.widgetWithText(TextField, 'Comment on question 2 (optional)'), 'Say what the bottoms are called.');
    await tester.tap(find.text('Return to learner'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/learning/attempts/$attempt/review').single.body), {
      'scores': [{'itemId': q2, 'points': 1.5, 'comment': 'Say what the bottoms are called.'}]
    });

    await tester.tap(find.text('Grade'));
    await tester.pumpAndSettle();
    expect(find.text('Because the pieces are the same size.'), findsOneWidget);
    await tester.tap(find.text('4 · Clear'));
    await tester.tap(find.text('Return with rubric'));
    await tester.pump();
    expect(fake.sent('POST', '/api/learning/assignments/$essay/grade'), isEmpty, reason: 'every row needs a level');
    await tester.tap(find.text('0 · Not yet'));
    await tester.enterText(find.widgetWithText(TextField, 'Feedback for the learner and family'), 'Good start.');
    await tester.tap(find.text('Return with rubric'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/learning/assignments/$essay/grade').single.body), {
      'studentId': ada,
      'scores': [{'criterionId': 'c1', 'points': 4}, {'criterionId': 'c2', 'points': 0}],
      'feedback': 'Good start.',
    });

    await tester.enterText(find.widgetWithText(TextField, 'Score for Cy (0–100)'), '120');
    await tester.tap(find.text('Save grade'));
    await tester.pump();
    expect(fake.sent('POST', '/api/assignments/hw1/submissions/sub1/grade'), isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'Score for Cy (0–100)'), '90');
    await tester.tap(find.text('Save grade'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/assignments/hw1/submissions/sub1/grade').single.body), {'score': 90, 'feedback': ''});
  });

  testWidgets('courses: the gradebook shows each learner\'s work and posts a final grade', (tester) async {
    final fake = FakeServer({'POST /api/learning/courses/$course/final-grades': (_) => {'data': {'id': 'fg1'}}});
    await launch(tester, fake);
    await openTab(tester, 'Courses');
    expect(find.text('Fall · 2 learners · 6 lessons'), findsOneWidget);
    expect(find.text('1 quiz to review'), findsOneWidget);
    await tester.tap(find.text('Gradebook'));
    await tester.pumpAndSettle();
    expect(find.text('B · 86.5%'), findsOneWidget);
    expect(find.text('No graded work yet · 1 missing'), findsOneWidget);
    await tester.tap(find.text('Ada Lovelace'));
    await tester.pumpAndSettle();
    expect(find.text('2/2'), findsOneWidget);
    expect(find.text('handed in'), findsOneWidget);
    await tester.tap(find.text('Post final grade'));
    await tester.pumpAndSettle();
    expect(find.text('B (86.5%) will be recorded on the records ledger.'), findsOneWidget);
    await tester.tap(find.text('Post'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/learning/courses/$course/final-grades').single.body), {'studentId': ada});
  });

  testWidgets('courses: a teacher sends a curriculum unit for review and can\'t publish', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/courses/$course/curriculum-units': (_) => {'data': [
        {'id': 'cu1', 'title': 'Fractions', 'version': 1, 'status': 'draft', 'authored_by': 'u-t', 'body': 'Week 1: halves.'},
        {'id': 'cu2', 'title': 'Decimals', 'version': 2, 'status': 'submitted', 'authored_by': 'u-other', 'body': 'Tenths.'},
      ]},
      'POST /api/learning/curriculum-units/cu1/submit': (_) => {'data': {'id': 'cu1', 'status': 'submitted'}},
      'GET /api/learning/courses/$course/curriculum-coverage': (_) => {'data': {'course_id': course, 'sets': [
        {'state_standard_set_id': 'set1', 'standards': [{'id': 'st1', 'code': 'NF.1', 'description': 'Explain fractions.'}], 'totals': {}},
      ]}},
      'PUT /api/learning/curriculum-units/cu1/standards': (_) => {'data': {'id': 'cu1', 'status': 'draft'}},
    });
    await launch(tester, fake);
    await openTab(tester, 'Courses');
    await tester.tap(find.text('Curriculum'));
    await tester.pumpAndSettle();
    expect(find.text('Fractions · version 1'), findsOneWidget);
    expect(find.text('Decimals · version 2'), findsOneWidget);
    expect(find.text('Waiting for review'), findsOneWidget);
    expect(find.text('Publish'), findsNothing);
    expect(find.text('Approve for district'), findsNothing);
    await tester.tap(find.text('Standards'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('NF.1'));
    await tester.tap(find.text('Save standards'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PUT', '/api/learning/curriculum-units/cu1/standards').single.body), {'state_standard_ids': ['st1']});
    await tester.tap(find.text('Send for review'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/learning/curriculum-units/cu1/submit'), hasLength(1));
    expect(find.text('Sent for review.'), findsOneWidget);
  });

  testWidgets('Christie copilot: read a flagged conversation and mark it reviewed', (tester) async {
    final fake = FakeServer({
      'GET /api/christie/copilot': (_) => {'data': {'suggestions': ['Reteach like denominators to 3 learners.'], 'note': 'Suggestions come from practice data only.',
        'bySkill': [{'title': 'Adding fractions', 'learners': 20, 'mastered': 8, 'avg_mastery': 61}]}},
      'GET /api/christie/review': (_) => {'data': [
        {'id': session, 'student_id': ada, 'student_name': 'Ada Lovelace', 'skill_title': 'Adding fractions', 'solved': 3, 'hints': 2, 'needs_adult': true, 'reviewed_at': null, 'last_activity_at': now, 'mastery': 55}]},
      'GET /api/christie/sessions/$session': (_) => {'data': {'id': session, 'studentName': 'Ada Lovelace', 'skill': {'title': 'Adding fractions'}, 'mastery': 55, 'reviewedAt': null,
        'turns': [{'speaker': 'student', 'kind': 'question', 'text': 'Can I talk to my teacher?', 'at': now}]}},
      'POST /api/christie/sessions/$session/review': (_) => {'data': {'ok': true}},
    });
    await launch(tester, fake);
    await openTab(tester, 'Christie');
    expect(find.text('• Reteach like denominators to 3 learners.'), findsOneWidget);
    expect(find.text('8/20 mastered'), findsOneWidget);
    expect(find.text('Asked for an adult'), findsOneWidget);
    await tester.tap(find.text('Ada Lovelace · Adding fractions'));
    await tester.pumpAndSettle();
    expect(find.text('Can I talk to my teacher?'), findsOneWidget);
    await tester.tap(find.text('Mark reviewed'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/christie/sessions/$session/review'), hasLength(1));
    expect(find.text('Class mastery by skill'), findsOneWidget, reason: 'back on the copilot tab');
  });

  group('Staffing', () {
    Map<String, Object?> data() => {'data': {
      'absences': [{'id': 'ab1', 'display_name': 'Mr. Lee', 'starts_at': now, 'ends_at': now, 'reason_category': 'professional_development', 'status': 'pending', 'created_at': now}],
      // 'pending' is what the database creates (032_district_staff_management.sql).
      'coverage': [{'id': 'cv1', 'school_id': 's1', 'role_needed': 'Substitute teacher', 'department': 'instruction', 'starts_at': now, 'ends_at': now, 'status': 'pending'}],
      'shifts': [], 'staffing': []}};

    testWidgets('staff request time away; they cannot approve', (tester) async {
      final fake = FakeServer({
        'GET /api/staff-management': (_) => data(),
        'POST /api/staff-management/absences': (_) => {'data': {'id': 'ab2'}},
      });
      await launch(tester, fake);
      await openTab(tester, 'Staffing');
      expect(find.text('My absence requests'), findsOneWidget);
      expect(find.text('Approve'), findsNothing);
      expect(find.text('Request substitute coverage'), findsNothing);
      await tester.tap(find.text('Submit absence'));
      await tester.pumpAndSettle();
      final body = jsonDecode(fake.sent('POST', '/api/staff-management/absences').single.body) as Map;
      expect(body['reasonCategory'], 'personal');
      final from = DateTime.parse(body['startsAt'] as String).toLocal(), to = DateTime.parse(body['endsAt'] as String).toLocal();
      expect((from.hour, from.minute, to.hour, to.minute), (0, 0, 23, 59));
      expect(DateUtils.isSameDay(from, DateTime.now()), isTrue);
      expect(find.text('Absence request submitted.'), findsOneWidget);
    });

    testWidgets('a refused coverage request keeps what the leader typed', (tester) async {
      var accept = false;
      final fake = FakeServer({
        'GET /api/staff-management': (_) => data(),
        'POST /api/staff-management/coverage': (_) => accept ? {'data': {'id': 'cv2'}} : http.Response('{"error":"valid_coverage_fields_required"}', 400),
      }, role: 'principal');
      await launch(tester, fake);
      await openTab(tester, 'Staffing');
      await tester.enterText(find.widgetWithText(TextField, 'Role needed (e.g. Substitute teacher)'), 'Bus aide');
      await tester.enterText(find.widgetWithText(TextField, 'Notes (non-sensitive)'), 'Route 7 morning');
      await tester.tap(find.text('Create coverage request'));
      await tester.pumpAndSettle();
      expect(find.text('Couldn\'t create the coverage request.'), findsOneWidget);
      expect(find.text('Bus aide'), findsOneWidget, reason: 'kept after a refusal');
      expect(find.text('Route 7 morning'), findsOneWidget);
      accept = true;
      await tester.tap(find.text('Create coverage request'));
      await tester.pumpAndSettle();
      expect(fake.sent('POST', '/api/staff-management/coverage'), hasLength(2));
      expect(find.text('Bus aide'), findsNothing, reason: 'cleared once accepted');
    });

    testWidgets('a superintendent picks a school before requesting coverage', (tester) async {
      final fake = FakeServer({
        'GET /api/staff-management': (_) => data(),
        'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple Elementary'}, {'id': 's2', 'name': 'Oak Middle'}, {'id': 's3', 'name': 'Closed', 'status': 'inactive'}]},
        'GET /api/home': (_) => {'data': {}},
        'POST /api/staff-management/coverage': (_) => {'data': {'id': 'cv2'}},
      }, role: 'superintendent');
      await launch(tester, fake);
      await openTab(tester, 'Staffing');
      // The district's Staffing tab is taller than the test screen (access reviews, APP-14).
      await tester.scrollUntilVisible(find.textContaining('Maple Elementary · instruction'), 300, scrollable: find.byType(Scrollable).first);
      expect(find.textContaining('Maple Elementary · instruction'), findsOneWidget, reason: 'district view says which school');
      await tester.enterText(find.widgetWithText(TextField, 'Role needed (e.g. Substitute teacher)'), 'Substitute teacher');
      expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Create coverage request')).onPressed, isNull, reason: 'no school chosen yet');
      await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'School').last);
      await tester.pumpAndSettle();
      expect(find.text('Closed'), findsNothing);
      await tester.tap(find.text('Oak Middle').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Create coverage request'));
      await tester.pumpAndSettle();
      expect((jsonDecode(fake.sent('POST', '/api/staff-management/coverage').single.body) as Map)['schoolId'], 's2');
    });

    testWidgets('leaders approve absences and coverage', (tester) async {
      final fake = FakeServer({
        'GET /api/staff-management': (_) => data(),
        'GET /api/operations/specialized': (_) => {'data': {}},
        'POST /api/staff-management/absences/ab1/review': (_) => {'data': {'ok': true}},
        'POST /api/staff-management/coverage/cv1/decision': (_) => {'data': {'ok': true}},
      }, role: 'vice_principal');
      await launch(tester, fake);
      await openTab(tester, 'Staffing');
      expect(find.textContaining('Mr. Lee · professional development'), findsOneWidget);
      await tester.tap(find.text('Approve'));
      await tester.pumpAndSettle();
      expect(jsonDecode(fake.sent('POST', '/api/staff-management/absences/ab1/review').single.body), {'decision': 'approved'});
      await tester.tap(find.text('Approve coverage'));
      await tester.pumpAndSettle();
      expect(jsonDecode(fake.sent('POST', '/api/staff-management/coverage/cv1/decision').single.body), {'decision': 'approved'});
    });
  });

  testWidgets('classes: open the native daily planner and save a warm-up draft', (tester) async {
    final day = isoDate(DateTime.now());
    final fake = FakeServer({
      'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 1, 'to_grade': 0, 'open_assignments': 1, 'absences_7d': 0}},
      'GET /api/rosters': (_) => {'data': []},
      'GET /api/attendance': (_) => {'data': []},
      'GET /api/class-plans': (_) => {'data': [
        {'course_id': course, 'title': 'Grade 4 Math', 'subject': 'Math', 'grade_level': '4', 'status': null, 'blocks': 0, 'minutes': 0},
      ]},
      'GET /api/class-plans/$course/$day': (_) => {'data': {
        'course': {'id': course, 'title': 'Grade 4 Math'},
        'date': day,
        'plan': null,
        'choices': {'lessons': [], 'assignments': []},
      }},
      'PUT /api/class-plans/$course/$day': (_) => {'data': {'id': 'plan-1', 'version': 1, 'status': 'draft', 'minutes': 0}},
    });
    await launch(tester, fake);
    await openTab(tester, 'Classes');
    await tester.tap(find.text('Plan lessons'));
    await tester.pumpAndSettle();
    expect(find.text('Grade 4 Math'), findsOneWidget);
    await tester.tap(find.text('Open plan'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Edit plan'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Add activity'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Warm-up question'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Question'), 'Which fraction is larger?');
    await tester.enterText(find.widgetWithText(TextField, 'Planned minutes (optional)'), '12');
    await tester.enterText(find.widgetWithText(TextField, 'Private note for you (optional)'), 'Use fraction strips');
    await tester.tap(find.text('Save activity'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Edit activity'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Question'), 'Which fraction is greatest?');
    await tester.enterText(find.widgetWithText(TextField, 'Planned minutes (optional)'), '15');
    await tester.tap(find.text('Save activity'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save draft'));
    await tester.pumpAndSettle();
    final request = fake.sent('PUT', '/api/class-plans/$course/$day').single;
    final body = jsonDecode(request.body) as Map<String, dynamic>;
    expect(body['status'], 'draft');
    expect(body['blocks'], [
      {'kind': 'warmup', 'minutes': 15, 'note': 'Use fraction strips', 'prompt': 'Which fraction is greatest?'}
    ]);
  });


  testWidgets('courses: accommodation changes show dirty state, save once, and remain retryable after failure', (tester) async {
    var failSave = true;
    final fake = FakeServer({
      'GET /api/learning/courses/$course': (_) => {'data': {
        'id': course, 'title': 'Grade 4 Math', 'subject': 'Math', 'gradeLevel': '4', 'term': 'Fall', 'teacher': 'Ms. Rivera',
        'canManage': true, 'grade': {}, 'mastery': {}, 'standards': [], 'units': [], 'assignments': [],
      }},
      'GET /api/learning/accommodations': (_) => {'data': [
        {'student_id': ada, 'display_name': 'Ada Lovelace', 'extra_time_pct': 0, 'read_aloud': false},
      ]},
      'PUT /api/learning/accommodations/$ada': (_) => failSave
          ? http.Response('{"error":"temporary_failure"}', 503)
          : {'data': {'ok': true}},
    });
    await launch(tester, fake);
    await openTab(tester, 'Courses');
    await tester.tap(find.text('Open course'));
    await tester.pumpAndSettle();
    expect(find.text('Saved'), findsOneWidget);
    await tester.tap(find.text('Standard time'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('+25% time'));
    await tester.pumpAndSettle();
    expect(find.text('Unsaved changes'), findsOneWidget);
    await tester.tap(find.byType(Checkbox));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save', skipOffstage: false));
    await tester.pumpAndSettle();
    expect(fake.sent('PUT', '/api/learning/accommodations/$ada'), hasLength(1));
    expect(find.text('Unsaved changes'), findsOneWidget);
    expect(find.textContaining('try again'), findsOneWidget);
    failSave = false;
    await tester.tap(find.text('Save', skipOffstage: false));
    await tester.pumpAndSettle();
    expect(fake.sent('PUT', '/api/learning/accommodations/$ada'), hasLength(2));
    expect(jsonDecode(fake.sent('PUT', '/api/learning/accommodations/$ada').last.body), {'extraTimePct': 25, 'readAloud': true});
    expect(find.text('Saved'), findsOneWidget);
  });

  testWidgets('school day: teacher sees classroom, riders, pickup and duty connections', (tester) async {
    final fake = FakeServer({
      'GET /api/rooms': (_) => {'data': [
        {'id': 'media-1', 'name': 'Library', 'kind': 'media_center', 'building': 'Main', 'devices': []},
      ]},
      'GET /api/my/rooms': (_) => {'data': [
        {'id': 'room-1', 'name': 'Room 101', 'now': true, 'slots': [{'starts': '08:00', 'ends': '09:00'}], 'pairing': null, 'devices': [{'id': 'display-1', 'name': 'Front board', 'capabilities': ['show']}]},
      ]},
      'POST /api/rooms/room-1/pair': (_) => {'data': {'id': 'pair-1'}},
      'GET /api/arrival/today': (_) => {'data': [
        {'id': 'handoff-1', 'display_name': 'Ada Lovelace', 'grade_level': '4', 'method': 'bus', 'status': 'pending', 'initiated_at': now},
        {'id': 'handoff-2', 'display_name': 'Ben Ortiz', 'grade_level': '4', 'method': 'car_rider', 'status': 'received', 'initiated_at': now},
      ]},
      'GET /api/pickup/queue': (_) => {'data': {'waiting': [{'name': 'Ada Lovelace', 'grade': '4'}], 'released': [], 'blocked': 0, 'denied': 0}},
      'GET /api/staff-workspace': (_) => {'data': {
        'tasks': [{'id': 'task-library', 'domain': 'library', 'summary': 'Prepare reading stations', 'status': 'open'}],
        'checklists': [
          {'id': 'list-1', 'title': 'Lunchroom duty', 'domain': 'meal_service', 'item_id': 'item-1', 'label': 'Set up tables', 'completed_at': null},
          {'id': 'list-2', 'title': 'Library opening', 'domain': 'library', 'item_id': 'item-2', 'label': 'Check returns cart', 'completed_at': null},
        ],
        'handoffs': [],
        'announcements': [],
      }},
      'GET /api/my/checkins': (_) => {'data': []},
      'GET /api/transport/today': (_) => {'data': {'role': 'teacher', 'riders': [
        {'id': ada, 'display_name': 'Ada Lovelace', 'bus_label': 'Bus 12', 'route_name': 'North', 'stop_name': 'Oak Street', 'status': 'expected'},
      ]}},
      'GET /api/staff-management': (_) => {'data': {
        'shifts': [{'id': 'shift-1', 'department': 'meal_service', 'assignment': 'Lunchroom duty', 'shift_date': '2026-11-24', 'starts_at': now, 'ends_at': now}],
        'absences': [], 'coverage': [], 'staffing': [],
      }},
    });
    await launch(tester, fake);
    await openTab(tester, 'School day');
    expect(find.text('Classroom connections'), findsOneWidget);
    expect(find.text('Room 101'), findsOneWidget);
    expect(find.text('Bus riders and handoffs'), findsOneWidget);
    expect(find.text('Ada Lovelace'), findsWidgets);
    expect(find.text('Car rider arrivals'), findsOneWidget);
    expect(find.text('Car rider dismissal'), findsOneWidget);
    expect(find.text('Library / media center duty'), findsOneWidget);
    expect(find.text('Lunchroom duty'), findsWidgets);
    expect(find.text('Transport duty'), findsOneWidget);
    expect(find.text('General staff checklist'), findsOneWidget);
    expect(find.text('Check returns cart'), findsOneWidget);
    expect(find.text('Prepare reading stations'), findsOneWidget);
    expect(find.text('Set up tables'), findsOneWidget);
    await tester.tap(find.text('Connect'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Classroom code'), '123456');
    await tester.tap(find.text('Connect').last);
    await tester.pumpAndSettle();
    final pair = fake.sent('POST', '/api/rooms/room-1/pair').single;
    expect(jsonDecode(pair.body), {'code': '123456', 'controllerName': 'Teacher mobile app'});
  });


  testWidgets('school day: paired classroom devices expose only supported controls', (tester) async {
    final fake = FakeServer({
      'GET /api/my/rooms': (_) => {'data': [
        {'id': 'room-1', 'name': 'Room 101', 'now': true, 'slots': [], 'pairing': {'id': 'pair-1', 'controller': 'Teacher mobile app'}, 'devices': [
          {'id': 'display-1', 'name': 'Front board', 'capabilities': ['show', 'blank', 'volume']},
        ]},
      ]},
      'POST /api/devices/display-1/commands': (_) => {'data': {'id': 'command-1', 'status': 'queued'}},
    });
    await launch(tester, fake);
    await openTab(tester, 'School day');
    await tester.tap(find.text('Control Front board'));
    await tester.pumpAndSettle();
    expect(find.text('Share teacher screen'), findsOneWidget);
    expect(find.text('Blank display'), findsOneWidget);
    expect(find.text('Set volume'), findsOneWidget);
    expect(find.text('Lock student devices'), findsNothing);
    await tester.tap(find.text('Blank display'));
    await tester.pumpAndSettle();
    final request = fake.sent('POST', '/api/devices/display-1/commands').single;
    expect(jsonDecode(request.body), {'capability': 'blank', 'args': {'on': true}});
  });

  testWidgets('school day: colleague message dialog survives dismissal and starts a conversation', (tester) async {
    final fake = FakeServer({
      'GET /api/network/colleagues': (_) => {'data': {'colleagues': [
        {'user_id': 'colleague-1', 'name': 'Jordan Lee', 'roles': 'Teacher', 'schools': []},
      ], 'schools': []}},
      'GET /api/network/groups': (_) => {'data': []},
      'POST /api/network/threads': (_) => {'data': {'id': 'thread-1'}},
      'GET /api/comms/threads/thread-1': (_) => {'data': {
        'id': 'thread-1',
        'subject': 'Planning together',
        'kind': 'network',
        'participants': [
          {'user_id': 'u-t', 'name': 'Ms. Rivera'},
          {'user_id': 'colleague-1', 'name': 'Jordan Lee'},
        ],
        'messages': [],
        'status': 'open',
      }},
    });
    await launch(tester, fake);
    await openTab(tester, 'School day');
    await tester.tap(find.text('Colleagues'));
    await tester.pumpAndSettle();
    expect(find.text('Jordan Lee'), findsOneWidget);
    await tester.tap(find.byTooltip('Message colleague'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Subject'), 'Planning together');
    await tester.enterText(find.widgetWithText(TextField, 'Message'), 'Can we coordinate next week?');
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();

    final request = fake.sent('POST', '/api/network/threads').single;
    expect(jsonDecode(request.body), {
      'subject': 'Planning together',
      'body': 'Can we coordinate next week?',
      'participantIds': ['colleague-1'],
    });
    expect(find.text('Conversation'), findsOneWidget);
    expect(find.text('Planning together'), findsOneWidget);
  });

  testWidgets('APP-03 teacher browses shared lesson and unit previews, with read-only requests', (tester) async {
    const lessonId = 'ffffffff-0000-4000-8000-000000000081';
    const unitId = 'ffffffff-0000-4000-8000-000000000082';
    final lesson = <String, Object?>{
      'id': lessonId, 'kind': 'lesson', 'title': 'Fraction models', 'subject': 'Math', 'grade_level': '4',
      'status': 'shared', 'version': 2, 'author': 'Teacher Example', 'school': 'Example School', 'summary': 'Visual fraction models',
    };
    final unit = <String, Object?>{...lesson, 'id': unitId, 'kind': 'unit', 'title': 'Fraction unit'};
    final body = <String, Object?>{'title': 'Fraction models', 'objective': 'Compare parts', 'content': 'Draw equal-sized parts.',
      'standards': [{'code': 'M-4'}], 'sources': [{'title': 'Original classroom reference'}]};
    final fake = FakeServer({
      'GET /api/branding/current': (_) => {'data': {'school': {'name': 'Example School'}, 'branding': {},
        'preferences': {'textSize': 'larger', 'theme': 'high_contrast', 'reduceMotion': true, 'readingSpacing': true}}},
      'GET /api/network/colleagues': (_) => {'data': {'colleagues': [], 'schools': []}},
      'GET /api/network/groups': (_) => {'data': []},
      'GET /api/materials': (r) => {'data': [r.url.queryParameters['kind'] == 'unit' ? unit : lesson,
        {...lesson, 'id': '../bad', 'title': 'Invalid ID'}, {...lesson, 'status': 'withdrawn', 'title': 'Withdrawn listing'},
        {...lesson, 'kind': 'practice', 'title': 'Coaching practice'}]},
      'GET /api/materials/$lessonId': (_) => {'data': {...lesson, 'body': body}},
      'GET /api/materials/$unitId': (_) => {'data': {...unit, 'body': {'title': 'Fraction unit', 'summary': 'Unit overview', 'lessons': [body]}}},
    });
    await launch(tester, fake);
    await openTab(tester, 'School day');
    await tester.tap(find.text('Colleagues'));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/materials'), isEmpty);
    await tester.tap(find.text('Browse shared materials'));
    await tester.pumpAndSettle();
    tester.view.physicalSize = const Size(390, 844);
    await tester.pumpAndSettle();
    final mq = MediaQuery.of(tester.element(find.text('Search')));
    expect(mq.highContrast, isTrue);
    expect(mq.disableAnimations, isTrue);
    expect(mq.textScaler.scale(10), closeTo(13, 0.01));
    expect(tester.getSize(find.widgetWithText(FilledButton, 'Search')).height, greaterThanOrEqualTo(44));
    expect(fake.sent('GET', '/api/materials').single.url.queryParameters, {'kind': 'lesson'});
    expect(find.text('Invalid ID'), findsNothing);
    expect(find.text('Withdrawn listing'), findsNothing);
    expect(find.text('Coaching practice'), findsNothing);
    await tester.enterText(find.widgetWithText(TextField, 'Title, subject or note'), 'part & whole');
    await tester.tap(find.text('Search'));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/materials').last.url.queryParameters, {'kind': 'lesson', 'q': 'part & whole'});
    await tester.ensureVisible(find.text('Preview Fraction models'));
    await tester.tap(find.text('Preview Fraction models'));
    await tester.pumpAndSettle();
    expect(find.text('Goal: Compare parts'), findsOneWidget);
    expect(find.text('Draw equal-sized parts.'), findsOneWidget);
    expect(find.text('Standards: M-4'), findsOneWidget);
    expect(find.text('Primary sources: Original classroom reference'), findsOneWidget);
    expect(fake.sent('GET', '/api/materials/$lessonId'), hasLength(1));
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Units').last);
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/materials').last.url.queryParameters, {'kind': 'unit', 'q': 'part & whole'});
    await tester.ensureVisible(find.text('Preview Fraction unit'));
    await tester.tap(find.text('Preview Fraction unit'));
    await tester.pumpAndSettle();
    expect(find.text('Unit overview'), findsOneWidget);
    expect(find.text('Draw equal-sized parts.'), findsOneWidget);
    expect(fake.sent('GET', '/api/materials/$unitId'), hasLength(1));
    expect(fake.requests.where((r) => r.url.path.startsWith('/api/materials') && r.method != 'GET'), isEmpty);
    expect(tester.takeException(), isNull);
  });

  testWidgets('APP-03 withdrawn shared material never displays preview content', (tester) async {
    const id = 'ffffffff-0000-4000-8000-000000000083';
    final material = <String, Object?>{'id': id, 'kind': 'lesson', 'title': 'Shared example', 'status': 'shared', 'version': 1};
    final fake = FakeServer({
      'GET /api/network/colleagues': (_) => {'data': {'colleagues': [], 'schools': []}},
      'GET /api/network/groups': (_) => {'data': []},
      'GET /api/materials': (_) => {'data': [material]},
      'GET /api/materials/$id': (_) => {'data': {...material, 'status': 'withdrawn', 'body': {'title': 'Do not display', 'content': 'Withdrawn text'}}},
    });
    await launch(tester, fake);
    await openTab(tester, 'School day');
    await tester.tap(find.text('Colleagues'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Browse shared materials'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Preview Shared example'));
    await tester.pumpAndSettle();
    expect(find.text('Something went wrong'), findsOneWidget);
    expect(find.text('Withdrawn text'), findsNothing);
    expect(find.text('Do not display'), findsNothing);
    expect(find.text('Retry'), findsOneWidget);
  });

  testWidgets('APP-03 a denied shared list shows retry, not an empty or cached list', (tester) async {
    final fake = FakeServer({
      'GET /api/network/colleagues': (_) => {'data': {'colleagues': [], 'schools': []}},
      'GET /api/network/groups': (_) => {'data': []},
      'GET /api/materials': (_) => http.Response('{"error":"teacher_network_only"}', 403),
    });
    await launch(tester, fake);
    await openTab(tester, 'School day');
    await tester.tap(find.text('Colleagues'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Browse shared materials'));
    await tester.pumpAndSettle();
    expect(find.text('Something went wrong'), findsOneWidget);
    expect(find.text('No shared materials match. Try another search or material type.'), findsNothing);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/materials'), hasLength(2));
  });

  testWidgets('APP-03 shared materials entry is hidden from a pupil even if mounted', (tester) async {
    final fake = FakeServer({}, role: 'pupil');
    final app = await launch(tester, fake);
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: SharedMaterialsEntry()))));
    await tester.pumpAndSettle();
    expect(find.text('Browse shared materials'), findsNothing);
    expect(fake.sent('GET', '/api/materials'), isEmpty);
  });

  group('APP-03 TEACH-02 shared materials writes', () {
    const unitId = 'ffffffff-0000-4000-8000-000000000091';
    const lessonId = 'ffffffff-0000-4000-8000-000000000092';
    const lessonMat = 'ffffffff-0000-4000-8000-000000000093';
    const unitMat = 'ffffffff-0000-4000-8000-000000000094';
    const copiedLesson = 'ffffffff-0000-4000-8000-000000000095';
    Map<String, Object?> courseDetail({bool canManage = true}) => {'data': {
      'id': course, 'title': 'Grade 4 Math', 'subject': 'Math', 'gradeLevel': '4', 'term': 'Fall', 'teacher': 'Ms. Rivera',
      'canManage': canManage, 'grade': {}, 'mastery': {}, 'standards': [], 'assignments': [],
      'units': [{'id': unitId, 'seq': 1, 'title': 'Fractions', 'summary': null,
        'lessons': [{'id': lessonId, 'title': 'Fraction models', 'standards': [], 'sources': 0, 'approved': true}]}],
    }};
    Map<String, Object?> lessonDetail(String id, {bool canManage = true}) => {'data': {
      'id': id, 'course': 'Grade 4 Math', 'unit': 'Fractions', 'title': 'Fraction models', 'objective': 'Compare parts', 'content': 'Draw equal parts.',
      'standards': [], 'sources': [], 'christieSkills': [], 'assignments': [], 'mastery': {}, 'canManage': canManage,
    }};
    Map<String, Object?> body(http.Request r) => jsonDecode(r.body) as Map<String, Object?>;

    testWidgets('a teacher shares a unit and a lesson from Courses; matching words are confirmed before the retry', (tester) async {
      final fake = FakeServer({
        'GET /api/learning/courses/$course': (_) => courseDetail(),
        'GET /api/learning/lessons/$lessonId': (_) => lessonDetail(lessonId),
        'POST /api/materials': (r) => body(r)['sourceId'] == unitId && body(r)['confirmNotStudents'] == false
            ? http.Response(jsonEncode({'error': 'may_mention_students', 'words': ['Lincoln']}), 409)
            : {'data': {'id': unitMat, 'version': 1}},
      });
      await launch(tester, fake);
      await openTab(tester, 'Courses');
      await tester.tap(find.text('Open course'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Share with colleagues'));
      await tester.pumpAndSettle();
      expect(find.textContaining('see this unit and its lessons'), findsOneWidget);
      await tester.enterText(find.widgetWithText(TextField, 'A note for colleagues (optional)'), '  Worked well  ');
      await tester.tap(find.widgetWithText(FilledButton, 'Share'));
      await tester.pumpAndSettle();
      expect(find.text('Does this mention a student?'), findsOneWidget);
      expect(find.textContaining('match students in the district: Lincoln.'), findsOneWidget);
      await tester.tap(find.text('Edit first'));
      await tester.pumpAndSettle();
      expect(fake.sent('POST', '/api/materials'), hasLength(1));
      expect(find.text('Shared with colleagues.'), findsNothing);

      await tester.tap(find.text('Share with colleagues'));
      await tester.pumpAndSettle();
      await tester.enterText(find.widgetWithText(TextField, 'A note for colleagues (optional)'), 'Worked well');
      await tester.tap(find.widgetWithText(FilledButton, 'Share'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('They aren\'t students: share'));
      await tester.pumpAndSettle();
      expect(find.text('Shared with colleagues.'), findsOneWidget);
      final shares = fake.sent('POST', '/api/materials').map(body).toList();
      expect(shares, [
        {'kind': 'unit', 'sourceId': unitId, 'summary': 'Worked well', 'confirmNotStudents': false},
        {'kind': 'unit', 'sourceId': unitId, 'summary': 'Worked well', 'confirmNotStudents': false},
        {'kind': 'unit', 'sourceId': unitId, 'summary': 'Worked well', 'confirmNotStudents': true},
      ]);

      await tester.tap(find.text('Fraction models'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Share with colleagues'));
      await tester.pumpAndSettle();
      expect(find.textContaining('see this lesson and can copy it'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'Share'));
      await tester.pumpAndSettle();
      expect(body(fake.sent('POST', '/api/materials').last), {'kind': 'lesson', 'sourceId': lessonId, 'summary': null, 'confirmNotStudents': false});
      expect(find.text('Shared with colleagues.'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('APP-03 Courses opens a separate draft only after confirmation', (tester) async {
      const id = 'ffffffff-0000-4000-8000-000000000096';
      final fake = FakeServer({
        'GET /api/learning/courses/$course': (_) => courseDetail(),
        'GET /api/learning/lessons/$lessonId': (_) => lessonDetail(lessonId),
        'POST /api/drafts': (_) => {'data': {'id': id, 'version': 1}},
        'GET /api/drafts/$id': (_) => {'data': {
          'id': id, 'kind': 'lesson', 'title': 'Fraction models', 'subject': 'Math', 'gradeLevel': '4', 'version': 1,
          'body': {'title': 'Fraction models', 'objective': 'Compare parts', 'content': 'Draw equal parts.', 'standards': [], 'sources': []},
          'editors': [{'user_id': 'u-t', 'name': 'Ms. Rivera', 'school': 'Maple Elementary'}], 'revisions': [],
        }},
      });
      await launch(tester, fake);
      await openTab(tester, 'Courses');
      await tester.tap(find.text('Open course'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Fraction models'));
      await tester.pumpAndSettle();
      final action = find.text('Co-write with colleagues');
      await tester.ensureVisible(action);
      expect(tester.getSize(find.ancestor(of: action, matching: find.bySubtype<OutlinedButton>())).height, greaterThanOrEqualTo(44));
      await tester.tap(action);
      await tester.pumpAndSettle();
      expect(find.textContaining('The course stays unchanged'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(fake.sent('POST', '/api/drafts'), isEmpty);
      await tester.tap(action);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Start draft'));
      await tester.pumpAndSettle();
      expect(body(fake.sent('POST', '/api/drafts').single), {'from': 'lesson', 'sourceId': lessonId});
      expect(find.widgetWithText(TextFormField, 'Draw equal parts.'), findsOneWidget);
      expect(find.text('Writing together: Ms. Rivera (Maple Elementary)'), findsOneWidget);
      expect(fake.sent('POST', '/api/materials'), isEmpty);
      expect(fake.sent('POST', '/api/drafts/$id/editors'), isEmpty);
      expect(fake.sent('PATCH', '/api/learning/lessons/$lessonId'), isEmpty);
    });

    for (final offline in [false, true]) {
      testWidgets('APP-03 failed lesson draft stays on the lesson (offline: $offline)', (tester) async {
        final fake = FakeServer({
          'GET /api/learning/lessons/$lessonId': (_) => lessonDetail(lessonId),
          'POST /api/drafts': (_) {
            if (offline) throw http.ClientException('offline');
            return http.Response('{"error":"lesson_not_found"}', 404);
          },
        });
        final app = await launch(tester, fake);
        await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: LessonScreen(lessonId: lessonId))));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Co-write with colleagues'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Start draft'));
        await tester.pumpAndSettle();
        expect(find.textContaining(offline ? 'Check your co-written drafts' : 'This lesson is no longer available.'), findsOneWidget);
        expect(find.text('Co-write with colleagues'), findsOneWidget);
        expect(fake.sent('POST', '/api/drafts'), hasLength(1));
        expect(fake.requests.where((r) => r.url.path.startsWith('/api/drafts/')), isEmpty);
      });
    }

    testWidgets('a share whose answer never arrives says it may have been saved', (tester) async {
      final fake = FakeServer({
        'GET /api/learning/lessons/$lessonId': (_) => lessonDetail(lessonId),
        'POST /api/materials': (_) => http.Response('{"error":"unavailable"}', 503),
      });
      final app = await launch(tester, fake);
      await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: LessonScreen(lessonId: lessonId))));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Share with colleagues'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Share'));
      await tester.pumpAndSettle();
      expect(find.text('We couldn\'t confirm whether it was shared. Check Shared materials before trying again.'), findsOneWidget);
      expect(fake.sent('POST', '/api/materials'), hasLength(1));
    });

    testWidgets('only a teacher who manages the course is offered Share with colleagues, never a pupil', (tester) async {
      final manager = FakeServer({'GET /api/learning/lessons/$lessonId': (_) => lessonDetail(lessonId)});
      final app0 = await launch(tester, manager);
      await tester.pumpWidget(AppScope(controller: app0, child: const MaterialApp(home: LessonScreen(lessonId: lessonId))));
      await tester.pumpAndSettle();
      expect(find.text('Share with colleagues'), findsOneWidget);

      final pupil = FakeServer({'GET /api/learning/lessons/$lessonId': (_) => lessonDetail(lessonId)}, role: 'pupil');
      final app = await launch(tester, pupil);
      await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: LessonScreen(lessonId: lessonId))));
      await tester.pumpAndSettle();
      expect(find.text('Draw equal parts.'), findsOneWidget);
      expect(find.text('Share with colleagues'), findsNothing);
      expect(find.text('Co-write with colleagues'), findsNothing);

      final teacher = FakeServer({
        'GET /api/learning/courses/$course': (_) => courseDetail(canManage: false),
        'GET /api/learning/lessons/$lessonId': (_) => lessonDetail(lessonId, canManage: false),
      });
      final app2 = await launch(tester, teacher);
      await tester.pumpWidget(AppScope(controller: app2, child: const MaterialApp(home: CourseScreen(courseId: course, title: 'Grade 4 Math'))));
      await tester.pumpAndSettle();
      expect(find.text('Unit 1: Fractions'), findsOneWidget);
      expect(find.text('Share with colleagues'), findsNothing);
      expect(find.text('Co-write with colleagues'), findsNothing);
      await tester.tap(find.text('Fraction models'));
      await tester.pumpAndSettle();
      expect(find.text('Share with colleagues'), findsNothing);
      expect(find.text('Co-write with colleagues'), findsNothing);
      expect([...pupil.requests, ...teacher.requests].where((r) => r.method != 'GET' && r.url.path.startsWith('/api/materials')), isEmpty);
    });

    testWidgets('a teacher copies a shared lesson into a unit, stops sharing their own unit, and an unconfirmed copy says so', (tester) async {
      final lesson = <String, Object?>{'id': lessonMat, 'kind': 'lesson', 'title': 'Fraction models', 'subject': 'Math', 'grade_level': '4',
        'status': 'shared', 'version': 1, 'author': 'Teacher Example', 'school': 'Example School', 'mine': false, 'copies': 2};
      final unit = <String, Object?>{...lesson, 'id': unitMat, 'kind': 'unit', 'title': 'My fraction unit', 'mine': true, 'copies': 0};
      final fake = FakeServer({
        'GET /api/network/colleagues': (_) => {'data': {'colleagues': [], 'schools': []}},
        'GET /api/network/groups': (_) => {'data': []},
        'GET /api/materials': (r) => {'data': [r.url.queryParameters['kind'] == 'unit' ? unit : lesson]},
        'GET /api/learning/courses/$course': (_) => courseDetail(),
        'GET /api/learning/lessons/$copiedLesson': (_) => lessonDetail(copiedLesson),
        'POST /api/materials/$lessonMat/copy': (_) => {'data': {'kind': 'lesson', 'id': copiedLesson, 'lessonIds': [copiedLesson]}},
        'POST /api/materials/$unitMat/copy': (_) => http.Response('{"error":"unavailable"}', 503),
        'POST /api/materials/$unitMat/withdraw': (_) => {'data': {'withdrawn': true}},
        'GET /api/coaching/plans': (_) => {'data': []},
        'GET /api/coaching/library': (_) => {'data': []},
      });
      await launch(tester, fake);
      await openTab(tester, 'School day');
      await tester.tap(find.text('Colleagues'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Browse shared materials'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Teacher Example, Example School · Version 1 · copied 2×'), findsOneWidget);
      expect(find.text('Stop sharing'), findsNothing); // not mine
      await tester.tap(find.text('Copy to my course'));
      await tester.pumpAndSettle();
      expect(find.text('Copy “Fraction models”'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'Copy'));
      await tester.pumpAndSettle();
      expect(find.text('Choose a unit (or add one to the course first).'), findsOneWidget);
      expect(fake.sent('POST', '/api/materials/$lessonMat/copy'), isEmpty);
      await tester.tap(find.text('Into unit'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Unit 1: Fractions').last);
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Copy'));
      await tester.pumpAndSettle();
      expect(body(fake.sent('POST', '/api/materials/$lessonMat/copy').single), {'courseId': course, 'unitId': unitId});
      expect(find.text('Copied into your course as a draft.'), findsOneWidget);
      expect(find.text('Draw equal parts.'), findsOneWidget); // opened the new draft lesson
      await tester.pageBack();
      await tester.pumpAndSettle();

      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Units').last);
      await tester.pumpAndSettle();
      expect(find.textContaining('You, Example School'), findsOneWidget);
      await tester.tap(find.text('Copy to my course'));
      await tester.pumpAndSettle();
      expect(find.text('Into unit'), findsNothing);
      await tester.tap(find.widgetWithText(FilledButton, 'Copy'));
      await tester.pumpAndSettle();
      expect(body(fake.sent('POST', '/api/materials/$unitMat/copy').single), {'courseId': course}); // never a unitId for a unit
      expect(find.text('We couldn\'t confirm whether it was copied. Check your course before trying again.'), findsOneWidget);

      final listed = fake.sent('GET', '/api/materials').length;
      await tester.tap(find.text('Stop sharing'));
      await tester.pumpAndSettle();
      expect(find.text('Colleagues won\'t see it any more. Copies they already made stay theirs.'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(fake.sent('POST', '/api/materials/$unitMat/withdraw'), isEmpty);
      await tester.tap(find.text('Stop sharing'));
      await tester.pumpAndSettle();
      await tester.tap(find.descendant(of: find.byType(AlertDialog), matching: find.text('Stop sharing')));
      await tester.pumpAndSettle();
      expect(fake.sent('POST', '/api/materials/$unitMat/withdraw'), hasLength(1));
      expect(find.text('No longer shared.'), findsOneWidget);
      expect(fake.sent('GET', '/api/materials').length, greaterThan(listed));

      // Coaching kinds are copied into plans from the coaching library (POST /api/coaching/library/:id/copy).
      await tester.tap(find.text('Open the coaching library'));
      await tester.pumpAndSettle();
      expect(find.text('Coaching library'), findsOneWidget);
      expect(fake.sent('GET', '/api/coaching/library'), hasLength(1));
      expect(tester.takeException(), isNull);
    });
  });

  testWidgets('classes: first attendance after arrival uses the verified handoff endpoint', (tester) async {
    final fake = FakeServer({
      'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 1, 'to_grade': 0, 'open_assignments': 0, 'absences_7d': 0}},
      'GET /api/rosters': (_) => {'data': [{'student_id': ada, 'student_name': 'Ada Lovelace'}]},
      'GET /api/attendance': (_) => {'data': []},
      'GET /api/arrival/today': (_) => {'data': [
        {'id': 'handoff-1', 'student_id': ada, 'method': 'bus', 'status': 'received'},
      ]},
      'POST /api/arrival/handoffs/handoff-1/first-attendance': (_) => {'data': {'id': 'attendance-1', 'status': 'present'}},
    });
    await launch(tester, fake);
    await openTab(tester, 'Classes');
    await tester.tap(find.text('Present').last);
    await tester.pumpAndSettle();
    final request = fake.sent('POST', '/api/arrival/handoffs/handoff-1/first-attendance').single;
    expect(jsonDecode(request.body), {'status': 'present'});
    expect(fake.sent('POST', '/api/attendance'), isEmpty);
  });


  testWidgets('HO-03: a teacher opens emergency access for a learner and sees what to do and who to call', (tester) async {
    final fake = FakeServer({
      'GET /api/learning/courses/$course': (_) => {'data': {
        'id': course, 'title': 'Grade 4 Math', 'subject': 'Math', 'gradeLevel': '4', 'term': 'Fall', 'teacher': 'Ms. Rivera',
        'canManage': true, 'grade': {}, 'mastery': {}, 'standards': [], 'units': [], 'assignments': [],
      }},
      'GET /api/health/courses/$course/learners': (_) => {'data': [{'id': ada, 'name': 'Ada Lovelace'}]},
      'POST /api/health/students/$ada/emergency-access': (_) => {'data': {'grantId': 'g1', 'expiresAt': DateTime.now().add(const Duration(minutes: 30)).toIso8601String(), 'newlyOpened': true}},
      'GET /api/health/students/$ada/emergency': (_) => {'data': {
        'cards': [{'id': 'cp1', 'student': 'Ada Lovelace', 'planType': 'allergy', 'conditionName': 'Severe peanut allergy', 'whatToDo': 'Use her EpiPen, call 911.', 'medicineLocation': 'Nurse\'s office'}],
        'contacts': [{'name': 'Pat Parent', 'relationship': 'parent', 'phone': '+15555550101', 'kind': 'guardian'}]}},
    });
    await launch(tester, fake);
    await openTab(tester, 'Courses');
    await tester.tap(find.text('Open course'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Open emergency access'), 200);
    await tester.tap(find.text('Open emergency access'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'What\'s happening'), 'Her lips are swelling');
    await tester.tap(find.widgetWithText(FilledButton, 'Open emergency access'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/health/students/$ada/emergency-access').single.body), {'reason': 'Her lips are swelling'});
    expect(find.text('Emergency health information'), findsOneWidget);
    expect(find.text('Ada Lovelace: Severe peanut allergy'), findsOneWidget);
    expect(find.text('+15555550101'), findsOneWidget);
  });
}
