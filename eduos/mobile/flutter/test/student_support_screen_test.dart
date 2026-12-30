import 'dart:async';
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/main.dart';
import 'package:eduos_mobile_branding/ui/screens/student_support_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'operations_screens_test.dart' show meRole;

const _server = 'https://eduos.example.test';
const _student = {
  'id': 's1',
  'displayName': 'Learner One',
  'schoolId': 'school-1'
};

class _FakeApi {
  _FakeApi(this.role, {this.activePlans = const [], this.referrals = const [], this.twoStudents = false});
  final String role;
  final List<Map<String, Object?>> activePlans;
  final List<Map<String, Object?>> referrals;
  final bool twoStudents;
  List<Map<String, Object?>> sessionRows = const [];
  final List<Map<String, Object?>> teams = const [
    {
      'id': 'team-1',
      'name': 'Student support',
      'teamType': 'mtss',
      'members': []
    }
  ];
  final List<Map<String, Object?>> staff = const [
    {
      'id': 'staff-1',
      'displayName': 'Staff Two',
      'role': 'teacher',
      'schoolId': 'school-1'
    }
  ];
  String? responseError;
  /// Students who have left this person's list.
  final gone = <String>{};
  /// Answers a request itself, or throws like a lost connection; null lets it through.
  Future<http.Response?> Function(http.Request request)? intercept;
  final requests = <http.Request>[];

  http.Client client() => MockClient((request) async {
        requests.add(request);
        final key = '${request.method} ${request.url.path}';
        final answered = await intercept?.call(request);
        if (answered != null) return answered;
        if (responseError != null &&
            (request.method == 'POST' || request.method == 'PATCH')) {
          return http.Response('{"error":"$responseError"}',
              responseError == 'forbidden' ? 403 : 409);
        }
        Object? data;
        if (key == 'GET /api/me') {
          data = {
            'userId': 'user-1',
            'displayName': 'Staff One',
            ...meRole(role),
            'districtId': 'district-1',
            'schoolId': 'school-1'
          };
        } else if (key == 'GET /api/branding/current') {
          data = {
            'data': {
              'school': {'name': 'Maple'},
              'branding': {}
            }
          };
        } else if (key == 'GET /api/safety/status') {
          data = {
            'data': {'incidents': [], 'canInitiate': false, 'canLead': false}
          };
        } else if (key == 'GET /api/notifications') {
          data = {
            'data': {'unread': 0, 'items': []}
          };
        } else if (key == 'GET /api/staff-management') {
          data = {
            'data': {
              'absences': [],
              'coverage': [],
              'shifts': [],
              'staffing': []
            }
          };
        } else if (key == 'GET /api/interventions/teams') {
          data = {'data': teams};
        } else if (key == 'GET /api/interventions/referrals') {
          data = {'data': referrals};
        } else if (key == 'GET /api/interventions/plans') {
          data = {'data': activePlans};
        } else if (request.method == 'GET' &&
            request.url.path.endsWith('/sessions')) {
          data = {'data': sessionRows};
        } else if (key == 'GET /api/interventions/people') {
          data = {
            'data': {
              'students': [
                if (!gone.contains('s1')) _student,
                if (twoStudents && !gone.contains('s2'))
                  {
                    'id': 's2',
                    'displayName': 'Learner Two',
                    'schoolId': 'school-1'
                  }
              ],
              'staff': staff
            }
          };
        } else if (key == 'GET /api/schools') {
          data = {
            'data': [
              {'id': 'school-1', 'name': 'Maple', 'status': 'active'}
            ]
          };
        } else if (key == 'GET /api/interventions/case-notes') {
          data = {
            'data': [
              {'note': request.url.queryParameters['studentId'] == 's2' ? 'Second student note' : 'First student note'}
            ]
          };
        } else if (request.method == 'POST' || request.method == 'PATCH') {
          data = {'data': {}};
        } else {
          return http.Response('{"error":"not_found"}', 404);
        }
        return http.Response(
            jsonEncode(data), request.method == 'POST' ? 201 : 200);
      });
}

Future<void> _launch(WidgetTester tester, _FakeApi fake,
    {bool direct = false,
    bool skipStaffing = false,
    bool guidance = false}) async {
  tester.view.physicalSize = const Size(800, 2800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final store = MemoryKeyValueStore();
  final sessions = SessionStore(store);
  await sessions.saveServer(Uri.parse(_server));
  await sessions.save(Session(
      serverUrl: Uri.parse(_server),
      token: 'token',
      csrfToken: 'csrf',
      expiresAt: DateTime.now().add(const Duration(hours: 1))));
  final app = AppController(
      store: store, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(direct
      ? AppScope(
          controller: app,
          child: const MaterialApp(home: StudentSupportScreen()))
      : EduOsApp(controller: app));
  await tester.pumpAndSettle();
  if (direct || skipStaffing) return;
  if (guidance) {
    await tester.tap(find.text('Counseling').last);
    await tester.pumpAndSettle();
    return;
  }
  if (find.text('Staffing').evaluate().isEmpty) {
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
  }
  await tester.tap(find.text('Staffing').last);
  await tester.pumpAndSettle();
  await tester.tap(find.text('Open student support'));
  await tester.pumpAndSettle();
}

Future<void> _selectStudent(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('referral-student-picker')));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Learner One').last);
  await tester.pumpAndSettle();
}

