// OPS-08: school supply requests on the phone. Staff ask for an item and a quantity and cancel a
// request that still waits; the principal (or a vice principal they chose) and the superintendent
// approve, decline with a note, mark fulfilled and link a purchase request they asked for. Nobody
// decides their own request, refusals are said in plain words, and nothing is queued offline.
// Roles without access get no way in. The API's own tests (school-supply-requests) prove who may
// read or write.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/school_supplies_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, openTab, server;

const _base = '/api/school-supplies';

Map<String, Object?> _req(String id, String status,
        {String by = 'u2', String item = 'Graph paper', int quantity = 5, String school = 's1', Map<String, Object?> more = const {}}) =>
    {'id': id, 'schoolId': school, 'requestedBy': by, 'item': item, 'quantity': quantity, 'status': status, 'requestedAt': '2026-12-20T12:00:00Z', ...more};

Future<(FakeServer, AppController)> _pump(WidgetTester tester, String role, Widget screen, Map<String, Handler> routes) async {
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
  return (fake, app);
}

http.Response _refused(int status, String error) => http.Response('{"error":"$error"}', status, headers: {'content-type': 'application/json'});

Future<void> _tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.tap(f);
  await tester.pumpAndSettle();
}

Finder _inDialog(String text) => find.descendant(of: find.byType(AlertDialog), matching: find.text(text));

Object? _body(FakeServer fake, String path) => jsonDecode(fake.sent('POST', path).single.body);

String _field(WidgetTester tester, String label) => tester.widget<TextField>(find.widgetWithText(TextField, label)).controller!.text;

/// The school's requests as a principal sees them: their own, then staff requests by status.
Map<String, Handler> _leader(Map<String, String> status, {Map<String, Handler> more = const {}}) => {
      'GET $_base': (_) => {
            'data': [
              _req('r1', 'requested', by: 'u1', item: 'Staplers', quantity: 2),
              _req('r2', status['r2']!, item: 'Graph paper', quantity: 5, more: {'reason': 'Unit on graphs', 'requesterName': 'Terry Teacher'}),
              _req('r3', status['r3']!, item: 'Glitter', quantity: 40, more: {if (status['note'] != null) 'decisionNote': status['note']}),
              _req('r4', status['r4']!, item: 'Tissues', quantity: 12),
            ]
          },
      ...more,
    };

