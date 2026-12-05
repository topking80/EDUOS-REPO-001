import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/reunification_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _server = 'https://eduos.example.test';
const _eventId = '11111111-1111-4111-8111-111111111111';
const _recordId = '22222222-2222-4222-8222-222222222222';
const _adultId = '33333333-3333-4333-8333-333333333333';

class _Api {
  _Api(this.role, {this.records = const [], this.custody = false, this.activeRun = false,
    this.boardedHandoff = false, this.postError});

  final String role;
  final List<Map<String, Object?>> records;
  final bool custody;
  final bool activeRun;
  final bool boardedHandoff;
  final String? postError;
  final requests = <http.Request>[];

  http.Client client() => MockClient((request) async {
        requests.add(request);
        final path = request.url.path;
        Object? data;
        if (path == '/api/me') {
          data = {'userId': 'user-1', 'displayName': 'Staff One', 'role': role,
            'districtId': 'district-1', 'schoolId': role == 'superintendent' ? null : 'school-1'};
        } else if (path == '/api/branding/current') {
          data = {'data': {'school': {'name': 'Maple'}, 'branding': {}}};
        } else if (path == '/api/reunification/events') {
          data = {'data': [{'id': _eventId, 'school_id': 'school-1', 'site_label': 'North gym',
            'status': 'active', 'record_count': records.length, 'released_count': 0}]};
        } else if (path == '/api/reunification/events/$_eventId') {
          data = {'data': {'id': _eventId, 'school_id': 'school-1', 'site_label': 'North gym',
            'status': 'active', 'records': records, 'counts': {'accounted': records.length}}};
        } else if (path == '/api/schools') {
          data = {'data': [{'id': 'school-1', 'name': 'Maple', 'status': 'active'}]};
        } else if (path == '/api/students') {
          data = {'data': [{'id': 'student-1', 'display_name': 'Learner One', 'grade_level': '4'}]};
        } else if (path.contains('/adults')) {
          data = {'data': {'adults': [{'id': _adultId, 'name': 'Adult One', 'relationship': 'Parent',
            'eligible': true, 'kind': 'guardian'}], 'custodyOrderOnFile': custody}};
        } else if (path == '/api/transport/today') {
          data = {'data': {'routes': activeRun ? [
            {'id': 'route-1', 'school_id': 'school-1', 'school_name': 'Maple', 'name': 'North',
              'run': {'id': 'run-1', 'status': 'in_progress'}}
          ] : []}};
        } else if (request.method == 'GET' && path == '/api/transport/handoffs') {
          data = {'data': boardedHandoff ? [
            {'id': 'handoff-1', 'student_id': 'student-1', 'status': 'boarded'}
          ] : []};
        } else if (request.method == 'POST' && postError != null) {
          return http.Response(jsonEncode({'error': postError}), postError == 'forbidden' ? 403 : 409);
        } else if (request.method == 'POST') {
          data = {'data': {}};
        } else {
          return http.Response('{"error":"not_found"}', 404);
        }
        return http.Response(jsonEncode(data), request.method == 'POST' ? 201 : 200);
      });
}

