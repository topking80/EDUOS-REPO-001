// LIB-01: library management on the phone. Teachers make and see library
// requests from School day; school leaders (principal, superintendent, district
// IT) and librarians decide them from the Library tab, never their own; leaders
// and librarians set the circulation policy and read the collection overview and
// suggestions; a leader can ask for a suggested move. Pupils, families and other
// roles get no way in. No catalogue import on the phone. Writes go straight to
// the API, never the offline queue. The API's own tests
// (test/integration/route-gaps.test.js, library-circulation.test.js) prove who
// may read or write.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/library_management_screens.dart';
import 'package:eduos_mobile_branding/ui/widgets.dart' show StatTile;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab, server;

const _requests = '/api/library/requests';
const _policy = '/api/library/policy';
const _overview = '/api/library/intelligence/overview';
const _recs = '/api/library/intelligence/recommendations';

Future<FakeServer> _pump(WidgetTester tester, String role, Widget screen, Map<String, Handler> routes) async {
  tester.view.physicalSize = const Size(800, 3000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final fake = FakeServer(routes, role: role);
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(AppScope(controller: app, child: MaterialApp(home: Scaffold(body: screen))));
  await tester.pumpAndSettle();
  return fake;
}

Future<void> _show(WidgetTester tester, Finder f) async {
  await tester.scrollUntilVisible(f, 300, scrollable: find.byType(Scrollable).first);
  await tester.pump();
}

Future<void> _tap(WidgetTester tester, Finder f) async {
  await _show(tester, f);
  await tester.tap(f);
  await tester.pumpAndSettle();
}

Future<void> _type(WidgetTester tester, String label, String text) async {
  final f = find.widgetWithText(TextField, label);
  await _show(tester, f);
  await tester.enterText(f, text);
  await tester.pumpAndSettle();
}

Future<void> _pick(WidgetTester tester, String label, String option) async {
  await _tap(tester, find.ancestor(of: find.text(label), matching: find.byWidgetPredicate((w) => w is DropdownButtonFormField)).first);
  await tester.tap(find.text(option).last);
  await tester.pumpAndSettle();
}

String _field(WidgetTester tester, String label) => tester.widget<TextField>(find.widgetWithText(TextField, label)).controller!.text;

Object? _body(FakeServer fake, String method, String path) => jsonDecode(fake.sent(method, path).single.body);

Map<String, Object?> _request(String id, String type, String title, String status, {int quantity = 1, String? note, String by = 'u9'}) => {
      'id': id, 'request_type': type, 'title': title, 'quantity': quantity, 'status': status, 'school_name': 'Maple Elementary', 'requested_by': by,
      'from_school_name': type == 'transfer' ? 'Oak Middle' : null, 'to_school_name': type == 'transfer' ? 'Maple Elementary' : null,
      'note': note, 'created_at': now,
    };

const _defaults = {'school_id': 's1', 'loan_days': 14, 'max_renewals': 2, 'renewal_days': 14, 'overdue_grace_days': 0, 'defaults': true};

Map<String, Object?> _overviewData(List<Map<String, Object?>> schools) => {
      'totals': {'title_records': 3, 'physical_copies': 9, 'available_copies': 4, 'unavailable_copies': 5, 'out_of_stock_titles': 1, 'high_demand_titles': 2},
      'overdue': {'overdue_loans': 2},
      'losses': {'lost_loans': 1},
      'schools': schools,
    };

const _maple = {'id': 's1', 'name': 'Maple Elementary', 'title_records': 3, 'copies': 9, 'available_copies': 4};
const _oak = {'id': 's2', 'name': 'Oak Middle', 'title_records': 5, 'copies': 12, 'available_copies': 10};

const _recsData = {
  'transferCandidates': [
    {'isbn': '9780000000001', 'title': 'Spare', 'creator': null, 'from_school_id': 's2', 'from_school': 'Oak Middle', 'available_copies': 3,
     'to_school_id': 's1', 'to_school': 'Maple Elementary', 'destination_copies': 1, 'recommendation': 'Review cross-school transfer; librarian approval required'},
  ],
  'collectionGaps': [{'school_id': 's1', 'subject': 'Science', 'out_of_stock_titles': 2}],
  'purchaseReview': [
    {'school_id': 's1', 'title': 'Matilda', 'isbn': null, 'subject': null, 'active_overdue_or_lost': 2, 'recommendation': 'Review replacement or additional purchase; verify physical inventory first'},
  ],
};

bool _library(http.Request r) => r.url.path.startsWith('/api/library/requests') || r.url.path.startsWith('/api/library/policy') || r.url.path.startsWith('/api/library/intelligence');

void main() {
  test('library requests, decisions and the policy are never queued offline', () {
    expect(OfflineQueue.isQueueable('POST', _requests), isFalse);
    expect(OfflineQueue.isQueueable('POST', '$_requests/ffffffff-0000-4000-8000-000000000001/status'), isFalse);
  });

  testWidgets('a teacher opens library requests from School day, makes one, and gets no decide or policy', (tester) async {
    final list = [_request('r1', 'repair', 'Holes', 'open')];
    final fake = FakeServer({
      'GET $_requests': (_) => {'data': list},
      'POST $_requests': (_) {
        list.insert(0, _request('r2', 'purchase', 'Atlas', 'open', quantity: 3, note: 'For Grade 4 maps.'));
        return {'data': list.first};
      },
    }, role: 'teacher');
    await launch(tester, fake);
    await openTab(tester, 'School day');
    await _tap(tester, find.text('Open library management'));

    expect(find.text('Library requests'), findsOneWidget);
    expect(find.text('Holes'), findsOneWidget);
    expect(find.textContaining('Repair · 1 copy · Maple Elementary'), findsOneWidget);
    expect(find.text('Open'), findsOneWidget, reason: 'the status chip');
    expect(find.textContaining('The librarian or a school leader decides.'), findsOneWidget);
    for (final write in ['Approve', 'Decline', 'Mark completed', 'Save policy']) {
      expect(find.text(write), findsNothing, reason: 'a teacher gets no $write');
    }
    expect(find.text('Circulation policy'), findsNothing);
    expect(find.text('Collection at a glance'), findsNothing);
    expect(find.text('Suggestions to review'), findsNothing);
    expect(find.text('Import a catalogue on the web.'), findsNothing);

    // No title: nothing is sent.
    await _tap(tester, find.text('Send request'));
    expect(find.text('Check the request: a title, and a quantity from 1 to 10,000.'), findsOneWidget);
    expect(fake.sent('POST', _requests), isEmpty);

    await _type(tester, 'Book title', 'Atlas');
    await _type(tester, 'How many copies', '3');
    await _type(tester, 'Note for the library (optional)', 'For Grade 4 maps.');
    await _tap(tester, find.text('Send request'));
    expect(_body(fake, 'POST', _requests), {'requestType': 'purchase', 'title': 'Atlas', 'quantity': 3, 'note': 'For Grade 4 maps.'});
    expect(find.text('Request sent.'), findsOneWidget);
    expect(find.text('Atlas'), findsOneWidget, reason: 'the list reloads; the form is cleared');
    expect(find.textContaining('Note: For Grade 4 maps.'), findsOneWidget);
    expect(_field(tester, 'Book title'), isEmpty);
    expect(_field(tester, 'How many copies'), '1');

    expect(fake.requests.where((r) => r.url.path.startsWith(_policy) || r.url.path.startsWith('/api/library/intelligence')), isEmpty);
    expect(fake.requests.where((r) => r.method == 'PUT' || (r.url.path.startsWith('$_requests/') && r.url.path.endsWith('/status'))), isEmpty);
  });

  testWidgets('a principal opens it from the Library tab, decides a request but not their own, and asks for a suggested move', (tester) async {
    final fake = FakeServer({
      'GET $_requests': (_) => {
            'data': [
              _request('r1', 'purchase', 'Atlas', 'open', quantity: 3),
              _request('r2', 'transfer', 'Spare', 'approved', quantity: 2),
              _request('r3', 'review', 'Mine', 'open', by: 'u1'),
            ]
          },
      'POST $_requests': (_) => {'data': {'id': 'r9', 'status': 'open'}},
      'POST $_requests/r1/status': (r) => {'data': {'id': 'r1', 'status': (jsonDecode(r.body) as Map)['status']}},
      'GET $_policy': (_) => {'data': _defaults},
      'GET $_overview': (_) => {'data': _overviewData([_maple])},
      'GET $_recs': (_) => {'data': _recsData},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Library');
    await _tap(tester, find.text('Open library management'));

    expect(find.textContaining('Purchase · 3 copies · Maple Elementary'), findsOneWidget);
    expect(find.textContaining('Transfer between schools · 2 copies · from Oak Middle to Maple Elementary'), findsOneWidget);
    expect(find.bySemanticsLabel('Mark in transit: Spare'), findsOneWidget);
    expect(find.bySemanticsLabel('Cancel: Spare'), findsOneWidget);
    expect(find.text('Circulation policy'), findsOneWidget);
    expect(find.text('Collection at a glance'), findsOneWidget);
    expect(find.text('Import a catalogue on the web.'), findsOneWidget);
    expect(find.text('Mine'), findsOneWidget);
    expect(find.bySemanticsLabel('Approve: Mine'), findsNothing, reason: 'nobody decides their own request');
    expect(find.bySemanticsLabel('Decline: Mine'), findsNothing);

    await _tap(tester, find.bySemanticsLabel('Approve: Atlas'));
    expect(_body(fake, 'POST', '$_requests/r1/status'), {'status': 'approved'});
    expect(find.text('Approved.'), findsOneWidget);

    // Declining asks first; Cancel sends nothing.
    await _tap(tester, find.bySemanticsLabel('Decline: Atlas'));
    expect(find.text('Decline the request for Atlas?'), findsOneWidget);
    await _tap(tester, find.widgetWithText(TextButton, 'Cancel'));
    expect(fake.sent('POST', '$_requests/r1/status'), hasLength(1));
    await _tap(tester, find.bySemanticsLabel('Decline: Atlas'));
    await _tap(tester, find.widgetWithText(FilledButton, 'Decline'));
    expect(jsonDecode(fake.sent('POST', '$_requests/r1/status').last.body), {'status': 'declined'});
    expect(find.text('Declined.'), findsOneWidget);

    // A suggested move becomes a request for one copy, after a confirmation; Cancel sends nothing.
    final move = find.text('Ask to move a copy');
    await _tap(tester, move);
    expect(find.text('Ask to move a copy of Spare?'), findsOneWidget);
    await _tap(tester, find.widgetWithText(TextButton, 'Cancel'));
    expect(fake.sent('POST', _requests), isEmpty);
    await _tap(tester, move);
    await _tap(tester, find.descendant(of: find.byType(AlertDialog), matching: find.widgetWithText(FilledButton, 'Send request')));
    expect(_body(fake, 'POST', _requests), {
      'requestType': 'transfer',
      'title': 'Spare',
      'quantity': 1,
      'schoolId': 's1',
      'fromSchoolId': 's2',
      'toSchoolId': 's1',
    });
    expect(find.text('Request sent.'), findsOneWidget);

    // A school role's API lists only its own school, so the form offers no transfer.
    await _tap(tester, find.ancestor(of: find.text('What the library should do'), matching: find.byWidgetPredicate((w) => w is DropdownButtonFormField)).first);
    expect(find.text('Repair'), findsWidgets);
    expect(find.text('Transfer between schools'), findsNothing);
  });

  testWidgets('a librarian decides the school\'s requests, saves the circulation policy and reads suggestions that only suggest', (tester) async {
    var saved = false;
    final fake = FakeServer({
      'GET $_requests': (_) => {
            'data': [_request('r1', 'purchase', 'Atlas', 'open'), _request('r2', 'repair', 'Mine', 'open', by: 'u1')]
          },
      'POST $_requests/r1/status': (r) => {'data': {'id': 'r1', 'status': (jsonDecode(r.body) as Map)['status']}},
      'GET $_policy': (_) => {'data': saved ? {..._defaults, 'loan_days': 21, 'overdue_grace_days': 3, 'defaults': null} : _defaults},
      'PUT $_policy': (_) {
        saved = true;
        return {'data': {'school_id': 's1', 'loan_days': 21, 'max_renewals': 2, 'renewal_days': 14, 'overdue_grace_days': 3}};
      },
      'GET $_overview': (_) => {'data': _overviewData([_maple])},
      'GET $_recs': (_) => {'data': _recsData},
    }, role: 'librarian');
    await launch(tester, fake);
    await _tap(tester, find.text('Open library management'));

    expect(find.text('Library requests'), findsOneWidget);
    expect(find.bySemanticsLabel('Approve: Mine'), findsNothing, reason: 'nobody decides their own request');
    for (final ask in ['New request', 'Send request', 'Book title']) {
      expect(find.text(ask), findsNothing, reason: 'a librarian decides requests and makes none');
    }
    await _tap(tester, find.bySemanticsLabel('Approve: Atlas'));
    expect(_body(fake, 'POST', '$_requests/r1/status'), {'status': 'approved'});
    expect(find.text('Approved.'), findsOneWidget);
    expect(find.text('Not set yet: these are the EduOS defaults until you save.'), findsOneWidget);
    expect(_field(tester, 'Loan days (1 to 120)'), '14');
    expect(_field(tester, 'Renewals allowed (0 to 10)'), '2');
    expect(_field(tester, 'Days each renewal adds (1 to 120)'), '14');
    expect(_field(tester, 'Grace days before a book is overdue (0 to 60)'), '0');

    await _type(tester, 'Loan days (1 to 120)', '0');
    await _tap(tester, find.text('Save policy'));
    expect(find.text('Check the numbers: loan days 1 to 120, renewals 0 to 10, renewal days 1 to 120, grace days 0 to 60.'), findsOneWidget);
    expect(fake.sent('PUT', _policy), isEmpty);

    await _type(tester, 'Loan days (1 to 120)', '21');
    await _type(tester, 'Grace days before a book is overdue (0 to 60)', '3');
    await _tap(tester, find.text('Save policy'));
    expect(_body(fake, 'PUT', _policy), {'schoolId': 's1', 'loanDays': 21, 'maxRenewals': 2, 'renewalDays': 14, 'overdueGraceDays': 3});
    expect(find.text('Saved.'), findsOneWidget);
    expect(find.text('Not set yet: these are the EduOS defaults until you save.'), findsNothing);

    // The overview sits below the policy form in a lazy list: scroll to it before reading it.
    await _show(tester, find.text('titles half or more out')); // a semantics finder can't drive a scroll
    Finder tile(int value, String label) => find.byWidgetPredicate((w) => w is StatTile && w.value == value && w.label == label);
    expect(tile(4, 'on the shelf'), findsOneWidget);
    expect(tile(2, 'overdue'), findsOneWidget);
    await _show(tester, find.text('Oak Middle has 3 on the shelf. Maple Elementary has none on the shelf.'));
    expect(find.text('A suggestion to review. Nothing moves until a librarian approves.'), findsOneWidget);
    expect(find.text('Oak Middle has 3 on the shelf. Maple Elementary has none on the shelf.'), findsOneWidget);
    expect(find.text('2 titles with none on the shelf'), findsOneWidget);
    expect(find.text('2 overdue or lost. Check the shelves before buying more.'), findsOneWidget);
    expect(find.textContaining('librarian approval required'), findsNothing, reason: 'the phone says it in plain words');
    expect(find.text('Ask to move a copy'), findsNothing, reason: 'a librarian makes no request');
    expect(fake.sent('POST', _requests), isEmpty, reason: 'a suggestion moves nothing');
  });

  testWidgets('a superintendent with no school picks one for the policy and asks for a transfer', (tester) async {
    final fake = await _pump(tester, 'superintendent', const LibraryManagementScreen(), {
      'GET /api/me': (_) => {'userId': 'u1', 'displayName': 'Supt', 'role': 'superintendent', 'districtId': 'd1', 'schoolId': null},
      'GET $_requests': (_) => {'data': <Object?>[]},
      'POST $_requests': (_) => {'data': {'id': 'r9', 'status': 'open'}},
      'GET $_policy': (r) => {'data': {..._defaults, 'school_id': r.url.queryParameters['schoolId']}},
      'GET $_overview': (_) => {'data': _overviewData([_maple, _oak])},
      'GET $_recs': (_) => {'data': _recsData},
    });
    expect(fake.sent('GET', _policy).single.url.queryParameters, {'schoolId': 's1'});
    expect(find.text('No library requests yet. Make one below.'), findsOneWidget);
    expect(find.text('5 titles · 12 copies · 10 on the shelf'), findsOneWidget, reason: 'every school, for a district role');

    await _pick(tester, 'School', 'Oak Middle');
    expect(fake.sent('GET', _policy).last.url.queryParameters, {'schoolId': 's2'});

    await _pick(tester, 'What the library should do', 'Transfer between schools');
    await _pick(tester, 'From school', 'Oak Middle');
    await _pick(tester, 'To school', 'Maple Elementary');
    await _type(tester, 'Book title', 'Spare');
    await _type(tester, 'How many copies', '2');
    await _tap(tester, find.text('Send request'));
    expect(_body(fake, 'POST', _requests), {
      'requestType': 'transfer',
      'title': 'Spare',
      'quantity': 2,
      'schoolId': 's2',
      'fromSchoolId': 's2',
      'toSchoolId': 's1',
    });
    expect(find.text('Request sent.'), findsOneWidget);
  });

  testWidgets('a request that fails offline is not saved or queued', (tester) async {
    final fake = await _pump(tester, 'teacher', const LibraryManagementScreen(), {
      'GET $_requests': (_) => {'data': <Object?>[]},
      'POST $_requests': (_) => throw http.ClientException('offline'),
    });
    await _type(tester, 'Book title', 'Atlas');
    await _tap(tester, find.text('Send request'));
    expect(fake.sent('POST', _requests), hasLength(1));
    expect(find.text('You\'re offline. Nothing was saved.'), findsOneWidget);
    expect(_field(tester, 'Book title'), 'Atlas', reason: 'what they typed stays to send again');
  });

  for (final role in ['pupil', 'parent', 'driver']) {
    testWidgets('a $role gets no library management entry', (tester) async {
      final fake = await _pump(tester, role, ListView(children: const [LibraryManagementEntry()]), {});
      expect(find.text('Library management'), findsNothing);
      expect(find.text('Open library management'), findsNothing);
      expect(fake.requests.where(_library), isEmpty);
    });

    testWidgets('a $role opening the screen anyway sees and asks for nothing', (tester) async {
      final fake = await _pump(tester, role, const LibraryManagementScreen(), {});
      expect(find.text('Library requests'), findsNothing);
      expect(find.text('Circulation policy'), findsNothing);
      expect(find.text('Suggestions to review'), findsNothing);
      expect(fake.requests.where(_library), isEmpty);
    });
  }
}
