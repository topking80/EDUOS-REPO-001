// APP-04: a school leader's Rooms & devices tab on the phone: ask district IT
// for a device, put it in a room, retire it, keep rooms and their timetables,
// end a pairing and set shelter areas, with the web's words and routes. Only
// district IT approves devices or makes keys; a vice principal can't change a
// timetable.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab;

Map<String, Object?> body(http.Request r) => Map<String, Object?>.from(jsonDecode(r.body) as Map);

void main() {
  Map<String, Handler> api({Handler? retire, Handler? doorQr, bool canEdit = true}) => {
        'GET /api/rooms': (_) => {'data': [
              {'id': 'rm1', 'schoolId': 's1', 'name': 'Room 12', 'kind': 'classroom', 'building': 'North', 'capacity': 28, 'doorQr': false,
                'devices': [{'id': 'd1', 'kind': 'display', 'name': 'Front board'}]},
              {'id': 'rm2', 'schoolId': 's1', 'name': 'Library', 'kind': 'media_center', 'building': null, 'capacity': null, 'doorQr': true, 'devices': []},
            ]},
        'GET /api/devices': (_) => {'data': [
              {'id': 'd2', 'schoolId': 's1', 'name': 'Cart 3', 'kind': 'student_device', 'status': 'pending', 'capabilities': ['lock', 'unlock'], 'hasKey': false},
              {'id': 'd1', 'schoolId': 's1', 'name': 'Front board', 'kind': 'display', 'maker': 'Acme', 'model': 'X1', 'serial': 'SN9', 'status': 'approved',
                'roomId': 'rm1', 'room': 'Room 12', 'capabilities': ['show', 'blank'], 'hasKey': true, 'note': 'On the district list'},
              {'id': 'd3', 'schoolId': 's1', 'name': 'Speaker', 'kind': 'equipment', 'status': 'approved', 'capabilities': ['volume'], 'hasKey': false},
            ]},
        'POST /api/devices': (r) => {'data': {'id': 'd4', 'status': 'pending', ...body(r)}},
        'POST /api/devices/d3/place': (_) => {'data': {'id': 'd3', 'roomId': 'rm2'}},
        'POST /api/devices/d1/retire': retire ?? (_) => {'data': {'retired': true}},
        'POST /api/rooms': (_) => {'data': {'id': 'rm3'}},
        'POST /api/rooms/rm1/door-qr': doorQr ?? (_) => {'data': {'room': 'Room 12', 'path': '/app/#/scan?r=rm1&d=x', 'qr': ['1010', '0101', '1010', '0101'],
              'note': 'Print it now: it isn\'t shown again. Making a new one stops the old poster working.'}},
        'POST /api/rooms/rm2/door-qr': (_) => {'data': {'room': 'Library', 'path': '/app/#/scan?r=rm2&d=y', 'qr': ['11', '11'], 'note': 'Print it now.'}},
        'POST /api/rooms/rm2/archive': (_) => {'data': {'archived': true, 'devicesRemoved': 0}},
        'GET /api/rooms/rm1/timetable': (_) => {'data': [
              {'id': 't1', 'teacher': 'Jo Park', 'weekdays': [1, 2, 3, 4, 5], 'starts': '08:00', 'ends': '09:00', 'label': 'Period 1', 'course': 'Math 3'},
            ]},
        'GET /api/rooms/rm1/teachers': (_) => {'data': [
              {'id': 'u7', 'name': 'Jo Park', 'courses': [{'id': 'c1', 'title': 'Math 3'}]},
            ]},
        'POST /api/rooms/rm1/timetable': (_) => {'data': {'id': 't2'}},
        'GET /api/pairings': (_) => {'data': [
              {'id': 'p1', 'room': 'Room 12', 'teacher': 'Jo Park', 'controller': 'My phone', 'pairedAt': now, 'until': now},
            ]},
        'POST /api/pairings/p1/end': (_) => {'data': {'ended': true}},
        'GET /api/safety/shelter-areas': (_) => {'data': {
              'schoolId': 's1', 'canEdit': canEdit,
              'hazards': [{'key': 'tornado', 'label': 'Tornado'}, {'key': 'hazmat', 'label': 'Hazardous materials'}],
              'defaults': {'tornado': {'area': 'Gym hallway', 'setBy': 'Staff Member', 'setAt': now}},
              'rooms': [{'id': 'rm1', 'name': 'Room 12', 'building': 'North', 'areas': {}}],
            }},
        'PUT /api/safety/shelter-areas': (r) => {'data': body(r)},
      };

  Future<void> tapIt(WidgetTester tester, Finder f) async {
    await tester.ensureVisible(f);
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  Future<void> show(WidgetTester tester, String view) => tapIt(tester, find.widgetWithText(ChoiceChip, view));

  test('principals and vice principals get Rooms & devices; teachers and other staff don\'t', () {
    for (final role in ['principal', 'vice_principal']) {
      expect(tabsFor(role).where((t) => t.id == 'devices').map((t) => t.label), ['Rooms & devices'], reason: role);
    }
    for (final role in roleTabs.keys.where((r) => !const {'principal', 'vice_principal', 'it_admin'}.contains(r))) {
      expect(tabsFor(role).map((t) => t.id), isNot(contains('devices')), reason: role);
    }
  });

  testWidgets('devices: a principal asks district IT for one, with no school sent and no approve or key buttons', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Rooms & devices');
    expect(find.text('Cart 3'), findsOneWidget);
    expect(find.text('Waiting for district IT'), findsOneWidget);
    expect(find.textContaining('Acme X1 · SN SN9 · in Room 12'), findsOneWidget);
    expect(find.textContaining('District IT: On the district list'), findsOneWidget);
    // Only district IT decides or makes keys.
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Don\'t approve'), findsNothing);
    expect(find.textContaining('key'), findsNothing);
    expect(find.bySemanticsLabel('Put in a room: Cart 3'), findsNothing); // not approved yet

    await tapIt(tester, find.text('Ask for a device'));
    await tapIt(tester, find.text('Ask district IT'));
    expect(find.text('Enter a name.'), findsOneWidget);
    expect(fake.sent('POST', '/api/devices'), isEmpty);
    await tester.enterText(find.widgetWithText(TextFormField, 'Name'), 'Back board');
    await tapIt(tester, find.text('Switch input'));
    await tapIt(tester, find.text('Ask district IT'));
    final sent = fake.sent('POST', '/api/devices');
    expect(sent, hasLength(1));
    final b = body(sent.single);
    expect(b, isNot(contains('schoolId')));
    expect(b['kind'], 'display');
    expect(b['name'], 'Back board');
    expect(b['capabilities'], ['show', 'blank', 'volume', 'power']);
    expect(find.text('Sent to district IT for approval.'), findsOneWidget);
    expect(find.text('Ask district IT'), findsNothing); // the form closed
  });

  testWidgets('devices: an approved device goes in a room; retiring asks first, and an unanswered write says to check', (tester) async {
    final fake = FakeServer(api(retire: (_) => http.Response('{"error":"internal_server_error"}', 503)), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Rooms & devices');

    await tapIt(tester, find.bySemanticsLabel('Put in a room: Speaker'));
    await tapIt(tester, find.text('Not in a room'));
    await tapIt(tester, find.text('Library').last);
    await tapIt(tester, find.widgetWithText(FilledButton, 'Save'));
    expect(body(fake.sent('POST', '/api/devices/d3/place').single), {'roomId': 'rm2'});
    expect(find.text('Placed.'), findsOneWidget);

    await tapIt(tester, find.bySemanticsLabel('Retire: Front board'));
    await tapIt(tester, find.text('Cancel'));
    expect(fake.sent('POST', '/api/devices/d1/retire'), isEmpty);
    final reads = fake.sent('GET', '/api/devices').length;
    await tapIt(tester, find.bySemanticsLabel('Retire: Front board'));
    await tapIt(tester, find.widgetWithText(FilledButton, 'Retire'));
    expect(fake.sent('POST', '/api/devices/d1/retire'), hasLength(1));
    expect(find.text('We couldn\'t confirm whether that was saved. Check before trying again.'), findsOneWidget);
    expect(fake.sent('GET', '/api/devices').length, reads + 1);
  });

  testWidgets('rooms: add one and archive after a confirm', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Rooms & devices');
    await show(tester, 'Rooms');
    expect(find.text('Room 12'), findsOneWidget);
    expect(find.textContaining('North · 28 seats'), findsOneWidget);
    expect(find.textContaining('Media center'), findsOneWidget);

    await tapIt(tester, find.text('Add a room'));
    await tester.enterText(find.widgetWithText(TextFormField, 'Room name or number'), 'Room 14');
    await tester.enterText(find.widgetWithText(TextFormField, 'Seats (optional)'), '5000');
    await tapIt(tester, find.widgetWithText(FilledButton, 'Add'));
    expect(find.text('Enter a number from 1 to 1000.'), findsOneWidget);
    expect(fake.sent('POST', '/api/rooms'), isEmpty);
    await tester.enterText(find.widgetWithText(TextFormField, 'Seats (optional)'), '30');
    await tapIt(tester, find.widgetWithText(FilledButton, 'Add'));
    expect(body(fake.sent('POST', '/api/rooms').single), {'name': 'Room 14', 'kind': 'classroom', 'building': null, 'capacity': 30});

    await tapIt(tester, find.bySemanticsLabel('Archive room: Library'));
    expect(find.text('It leaves the list.'), findsOneWidget);
    await tapIt(tester, find.widgetWithText(FilledButton, 'Archive'));
    expect(fake.sent('POST', '/api/rooms/rm2/archive'), hasLength(1));
    expect(find.text('Archived.'), findsOneWidget);
  });

  testWidgets('door QR: a principal makes the poster, sends nothing but the room, and is told to screenshot it', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Rooms & devices');
    await show(tester, 'Rooms');
    final reads = fake.sent('GET', '/api/rooms').length;
    await tapIt(tester, find.bySemanticsLabel('Door QR: Room 12'));
    expect(find.text('New door QR for Room 12?'), findsNothing); // no poster yet, so nothing to replace
    expect(body(fake.sent('POST', '/api/rooms/rm1/door-qr').single), isEmpty);
    expect(find.text('Door QR: Room 12'), findsOneWidget);
    expect(find.text('Scan in: Room 12'), findsOneWidget);
    expect(find.bySemanticsLabel('QR code to scan into Room 12'), findsOneWidget);
    expect(find.textContaining('it isn\'t shown again'), findsOneWidget);
    expect(find.textContaining('Take a screenshot now and print it.'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/rooms'), hasLength(reads + 1)); // read again: the room now has a poster
  });

  testWidgets('door QR: replacing a poster asks first; a vice principal can make one too', (tester) async {
    final fake = FakeServer(api(), role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Rooms & devices');
    await show(tester, 'Rooms');
    await tapIt(tester, find.bySemanticsLabel('New door QR: Library'));
    expect(find.text('The old poster stops working. Print the new one.'), findsOneWidget);
    await tapIt(tester, find.text('Cancel'));
    expect(fake.sent('POST', '/api/rooms/rm2/door-qr'), isEmpty);
    await tapIt(tester, find.bySemanticsLabel('New door QR: Library'));
    await tapIt(tester, find.widgetWithText(FilledButton, 'Make a new one'));
    expect(fake.sent('POST', '/api/rooms/rm2/door-qr'), hasLength(1));
    expect(find.text('Scan in: Library'), findsOneWidget);
  });

  testWidgets('door QR: an unanswered request says to check, reads the rooms again and shows no poster', (tester) async {
    final fake = FakeServer(api(doorQr: (_) => http.Response('{"error":"internal_server_error"}', 503)), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Rooms & devices');
    await show(tester, 'Rooms');
    final reads = fake.sent('GET', '/api/rooms').length;
    await tapIt(tester, find.bySemanticsLabel('Door QR: Room 12'));
    expect(find.text('We couldn\'t confirm whether that was saved. Check before trying again.'), findsOneWidget);
    expect(find.text('Scan in: Room 12'), findsNothing);
    expect(fake.sent('GET', '/api/rooms'), hasLength(reads + 1));
  });

  testWidgets('door QR: a librarian reads the media center roll with no poster button', (tester) async {
    final fake = FakeServer({
      'GET /api/rooms': (_) => {'data': [{'id': 'r1', 'name': 'Library', 'kind': 'media_center', 'doorQr': true, 'devices': []}]},
      'GET /api/rooms/r1/roll': (_) => {'data': {'id': 'r1', 'name': 'Library', 'date': '2026-12-24', 'periods': [], 'unscheduled': []}},
    }, role: 'librarian');
    await launch(tester, fake);
    await openTab(tester, 'Media center');
    expect(fake.sent('GET', '/api/rooms/r1/roll'), hasLength(1));
    expect(find.textContaining('door QR', findRichText: true), findsNothing);
    expect(find.textContaining('Door QR', findRichText: true), findsNothing);
    expect(fake.requests.where((r) => r.url.path.endsWith('/door-qr')), isEmpty);
  });

  testWidgets('timetable: the principal adds a time for a teacher and course', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Rooms & devices');
    await show(tester, 'Rooms');
    await tapIt(tester, find.bySemanticsLabel('Timetable: Room 12'));
    expect(find.text('Weekdays · 08:00–09:00 · Math 3 · Period 1'), findsOneWidget);
    await tapIt(tester, find.widgetWithText(FilledButton, 'Add'));
    expect(find.text('Choose a teacher.'), findsOneWidget);
    expect(fake.sent('POST', '/api/rooms/rm1/timetable'), isEmpty);

    await tapIt(tester, find.ancestor(of: find.text('Choose a teacher…'), matching: find.byType(DropdownButtonFormField<String>)));
    await tapIt(tester, find.text('Jo Park').last);
    await tapIt(tester, find.text('No course'));
    await tapIt(tester, find.text('Math 3').last);
    await tapIt(tester, find.widgetWithText(FilterChip, 'Fri'));
    await tester.enterText(find.widgetWithText(TextField, 'Class or period (optional)'), 'Period 2');
    await tapIt(tester, find.widgetWithText(FilledButton, 'Add'));
    expect(body(fake.sent('POST', '/api/rooms/rm1/timetable').single),
        {'teacherId': 'u7', 'courseId': 'c1', 'weekdays': [1, 2, 3, 4], 'starts': '08:00', 'ends': '09:00', 'label': 'Period 2'});
    expect(find.text('Added.'), findsOneWidget);
  });

  testWidgets('timetable: a vice principal reads it but can\'t change it', (tester) async {
    final fake = FakeServer(api(), role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Rooms & devices');
    await show(tester, 'Rooms');
    await tapIt(tester, find.bySemanticsLabel('Timetable: Room 12'));
    expect(find.text('Only the principal sets room timetables.'), findsOneWidget);
    expect(find.text('Jo Park'), findsOneWidget);
    expect(find.text('Remove'), findsNothing);
    expect(find.text('Add a time'), findsNothing);
    expect(fake.sent('GET', '/api/rooms/rm1/teachers'), isEmpty);
  });

  testWidgets('paired now: ending a pairing asks first', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Rooms & devices');
    await show(tester, 'Paired now');
    expect(find.text('Room 12: Jo Park'), findsOneWidget);
    await tapIt(tester, find.bySemanticsLabel('End pairing: Room 12, Jo Park'));
    await tapIt(tester, find.widgetWithText(FilledButton, 'End pairing'));
    expect(fake.sent('POST', '/api/pairings/p1/end'), hasLength(1));
    expect(find.text('Ended.'), findsOneWidget);
  });

  testWidgets('shelter areas: set a room\'s area for the chosen hazard; read-only when the server says so', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Rooms & devices');
    await show(tester, 'Shelter areas');
    expect(find.text('Gym hallway'), findsOneWidget);
    await tapIt(tester, find.text('Tornado'));
    await tapIt(tester, find.text('Hazardous materials').last);
    expect(find.text('Gym hallway'), findsNothing); // no default for this hazard
    await tester.enterText(find.widgetWithText(TextField, 'Room 12 (North)'), 'Room 10, windows shut');
    await tapIt(tester, find.bySemanticsLabel('Save: Room 12 (North)'));
    expect(body(fake.sent('PUT', '/api/safety/shelter-areas').single), {'roomId': 'rm1', 'hazard': 'hazmat', 'area': 'Room 10, windows shut'});
    expect(find.text('Saved.'), findsOneWidget);
  });

  testWidgets('shelter areas: no Save when the server says this leader can\'t edit', (tester) async {
    final fake = FakeServer(api(canEdit: false), role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Rooms & devices');
    await show(tester, 'Shelter areas');
    expect(find.text('Gym hallway'), findsOneWidget);
    expect(find.text('Save'), findsNothing);
  });

  testWidgets('shelter areas: words being typed outlive a save, a view change and a hazard change', (tester) async {
    var general = 'Gym hallway';
    final routes = api();
    routes['GET /api/safety/shelter-areas'] = (_) => {'data': {
          'schoolId': 's1', 'canEdit': true,
          'hazards': [{'key': 'tornado', 'label': 'Tornado'}, {'key': 'hazmat', 'label': 'Hazardous materials'}],
          'defaults': {'tornado': {'area': general, 'setBy': 'Staff Member', 'setAt': now}},
          'rooms': [{'id': 'rm1', 'name': 'Room 12', 'building': 'North', 'areas': {}}],
        }};
    routes['PUT /api/safety/shelter-areas'] = (r) {
      general = body(r)['area'] as String;
      return {'data': body(r)};
    };
    final fake = FakeServer(routes, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Rooms & devices');
    await show(tester, 'Shelter areas');
    final room = find.widgetWithText(TextField, 'Room 12 (North)'), school = find.widgetWithText(TextField, 'School default');
    String typed(Finder f) => tester.widget<TextField>(f).controller!.text;

    await tester.enterText(room, 'Library annex');
    await tester.enterText(school, 'East wing');
    await tapIt(tester, find.bySemanticsLabel('Save: School default'));
    expect(typed(room), 'Library annex', reason: 'saving one row keeps the others');
    expect(typed(school), 'East wing');

    await show(tester, 'Rooms');
    await show(tester, 'Shelter areas');
    expect(typed(room), 'Library annex');
    expect(find.text('Not saved yet.'), findsOneWidget, reason: 'the typed words must not pass for the saved area');
    await tapIt(tester, find.text('Tornado'));
    await tapIt(tester, find.text('Hazardous materials').last);
    expect(typed(room), '', reason: 'each hazard has its own words');
    await tapIt(tester, find.text('Hazardous materials'));
    await tapIt(tester, find.text('Tornado').last);
    expect(typed(room), 'Library annex');

    // Someone else changes an area: the server's words replace the typed ones.
    await tester.enterText(school, 'Old idea');
    general = 'Cafeteria';
    tester.widget<RefreshIndicator>(find.ancestor(of: school, matching: find.byType(RefreshIndicator)).first).onRefresh();
    await tester.pumpAndSettle();
    expect(typed(school), 'Cafeteria');
    expect(typed(room), 'Library annex');
    await tester.enterText(school, 'Old idea');
    await tester.pump();
    expect(find.text('Not saved yet. Staff see: Cafeteria'), findsOneWidget);
  });
}
