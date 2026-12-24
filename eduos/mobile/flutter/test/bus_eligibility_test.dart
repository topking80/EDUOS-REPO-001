// TRN-06 slice 5: bus eligibility on the phone. A guardian asks for the bus for
// their own child, sees Received, then the answer in plain words, and asks one
// second look at a "not eligible" answer; a failed save is never queued and says
// nothing was saved. The school's transport managers only read: requests
// waiting, riding without current eligibility (counts per school for the
// superintendent) and a learner's decisions. Drivers, teachers and everyone else
// see nothing new. The API's own tests (transport-requests, transport-eligibility,
// transport-home-address) prove who may read or write.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/arrival_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/bus_eligibility_screens.dart';
import 'package:eduos_mobile_branding/ui/screens/operations_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, server;

const _base = '/api/transport/eligibility/students';
const _k1 = '$_base/k1';

String _yearOf(DateTime d) => d.month >= 7 ? '${d.year}-${d.year + 1}' : '${d.year - 1}-${d.year}';
final _thisYear = _yearOf(DateTime.now());
final _nextYear = '${int.parse(_thisYear.substring(0, 4)) + 1}-${int.parse(_thisYear.substring(0, 4)) + 2}';
String _said(String y) => '${y.substring(0, 5)}${y.substring(7)}';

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

Map<String, Handler> _family(Map<String, Handler> more, {List<Map<String, Object?>>? kids}) => {
      'GET /api/home': (_) => {
            'data': {
              'children': kids ?? [{'id': 'k1', 'display_name': 'Ava Lopez', 'grade_level': '3', 'school_name': 'Maple Elementary'}]
            }
          },
      'GET /api/transport/today': (_) => {'data': {'riders': []}},
      'GET $_k1/home-address': (_) => {
            'data': {
              'studentId': 'k1',
              'address': {'street': '12 Elm St', 'unit': null, 'city': 'Maple', 'postalCode': '12345', 'givenAt': '2026-12-01T12:00:00Z'}
            }
          },
      ...more,
    };

http.Response _refused(int status, String error) => http.Response('{"error":"$error"}', status, headers: {'content-type': 'application/json'});

Future<void> _tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.tap(f);
  await tester.pumpAndSettle();
}

String _field(WidgetTester tester, String label) => tester.widget<TextField>(find.widgetWithText(TextField, label)).controller!.text;