Future<void> _launch(WidgetTester tester, _Api fake) async {
  tester.view.physicalSize = const Size(800, 1800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final store = MemoryKeyValueStore();
  final sessions = SessionStore(store);
  await sessions.saveServer(Uri.parse(_server));
  await sessions.save(Session(serverUrl: Uri.parse(_server), token: 'token', csrfToken: 'csrf',
    expiresAt: DateTime.now().add(const Duration(hours: 1))));
  final app = AppController(store: store, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(AppScope(controller: app,
    child: const MaterialApp(home: ReunificationScreen())));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('non-leads see no open event control', (tester) async {
    await _launch(tester, _Api('teacher'));
    expect(find.text('Open a reunification event'), findsNothing);
  });

  testWidgets('superintendent event open includes the selected school', (tester) async {
    final fake = _Api('superintendent');
    await _launch(tester, fake);
    await tester.tap(find.byType(DropdownButtonFormField<String>).first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Maple').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, 'North gym');
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open event'));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) => item.method == 'POST');
    expect(jsonDecode(request.body), {'siteLabel': 'North gym', 'schoolId': 'school-1'});
  });

  testWidgets('verification requires a method and ID check and posts only supplied keys', (tester) async {
    final record = {'id': _recordId, 'student_id': 'student-1', 'status': 'accounted'};
    final fake = _Api('teacher', records: [record]);
    await _launch(tester, fake);
    await tester.tap(find.text('North gym').first);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Verify adult'));
    expect(fake.requests.map((request) => request.url.path), contains('/api/reunification/events/$_eventId/adults'));
    expect(find.text('Could not load authorized adults.'), findsNothing);
    expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Verify adult')).onPressed, isNull);
    await tester.tap(find.byType(DropdownButtonFormField<String>).at(1));
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining('Adult One').last);
    await tester.pumpAndSettle();
    final dropdowns = find.byType(DropdownButtonFormField<String>);
    await tester.tap(dropdowns.last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('photo id').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('ID checked'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Verify adult'));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) => item.method == 'POST');
    expect(request.url.path, '/api/reunification/records/$_recordId/verify');
    expect(jsonDecode(request.body), {'pickupAdultId': _adultId, 'verificationMethod': 'photo_id', 'idChecked': true});
  });

  testWidgets('release requires custody acknowledgement when the API says one is on file', (tester) async {
    final record = {'id': _recordId, 'student_id': 'student-1', 'status': 'guardian_verified'};
    final fake = _Api('teacher', records: [record], custody: true);
    await _launch(tester, fake);
    await tester.tap(find.text('North gym').first);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Release to adult'));
    expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Release to adult')).onPressed, isNull);
    await tester.tap(find.text('Custody order acknowledged').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Release to adult'));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) => item.method == 'POST');
    expect(request.url.path, '/api/reunification/records/$_recordId/release');
    expect(jsonDecode(request.body), {'custodyAcknowledged': true});
  });

  testWidgets('exception requires a note and posts it without empty keys', (tester) async {
    final record = {'id': _recordId, 'student_id': 'student-1', 'status': 'accounted'};
    final fake = _Api('teacher', records: [record]);
    await _launch(tester, fake);
    await tester.tap(find.text('North gym').first);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Record exception'));
    expect(tester.widget<OutlinedButton>(find.widgetWithText(OutlinedButton, 'Record exception')).onPressed, isNull);
    await tester.enterText(find.byType(TextField).last, 'Student needs staff follow-up.');
    await tester.pumpAndSettle();
    await tester.tap(find.text('Record exception'));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) => item.method == 'POST');
    expect(request.url.path, '/api/reunification/records/$_recordId/exception');
    expect(jsonDecode(request.body), {'note': 'Student needs staff follow-up.'});
  });

  testWidgets('open records keep the event close action disabled', (tester) async {
    final record = {'id': _recordId, 'student_id': 'student-1', 'status': 'accounted'};
    await _launch(tester, _Api('principal', records: [record]));
    await tester.tap(find.text('North gym').first);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Close event'));
    expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Close event')).onPressed, isNull);
    expect(find.text('Resolve accounted and verified records before closing.'), findsOneWidget);
  });

  testWidgets('staff board a student with the selected active run', (tester) async {
    final fake = _Api('teacher', activeRun: true);
    await _launch(tester, fake);
    await tester.ensureVisible(find.text('Board student'));
    await tester.tap(find.byType(DropdownButtonFormField<String>).last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Learner One').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Board student'));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) => item.method == 'POST');
    expect(request.url.path, '/api/transport/handoffs');
    expect(jsonDecode(request.body), {'runId': 'run-1', 'studentId': 'student-1'});
  });

  testWidgets('staff return a boarded student and omit an empty optional note', (tester) async {
    final fake = _Api('teacher', activeRun: true, boardedHandoff: true);
    await _launch(tester, fake);
    await tester.ensureVisible(find.text('Return'));
    await tester.tap(find.text('Return').last);
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) => item.method == 'POST');
    expect(request.url.path, '/api/transport/handoffs/handoff-1/return');
    expect(jsonDecode(request.body), isEmpty);
  });

  testWidgets('driver release requires adult, method and ID checked', (tester) async {
    final fake = _Api('driver', activeRun: true, boardedHandoff: true);
    await _launch(tester, fake);
    await tester.ensureVisible(find.text('Release to adult'));
    expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Release to adult')).onPressed, isNull);
    await tester.tap(find.byType(DropdownButtonFormField<String>).first);
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining('Adult One').last);
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<String>).last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('photo id').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('ID checked'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Release to adult'));
    await tester.pumpAndSettle();
    final request = fake.requests.lastWhere((item) => item.method == 'POST');
    expect(request.url.path, '/api/transport/handoffs/handoff-1/release');
    expect(jsonDecode(request.body), {'pickupAdultId': _adultId, 'verificationMethod': 'photo_id', 'idChecked': true});
  });

  testWidgets('custody acknowledgement conflict shows a useful message', (tester) async {
    final record = {'id': _recordId, 'student_id': 'student-1', 'status': 'guardian_verified'};
    final fake = _Api('teacher', records: [record], postError: 'custody_order_acknowledgement_required');
    await _launch(tester, fake);
    await tester.tap(find.text('North gym').first);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Release to adult'));
    await tester.tap(find.text('Release to adult'));
    await tester.pumpAndSettle();
    expect(find.text('Acknowledge the custody order first.'), findsOneWidget);
  });

  testWidgets('a forbidden board is reported in plain language', (tester) async {
    final fake = _Api('teacher', activeRun: true, postError: 'forbidden');
    await _launch(tester, fake);
    await tester.ensureVisible(find.text('Board student'));
    await tester.tap(find.byType(DropdownButtonFormField<String>).last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Learner One').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Board student'));
    await tester.pumpAndSettle();
    expect(find.text('Your role cannot make this change.'), findsOneWidget);
  });
}