void main() {
  test('supply requests and their steps are never queued offline', () {
    for (final p in [_base, '$_base/r1/cancel', '$_base/r1/decide', '$_base/r1/fulfill', '$_base/r1/purchasing-link']) {
      expect(OfflineQueue.isQueueable('POST', p), isFalse, reason: p);
    }
  });

  testWidgets('a teacher asks for supplies from Staffing, sees it waiting and cancels it', (tester) async {
    var asked = false, cancelled = false;
    final fake = FakeServer({
      'GET $_base': (_) => {
            'data': [
              if (asked) _req('r1', cancelled ? 'cancelled' : 'requested', by: 'u1', item: 'Whiteboard markers', quantity: 24, more: {'reason': 'Unit on graphs'}),
            ]
          },
      'POST $_base': (_) {
        asked = true;
        return {'data': _req('r1', 'requested', by: 'u1', item: 'Whiteboard markers', quantity: 24)};
      },
      'POST $_base/r1/cancel': (_) {
        cancelled = true;
        return {'data': _req('r1', 'cancelled', by: 'u1', item: 'Whiteboard markers', quantity: 24)};
      },
    }, role: 'teacher');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.scrollUntilVisible(find.text('Open supply requests'), 300, scrollable: find.byType(Scrollable).first);
    await _tap(tester, find.text('Open supply requests'));
    expect(find.text('Ask for supplies'), findsOneWidget);
    expect(find.text('No requests yet. Use the form above to ask for supplies.'), findsOneWidget);
    expect(find.text('Waiting for a decision'), findsNothing, reason: 'a teacher decides nothing');

    // A quantity out of range sends nothing.
    await tester.enterText(find.widgetWithText(TextField, 'Item'), 'Whiteboard markers');
    await tester.enterText(find.widgetWithText(TextField, 'Quantity'), '0');
    await _tap(tester, find.text('Send request'));
    expect(fake.sent('POST', _base), isEmpty);
    expect(find.textContaining('a whole number from 1 to 10000'), findsWidgets);

    await tester.enterText(find.widgetWithText(TextField, 'Quantity'), '24');
    await tester.enterText(find.widgetWithText(TextField, 'Reason (optional)'), 'Unit on graphs');
    await _tap(tester, find.text('Send request'));
    expect(_body(fake, _base), {'item': 'Whiteboard markers', 'quantity': 24, 'reason': 'Unit on graphs'});
    expect(find.text('Request sent.'), findsOneWidget);
    expect(find.text('Whiteboard markers (24)'), findsOneWidget);
    expect(find.text('Waiting'), findsOneWidget);
    expect(find.text('Reason: Unit on graphs'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(_field(tester, 'Item'), '', reason: 'the form is cleared once it is sent');

    // Cancel asks first.
    await _tap(tester, find.bySemanticsLabel('Cancel request: Whiteboard markers (24)'));
    expect(find.text('Cancel this request?'), findsOneWidget);
    await _tap(tester, _inDialog('Cancel request'));
    expect(fake.sent('POST', '$_base/r1/cancel'), hasLength(1));
    expect(find.text('Request cancelled.'), findsOneWidget);
    expect(find.text('Cancelled'), findsOneWidget);
    expect(find.bySemanticsLabel('Cancel request: Whiteboard markers (24)'), findsNothing);
  });

  testWidgets('a principal approves and marks fulfilled, and never decides their own request', (tester) async {
    final status = {'r2': 'requested', 'r3': 'requested', 'r4': 'approved'};
    final (fake, _) = await _pump(tester, 'principal', const SchoolSuppliesScreen(), _leader(status, more: {
      'POST $_base/r2/decide': (_) {
        status['r2'] = 'approved';
        return {'data': _req('r2', 'approved')};
      },
      'POST $_base/r4/fulfill': (_) {
        status['r4'] = 'fulfilled';
        return {'data': _req('r4', 'fulfilled')};
      },
    }));
    expect(find.text('Ask for supplies'), findsOneWidget, reason: 'a principal asks too');
    expect(find.text('Staplers (2)'), findsOneWidget);
    expect(find.bySemanticsLabel('Cancel request: Staplers (2)'), findsOneWidget);
    expect(find.bySemanticsLabel('Approve: Staplers (2)'), findsNothing, reason: 'nobody decides their own request');
    expect(find.text('Terry Teacher asked Sun, Dec 20'), findsOneWidget, reason: 'names who asked');
    expect(find.text('A staff member asked Sun, Dec 20'), findsNWidgets(2), reason: 'no name, no guess');
    expect(find.text('Reason: Unit on graphs'), findsOneWidget);
    expect(find.textContaining('on the web'), findsOneWidget, reason: 'delegations and settings stay on the web');

    await _tap(tester, find.bySemanticsLabel('Approve: Graph paper (5)'));
    expect(find.text('Approve this request?'), findsOneWidget);
    await _tap(tester, _inDialog('Approve request'));
    expect(_body(fake, '$_base/r2/decide'), {'decision': 'approved'});
    expect(find.text('Request approved.'), findsOneWidget);
    expect(find.bySemanticsLabel('Approve: Graph paper (5)'), findsNothing);
    expect(find.bySemanticsLabel('Mark fulfilled: Graph paper (5)'), findsOneWidget);

    await _tap(tester, find.bySemanticsLabel('Mark fulfilled: Tissues (12)'));
    await _tap(tester, _inDialog('Mark fulfilled'));
    expect(_body(fake, '$_base/r4/fulfill'), <String, Object?>{});
    expect(find.text('Marked fulfilled.'), findsOneWidget);
    expect(find.text('Fulfilled'), findsOneWidget);
    expect(find.bySemanticsLabel('Mark fulfilled: Tissues (12)'), findsNothing);
  });

  testWidgets('a decline needs a note, which the list then shows', (tester) async {
    final status = {'r2': 'requested', 'r3': 'requested', 'r4': 'approved'};
    final (fake, _) = await _pump(tester, 'principal', const SchoolSuppliesScreen(), _leader(status, more: {
      'POST $_base/r3/decide': (r) {
        status['r3'] = 'declined';
        status['note'] = (jsonDecode(r.body) as Map)['note'] as String;
        return {'data': _req('r3', 'declined')};
      },
    }));
    await _tap(tester, find.bySemanticsLabel('Decline: Glitter (40)'));
    expect(find.text('Decline this request?'), findsOneWidget);
    // An empty note can't be sent, and Cancel sends nothing.
    await _tap(tester, _inDialog('Decline request'));
    expect(find.byType(AlertDialog), findsOneWidget);
    await _tap(tester, _inDialog('Cancel'));
    expect(fake.sent('POST', '$_base/r3/decide'), isEmpty);

    await _tap(tester, find.bySemanticsLabel('Decline: Glitter (40)'));
    await tester.enterText(find.widgetWithText(TextField, 'Why decline?'), 'Not in this term\'s budget.');
    await _tap(tester, _inDialog('Decline request'));
    expect(_body(fake, '$_base/r3/decide'), {'decision': 'declined', 'note': 'Not in this term\'s budget.'});
    expect(find.text('Request declined.'), findsOneWidget);
    expect(find.text('Declined'), findsOneWidget);
    expect(find.text('Note: Not in this term\'s budget.'), findsOneWidget);
    expect(find.bySemanticsLabel('Decline: Glitter (40)'), findsNothing);
  });

  testWidgets('refusals are said in plain words, and a failed request is not queued', (tester) async {
    var offline = true;
    final (fake, app) = await _pump(tester, 'nurse', const SchoolSuppliesScreen(), {
      'GET $_base': (_) => {'data': []},
      'POST $_base': (_) => offline ? throw http.ClientException('offline') : _refused(400, 'request_refused'),
    });
    await tester.enterText(find.widgetWithText(TextField, 'Item'), 'Ice packs');
    await tester.enterText(find.widgetWithText(TextField, 'Quantity'), '10');
    await _tap(tester, find.text('Send request'));
    expect(fake.sent('POST', _base), hasLength(1));
    expect(find.text('You\'re offline. Nothing was sent.'), findsWidgets);
    expect(await app.queue.length, 0);
    expect(_field(tester, 'Item'), 'Ice packs', reason: 'what they typed stays to send again');

    offline = false;
    await _tap(tester, find.text('Send request'));
    expect(find.text('A request can\'t name a student. Take the name out and send it again.'), findsWidgets);
    expect(await app.queue.length, 0);
    expect(find.text('No requests yet. Use the form above to ask for supplies.'), findsOneWidget);
  });

  testWidgets('a decision the API refuses is said in plain words', (tester) async {
    final status = {'r2': 'requested', 'r3': 'requested', 'r4': 'approved'};
    final (fake, _) = await _pump(tester, 'principal', const SchoolSuppliesScreen(), _leader(status, more: {
      'POST $_base/r2/decide': (_) => _refused(409, 'wrong_status'),
    }));
    await _tap(tester, find.bySemanticsLabel('Approve: Graph paper (5)'));
    await _tap(tester, _inDialog('Approve request'));
    expect(fake.sent('POST', '$_base/r2/decide'), hasLength(1));
    expect(find.text('This request has already moved on. Pull down to see where it stands.'), findsWidgets);
  });

  testWidgets('the superintendent reads the district\'s requests with their schools and asks for none', (tester) async {
    final (fake, _) = await _pump(tester, 'superintendent', const SchoolSuppliesScreen(), {
      'GET $_base': (_) => {
            'data': [_req('r9', 'requested', item: 'Lab goggles', quantity: 30, school: 's2')]
          },
      'GET /api/schools': (_) => {
            'data': [
              {'id': 's1', 'name': 'Maple Elementary'},
              {'id': 's2', 'name': 'Oak Middle'},
            ]
          },
    });
    expect(find.text('Ask for supplies'), findsNothing);
    expect(find.text('Your requests'), findsNothing);
    expect(find.text('Lab goggles (30)'), findsOneWidget);
    expect(find.text('A staff member asked Sun, Dec 20 · Oak Middle'), findsOneWidget);
    expect(find.bySemanticsLabel('Approve: Lab goggles (30)'), findsOneWidget);
    expect(fake.requests.where((r) => r.method != 'GET'), isEmpty);
  });

  testWidgets('a principal links an approved request to their own waiting purchase request', (tester) async {
    final status = {'r2': 'requested', 'r3': 'requested', 'r4': 'approved'};
    var linked = false;
    final (fake, _) = await _pump(tester, 'principal', const SchoolSuppliesScreen(), _leader(status, more: {
      'GET $_base/r4/purchasing-link': (_) => linked
          ? {'data': {'id': 'k1', 'supplyRequestId': 'r4', 'purchaseRequestId': 'p1', 'linkedBy': 'u1', 'linkedAt': '2026-12-21T12:00:00Z'}}
          : null,
      'GET /api/purchasing/requests': (_) => {
            'data': [
              {'id': 'p1', 'schoolId': 's1', 'requestedBy': 'u1', 'title': 'School supplies: Tissues', 'amountCents': 1250, 'currency': 'USD', 'controlStatus': 'submitted'},
              {'id': 'p2', 'schoolId': 's1', 'requestedBy': 'u9', 'title': 'Bus tires', 'amountCents': 90000, 'currency': 'USD', 'controlStatus': 'submitted'},
              {'id': 'p3', 'schoolId': 's1', 'requestedBy': 'u1', 'title': 'Old order', 'amountCents': 500, 'currency': 'USD', 'controlStatus': 'approved'},
            ]
          },
      'GET /api/purchasing/requests/p1': (_) => {'data': {'id': 'p1', 'title': 'School supplies: Tissues', 'controlStatus': 'submitted'}},
      'POST $_base/r4/purchasing-link': (_) {
        linked = true;
        return {'data': {'id': 'k1', 'supplyRequestId': 'r4', 'purchaseRequestId': 'p1', 'linkedBy': 'u1', 'linkedAt': '2026-12-21T12:00:00Z'}};
      },
    }));
    expect(find.bySemanticsLabel('Purchasing link: Graph paper (5)'), findsNothing, reason: 'only an approved or fulfilled request');
    await _tap(tester, find.bySemanticsLabel('Purchasing link: Tissues (12)'));
    expect(find.text('Not linked yet. Pick one of your purchase requests at this school that is waiting for approval.'), findsOneWidget);
    expect(find.text('School supplies: Tissues · \$12.50'), findsOneWidget);
    expect(find.textContaining('Bus tires'), findsNothing, reason: 'another leader\'s purchase request');
    expect(find.textContaining('Old order'), findsNothing, reason: 'no longer waiting for approval');

    await _tap(tester, find.text('Link purchase request'));
    expect(find.text('Link this purchase request?'), findsOneWidget);
    await _tap(tester, _inDialog('Link'));
    expect(_body(fake, '$_base/r4/purchasing-link'), {'purchaseRequestId': 'p1'});
    expect(find.text('Linked.'), findsOneWidget);
    expect(find.text('Linked to the purchase request School supplies: Tissues.'), findsOneWidget);
    expect(find.text('Link purchase request'), findsNothing);
  });

  for (final role in ['driver', 'sro', 'it_admin', 'athletic_trainer', 'parent', 'pupil']) {
    testWidgets('a $role gets no supply requests entry', (tester) async {
      final (fake, _) = await _pump(tester, role, const SchoolSuppliesEntry(), {});
      expect(find.text('Supply requests'), findsNothing);
      expect(find.text('Open supply requests'), findsNothing);
      expect(fake.requests.where((r) => r.url.path.startsWith(_base)), isEmpty);
    });
  }

  testWidgets('a parent who reaches the screen anyway sees no access and nothing is asked', (tester) async {
    final (fake, _) = await _pump(tester, 'parent', const SchoolSuppliesScreen(), {});
    expect(find.text('You don\'t have access to supply requests.'), findsOneWidget);
    expect(fake.requests.where((r) => r.url.path.startsWith(_base)), isEmpty);
  });

  testWidgets('district IT has a Staffing tab but no supply requests in it', (tester) async {
    final fake = FakeServer({}, role: 'it_admin');
    await launch(tester, fake);
    await openTab(tester, 'Staffing');
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Open supply requests'), findsNothing);
    expect(fake.requests.where((r) => r.url.path.startsWith(_base)), isEmpty);
  });

  testWidgets('a coach, who has no Staffing tab, opens supply requests from My teams', (tester) async {
    await launch(tester, FakeServer({'GET /api/coach/teams': (_) => {'data': {'teams': [], 'elsewhere': []}}}, role: 'coach'));
    expect(find.text('Open supply requests'), findsOneWidget);
  });

  testWidgets('a librarian opens supply requests from the library desk', (tester) async {
    await launch(tester, FakeServer({}, role: 'librarian'));
    await tester.scrollUntilVisible(find.text('Open supply requests'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.text('Open supply requests'), findsOneWidget);
  });
}
