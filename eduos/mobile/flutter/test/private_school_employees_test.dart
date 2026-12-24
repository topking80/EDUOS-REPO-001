// HSP-10 slice 3: private-school employee records on the phone. A manager
// (the school administrator or an HR representative) sees the staff list,
// what expires, and each record with its forms; only the administrator names
// an HR representative; every staff member sees their own record and submits
// a credential; a non-manager's 403 list stays hidden; a guardian gets nothing.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/main.dart' show EduOsApp;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, now, server, today;

const base = '/api/private-school/employees';
String inDays(int n) => DateTime.now().add(Duration(days: n)).toIso8601String().substring(0, 10);

/// A private school whose employee routes answer as the server does for [role]
/// ([hr]: an HR representative). The record and the list change with each write.
FakeServer fakeSchool(String role, {bool hr = false}) {
  final manager = role == 'school_admin' || hr;
  final staff = [
    {'membershipId': 'pm1', 'name': 'Grace Hall', 'role': role, 'hrRepresentative': hr, 'status': 'active', 'campusId': null},
    {'membershipId': 'm2', 'name': 'Ana Ruiz', 'role': 'registrar', 'hrRepresentative': false, 'status': 'active', 'campusId': null},
    {'membershipId': 'm3', 'name': 'Tom Lee', 'role': 'teacher', 'hrRepresentative': false, 'status': 'active', 'campusId': null},
  ];
  final record = {
    'credentials': <Map<String, Object?>>[
      {'id': 'c1', 'kind': 'teaching_license', 'issuer': 'State board', 'reference': 'TL-44', 'issuedOn': '2025-08-01', 'expiresOn': inDays(400), 'status': 'submitted'},
    ],
    'contracts': <Map<String, Object?>>[],
    'steps': <Map<String, Object?>>[{'phase': 'onboarding', 'step': 'credentials_on_file', 'doneAt': now}],
  };
  final mine = {
    'credentials': <Map<String, Object?>>[{'id': 'c5', 'kind': 'first_aid', 'issuer': null, 'reference': null, 'issuedOn': null, 'expiresOn': inDays(20), 'status': 'approved'}],
    'contracts': <Map<String, Object?>>[{'id': 'k5', 'kind': 'employment', 'startsOn': '2025-08-01', 'endsOn': null, 'signedOn': '2025-07-20'}],
    'steps': <Map<String, Object?>>[],
  };
  final refused = http.Response('{"error":"not_allowed"}', 403);
  Object? onlyManager(Object? body) => manager ? body : refused;
  return FakeServer(<String, Handler>{
    'GET /api/me': (_) => {'userId': 'u1', 'displayName': 'Grace Hall', 'role': 'private_school_member', 'districtId': null, 'tenantKind': 'private_school', 'privateSchoolRole': role},
    'GET /api/session/contexts': (_) => {'data': {'current': {'kind': 'private_school', 'membershipId': 'pm1'},
          'contexts': [{'kind': 'private_school', 'membershipId': 'pm1', 'label': 'St. Anne Academy', 'role': role}]}},
    'GET /api/private-school/me': (_) => {'data': {'school': {'displayName': 'St. Anne Academy', 'status': 'active'}, 'role': role, 'campus': null}},
    'GET /api/private-school/learners': (_) => {'data': [{'id': 'p1', 'displayName': 'Sofia Lopez', 'gradeLevel': '5', 'enrollmentStatus': 'enrolled'}]},
    'GET $base': (_) => onlyManager({'data': staff}),
    'GET $base/expiring': (_) => onlyManager({'data': [
          {'id': 'c9', 'membershipId': 'm2', 'kind': 'first_aid', 'expiresOn': inDays(20), 'expired': false},
          {'id': 'c8', 'membershipId': 'gone', 'kind': 'cpr', 'expiresOn': inDays(-3), 'expired': true},
        ]}),
    'GET $base/me': (_) => {'data': mine},
    'GET $base/m2': (_) => onlyManager({'data': record}),
    'PUT $base/m2/hr': (r) {
      if (role != 'school_admin') return refused;
      final on = (jsonDecode(r.body) as Map)['on'] == true;
      staff[1]['hrRepresentative'] = on;
      return {'data': {'membershipId': 'm2', 'hrRepresentative': on}};
    },
    'POST $base/credentials/c1/decision': (r) {
      if (!manager) return refused;
      final status = (jsonDecode(r.body) as Map)['decision'] == 'approve' ? 'approved' : 'rejected';
      record['credentials']!.first['status'] = status;
      return {'data': {'id': 'c1', 'status': status}};
    },
    'POST $base/m2/contracts': (r) {
      if (!manager) return refused;
      record['contracts']!.add({'id': 'k1', ...(jsonDecode(r.body) as Map).cast<String, Object?>()});
      return {'data': {'id': 'k1'}};
    },
    'POST $base/m2/steps': (r) {
      if (!manager) return refused;
      record['steps']!.add({...(jsonDecode(r.body) as Map).cast<String, Object?>(), 'doneAt': now});
      return {'data': {'id': 's1'}};
    },
    'POST $base/m2/credentials': (r) {
      if (!manager) return refused;
      record['credentials']!.add({'id': 'c2', ...(jsonDecode(r.body) as Map).cast<String, Object?>(), 'status': 'approved'});
      return {'data': {'id': 'c2', 'status': 'approved'}};
    },
    'POST $base/pm1/credentials': (r) {
      final status = manager ? 'approved' : 'submitted';
      mine['credentials']!.add({'id': 'c6', ...(jsonDecode(r.body) as Map).cast<String, Object?>(), 'status': status});
      return {'data': {'id': 'c6', 'status': status}};
    },
  }, role: 'teacher');
}

