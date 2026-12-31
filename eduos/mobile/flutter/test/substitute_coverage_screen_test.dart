import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

final _server = Uri.parse('https://eduos.example.test');
const _shiftId = 'ffffffff-0000-4000-8000-000000000071';
const _shift = {
  'id': _shiftId,
  'schoolId': 's1',
  'absentUserId': 'u2',
  'requestedBy': 'u2',
  'shiftDate': '2027-01-12',
  'shiftWindow': 'full_day',
  'startsAt': '2027-01-12T13:00:00Z',
  'endsAt': '2027-01-12T20:00:00Z',
  'roleNeeded': 'teacher',
  'status': 'open'
};

class _Api {
  _Api(this.role,
      {this.claimError,
      this.claimStatus = 409,
      this.shifts = const [],
      this.assigned = const [],
      this.pool = const [],
      this.staff = const [],
      this.schools = const []});
  final String role;
  final String? claimError;
  final int claimStatus;
  final List<Map<String, Object?>> shifts;
  final List<Map<String, Object?>> assigned;
  final List<Map<String, Object?>> pool;
  final List<Map<String, Object?>> staff;
  final List<Map<String, Object?>> schools;
  final requests = <http.Request>[];
  bool loseRequest = false;
  http.Client client() => MockClient((r) async {
        requests.add(r);
        final key = '${r.method} ${r.url.path}';
        Object? data;
        if (key == 'GET /api/me') {
          data = {
            'userId': 'u1',
            'displayName': 'Ms. Rivera',
            'role': role,
            'districtId': 'd1',
            'schoolId': role == 'superintendent' ? null : 's1'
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
        } else if (key == 'GET /api/substitute-coverage/shifts') {
          final mode = r.url.queryParameters['mode'];
          data = {
            'data': mode == 'mine'
                ? assigned
                : mode == 'open'
                    ? shifts.where((x) => x['status'] == 'open').toList()
                    : shifts
          };
        } else if (key == 'GET /api/substitute-coverage/pool') {
          data = {'data': pool};
        } else if (key == 'GET /api/substitute-coverage/staff') {
          data = {'data': staff};
        } else if (key == 'GET /api/schools') {
          data = {'data': schools};
        } else if (key ==
                'POST /api/substitute-coverage/shifts/$_shiftId/claim' &&
            claimError != null) {
          return http.Response(jsonEncode({'error': claimError}), claimStatus);
        } else if (key == 'POST /api/substitute-coverage/shifts' &&
            loseRequest) {
          return http.Response('{"error":"unavailable"}', 503);
        } else if (r.method == 'POST') {
          data = {'data': {}};
        } else {
          return http.Response('{"error":"not_found"}', 404);
        }
        return http.Response(jsonEncode(data), r.method == 'POST' ? 201 : 200);
      });
}

Future<void> _launch(WidgetTester tester, _Api fake) async {
  tester.view.physicalSize = const Size(800, 1800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final store = MemoryKeyValueStore();
  final sessions = SessionStore(store);
  await sessions.saveServer(_server);
  await sessions.save(Session(
      serverUrl: _server,
      token: 'token',
      csrfToken: 'csrf',
      expiresAt: DateTime.now().add(const Duration(hours: 1))));
  final app = AppController(
      store: store, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(EduOsApp(controller: app));
  await tester.pumpAndSettle();
}

Future<void> _openStaffing(WidgetTester tester) async {
  if (find
      .descendant(
          of: find.byType(NavigationBar), matching: find.text('Staffing'))
      .evaluate()
      .isEmpty) {
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
  }
  await tester.tap(find.text('Staffing').last);
  await tester.pumpAndSettle();
}

void main() {
  test('Staffing remains a native destination for staff', () {
    expect(
        tabsFor('teacher').any((t) => t.id == 'staffing' && t.native), isTrue);
  });

  testWidgets(
      'Staffing opens substitute coverage and requests omit empty optional and non-custom times',
      (tester) async {
    final fake = _Api('teacher');
    await _launch(tester, fake);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    expect(find.text('Request coverage for myself'), findsOneWidget);
    await tester.tap(find.text('Request coverage'));
    await tester.pumpAndSettle();
    final request = fake.requests.firstWhere(
        (r) => r.method == 'POST' && r.url.path.endsWith('/shifts'));
    final body = jsonDecode(request.body) as Map<String, Object?>;
    expect(body.containsKey('locationLabel'), isFalse);
    expect(body.containsKey('handoffNotes'), isFalse);
    expect(body.containsKey('startTime'), isFalse);
    expect(body.containsKey('endTime'), isFalse);
  });

  testWidgets('a coverage request sent again after a lost reply keeps its key',
      (tester) async {
    final own = {..._shift, 'absentUserId': 'u1', 'requestedBy': 'u1'};
    final fake = _Api('teacher', shifts: [own])..loseRequest = true;
    await _launch(tester, fake);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    Future<void> send() async {
      final button = find.text('Request coverage');
      ScaffoldMessenger.of(tester.element(button)).clearSnackBars();
      await tester.pumpAndSettle();
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();
    }

    await send();
    // Cancelling another shift must not drop the unanswered request's key.
    final cancel = find.descendant(
        of: find.byKey(const ValueKey('coverage-$_shiftId')),
        matching: find.text('Cancel'));
    ScaffoldMessenger.of(tester.element(cancel)).clearSnackBars();
    await tester.pumpAndSettle();
    await tester.ensureVisible(cancel);
    await tester.tap(cancel);
    await tester.pumpAndSettle();
    expect(fake.requests.where((r) => r.url.path.endsWith('/cancel')),
        hasLength(1));
    fake.loseRequest = false;
    await send();
    await send();
    final keys = fake.requests
        .where((r) => r.method == 'POST' && r.url.path.endsWith('/shifts'))
        .map((r) => r.headers['idempotency-key'])
        .toList();
    expect(keys, hasLength(3));
    expect(keys[0], isNotNull);
    expect(keys[1], keys[0]);
    expect(keys[2], isNot(keys[1]));
  });

  testWidgets('custom times are posted and leads must choose absent staff',
      (tester) async {
    final teacherApi = _Api('teacher');
    await _launch(tester, teacherApi);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    final shiftWindow = find.byType(DropdownButtonFormField<String>).first;
    await tester.ensureVisible(shiftWindow);
    await tester.tap(shiftWindow);
    await tester.pumpAndSettle();
    await tester.tap(find.text('custom').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Request coverage'));
    await tester.pumpAndSettle();
    final customRequest = teacherApi.requests.firstWhere(
        (r) => r.method == 'POST' && r.url.path.endsWith('/shifts'));
    final customBody = jsonDecode(customRequest.body) as Map<String, Object?>;
    expect(customBody['startTime'], '08:00');
    expect(customBody['endTime'], '15:00');
  });

  testWidgets('APP-15 a shift shows the school clock, not this device clock', (tester) async {
    final fake = _Api('teacher', shifts: [
      {..._shift, 'startsLocal': '2027-01-12T07:45', 'endsLocal': '2027-01-12T14:45'}
    ]);
    await _launch(tester, fake);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    expect(find.textContaining('7:45 AM–2:45 PM'), findsWidgets);
  });

  testWidgets('lead must choose absent staff before posting', (tester) async {
    final leadApi = _Api('principal');
    await _launch(tester, leadApi);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Request coverage'));
    await tester.pumpAndSettle();
    expect(find.text('Choose a staff member.'), findsOneWidget);
    expect(
        leadApi.requests
            .where((r) => r.method == 'POST' && r.url.path.endsWith('/shifts')),
        isEmpty);
  });

  testWidgets(
      'open shifts render, claim posts, and a stale shift has a friendly message',
      (tester) async {
    final fake =
        _Api('teacher', claimError: 'shift_not_open', shifts: [_shift]);
    await _launch(tester, fake);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    expect(find.text('teacher · full day'), findsWidgets);
    await tester.tap(find.text('Claim').first);
    await tester.pumpAndSettle();
    expect(find.text('Someone already took this shift.'), findsOneWidget);
    expect(
        fake.requests
            .any((r) => r.method == 'POST' && r.url.path.endsWith('/claim')),
        isTrue);
  });

  testWidgets('a claim with no confirmed answer says so and reloads the list',
      (tester) async {
    final fake = _Api('teacher',
        claimError: 'unavailable', claimStatus: 503, shifts: [_shift]);
    await _launch(tester, fake);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    fake.requests.clear();
    await tester.tap(find.text('Claim').first);
    await tester.pumpAndSettle();
    expect(find.textContaining('couldn\'t confirm that change'), findsOneWidget);
    expect(fake.requests.where((r) => r.method == 'POST'), hasLength(1));
    expect(
        fake.requests
            .any((r) => r.url.path == '/api/substitute-coverage/shifts' && r.method == 'GET'),
        isTrue);
  });

  testWidgets('lead completion stays disabled until the shift ends',
      (tester) async {
    final now = DateTime.now().toUtc();
    final future = {
      ..._shift,
      'status': 'assigned',
      'startsAt': now.add(const Duration(hours: 1)).toIso8601String(),
      'endsAt': now.add(const Duration(hours: 2)).toIso8601String()
    };
    final past = {
      ..._shift,
      'id': 'past-shift',
      'status': 'assigned',
      'startsAt': now.subtract(const Duration(hours: 2)).toIso8601String(),
      'endsAt': now.subtract(const Duration(hours: 1)).toIso8601String()
    };
    final fake = _Api('principal', shifts: [future, past]);
    await _launch(tester, fake);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    final buttons = tester
        .widgetList<FilledButton>(find.widgetWithText(FilledButton, 'Complete'))
        .toList();
    expect(buttons, hasLength(2));
    final futureComplete = find.descendant(
        of: find.byKey(const ValueKey('coverage-$_shiftId')),
        matching: find.widgetWithText(FilledButton, 'Complete'));
    final pastComplete = find.descendant(
        of: find.byKey(const ValueKey('coverage-past-shift')),
        matching: find.widgetWithText(FilledButton, 'Complete'));
    expect(tester.widget<FilledButton>(futureComplete).onPressed, isNull);
    expect(tester.widget<FilledButton>(pastComplete).onPressed, isNotNull);
  });
  testWidgets('teacher cancel and release post to the matching routes',
      (tester) async {
    final own = {..._shift, 'absentUserId': 'u1', 'requestedBy': 'u1'};
    final held = {
      ..._shift,
      'id': 'held-shift',
      'status': 'claimed',
      'substituteUserId': 'u1',
      'startsAt': DateTime.now()
          .toUtc()
          .add(const Duration(hours: 2))
          .toIso8601String(),
      'endsAt':
          DateTime.now().toUtc().add(const Duration(hours: 6)).toIso8601String()
    };
    final fake = _Api('teacher', shifts: [own], assigned: [held]);
    await _launch(tester, fake);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(
        of: find.byKey(const ValueKey('coverage-$_shiftId')),
        matching: find.text('Cancel')));
    await tester.pumpAndSettle();
    final cancel = fake.requests.firstWhere((r) =>
        r.method == 'POST' &&
        r.url.path == '/api/substitute-coverage/shifts/$_shiftId/cancel');
    expect(jsonDecode(cancel.body), {});
    await tester.tap(find.descendant(
        of: find.byKey(const ValueKey('coverage-held-shift')),
        matching: find.text('Release')));
    await tester.pumpAndSettle();
    expect(
        fake.requests.any((r) =>
            r.method == 'POST' &&
            r.url.path == '/api/substitute-coverage/shifts/held-shift/release'),
        isTrue);
  });

  testWidgets(
      'a substitute marks a finished shift as done; a sent one offers nothing more',
      (tester) async {
    final now = DateTime.now().toUtc();
    final finished = {
      ..._shift,
      'id': 'finished-shift',
      'status': 'assigned',
      'substituteUserId': 'u1',
      'startsAt': now.subtract(const Duration(hours: 8)).toIso8601String(),
      'endsAt': now.subtract(const Duration(hours: 1)).toIso8601String()
    };
    final sent = {...finished, 'id': 'sent-shift', 'status': 'submitted'};
    final fake = _Api('teacher', assigned: [finished, sent]);
    await _launch(tester, fake);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    Finder on(String id, String label) => find.descendant(
        of: find.byKey(ValueKey('coverage-$id')), matching: find.text(label));
    expect(on('sent-shift', 'Mark as done'), findsNothing);
    expect(on('sent-shift', 'Awaiting completion by the school office'),
        findsOneWidget);
    await tester.ensureVisible(on('finished-shift', 'Mark as done'));
    await tester.tap(on('finished-shift', 'Mark as done'));
    await tester.pumpAndSettle();
    expect(
        fake.requests
            .where((r) => r.method == 'POST')
            .map((r) => r.url.path)
            .toList(),
        ['/api/substitute-coverage/shifts/finished-shift/submit']);
  });

  testWidgets('a lead confirms a sent shift and is not offered a cancel',
      (tester) async {
    final now = DateTime.now().toUtc();
    final fake = _Api('principal', shifts: [
      {
        ..._shift,
        'status': 'submitted',
        'startsAt': now.subtract(const Duration(hours: 8)).toIso8601String(),
        'endsAt': now.subtract(const Duration(hours: 1)).toIso8601String()
      }
    ]);
    await _launch(tester, fake);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    final card = find.byKey(const ValueKey('coverage-$_shiftId'));
    expect(find.descendant(of: card, matching: find.text('Cancel')),
        findsNothing);
    final complete = find.descendant(of: card, matching: find.text('Complete'));
    await tester.ensureVisible(complete);
    await tester.tap(complete);
    await tester.pumpAndSettle();
    expect(
        fake.requests.any((r) =>
            r.method == 'POST' &&
            r.url.path ==
                '/api/substitute-coverage/shifts/$_shiftId/complete'),
        isTrue);
  });

  testWidgets(
      'leads assign only eligible named substitutes and complete after the shift ends',
      (tester) async {
    final open = {..._shift};
    final past = {
      ..._shift,
      'id': 'past-shift',
      'status': 'assigned',
      'startsAt': DateTime.now()
          .toUtc()
          .subtract(const Duration(hours: 2))
          .toIso8601String(),
      'endsAt': DateTime.now()
          .toUtc()
          .subtract(const Duration(hours: 1))
          .toIso8601String()
    };
    final fake = _Api('principal', shifts: [
      open,
      past
    ], pool: [
      {
        'id': 'pool-eligible',
        'userId': 'sub-1',
        'coverageRoles': ['teacher'],
        'schoolIds': null,
        'status': 'active',
        'clearanceVerified': true
      },
      {
        'id': 'pool-nurse',
        'userId': 'sub-nurse',
        'coverageRoles': ['nurse'],
        'schoolIds': null,
        'status': 'active',
        'clearanceVerified': true
      },
      {
        'id': 'pool-absent',
        'userId': 'u2',
        'coverageRoles': ['teacher'],
        'schoolIds': null,
        'status': 'active',
        'clearanceVerified': true
      }
    ], staff: [
      {
        'userId': 'sub-1',
        'displayName': 'Jordan Lee',
        'role': 'teacher',
        'schoolId': 's1'
      },
      {
        'userId': 'sub-nurse',
        'displayName': 'Nurse Pat',
        'role': 'nurse',
        'schoolId': 's1'
      },
      {
        'userId': 'u2',
        'displayName': 'Absent Teacher',
        'role': 'teacher',
        'schoolId': 's1'
      }
    ]);
    await _launch(tester, fake);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    expect(find.text('Jordan Lee'), findsOneWidget);
    final assignCard = find.byKey(const ValueKey('coverage-$_shiftId'));
    await tester.ensureVisible(assignCard);
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(
        of: assignCard, matching: find.byType(DropdownButton<String>)));
    await tester.pumpAndSettle();
    expect(find.text('Jordan Lee'), findsNWidgets(2));
    expect(find.text('Nurse Pat'), findsOneWidget);
    expect(find.text('Absent Teacher'), findsOneWidget);
    await tester.tap(find.text('Jordan Lee').last);
    await tester.pumpAndSettle();
    final assign = fake.requests.firstWhere((r) =>
        r.method == 'POST' &&
        r.url.path == '/api/substitute-coverage/shifts/$_shiftId/assign');
    expect(jsonDecode(assign.body), {'substituteUserId': 'sub-1'});
    await tester.tap(find.descendant(
        of: find.byKey(const ValueKey('coverage-past-shift')),
        matching: find.text('Complete')));
    await tester.pumpAndSettle();
    expect(
        fake.requests.any((r) =>
            r.method == 'POST' &&
            r.url.path ==
                '/api/substitute-coverage/shifts/past-shift/complete'),
        isTrue);
  });

  testWidgets('a district lead must choose a school and staff member',
      (tester) async {
    final fake = _Api('superintendent', staff: [
      {
        'userId': 'u-s1',
        'displayName': 'Sam Oak',
        'role': 'teacher',
        'schoolId': 's1'
      },
      {
        'userId': 'u-s2',
        'displayName': 'Riley Elm',
        'role': 'teacher',
        'schoolId': 's2'
      }
    ], schools: [
      {'id': 's1', 'name': 'Maple', 'status': 'active'},
      {'id': 's2', 'name': 'Cedar', 'status': 'active'}
    ]);
    await _launch(tester, fake);
    await _openStaffing(tester);
    await tester.tap(find.text('Open substitute coverage'));
    await tester.pumpAndSettle();
    expect(
        tester
            .widget<FilledButton>(
                find.widgetWithText(FilledButton, 'Request coverage'))
            .onPressed,
        isNull);
    final schoolField = find.ancestor(
        of: find.text('School'),
        matching: find.byType(DropdownButtonFormField<String>));
    await tester.ensureVisible(schoolField);
    await tester.tap(schoolField);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Maple').last);
    await tester.pumpAndSettle();
    final staffField = find.ancestor(
        of: find.text('Staff member'),
        matching: find.byType(DropdownButtonFormField<String>));
    await tester.ensureVisible(staffField);
    await tester.tap(staffField);
    await tester.pumpAndSettle();
    expect(find.text('Sam Oak · teacher'), findsWidgets);
    expect(find.text('Riley Elm · teacher'), findsNothing);
    await tester.tap(find.text('Sam Oak · teacher').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Request coverage'));
    await tester.pumpAndSettle();
    final request = fake.requests.firstWhere(
        (r) => r.method == 'POST' && r.url.path.endsWith('/shifts'));
    final body = jsonDecode(request.body) as Map<String, Object?>;
    expect(body['schoolId'], 's1');
    expect(body['absentUserId'], 'u-s1');
    expect(body.containsKey('locationLabel'), isFalse);
    expect(body.containsKey('handoffNotes'), isFalse);
    expect(body.containsKey('startTime'), isFalse);
    expect(body.containsKey('endTime'), isFalse);
  });
}