Future<void> _selectPlanStudent(WidgetTester tester) async {
  await tester.ensureVisible(find.byKey(const Key('plan-student-picker')));
  await tester.tap(find.byKey(const Key('plan-student-picker')));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Learner One').last);
  await tester.pumpAndSettle();
}

const _notesPath = '/api/interventions/case-notes';
final _notePicker = find.byKey(const Key('case-note-student-picker'));
final _noteField = find.byKey(const Key('case-note-text'));
const _noteEnded =
    'Your access to that student\'s case notes has ended. The notes and any draft were cleared from this screen.';

String _textIn(WidgetTester tester, Finder field) =>
    tester.widget<TextField>(field).controller!.text;

String? _pickedStudent(WidgetTester tester) => tester
    .state<FormFieldState<String>>(_notePicker)
    .value;

Future<void> _typeNote(WidgetTester tester, String text) async {
  await tester.ensureVisible(_noteField);
  await tester.enterText(_noteField, text);
  await tester.pump();
}

Future<void> _pickNoteStudent(WidgetTester tester, String name) async {
  await tester.ensureVisible(_notePicker);
  await tester.tap(_notePicker);
  await tester.pumpAndSettle();
  await tester.tap(find.text(name).last);
  await tester.pumpAndSettle();
}

Future<void> _saveNote(WidgetTester tester) async {
  // An earlier message must not cover the button.
  ScaffoldMessenger.of(tester.element(_noteField)).clearSnackBars();
  await tester.pumpAndSettle();
  await tester.ensureVisible(find.text('Save confidential note'));
  await tester.tap(find.text('Save confidential note'));
  await tester.pumpAndSettle();
}

/// Loads the screen again, as a change anywhere on it does.
Future<void> _reloadScreen(WidgetTester tester, {String status = 'open'}) async {
  final filter = find.byKey(const Key('referral-status-filter'));
  await tester.ensureVisible(filter);
  await tester.tap(filter);
  await tester.pumpAndSettle();
  await tester.tap(find.text(status).last);
  await tester.pumpAndSettle();
}

List<Object?> _savedNotes(_FakeApi fake) => [
      for (final request in fake.requests)
        if (request.method == 'POST' && request.url.path == _notesPath)
          jsonDecode(request.body)
    ];