void main() {
  test('bus requests and second looks are never queued offline', () {
    expect(OfflineQueue.isQueueable('POST', '$_k1/requests'), isFalse);
    expect(OfflineQueue.isQueueable('POST', '$_k1/decisions/d1/second-look'), isFalse);
  });

  testWidgets('a guardian asks for the bus with the address on file and sees Received', (tester) async {
    var asked = false;
    final (fake, _) = await _pump(tester, 'parent', const ArrivalScreen(), _family({
      'GET $_k1/requests': (_) => {
            'data': {
              'studentId': 'k1',
              'requests': [
                if (asked)
                  {'id': 'q1', 'schoolYear': _thisYear, 'program': 'Career Center', 'note': 'Ava walks past the quarry.', 'enteredBySchool': false,
                   'requestedAt': '2026-12-24T12:00:00Z', 'status': 'received', 'words': 'Received', 'answer': null, 'secondLookAllowed': false},
              ],
              'secondLooks': [],
            }
          },
      'POST $_k1/requests': (_) {
        asked = true;
        return {'data': {'id': 'q1', 'status': 'received', 'words': 'Received'}};
      },
    }));
    expect(find.text('Bus for Ava Lopez'), findsOneWidget);
    expect(find.text('No bus request yet.'), findsOneWidget);
    expect(find.text('This school year (${_said(_thisYear)})'), findsOneWidget);
    expect(_field(tester, 'Street'), '12 Elm St', reason: 'the address on file fills the form');
    expect(_field(tester, 'Postal code'), '12345');
    expect(find.textContaining('never uses your location'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextField, 'Program at another site (optional)'), 'Career Center');
    await tester.enterText(find.widgetWithText(TextField, 'Note for the school (optional)'), 'Ava walks past the quarry.');
    await _tap(tester, find.bySemanticsLabel('Ask for the bus for Ava Lopez'));
    expect(jsonDecode(fake.sent('POST', '$_k1/requests').single.body), {
      'schoolYear': _thisYear,
      'address': {'street': '12 Elm St', 'city': 'Maple', 'postalCode': '12345'},
      'program': 'Career Center',
      'note': 'Ava walks past the quarry.',
    });
    expect(find.text('Received.'), findsOneWidget);
    expect(find.text('Request for ${_said(_thisYear)}'), findsOneWidget);
    expect(find.text('Received'), findsOneWidget);
    expect(find.text('Received. The school will answer here.'), findsOneWidget);
    expect(find.text('Your note: Ava walks past the quarry.'), findsOneWidget);
    expect(find.text('Ask for a second look'), findsNothing);
    // One open request per child and school year: only next year is left to ask.
    expect(find.text('This school year (${_said(_thisYear)})'), findsNothing);
    expect(find.text('Next school year (${_said(_nextYear)})'), findsOneWidget);
  });

  testWidgets('a guardian sees the answer in plain words and asks one second look at "not eligible"', (tester) async {
    var looked = false;
    final (fake, _) = await _pump(tester, 'parent', const ArrivalScreen(), _family({
      'GET $_k1/requests': (_) => {
            'data': {
              'studentId': 'k1',
              'requests': [
                {'id': 'q2', 'schoolYear': _nextYear, 'program': null, 'note': null, 'enteredBySchool': true, 'requestedAt': '2026-12-21T12:00:00Z',
                 'status': 'answered', 'words': 'Eligible for the bus: lives more than 1.5 miles from school.', 'secondLookAllowed': false,
                 'answer': {'decisionId': 'd2', 'outcome': 'eligible', 'basis': 'distance', 'name': null, 'distanceMiles': 2.1, 'decidedAt': '2026-12-22T12:00:00Z'}},
                {'id': 'q1', 'schoolYear': _thisYear, 'program': null, 'note': null, 'enteredBySchool': false, 'requestedAt': '2026-12-20T12:00:00Z',
                 'status': 'answered', 'words': 'Not eligible for the bus.', 'secondLookAllowed': !looked,
                 'answer': {'decisionId': 'd1', 'outcome': 'not_eligible', 'basis': null, 'name': null, 'distanceMiles': 1.2, 'decidedAt': '2026-12-22T12:00:00Z'}},
              ],
              'secondLooks': [
                if (looked)
                  {'id': 'sl1', 'decisionId': 'd1', 'schoolYear': _thisYear, 'note': 'The road has no sidewalk.', 'askedAt': '2026-12-24T12:00:00Z',
                   'status': 'received', 'words': 'Received', 'answer': null},
              ],
            }
          },
      'POST $_k1/decisions/d1/second-look': (_) {
        looked = true;
        return {'data': {'id': 'sl1', 'status': 'received', 'words': 'Received'}};
      },
    }));
    expect(find.text('Not eligible for the bus.'), findsOneWidget);
    expect(find.text('Not eligible'), findsOneWidget);
    expect(find.text('The school measured the walk at 1.2 miles.'), findsOneWidget);
    expect(find.text('Eligible for the bus: lives more than 1.5 miles from school.'), findsOneWidget);
    expect(find.text('Eligible'), findsOneWidget);
    expect(find.text('The school measured the walk at 2.1 miles.'), findsOneWidget);
    expect(find.textContaining('entered by the school'), findsOneWidget);
    expect(find.bySemanticsLabel('Ask for a second look for Ava Lopez'), findsOneWidget, reason: 'only on the "not eligible" answer');

    // Cancel sends nothing; an empty note can't be sent.
    await _tap(tester, find.bySemanticsLabel('Ask for a second look for Ava Lopez'));
    expect(find.text('Why should the district look again? The superintendent decides, and their answer stands.'), findsOneWidget);
    await _tap(tester, find.widgetWithText(FilledButton, 'Ask for a second look'));
    expect(find.byType(AlertDialog), findsOneWidget);
    await _tap(tester, find.text('Cancel'));
    expect(fake.sent('POST', '$_k1/decisions/d1/second-look'), isEmpty);

    await _tap(tester, find.bySemanticsLabel('Ask for a second look for Ava Lopez'));
    await tester.enterText(find.widgetWithText(TextField, 'Your note'), 'The road has no sidewalk.');
    await _tap(tester, find.widgetWithText(FilledButton, 'Ask for a second look'));
    expect(jsonDecode(fake.sent('POST', '$_k1/decisions/d1/second-look').single.body), {'note': 'The road has no sidewalk.'});
    expect(find.text('Received.'), findsOneWidget);
    expect(find.text('Second look for ${_said(_thisYear)}'), findsOneWidget);
    expect(find.text('Received'), findsOneWidget);
    expect(find.text('Your note: The road has no sidewalk.'), findsOneWidget);
    expect(find.bySemanticsLabel('Ask for a second look for Ava Lopez'), findsNothing, reason: 'one second look per decision');
  });

  testWidgets('a request that fails offline is not saved or queued; refusals are said plainly', (tester) async {
    var offline = true;
    final (fake, app) = await _pump(tester, 'parent', const ArrivalScreen(), _family({
      'GET $_k1/requests': (_) => {'data': {'studentId': 'k1', 'requests': [], 'secondLooks': []}},
      'POST $_k1/requests': (_) => offline ? throw http.ClientException('offline') : _refused(422, 'program_not_listed'),
    }));
    // No address: nothing is sent.
    await tester.enterText(find.widgetWithText(TextField, 'Street'), '  ');
    await _tap(tester, find.bySemanticsLabel('Ask for the bus for Ava Lopez'));
    expect(find.text('Check the address: a street, a town or city and a postal code, without symbols like < or >.'), findsOneWidget);
    expect(fake.sent('POST', '$_k1/requests'), isEmpty);

    await tester.enterText(find.widgetWithText(TextField, 'Street'), '12 Elm St');
    await tester.enterText(find.widgetWithText(TextField, 'Program at another site (optional)'), 'Space Camp');
    await _tap(tester, find.bySemanticsLabel('Ask for the bus for Ava Lopez'));
    expect(fake.sent('POST', '$_k1/requests'), hasLength(1));
    expect(find.text('You\'re offline. Nothing was saved.'), findsOneWidget);
    expect(await app.queue.length, 0);
    expect(find.text('No bus request yet.'), findsOneWidget);
    expect(_field(tester, 'Program at another site (optional)'), 'Space Camp', reason: 'what they typed stays to send again');

    offline = false;
    await _tap(tester, find.bySemanticsLabel('Ask for the bus for Ava Lopez'));
    expect(find.text('That program isn\'t on the district\'s list. Leave it blank, or ask the school for the program\'s name.'), findsOneWidget);
    expect(await app.queue.length, 0);
  });

  testWidgets('a guardian sees only their own children, and none the API refuses', (tester) async {
    final (fake, _) = await _pump(tester, 'parent', const ArrivalScreen(), _family({
      'GET $_k1/requests': (_) => {'data': {'studentId': 'k1', 'requests': [], 'secondLooks': []}},
      // k2: a custody restriction; the API answers 404 (FakeServer's default).
    }, kids: [
      {'id': 'k1', 'display_name': 'Ava Lopez', 'grade_level': '3', 'school_name': 'Maple Elementary'},
      {'id': 'k2', 'display_name': 'Ben Lopez', 'grade_level': '5', 'school_name': 'Maple Elementary'},
    ]));
    expect(find.text('Bus for Ava Lopez'), findsOneWidget);
    expect(find.text('Bus for Ben Lopez'), findsNothing);
    expect(find.textContaining('Ben Lopez'), findsNothing);
    final asked = fake.requests.map((r) => r.url.path).where((p) => p.startsWith('/api/transport/eligibility/')).toSet();
    expect(asked, {'$_k1/requests', '$_k1/home-address', '$_base/k2/requests'}, reason: 'only the children /api/home lists; no address read where the API refused');
  });

  testWidgets('staff on the Arrival screen get no bus request cards', (tester) async {
    final (fake, _) = await _pump(tester, 'teacher', const ArrivalScreen(), _family({}));
    expect(find.textContaining('Bus for'), findsNothing);
    expect(fake.sent('GET', '/api/home'), isEmpty);
    expect(fake.requests.where((r) => r.url.path.startsWith('/api/transport/eligibility/')), isEmpty);
  });

  Map<String, Handler> manager({List<Map<String, Object?>>? counts}) => {
        'GET /api/transport/today': (_) => {'data': {'routes': [], 'riders': []}},
        'GET /api/transport/eligibility/requests': (_) => {
              'data': {
                'schoolId': counts == null ? 's1' : null,
                'requests': [
                  {'id': 'q1', 'studentId': 'k1', 'name': 'Ava Lopez', 'grade': '3', 'schoolId': 's2', 'schoolYear': '2026-2027', 'program': null,
                   'note': 'Ava walks past the quarry.', 'enteredBySchool': false, 'requestedAt': '2026-12-20T12:00:00Z', 'status': 'received'},
                ],
              }
            },
        'GET /api/transport/eligibility/riders-without-current': (r) => counts != null && r.url.queryParameters['schoolId'] == null
            ? {'data': {'counts': counts}}
            : {
                'data': {
                  'schoolId': r.url.queryParameters['schoolId'] ?? 's1',
                  'riders': [
                    {'studentId': 'k2', 'name': 'Ben Lopez', 'grade': '5', 'routeId': 'rt1', 'routeName': 'North loop', 'schoolYear': '2026-2027', 'status': 'not_eligible'},
                    {'studentId': 'k3', 'name': 'Cal Diaz', 'grade': null, 'routeId': 'rt1', 'routeName': 'North loop', 'schoolYear': '2026-2027', 'status': 'none'},
                  ],
                }
              },
        'GET $_k1/decisions': (_) => {
              'data': {
                'studentId': 'k1', 'schoolId': 's2', 'schoolYear': '2026-2027', 'eligibleNow': true,
                'current': {'id': 'd2', 'schoolId': 's2', 'schoolYear': '2026-2027', 'outcome': 'eligible', 'basis': 'distance', 'name': null,
                            'distanceMiles': 2.1, 'decidedBy': 'Principal S1', 'decidedAt': '2026-12-22T12:00:00Z'},
                'decisions': [
                  {'id': 'd2', 'schoolId': 's2', 'schoolYear': '2026-2027', 'outcome': 'eligible', 'basis': 'distance', 'name': null,
                   'distanceMiles': 2.1, 'decidedBy': 'Principal S1', 'decidedAt': '2026-12-22T12:00:00Z'},
                  {'id': 'd1', 'schoolId': 's2', 'schoolYear': '2025-2026', 'outcome': 'eligible', 'basis': 'hazard', 'name': 'Route 9',
                   'distanceMiles': null, 'decidedBy': 'Principal S1', 'decidedAt': '2025-08-20T12:00:00Z'},
                ],
              }
            },
      };

  void readOnly(FakeServer fake) {
    expect(find.byType(FilledButton), findsNothing);
    expect(find.byType(OutlinedButton), findsNothing);
    expect(find.byType(TextField), findsNothing);
    for (final write in ['Record decision', 'Answer', 'Take off the bus', 'Put on the bus', 'Save rules', 'Save address', 'Decide']) {
      expect(find.text(write), findsNothing);
    }
    expect(fake.requests.where((r) => r.method != 'GET'), isEmpty);
  }

  testWidgets('a principal reads requests waiting, riders without current eligibility and a learner\'s decisions', (tester) async {
    final (fake, _) = await _pump(tester, 'principal', const TransportScreen(), manager());
    expect(find.text('Transport eligibility'), findsOneWidget);
    await _tap(tester, find.text('Open transport eligibility'));
    expect(find.byType(BusEligibilityScreen), findsOneWidget);
    expect(find.textContaining('Grade 3 · for 2026-27 · from the family'), findsOneWidget);
    expect(find.textContaining('Note: Ava walks past the quarry.'), findsOneWidget);
    expect(find.text('Grade 5 · North loop · not eligible for 2026-27'), findsOneWidget);
    expect(find.text('North loop · no decision for 2026-27'), findsOneWidget);
    expect(fake.sent('GET', '/api/transport/eligibility/riders-without-current').single.url.queryParameters, isEmpty);
    expect(fake.sent('GET', '/api/transport/eligibility/second-looks'), isEmpty);
    readOnly(fake);

    await _tap(tester, find.text('Ava Lopez'));
    expect(find.text('Ava Lopez: the bus'), findsOneWidget);
    expect(find.text('This school year (2026-27)'), findsOneWidget);
    expect(find.text('Eligible for the bus: lives too far to walk · walk measured at 2.1 miles'), findsOneWidget);
    expect(find.text('2026-27: Eligible for the bus: lives too far to walk · walk measured at 2.1 miles'), findsOneWidget);
    expect(find.text('2025-26: Eligible for the bus: the walk crosses Route 9'), findsOneWidget);
    expect(find.textContaining('Principal S1, '), findsNWidgets(2));
    expect(find.textContaining('12 Elm St'), findsNothing, reason: 'the home address stays on the web');
    expect(fake.sent('GET', '$_k1/home-address'), isEmpty);
    readOnly(fake);
  });

  testWidgets('the superintendent sees counts per school, then one school\'s list', (tester) async {
    final (fake, _) = await _pump(tester, 'superintendent', const TransportScreen(), manager(counts: [
      {'schoolId': 's1', 'schoolName': 'Maple Elementary', 'riders': 0},
      {'schoolId': 's2', 'schoolName': 'Oak Middle', 'riders': 2},
    ]));
    await _tap(tester, find.text('Open transport eligibility'));
    expect(find.text('Maple Elementary: 0 riders'), findsOneWidget);
    expect(find.text('Oak Middle: 2 riders'), findsOneWidget);
    expect(find.textContaining('Grade 3 · Oak Middle · for 2026-27'), findsOneWidget, reason: 'the school is named for the superintendent');
    expect(find.text('Ben Lopez'), findsNothing);
    await _tap(tester, find.text('Maple Elementary: 0 riders'));
    expect(fake.sent('GET', '/api/transport/eligibility/riders-without-current'), hasLength(1), reason: 'a school with no riders opens nothing');
    await _tap(tester, find.text('Oak Middle: 2 riders'));
    expect(fake.sent('GET', '/api/transport/eligibility/riders-without-current').last.url.queryParameters, {'schoolId': 's2'});
    expect(find.text('Ben Lopez'), findsOneWidget);
    expect(find.text('Grade 5 · North loop · not eligible for 2026-27'), findsOneWidget);
    readOnly(fake);
  });

  for (final role in ['driver', 'teacher', 'school_secretary', 'nurse']) {
    testWidgets('a $role sees no transport eligibility entry', (tester) async {
      final (fake, _) = await _pump(tester, role, const TransportScreen(), manager());
      expect(find.text('Transport eligibility'), findsNothing);
      expect(find.text('Open transport eligibility'), findsNothing);
      expect(fake.requests.where((r) => r.url.path.startsWith('/api/transport/eligibility/')), isEmpty);
      expect(tabsFor(role).map((t) => t.id), isNot(contains('transport')), reason: 'and no Transport tab to reach it from');
    });
  }
}
