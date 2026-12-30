// VISIT-01 slice 7: the visitor desk, the officer's decision, the principal's
// lists and the emergency roster on the phone. The server decides who may do
// what; these check that the app asks for no more than /api/visitors/me allows.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/ui/screens/account_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/alerts_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/visitor_screens.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, incident, launch, now, openTab;

const unknownText = 'Couldn\'t check whether you work the visitor desk. Try again.';
const visitId = 'aaaaaaaa-0000-4000-8000-000000000001';

Map<String, Handler> me(Set<String> may) => {
      'GET /api/visitors/me': (_) => {
            'data': {for (final k in ['worksDesk', 'namesStaff', 'keepsList', 'decides', 'readsRoster', 'viewsIds']) k: may.contains(k)}
          },
    };

Map<String, Object?> visit(String name, {String id = visitId, String idType = 'state_id', String officeCheck = 'clear', String? signedInBy = 'Sasha Desk', Object? signedOutAt}) => {
      'id': id, 'visitorName': name, 'visitorType': 'contractor', 'reason': 'repair', 'destination': 'gym', 'hostName': null, 'idType': idType,
      'signedInAt': now, 'signedInBy': signedInBy, 'signedOutAt': signedOutAt, 'signedOutBy': signedOutAt == null ? null : 'Sasha Desk', 'earlierDay': false,
      'officeCheck': officeCheck, 'decidedBy': null, 'decidedAt': null, 'badgeNumber': 4, 'volunteerCheck': null, 'hasIdImage': false,
    };

Map<String, Object?> list({bool suspended = false, List<Object?> onSite = const [], List<Object?> waiting = const []}) =>
    {'data': {'suspended': suspended, 'badge': 'sticker', 'idImages': false, 'onSite': onSite, 'left': [], 'waiting': waiting}};

Map<String, Object?> live() => {'id': incident, 'status': 'active', 'kind': 'hold', 'isDrill': true, 'schoolName': 'Maple Elementary', 'startedAt': now, 'message': 'Drill.'};

Object? sent(FakeServer fake, String path) => jsonDecode(fake.sent('POST', path).single.body);

Future<void> push(WidgetTester tester, Widget screen) async {
  Navigator.of(tester.element(find.byType(Scaffold).first)).push(MaterialPageRoute<void>(builder: (_) => Scaffold(body: screen)));
  await tester.pumpAndSettle();
}