void main() {
  testWidgets('staffing opens teams and submits a referral without empty keys',
      (tester) async {
    final fake = _FakeApi('teacher');
    await _launch(tester, fake);
    expect(find.text('Student support'), findsWidgets);
    expect(find.text('Support teams'), findsOneWidget);
    await tester.tap(find.byKey(const Key('referral-student-picker')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Learner One').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('referral-description')),
        'Need help with classwork');
    expect(
        tester
            .widget<FilledButton>(find.byKey(const Key('submit-referral')))
            .onPressed,
        isNotNull);
    await tester.tap(find.byKey(const Key('submit-referral')));
    await tester.pumpAndSettle();
    final request = fake.requests.firstWhere((item) =>
        item.method == 'POST' &&
        item.url.path == '/api/interventions/referrals');
    final body = jsonDecode(request.body) as Map<String, Object?>;
    expect(body, {
      'studentId': 's1',
      'category': 'academic',
      'urgency': 'routine',
      'description': 'Need help with classwork'
    });
    expect(body.values, isNot(contains('')));
    expect(
        fake.requests
            .any((item) => item.url.path == '/api/interventions/case-notes'),
        isFalse);
  });

  testWidgets('counselor guidance opens confidential case notes',
      (tester) async {
    final fake = _FakeApi('counselor');
    await _launch(tester, fake, guidance: true);
    await tester.drag(find.byType(ListView).last, const Offset(0, -2000));
    await tester.pumpAndSettle();
    expect(find.text('Confidential counselor case notes'), findsOneWidget);
    expect(
        fake.requests
            .any((item) => item.url.path == '/api/interventions/case-notes'),
        isTrue);
  });

  testWidgets('case note picker reloads notes for the selected student', (tester) async {
    final fake = _FakeApi('counselor', twoStudents: true);
    await _launch(tester, fake, direct: true);
    expect(find.text('First student note'), findsOneWidget);
    final picker = find.byKey(const Key('case-note-student-picker'));
    await tester.ensureVisible(picker);
    await tester.tap(picker);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Learner Two').last);
    await tester.pumpAndSettle();
    expect(fake.requests.any((request) =>
        request.method == 'GET' &&
        request.url.path == '/api/interventions/case-notes' &&
        request.url.queryParameters['studentId'] == 's2'), isTrue);
    expect(find.text('Second student note'), findsOneWidget);
    expect(find.text('First student note'), findsNothing);
  });

  testWidgets('logged session renders camelCase kind and date', (tester) async {
    final fake = _FakeApi('principal', activePlans: [
      {'id': 'plan-1', 'tier': 1, 'status': 'active', 'goals': 'Weekly check-in'}
    ])..sessionRows = [
        {
          'id': 'session-1',
          'sessionKind': 'family_check_in',
          'startedAt': '2026-12-03T14:00:00.000Z'
        }
      ];
    await _launch(tester, fake, direct: true);
    await tester.ensureVisible(find.text('family check in'));
    expect(find.text('family check in'), findsOneWidget);
    expect(find.text('2026-12-03'), findsWidgets);
    expect(find.textContaining('undefined'), findsNothing);
    expect(find.textContaining('Invalid date'), findsNothing);
  });

  testWidgets('counselor case note posts only required keys', (tester) async {
    final fake = _FakeApi('counselor');
    await _launch(tester, fake, direct: true);
    final studentPicker = find.byKey(const Key('case-note-student-picker'));
    await tester.ensureVisible(studentPicker);
    await tester.tap(studentPicker);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Learner One').last);
    await tester.pumpAndSettle();
    expect(
        tester
            .widget<DropdownButtonFormField<String>>(studentPicker)
            .initialValue,
        's1');
    final noteField = find.byKey(const Key('case-note-text'));
    await tester.ensureVisible(noteField);
    await tester.enterText(noteField, 'Confidential support note');
    await tester.pump();
    expect(
        tester.widget<TextField>(find.byKey(const Key('case-note-text')))
            .controller?.text,
        'Confidential support note');
    await tester.ensureVisible(find.text('Save confidential note'));
    expect(
        tester.widget<FilledButton>(
            find.widgetWithText(FilledButton, 'Save confidential note')).onPressed,
        isNotNull);
    await tester.tap(find.text('Save confidential note'));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) =>
        item.method == 'POST' &&
        item.url.path == '/api/interventions/case-notes');
    expect(jsonDecode(request.body), {
      'studentId': 's1',
      'note': 'Confidential support note'
    });
  });

  testWidgets(
      'active plan sessions reject invalid time and send UTC timestamps without empty summary',
      (tester) async {
    final fake = _FakeApi('teacher', activePlans: [
      {
        'id': 'plan-1',
        'tier': 1,
        'status': 'active',
        'goals': 'Weekly check-in'
      },
    ]);
    await _launch(tester, fake);
    final start = DateTime.utc(2026, 12, 3, 14);
    await tester.enterText(
        find.byKey(const Key('session-start-plan-1')), start.toIso8601String());
    await tester.enterText(
        find.byKey(const Key('session-end-plan-1')), start.toIso8601String());
    await tester.tap(find.text('Log session'));
    await tester.pumpAndSettle();
    expect(
        fake.requests.where((request) =>
            request.method == 'POST' && request.url.path.endsWith('/sessions')),
        isEmpty);
    await tester.enterText(find.byKey(const Key('session-end-plan-1')),
        start.add(const Duration(hours: 1)).toIso8601String());
    await tester.tap(find.text('Log session'));
    await tester.pumpAndSettle();
    final request = fake.requests.firstWhere(
        (item) => item.method == 'POST' && item.url.path.endsWith('/sessions'));
    expect(request.url.path, '/api/interventions/plans/plan-1/sessions');
    final body = jsonDecode(request.body) as Map<String, Object?>;
    expect(body['startedAt'], '2026-12-03T14:00:00.000Z');
    expect(body['endedAt'], '2026-12-03T15:00:00.000Z');
    expect(body.containsKey('summary'), isFalse);
  });

  for (final role in [
    'principal',
    'teacher',
    'vice_principal',
    'nurse',
    'superintendent'
  ]) {
    testWidgets('$role never builds or requests counselor case notes',
        (tester) async {
      final fake = _FakeApi(role);
      await _launch(tester, fake, direct: true);
      expect(find.text('Confidential counselor case notes'), findsNothing);
      expect(
          fake.requests.any(
              (request) => request.url.path == '/api/interventions/case-notes'),
          isFalse);
    });
  }

  testWidgets('status filter requests the selected status', (tester) async {
    final fake = _FakeApi('teacher');
    await _launch(tester, fake);
    await tester.ensureVisible(find.byKey(const Key('referral-status-filter')));
    await tester.tap(find.byKey(const Key('referral-status-filter')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('open').last);
    await tester.pumpAndSettle();
    expect(
        fake.requests.any((request) =>
            request.url.path == '/api/interventions/referrals' &&
            request.url.queryParameters['status'] == 'open'),
        isTrue);
  });

  testWidgets('inactive team rename and archive send only changed keys',
      (tester) async {
    final fake = _FakeApi('principal');
    await _launch(tester, fake);
    expect(find.text('Rename team'), findsOneWidget);
    await tester.tap(find.text('Rename team'));
    await tester.pumpAndSettle();
    final rename = fake.requests.lastWhere((request) =>
        request.method == 'PATCH' &&
        request.url.path == '/api/interventions/teams/team-1');
    expect(jsonDecode(rename.body), {'name': 'Student support'});
    await tester.tap(find.text('Archive team'));
    await tester.pumpAndSettle();
    final archive = fake.requests.lastWhere((request) =>
        request.method == 'PATCH' &&
        request.url.path == '/api/interventions/teams/team-1');
    expect(jsonDecode(archive.body), {'status': 'inactive'});
  });

  testWidgets('teams render and principal creates without null or school keys',
      (tester) async {
    final fake = _FakeApi('principal');
    await _launch(tester, fake);
    expect(find.text('Student support'), findsWidgets);
    await tester.enterText(
        find.byKey(const Key('create-team-name')), 'Attendance team');
    await tester.ensureVisible(find.text('Create team'));
    expect(
        tester
            .widget<TextField>(find.byKey(const Key('create-team-name')))
            .controller
            ?.text,
        'Attendance team');
    expect(
        tester
            .widget<FilledButton>(
                find.widgetWithText(FilledButton, 'Create team'))
            .onPressed,
        isNotNull);
    await tester.tap(find.text('Create team'));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) =>
        item.method == 'POST' && item.url.path == '/api/interventions/teams');
    expect(jsonDecode(request.body),
        {'name': 'Attendance team', 'teamType': 'mtss'});
  });

  testWidgets('superintendent team create includes selected school only',
      (tester) async {
    final fake = _FakeApi('superintendent');
    await _launch(tester, fake);
    await tester.enterText(
        find.byKey(const Key('create-team-name')), 'District team');
    final schoolPicker = find.byWidgetPredicate((widget) =>
        widget is DropdownButtonFormField<String> &&
        widget.decoration.labelText == 'School');
    await tester.tap(schoolPicker);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Maple').last);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Create team'));
    await tester.tap(find.text('Create team'));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) =>
        item.method == 'POST' && item.url.path == '/api/interventions/teams');
    expect(jsonDecode(request.body),
        {'name': 'District team', 'teamType': 'mtss', 'schoolId': 'school-1'});
  });

  testWidgets('adding a member posts userId and teamRole', (tester) async {
    final fake = _FakeApi('principal');
    await _launch(tester, fake, direct: true);
    final memberPicker = find.byWidgetPredicate((widget) =>
        widget is DropdownButtonFormField<String> &&
        widget.decoration.labelText == 'Add staff member');
    await tester.ensureVisible(memberPicker);
    await tester.tap(memberPicker);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Staff Two').last);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Add member'));
    await tester.tap(find.text('Add member'));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) =>
        item.method == 'POST' &&
        item.url.path == '/api/interventions/teams/team-1/members');
    expect(
        jsonDecode(request.body), {'userId': 'staff-1', 'teamRole': 'member'});
  });

  testWidgets(
      'assignment requires an assignee and posts only assignment fields',
      (tester) async {
    final fake = _FakeApi('principal', referrals: [
      {
        'id': 'ref-1',
        'category': 'academic',
        'urgency': 'routine',
        'description': 'Help',
        'status': 'open'
      }
    ]);
    await _launch(tester, fake);
    final next = find.byKey(const Key('referral-next-ref-1'));
    await tester.ensureVisible(next);
    await tester.tap(next);
    await tester.pumpAndSettle();
    await tester.tap(find.text('assigned').last);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Update referral'));
    await tester.tap(find.text('Update referral'));
    await tester.pumpAndSettle();
    expect(find.text('Choose an assignee.'), findsOneWidget);
    expect(
        fake.requests.where((item) =>
            item.method == 'PATCH' &&
            item.url.path == '/api/interventions/referrals/ref-1'),
        isEmpty);
    final assignee = find.byKey(const Key('referral-assignee-ref-1'));
    await tester.ensureVisible(assignee);
    await tester.tap(assignee);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Staff Two').last);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Update referral'));
    await tester.tap(find.text('Update referral'));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) =>
        item.method == 'PATCH' &&
        item.url.path == '/api/interventions/referrals/ref-1');
    expect(jsonDecode(request.body),
        {'status': 'assigned', 'assignedTo': 'staff-1'});
    await tester.ensureVisible(next);
    await tester.tap(next);
    await tester.pumpAndSettle();
    await tester.tap(find.text('triaged').last);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Update referral'));
    await tester.tap(find.text('Update referral'));
    await tester.pumpAndSettle();
    final followup = fake.requests.lastWhere((item) =>
        item.method == 'PATCH' &&
        item.url.path == '/api/interventions/referrals/ref-1');
    expect(jsonDecode(followup.body), {'status': 'triaged'});
  });

  testWidgets('teacher cannot choose or submit assigned status', (tester) async {
    final fake = _FakeApi('teacher', referrals: [
      {
        'id': 'ref-1',
        'category': 'academic',
        'urgency': 'routine',
        'description': 'Help',
        'status': 'open'
      }
    ]);
    await _launch(tester, fake);
    final next = find.byKey(const Key('referral-next-ref-1'));
    await tester.ensureVisible(next);
    await tester.tap(next);
    await tester.pumpAndSettle();
    expect(find.text('assigned'), findsNothing);
    expect(find.byKey(const Key('referral-assignee-ref-1')), findsNothing);
    await tester.tap(find.text('Update referral'));
    await tester.pumpAndSettle();
    expect(fake.requests.where((item) =>
        item.method == 'PATCH' &&
        item.url.path == '/api/interventions/referrals/ref-1'), isEmpty);
  });

  for (final terminal in ['resolved', 'closed', 'declined']) {
    testWidgets('$terminal requires an outcome then sends outcomeNote',
        (tester) async {
      final sourceStatus = terminal == 'declined' ? 'open' : 'in_progress';
      final fake = _FakeApi('principal', referrals: [
        {
          'id': 'ref-1',
          'category': 'academic',
          'urgency': 'routine',
          'description': 'Help',
          'status': sourceStatus
        }
      ]);
      await _launch(tester, fake);
      final next = find.byKey(const Key('referral-next-ref-1'));
      await tester.ensureVisible(next);
      await tester.tap(next);
      await tester.pumpAndSettle();
      await tester.tap(find.text(terminal).last);
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Update referral'));
      await tester.tap(find.text('Update referral'));
      await tester.pumpAndSettle();
      expect(find.text('Add an outcome before this change.'), findsOneWidget);
      expect(
          fake.requests.where((item) =>
              item.method == 'PATCH' &&
              item.url.path == '/api/interventions/referrals/ref-1'),
          isEmpty);
      await tester.enterText(
          find.byKey(const Key('referral-outcome-ref-1')), 'Support completed');
      await tester.ensureVisible(find.text('Update referral'));
      await tester.tap(find.text('Update referral'));
      await tester.pumpAndSettle();
      final request = fake.requests.lastWhere((item) =>
          item.method == 'PATCH' &&
          item.url.path == '/api/interventions/referrals/ref-1');
      expect(jsonDecode(request.body),
          {'status': terminal, 'outcomeNote': 'Support completed'});
    });
  }

  testWidgets('an outcome typed for one referral is never sent for another', (tester) async {
    final fake = _FakeApi('principal', referrals: [
      for (final id in ['ref-1', 'ref-2'])
        {'id': id, 'category': 'academic', 'urgency': 'routine', 'description': 'Help $id', 'status': 'in_progress'}
    ]);
    await _launch(tester, fake);
    Iterable<http.Request> patches() => fake.requests.where((r) => r.method == 'PATCH');
    final first = find.byKey(const Key('referral-outcome-ref-1'));
    // Both referrals start on the next status, "resolved", which needs an outcome.
    await tester.ensureVisible(first);
    await tester.enterText(first, 'About the first student');
    final updateSecond = find.text('Update referral').at(1);
    await tester.ensureVisible(updateSecond);
    await tester.tap(updateSecond);
    await tester.pumpAndSettle();
    expect(find.text('Add an outcome before this change.'), findsOneWidget);
    expect(patches(), isEmpty);
    final updateFirst = find.text('Update referral').first;
    await tester.ensureVisible(updateFirst);
    await tester.tap(updateFirst);
    await tester.pumpAndSettle();
    expect(patches().single.url.path, '/api/interventions/referrals/ref-1');
    expect(jsonDecode(patches().single.body), {'status': 'resolved', 'outcomeNote': 'About the first student'});
    expect(find.text('About the first student'), findsNothing, reason: 'a saved outcome is not kept to be sent again');
  });

  testWidgets('team rename and archive patch only changed keys',
      (tester) async {
    final fake = _FakeApi('principal');
    await _launch(tester, fake);
    final name = find
        .byWidgetPredicate((widget) =>
            widget is TextField && widget.decoration?.labelText == 'Team name')
        .first;
    await tester.enterText(name, 'Updated team');
    await tester.tap(find.text('Rename team'));
    await tester.pumpAndSettle();
    var request = fake.requests.lastWhere((item) =>
        item.method == 'PATCH' &&
        item.url.path == '/api/interventions/teams/team-1');
    expect(jsonDecode(request.body), {'name': 'Updated team'});
    await tester.tap(find.text('Archive team'));
    await tester.pumpAndSettle();
    request = fake.requests.lastWhere((item) =>
        item.method == 'PATCH' &&
        item.url.path == '/api/interventions/teams/team-1');
    expect(jsonDecode(request.body), {'status': 'inactive'});
  });

  testWidgets('plan status patch sends only status', (tester) async {
    final fake = _FakeApi('principal', activePlans: [
      {
        'id': 'plan-1',
        'tier': 1,
        'status': 'active',
        'goals': 'Weekly check-in'
      }
    ]);
    await _launch(tester, fake, direct: true);
    await _selectStudent(tester);
    await _selectPlanStudent(tester);
    await tester.dragUntilVisible(find.text('on hold'),
        find.byType(ListView).last, const Offset(0, -500));
    await tester.tap(find.text('on hold'));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) =>
        item.method == 'PATCH' &&
        item.url.path == '/api/interventions/plans/plan-1');
    expect(jsonDecode(request.body), {'status': 'on_hold'});
  });

  testWidgets('session form is absent for inactive plans', (tester) async {
    final fake = _FakeApi('principal', activePlans: [
      {
        'id': 'plan-1',
        'tier': 1,
        'status': 'on_hold',
        'goals': 'Weekly check-in'
      }
    ]);
    await _launch(tester, fake);
    expect(find.byKey(const Key('session-start-plan-1')), findsNothing);
    expect(find.text('Log session'), findsNothing);
  });

  testWidgets('plan creation posts required values without null or empty keys',
      (tester) async {
    final fake = _FakeApi('principal');
    await _launch(tester, fake);
    await _selectStudent(tester);
    await _selectPlanStudent(tester);
    await tester.enterText(
        find.byWidgetPredicate((widget) =>
            widget is TextField && widget.decoration?.labelText == 'Goals'),
        'Weekly check-in');
    expect(
        tester
            .widget<TextField>(find.byWidgetPredicate((widget) =>
                widget is TextField && widget.decoration?.labelText == 'Goals'))
            .controller
            ?.text,
        'Weekly check-in');
    expect(
        tester
            .widget<DropdownButtonFormField<String>>(
                find.byKey(const Key('plan-student-picker')))
            .initialValue,
        's1');
    await tester.ensureVisible(find.byKey(const Key('create-support-plan')));
    expect(
        tester
            .widget<FilledButton>(find.byKey(const Key('create-support-plan')))
            .onPressed,
        isNotNull);
    await tester.tap(find.byKey(const Key('create-support-plan')));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) =>
        item.method == 'POST' && item.url.path == '/api/interventions/plans');
    final body = jsonDecode(request.body) as Map<String, Object?>;
    expect(body.keys, {
      'studentId',
      'tier',
      'focusArea',
      'goals',
      'startDate',
      'reviewDate',
      'leadUserId'
    });
    expect(body.values, everyElement(isNotNull));
    expect(body.values, isNot(contains('')));
  });

  testWidgets('plan creation blocks a review date before the start date',
      (tester) async {
    final fake = _FakeApi('principal');
    await _launch(tester, fake, direct: true);
    await _selectStudent(tester);
    await _selectPlanStudent(tester);
    await tester.enterText(
        find.byWidgetPredicate((widget) =>
            widget is TextField && widget.decoration?.labelText == 'Goals'),
        'Weekly check-in');
    await tester.tap(find.byKey(const Key('plan-review-date')));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Switch to input'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).last, '01/01/2020');
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const Key('create-support-plan')));
    await tester.tap(find.byKey(const Key('create-support-plan')));
    await tester.pumpAndSettle();
    expect(find.text('Review date must be on or after the start date.'),
        findsOneWidget);
    expect(
        fake.requests.where((item) =>
            item.method == 'POST' &&
            item.url.path == '/api/interventions/plans'),
        isEmpty);
  });

  testWidgets('403 and plan_not_active show friendly errors', (tester) async {
    final forbidden = _FakeApi('teacher')..responseError = 'forbidden';
    await _launch(tester, forbidden, direct: true);
    await _selectStudent(tester);
    await tester.enterText(
        find.byKey(const Key('referral-description')), 'Need help');
    await tester.tap(find.byKey(const Key('submit-referral')));
    await tester.pumpAndSettle();
    expect(
        find.text('Could not save student support changes.'), findsOneWidget);

    final conflict = _FakeApi('teacher', activePlans: [
      {
        'id': 'plan-1',
        'tier': 1,
        'status': 'active',
        'goals': 'Weekly check-in'
      }
    ])
      ..responseError = 'plan_not_active';
    await _launch(tester, conflict);
    await tester.enterText(
        find.byKey(const Key('session-start-plan-1')), '2026-12-03T14:00:00Z');
    await tester.enterText(
        find.byKey(const Key('session-end-plan-1')), '2026-12-03T15:00:00Z');
    await tester.tap(find.text('Log session'));
    await tester.pumpAndSettle();
    expect(find.text('Sessions can be logged only on active plans.'),
        findsOneWidget);
  });

  testWidgets('non-counselors never request case notes', (tester) async {
    final fake = _FakeApi('superintendent');
    await _launch(tester, fake);
    expect(find.text('Confidential counselor case notes'), findsNothing);
    expect(
        fake.requests.any(
            (request) => request.url.path == '/api/interventions/case-notes'),
        isFalse);
  });

  group('case note drafts', () {
    testWidgets('a saved note clears the box', (tester) async {
      final fake = _FakeApi('counselor', twoStudents: true);
      await _launch(tester, fake, direct: true);
      await _typeNote(tester, 'About One');
      await _saveNote(tester);
      expect(_savedNotes(fake), [
        {'studentId': 's1', 'note': 'About One'}
      ]);
      expect(_textIn(tester, _noteField), '');
      expect(find.text('Saved.'), findsOneWidget);
    });

    testWidgets('changing student asks first and never moves the draft',
        (tester) async {
      final fake = _FakeApi('counselor', twoStudents: true);
      await _launch(tester, fake, direct: true);
      await _typeNote(tester, 'About One');

      await _pickNoteStudent(tester, 'Learner Two');
      expect(find.text('Discard this draft?'), findsOneWidget);
      await tester.tap(find.text('Keep draft'));
      await tester.pumpAndSettle();
      expect(_pickedStudent(tester), 's1');
      expect(_textIn(tester, _noteField), 'About One');
      expect(find.text('First student note'), findsOneWidget);

      await _pickNoteStudent(tester, 'Learner Two');
      await tester.tap(find.text('Discard draft'));
      await tester.pumpAndSettle();
      expect(_pickedStudent(tester), 's2');
      expect(_textIn(tester, _noteField), '');
      expect(find.text('Second student note'), findsOneWidget);

      await _typeNote(tester, 'About Two');
      await _saveNote(tester);
      expect(_savedNotes(fake), [
        {'studentId': 's2', 'note': 'About Two'}
      ]);
    });

    testWidgets('changing student with nothing written does not ask',
        (tester) async {
      await _launch(tester, _FakeApi('counselor', twoStudents: true),
          direct: true);
      await _pickNoteStudent(tester, 'Learner Two');
      expect(find.text('Discard this draft?'), findsNothing);
      expect(_pickedStudent(tester), 's2');
    });

    testWidgets('a student who leaves the list is not swapped for the first',
        (tester) async {
      final fake = _FakeApi('counselor', twoStudents: true);
      await _launch(tester, fake, direct: true);
      await _pickNoteStudent(tester, 'Learner Two');
      await _typeNote(tester, 'About Two');
      fake.gone.add('s2');
      await _reloadScreen(tester);
      expect(_pickedStudent(tester), isNull);
      expect(_textIn(tester, _noteField), '');
      expect(find.text(_noteEnded), findsOneWidget);
      expect(find.text('First student note'), findsNothing);
      expect(find.text('Second student note'), findsNothing);
      expect(
          tester
              .widget<FilledButton>(find.widgetWithText(
                  FilledButton, 'Save confidential note'))
              .onPressed,
          isNull);
      expect(_savedNotes(fake), isEmpty);
    });

    for (final (status, error) in [
      (403, 'forbidden'),
      (404, 'student_not_found')
    ]) {
      for (final method in ['POST', 'GET']) {
        testWidgets('$status on $method clears the draft and the notes',
            (tester) async {
          final fake = _FakeApi('counselor', twoStudents: true);
          await _launch(tester, fake, direct: true);
          await _typeNote(tester, 'About One');
          fake.intercept = (request) async =>
              request.method == method && request.url.path == _notesPath
                  ? http.Response('{"error":"$error"}', status)
                  : null;
          if (method == 'POST') {
            await _saveNote(tester);
          } else {
            await _reloadScreen(tester);
          }
          expect(_textIn(tester, _noteField), '');
          expect(_pickedStudent(tester), isNull);
          expect(find.text(_noteEnded), findsOneWidget);
          expect(find.text('First student note'), findsNothing);
          expect(find.text('No case notes.'), findsNothing);
          expect(find.text('Saved.'), findsNothing);

          fake.intercept = null;
          await _pickNoteStudent(tester, 'Learner Two');
          expect(find.text(_noteEnded), findsNothing);
          expect(find.text('Second student note'), findsOneWidget);
        });
      }
    }

    testWidgets('a refused screen drops the draft', (tester) async {
      final fake = _FakeApi('counselor');
      await _launch(tester, fake, direct: true);
      await _typeNote(tester, 'About One');
      fake.intercept = (request) async =>
          request.url.path == '/api/interventions/teams'
              ? http.Response('{"error":"forbidden"}', 403)
              : null;
      await _reloadScreen(tester);
      expect(find.text('You don\'t have access to student support.'),
          findsOneWidget);
      expect(find.text('First student note'), findsNothing);
      fake.intercept = null;
      await tester.tap(find.text('Retry'));
      await tester.pumpAndSettle();
      expect(_textIn(tester, _noteField), '');
      expect(find.text(_noteEnded), findsOneWidget);
    });

    testWidgets('offline and server errors keep the draft unsaved',
        (tester) async {
      final fake = _FakeApi('counselor');
      await _launch(tester, fake, direct: true);
      await _typeNote(tester, 'About One');
      for (final (answer, message) in [
        (
          () => throw http.ClientException('offline'),
          'No connection. Your draft is still here. Check whether the note was saved before you try again.'
        ),
        (
          () => http.Response('{"error":"unavailable"}', 503),
          'Couldn\'t save the note. Your draft is still here.'
        ),
      ]) {
        fake.intercept = (request) async =>
            request.method == 'POST' ? answer() : null;
        await _saveNote(tester);
        expect(find.text(message), findsOneWidget);
        expect(find.text('Saved.'), findsNothing);
        expect(_textIn(tester, _noteField), 'About One');
        expect(_pickedStudent(tester), 's1');
        expect(find.text('First student note'), findsOneWidget);
      }
    });

    testWidgets('a failed notes read is not shown as no notes', (tester) async {
      final fake = _FakeApi('counselor');
      await _launch(tester, fake, direct: true);
      await _typeNote(tester, 'About One');
      fake.intercept = (request) async => request.url.path == _notesPath
          ? http.Response('{"error":"unavailable"}', 500)
          : null;
      await _reloadScreen(tester);
      expect(find.text('Couldn\'t load case notes. Pull down to try again.'),
          findsOneWidget);
      expect(find.text('No case notes.'), findsNothing);
      expect(_textIn(tester, _noteField), 'About One');
      expect(find.text(_noteEnded), findsNothing);
    });

    testWidgets('the box and picker are locked while a note is being saved',
        (tester) async {
      final fake = _FakeApi('counselor', twoStudents: true);
      await _launch(tester, fake, direct: true);
      await _typeNote(tester, 'About One');
      final held = Completer<http.Response?>();
      fake.intercept = (request) async =>
          request.method == 'POST' ? held.future : null;
      await tester.ensureVisible(find.text('Save confidential note'));
      await tester.tap(find.text('Save confidential note'));
      await tester.pump();
      expect(tester.widget<TextField>(_noteField).readOnly, isTrue);
      expect(
          tester
              .widget<DropdownButtonFormField<String>>(_notePicker)
              .onChanged,
          isNull);
      held.complete(null);
      await tester.pumpAndSettle();
      expect(_savedNotes(fake), hasLength(1));
      expect(tester.widget<TextField>(_noteField).readOnly, isFalse);
    });
  });

  group('session drafts', () {
    const plans = [
      {'id': 'plan-1', 'tier': 1, 'status': 'active', 'goals': 'Goal one'},
      {'id': 'plan-2', 'tier': 1, 'status': 'active', 'goals': 'Goal two'},
    ];
    final first = find.byKey(const Key('session-summary-plan-1'));
    final second = find.byKey(const Key('session-summary-plan-2'));

    testWidgets('each plan keeps and saves only its own text', (tester) async {
      final fake = _FakeApi('teacher', activePlans: plans);
      await _launch(tester, fake, direct: true);
      await tester.ensureVisible(first);
      await tester.enterText(first, 'About one');
      expect(_textIn(tester, second), '');
      await tester.ensureVisible(second);
      await tester.enterText(second, 'About two');
      final log = find.byKey(const Key('log-session-plan-2'));
      await tester.ensureVisible(log);
      await tester.tap(log);
      await tester.pumpAndSettle();
      final request = fake.requests.singleWhere((r) => r.method == 'POST');
      expect(request.url.path, '/api/interventions/plans/plan-2/sessions');
      expect((jsonDecode(request.body) as Map)['summary'], 'About two');
      expect(_textIn(tester, first), 'About one');
      expect(_textIn(tester, second), '');
    });

    for (final (status, kept) in [(503, true), (404, false)]) {
      testWidgets('$status ${kept ? 'keeps' : 'clears'} that plan\'s text',
          (tester) async {
        final fake = _FakeApi('teacher', activePlans: plans);
        await _launch(tester, fake, direct: true);
        await tester.ensureVisible(first);
        await tester.enterText(first, 'About one');
        await tester.enterText(second, 'About two');
        fake.intercept = (request) async => request.method == 'POST'
            ? http.Response('{"error":"refused"}', status)
            : null;
        final log = find.byKey(const Key('log-session-plan-1'));
        await tester.ensureVisible(log);
        await tester.tap(log);
        await tester.pumpAndSettle();
        expect(_textIn(tester, first), kept ? 'About one' : '');
        expect(_textIn(tester, second), 'About two');
        expect(find.text('Saved.'), findsNothing);
      });
    }
  });
}