/// Opens the app inside a private-school session.
Future<void> start(WidgetTester tester, FakeServer fake) async {
  tester.view.physicalSize = const Size(800, 2600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final kv = MemoryKeyValueStore(), sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok-school', csrfToken: 'c', expiresAt: DateTime.now().add(const Duration(hours: 8)), tenantKind: 'private_school'));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(EduOsApp(controller: app));
  await tester.pumpAndSettle();
}

Future<void> tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await tester.pumpAndSettle();
}

Object? bodyOf(http.Request r) => jsonDecode(r.body);

void main() {
  testWidgets('the school administrator sees the staff and what expires, and names an HR representative', (tester) async {
    final fake = fakeSchool('school_admin');
    await start(tester, fake);
    expect(find.text('Employee records'), findsOneWidget);
    expect(find.text('My record'), findsOneWidget);
    await tap(tester, find.text('Staff records'));

    expect(find.text('Only the school administrator and HR representatives see these. Opening someone else\'s record is logged.'), findsOneWidget);
    expect(find.text('Ana Ruiz'), findsOneWidget);
    expect(find.text('Registrar'), findsOneWidget);
    expect(find.textContaining('Ana Ruiz · First aid · expires '), findsOneWidget);
    expect(find.textContaining('Someone no longer listed · CPR · expired '), findsOneWidget);
    expect(find.text('Expired'), findsOneWidget);
    // Only an active office role can be named: not the administrator, not a teacher.
    expect(find.text('Make HR representative'), findsOneWidget);

    await tap(tester, find.text('Make HR representative'));
    expect(bodyOf(fake.sent('PUT', '$base/m2/hr').single), {'on': true});
    expect(find.text('Ana Ruiz is now an HR representative.'), findsOneWidget);
    expect(find.text('Registrar · HR representative'), findsOneWidget);
    expect(find.text('Remove as HR representative'), findsOneWidget);
  });

  testWidgets('a manager opens a record: approves a credential, records a contract and a credential, ticks a step', (tester) async {
    final fake = fakeSchool('school_admin');
    await start(tester, fake);
    await tap(tester, find.text('Staff records'));
    await tap(tester, find.text('Ana Ruiz'));

    expect(fake.sent('GET', '$base/m2'), hasLength(1));
    expect(find.text('Ana Ruiz\'s record'), findsOneWidget);
    expect(find.textContaining('State board · ref. TL-44 · issued 1 Aug 2025 · expires '), findsOneWidget);
    expect(find.text('Waiting for approval'), findsOneWidget);
    expect(find.text('No contracts yet.'), findsOneWidget);

    await tap(tester, find.text('Approve'));
    expect(bodyOf(fake.sent('POST', '$base/credentials/c1/decision').single), {'decision': 'approve'});
    expect(find.text('Approved.'), findsOneWidget);
    expect(find.text('Approved'), findsOneWidget);
    expect(find.text('Waiting for approval'), findsNothing);

    await tap(tester, find.text('Record a contract'));
    await tap(tester, find.text('Record contract'));
    expect(find.text('Pick a start date.'), findsOneWidget);
    expect(fake.sent('POST', '$base/m2/contracts'), isEmpty, reason: 'nothing is sent without a start date');
    await tap(tester, find.text('Starts on'));
    await tap(tester, find.text('OK'));
    await tap(tester, find.text('Record contract'));
    expect(bodyOf(fake.sent('POST', '$base/m2/contracts').single), {'kind': 'employment', 'startsOn': today()});
    expect(find.text('Contract recorded.'), findsOneWidget);
    expect(find.text('Employment'), findsOneWidget);

    final markContract = find.descendant(of: find.widgetWithText(ListTile, 'Contract signed'), matching: find.text('Mark done'));
    await tap(tester, markContract);
    expect(bodyOf(fake.sent('POST', '$base/m2/steps').single), {'phase': 'onboarding', 'step': 'contract_signed'});
    expect(find.text('Contract signed: done.'), findsOneWidget);
    expect(find.descendant(of: find.widgetWithText(ListTile, 'Contract signed'), matching: find.text('Mark done')), findsNothing);

    await tap(tester, find.text('Record a credential'));
    expect(find.text('A credential you record is approved at once.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextFormField, 'Issued by (optional)'), 'A');
    await tap(tester, find.text('Record credential'));
    expect(find.text('Use at least 2 letters, or leave it empty.'), findsOneWidget);
    expect(fake.sent('POST', '$base/m2/credentials'), isEmpty);
    await tester.enterText(find.widgetWithText(TextFormField, 'Issued by (optional)'), '');
    await tester.enterText(find.widgetWithText(TextFormField, 'Reference (optional, not the full number)'), 'CPR-7');
    await tap(tester, find.text('Record credential'));
    expect(bodyOf(fake.sent('POST', '$base/m2/credentials').single), {'kind': 'teaching_license', 'reference': 'CPR-7'});
    expect(find.text('Credential recorded.'), findsOneWidget);
    expect(find.textContaining('ref. CPR-7'), findsOneWidget);
  });

  testWidgets('an HR representative sees the staff records but no HR switch', (tester) async {
    final fake = fakeSchool('registrar', hr: true);
    await start(tester, fake);
    await tap(tester, find.text('Staff records'));
    expect(find.text('Ana Ruiz'), findsOneWidget);
    expect(find.text('Make HR representative'), findsNothing);
    expect(find.text('Remove as HR representative'), findsNothing);
  });

  testWidgets('an office role that isn\'t a manager: the 403 list stays hidden', (tester) async {
    final fake = fakeSchool('finance');
    await start(tester, fake);
    expect(fake.sent('GET', base), hasLength(1), reason: 'asked once, answered 403');
    expect(find.text('My record'), findsOneWidget);
    expect(find.text('Staff records'), findsNothing);
    expect(fake.sent('GET', '$base/expiring'), isEmpty);
  });

  testWidgets('a teacher sees their own record and submits a credential for approval', (tester) async {
    final fake = fakeSchool('teacher');
    await start(tester, fake);
    expect(fake.sent('GET', base), isEmpty, reason: 'a teacher can\'t be a manager, so the list isn\'t asked');
    expect(find.text('Staff records'), findsNothing);
    await tap(tester, find.text('My record'));

    expect(fake.sent('GET', '$base/me'), hasLength(1));
    expect(find.text('First aid'), findsOneWidget);
    expect(find.text('Expires soon'), findsOneWidget);
    expect(find.text('from 1 Aug 2025, no end date · signed 20 Jul 2025'), findsOneWidget);
    expect(find.text('Not done'), findsNWidgets(8));
    expect(find.text('Mark done'), findsNothing, reason: 'only a manager ticks steps');

    await tap(tester, find.text('Add a credential'));
    expect(find.text('The school approves it before it counts.'), findsOneWidget);
    await tap(tester, find.text('Submit for approval'));
    expect(bodyOf(fake.sent('POST', '$base/pm1/credentials').single), {'kind': 'teaching_license'});
    expect(find.text('Sent. It shows as waiting for approval.'), findsOneWidget);
    expect(find.text('Waiting for approval'), findsOneWidget);
  });

  testWidgets('a guardian gets no employee records and none is asked', (tester) async {
    final fake = fakeSchool('guardian');
    await start(tester, fake);
    expect(find.text('Sofia Lopez'), findsOneWidget);
    expect(find.text('Employee records'), findsNothing);
    expect(find.text('My record'), findsNothing);
    expect(fake.requests.where((r) => r.url.path.startsWith(base)), isEmpty);
  });

  test('employee record writes are never queued offline', () {
    const id = '11111111-2222-4333-8444-555555555555';
    for (final path in ['$base/$id/credentials', '$base/credentials/$id/decision', '$base/$id/contracts', '$base/$id/steps']) {
      expect(OfflineQueue.isQueueable('POST', path), isFalse, reason: path);
    }
  });
}