Future<void> tapOn(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

Future<void> choose(WidgetTester tester, String field, String option) async {
  await tapOn(tester, find.widgetWithText(DropdownButtonFormField<String>, field));
  await tester.tap(find.text(option).last);
  await tester.pumpAndSettle();
}

void main() {
  test('school leaders and secretaries have a Visitors tab; other staff, families and a TV don\'t', () {
    for (final role in ['principal', 'vice_principal', 'school_secretary']) {
      expect(tabsFor(role).where((t) => t.id == 'visitors' && t.native), hasLength(1), reason: role);
      expect(tabsFor(role, tv: true).any((t) => t.id == 'visitors'), isFalse, reason: role);
    }
    for (final role in ['teacher', 'sro', 'counselor', 'superintendent', 'parent', 'pupil', 'volunteer']) {
      expect(tabsFor(role).any((t) => t.id == 'visitors'), isFalse, reason: role);
    }
  });

  test('no visitor write is ever kept on the phone', () {
    for (final path in ['/api/visitors', '/api/visitors/$visitId/sign-out', '/api/visitors/$visitId/decision', '/api/visitors/no-entry', '/api/safety/incidents/$incident/visitors/$visitId/mark']) {
      expect(OfflineQueue.isQueueable('POST', path), isFalse, reason: path);
    }
  });

  testWidgets('the desk signs a visitor in with the ID it checked', (tester) async {
    final fake = FakeServer({
      ...me({'worksDesk'}),
      'GET /api/visitors': (_) => list(),
      'GET /api/visitors/hosts': (r) => {'data': [if (r.url.queryParameters['q'] == 'Riv') {'userId': 'u-rivera', 'displayName': 'Ms. Rivera'}]},
      'POST /api/visitors': (_) => {'data': visit('Sam Fixit')},
    }, role: 'school_secretary');
    await launch(tester, fake);
    await openTab(tester, 'Visitors');
    await tapOn(tester, find.text('Sign in'));
    expect(find.text('Enter the visitor\'s name.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Visitor\'s name'), 'Sam Fixit');
    await tapOn(tester, find.text('Sign in'));
    expect(find.text('Choose the ID you checked.'), findsOneWidget);
    expect(fake.sent('POST', '/api/visitors'), isEmpty);
    await choose(tester, 'ID checked', 'State ID card');
    await tester.enterText(find.widgetWithText(TextField, 'Staff member they\'re seeing (optional)'), 'Riv');
    await tapOn(tester, find.text('Find staff'));
    await tapOn(tester, find.text('Ms. Rivera'));
    expect(find.text('Seeing Ms. Rivera. They\'ll get a notice.'), findsOneWidget);
    await tapOn(tester, find.text('Sign in'));
    final body = sent(fake, '/api/visitors') as Map;
    expect(body.remove('requestId'), matches(RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')));
    expect(body, {'visitorName': 'Sam Fixit', 'visitorType': 'parent_guardian', 'reason': 'meeting', 'destination': 'front_office', 'idType': 'state_id', 'hostUserId': 'u-rivera'});
    expect(find.text('Sam Fixit is signed in.'), findsOneWidget);
    expect(tester.widget<TextField>(find.widgetWithText(TextField, 'Visitor\'s name')).controller!.text, isEmpty);
  });

  testWidgets('the desk opens the national search in the browser, and the address carries nothing', (tester) async {
    final opened = <Uri>[];
    final before = VisitorDeskScreen.opener;
    VisitorDeskScreen.opener = (u) async { opened.add(u); return true; };
    addTearDown(() => VisitorDeskScreen.opener = before);
    final fake = FakeServer({...me({'worksDesk'}), 'GET /api/visitors': (_) => list()}, role: 'school_secretary');
    await launch(tester, fake);
    await openTab(tester, 'Visitors');
    await tapOn(tester, find.text('Open the national search'));
    expect(opened, [Uri.parse('https://www.nsopw.gov/')]);
  });

  testWidgets('a refused sign-in keeps what the desk typed, and the same request goes again', (tester) async {
    final fake = FakeServer({
      ...me({'worksDesk'}),
      'GET /api/visitors': (_) => list(),
      'POST /api/visitors': (_) => http.Response('{"error":"visits_suspended"}', 409),
    }, role: 'school_secretary');
    await launch(tester, fake);
    await openTab(tester, 'Visitors');
    await tester.enterText(find.widgetWithText(TextField, 'Visitor\'s name'), 'Sam Fixit');
    await choose(tester, 'ID checked', 'Passport');
    await tapOn(tester, find.text('Sign in'));
    expect(find.text('New visits are paused during the lockdown.'), findsOneWidget);
    expect(tester.widget<TextField>(find.widgetWithText(TextField, 'Visitor\'s name')).controller!.text, 'Sam Fixit');
    await tapOn(tester, find.text('Sign in'));
    final ids = {for (final r in fake.sent('POST', '/api/visitors')) (jsonDecode(r.body) as Map)['requestId']};
    expect(fake.sent('POST', '/api/visitors'), hasLength(2));
    expect(ids, hasLength(1));
  });

  testWidgets('in a lockdown the desk can sign people out but not in, and a waiting visitor shows no reason', (tester) async {
    final fake = FakeServer({
      ...me({'worksDesk'}),
      'GET /api/visitors': (_) => list(suspended: true, onSite: [visit('Sam Fixit')], waiting: [visit('Robert Smith', id: 'aaaaaaaa-0000-4000-8000-000000000002', officeCheck: 'waiting')]),
      'POST /api/visitors/$visitId/sign-out': (_) => {'data': {'id': visitId}},
    }, role: 'school_secretary');
    await launch(tester, fake);
    await openTab(tester, 'Visitors');
    expect(find.textContaining('New visits are paused'), findsOneWidget);
    expect(find.text('Sign in'), findsNothing);
    expect(find.text('Please wait for the office. They aren\'t signed in yet.'), findsOneWidget);
    expect(find.textContaining('no-entry'), findsNothing);
    expect(find.text('Badge 4'), findsOneWidget);
    await tapOn(tester, find.text('Sign out'));
    expect(fake.sent('POST', '/api/visitors/$visitId/sign-out'), hasLength(1));
    expect(find.text('Sam Fixit is signed out.'), findsOneWidget);
  });

  testWidgets('a volunteer certified before the photo ID check reads "Needs ID check" at the desk', (tester) async {
    final fake = FakeServer({
      ...me({'worksDesk'}),
      'GET /api/visitors': (_) => list(onSite: [{...visit('Vera Volunteer'), 'visitorType': 'volunteer', 'volunteerCheck': 'needs_id_check'}]),
    }, role: 'school_secretary');
    await launch(tester, fake);
    await openTab(tester, 'Visitors');
    expect(find.textContaining('Needs ID check: certified before the photo ID check.'), findsOneWidget);
  });

  testWidgets('the desk checks the ID of someone who signed in on the tablet', (tester) async {
    final fake = FakeServer({
      ...me({'worksDesk'}),
      'GET /api/visitors': (_) => list(onSite: [visit('Sam Fixit', idType: 'unchecked', signedInBy: null)]),
      'POST /api/visitors/$visitId/id-check': (_) => {'data': visit('Sam Fixit')},
    }, role: 'school_secretary');
    await launch(tester, fake);
    await openTab(tester, 'Visitors');
    expect(find.textContaining('by the sign-in tablet'), findsOneWidget);
    await tapOn(tester, find.text('Check ID'));
    final dialog = find.byType(AlertDialog);
    await tester.tap(find.descendant(of: dialog, matching: find.widgetWithText(DropdownButtonFormField<String>, 'ID checked')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Passport').last);
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: dialog, matching: find.text('Save')));
    await tester.pumpAndSettle();
    expect(sent(fake, '/api/visitors/$visitId/id-check'), {'idType': 'passport'});
  });

  testWidgets('a secretary the principal hasn\'t named is told whom to ask, and no visitor is read', (tester) async {
    final fake = FakeServer(me({}), role: 'school_secretary');
    await launch(tester, fake);
    await openTab(tester, 'Visitors');
    expect(find.text('Your principal chooses who works the visitor desk. Ask them to add you.'), findsOneWidget);
    expect(fake.sent('GET', '/api/visitors'), isEmpty);
    expect(fake.sent('GET', '/api/visitors/no-entry'), isEmpty);
  });

  testWidgets('the school officer opens the desk from Alerts and decides on a possible match', (tester) async {
    final fake = FakeServer({
      ...me({'decides', 'keepsList'}),
      'GET /api/comms/announcements': (_) => {'data': []},
      'GET /api/visitors/checks': (_) => {'data': [{...visit('Rob Smith', officeCheck: 'waiting'), 'matches': [{'personName': 'Robert Smith', 'otherNames': ['Bobby Smith']}], 'stateMatches': [{'state': 'Georgia', 'personName': 'SMITH, ROBERT', 'birthYear': 1961}]}]},
      'GET /api/visitors/warnings': (_) => {'data': [{'id': 'w1', 'visitorName': 'Vic Volunteer', 'visitorType': 'volunteer', 'reason': 'volunteering', 'signedInAt': now, 'signedOutAt': null, 'warnings': ['volunteer_expired']}]},
      'GET /api/visitors/no-entry': (_) => {'data': []},
      'POST /api/visitors/$visitId/decision': (_) => {'data': {'id': visitId}},
    }, role: 'sro');
    await launch(tester, fake);
    await push(tester, const AlertsScreen());
    await tapOn(tester, find.text('Visitor desk'));
    expect(find.text('Close to Robert Smith (also Bobby Smith) on the no-entry list.'), findsOneWidget);
    expect(find.text('SMITH, ROBERT, born 1961 (Georgia)'), findsOneWidget);
    expect(find.text('Their volunteer certification has expired.'), findsOneWidget);
    expect(find.text('Who works the desk'), findsNothing);
    await tapOn(tester, find.text('Don\'t let them in'));
    expect(find.text('Turn Rob Smith away?'), findsOneWidget);
    expect(fake.sent('POST', '/api/visitors/$visitId/decision'), isEmpty);
    await tester.tap(find.widgetWithText(FilledButton, 'Don\'t let them in'));
    await tester.pumpAndSettle();
    expect(sent(fake, '/api/visitors/$visitId/decision'), {'admit': false});
  });

  testWidgets('a teacher who isn\'t named sees no way in, on Alerts or Account', (tester) async {
    final fake = FakeServer({...me({}), 'GET /api/memberships': (_) => {'data': []}}, role: 'teacher');
    await launch(tester, fake);
    await push(tester, const AlertsScreen());
    expect(fake.sent('GET', '/api/visitors/me'), hasLength(1));
    expect(find.text('Visitor desk'), findsNothing);
    await push(tester, const AccountScreen());
    expect(find.text('Visitor desk'), findsNothing);
  });

  testWidgets('when the check fails, Alerts and Account offer only to check again, and a yes opens the desk', (tester) async {
    Object? answer = http.Response('{"error":"unavailable"}', 503);
    final fake = FakeServer({'GET /api/visitors/me': (_) => answer, 'GET /api/memberships': (_) => {'data': []}}, role: 'teacher');
    await launch(tester, fake);
    await push(tester, const AccountScreen());
    expect(find.text(unknownText), findsOneWidget);
    expect(find.text('Visitor desk'), findsNothing);
    await push(tester, const AlertsScreen());
    expect(find.text(unknownText), findsOneWidget);
    for (final still in <Object>[http.Response('{"error":"rate_limited"}', 429), http.Response('<html>', 200), {'data': <String, Object?>{}}]) {
      answer = still;
      await tapOn(tester, find.text('Try again'));
      expect(find.text(unknownText), findsOneWidget);
      expect(find.text('Visitor desk'), findsNothing);
    }
    answer = me({'worksDesk'})['GET /api/visitors/me']!(http.Request('GET', Uri()));
    await tapOn(tester, find.text('Try again'));
    expect(find.text(unknownText), findsNothing);
    expect(find.text('Visitor desk'), findsOneWidget);
    expect(fake.sent('GET', '/api/visitors'), isEmpty);
  });

  testWidgets('offline is unknown too, and a refusal is a no', (tester) async {
    var offline = true;
    final fake = FakeServer({
      'GET /api/visitors/me': (_) => offline ? throw http.ClientException('offline') : http.Response('{"error":"forbidden"}', 403),
    }, role: 'nurse');
    await launch(tester, fake);
    await push(tester, const AlertsScreen());
    expect(find.text(unknownText), findsOneWidget);
    offline = false;
    await tapOn(tester, find.text('Try again'));
    expect(find.text(unknownText), findsNothing);
    expect(find.text('Visitor desk'), findsNothing);
  });

  testWidgets('a principal adds to the no-entry list and names a safety contact', (tester) async {
    final fake = FakeServer({
      ...me({'namesStaff', 'keepsList'}),
      'GET /api/visitors/no-entry': (_) => {'data': [{'id': 'n1', 'personName': 'Robert Smith', 'otherNames': [], 'addedAt': now, 'addedBy': 'Pat Principal'}]},
      'GET /api/visitors/staff': (_) => {'data': {'staff': [], 'eligible': [{'userId': 'u-c', 'displayName': 'Casey Counselor'}]}},
      'POST /api/visitors/no-entry': (_) => {'data': {'id': 'n2'}},
      'POST /api/visitors/no-entry/n1/remove': (_) => {'data': {'id': 'n1'}},
      'POST /api/visitors/staff': (_) => {'data': {'id': 's1'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Visitors');
    await tester.enterText(find.widgetWithText(TextField, 'Person\'s full name'), 'Jordan Vale');
    await tester.enterText(find.widgetWithText(TextField, 'Other names they use (optional)'), 'Jo Vale, , J. Vale');
    await tapOn(tester, find.text('Add to the list'));
    expect(sent(fake, '/api/visitors/no-entry'), {'personName': 'Jordan Vale', 'otherNames': ['Jo Vale', 'J. Vale']});
    await tapOn(tester, find.text('Take off'));
    await tester.tap(find.widgetWithText(FilledButton, 'Take off'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/visitors/no-entry/n1/remove'), hasLength(1));
    await choose(tester, 'Staff member', 'Casey Counselor');
    await choose(tester, 'What they do', 'Safety contact');
    await tapOn(tester, find.text('Add'));
    expect(sent(fake, '/api/visitors/staff'), {'userId': 'u-c', 'duty': 'safety_contact'});
  });

  group('the emergency roster', () {
    Map<String, Object?> roster({required bool canMark}) => {'data': {
          'canMark': canMark,
          'visitors': [{'id': visitId, 'visitorName': 'Sam Fixit', 'visitorType': 'contractor', 'destination': 'gym', 'hostName': null, 'waiting': false, 'signedInAt': now, 'signedOutAt': null, 'earlierDay': false, 'mark': null, 'markedBy': null, 'markedAt': null}],
          'totals': {'visitors': 1, 'accounted': 0, 'notFound': 0, 'left': 0, 'unmarked': 1},
        }};
    const path = '/api/safety/incidents/$incident/visitors';

    testWidgets('a named reader marks a visitor', (tester) async {
      final fake = FakeServer({
        ...me({'readsRoster', 'worksDesk'}),
        'GET $path': (_) => roster(canMark: true),
        'POST $path/$visitId/mark': (_) => {'data': {'id': visitId, 'status': 'accounted'}},
      }, role: 'school_secretary', incidents: [live()]);
      await launch(tester, fake);
      expect(find.text('Sam Fixit'), findsOneWidget);
      expect(find.text('Open the visitor desk'), findsOneWidget);
      await tapOn(tester, find.widgetWithText(ChoiceChip, 'Accounted for'));
      expect(sent(fake, '$path/$visitId/mark'), {'status': 'accounted'});
      expect(fake.sent('GET', path), hasLength(2));
    });

    testWidgets('the superintendent reads the list and marks nobody', (tester) async {
      final fake = FakeServer({'GET $path': (_) => roster(canMark: false)}, role: 'superintendent', incidents: [live()]);
      await launch(tester, fake);
      expect(find.text('Sam Fixit'), findsOneWidget);
      expect(find.widgetWithText(ChoiceChip, 'Accounted for'), findsNothing);
      expect(find.text('Open the visitor desk'), findsNothing);
    });

    testWidgets('staff who may not read it are shown nothing, and the list isn\'t asked for', (tester) async {
      final fake = FakeServer(me({}), role: 'counselor', incidents: [live()]);
      await launch(tester, fake);
      expect(find.text('Visitors'), findsNothing);
      expect(fake.sent('GET', path), isEmpty);
    });

    testWidgets('when the check fails, staff can check again, and the list is asked for only after a yes', (tester) async {
      Object? answer = http.Response('{"error":"unavailable"}', 503);
      final fake = FakeServer({'GET /api/visitors/me': (_) => answer, 'GET $path': (_) => roster(canMark: true)}, role: 'counselor', incidents: [live()]);
      await launch(tester, fake);
      expect(find.text(unknownText), findsOneWidget);
      await tapOn(tester, find.text('Try again'));
      expect(find.text(unknownText), findsOneWidget);
      expect(find.text('Sam Fixit'), findsNothing);
      expect(fake.sent('GET', path), isEmpty);
      answer = me({'readsRoster'})['GET /api/visitors/me']!(http.Request('GET', Uri()));
      await tapOn(tester, find.text('Try again'));
      expect(find.text(unknownText), findsNothing);
      expect(find.text('Sam Fixit'), findsOneWidget);
      expect(fake.sent('GET', path), hasLength(1));
    });

    testWidgets('a family is never asked about', (tester) async {
      final fake = FakeServer({}, role: 'parent', incidents: [live()]);
      await launch(tester, fake);
      expect(fake.sent('GET', '/api/visitors/me'), isEmpty);
      expect(fake.sent('GET', path), isEmpty);
    });
  });
}
