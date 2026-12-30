// APP-14 (1.11): district IT's Apps, Classroom devices and Data links tabs.
// IT approves what's waiting and can turn a data link off; everything else
// links to the web. No other role gets these tabs.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab;

void main() {
  Map<String, Handler> api({bool linksOn = true}) => {
        'GET /api/apps': (_) => {'data': [
              {'id': 'a1', 'name': 'Math Lab', 'vendor': 'Acme', 'integrationType': 'lti13', 'registrationStatus': 'pending'},
              {'id': 'a2', 'name': 'Reader', 'vendor': 'Books Co', 'integrationType': 'lti13', 'registrationStatus': 'approved'},
              {'id': 'a3', 'name': 'Typing', 'vendor': 'Keys', 'integrationType': 'link', 'registrationStatus': null},
            ]},
        'GET /api/app-requests': (_) => {'data': [
              {'id': 'r1', 'requested_name': 'Chess Coach', 'school_name': 'Maple Elementary', 'requested_by_name': 'Sam Ray', 'reason': 'For the chess club'},
              {'id': 'r2', 'app_name': 'Atlas', 'school_name': 'Oak Middle', 'requested_by_name': 'Kim Po', 'reason': 'Geography'},
            ]},
        'PATCH /api/app-requests/r1': (_) => {'data': {'id': 'r1', 'status': 'approved'}},
        'PATCH /api/app-requests/r2': (_) => http.Response('{"error":"use_marketplace_approval"}', 409),
        'POST /api/apps/a1/lti/approve': (_) => http.Response('{"error":"lti_second_approver_required"}', 409),
        'GET /api/devices': (_) => {'data': [
              {'id': 'd1', 'name': 'Front board', 'kind': 'display', 'school': 'Maple Elementary', 'status': 'pending', 'capabilities': ['show', 'blank']},
              {'id': 'd2', 'name': 'Cart 3', 'kind': 'student_device', 'school': 'Oak Middle', 'status': 'pending', 'capabilities': ['lock']},
              {'id': 'd3', 'name': 'Library kiosk', 'kind': 'kiosk', 'school': 'Maple Elementary', 'room': 'Library', 'status': 'approved', 'capabilities': ['checkin']},
            ]},
        'POST /api/devices/d1/decision': (_) => {'data': {'id': 'd1', 'status': 'approved'}},
        'POST /api/devices/d2/decision': (_) => {'data': {'id': 'd2', 'status': 'rejected'}},
        'GET /api/integrations/connectors': (_) => linksOn
            ? {'data': {'enabled': true, 'connectors': [
                  {'id': 'c1', 'kind': 'oneroster', 'name': 'District SIS', 'status': 'pending_approval', 'canApprove': true, 'updatedBy': 'Pat Lee', 'dataScope': ['students']},
                  {'id': 'c2', 'kind': 'edfi', 'name': 'State Ed-Fi', 'status': 'pending_approval', 'canApprove': false, 'updatedBy': 'Staff Member', 'dataScope': ['students']},
                  {'id': 'c3', 'kind': 'powerschool', 'name': 'PowerSchool', 'status': 'active', 'canApprove': true, 'updatedBy': 'Pat Lee', 'approvedBy': 'Staff Member',
                    'dataScope': ['students', 'class_rosters'], 'lastSyncAt': now, 'lastSyncStatus': 'succeeded'},
                ]}}
            : {'data': {'enabled': false, 'connectors': []}},
        'POST /api/integrations/connectors/c1/approve': (_) => {'data': {'id': 'c1', 'status': 'active'}},
        'POST /api/integrations/connectors/c3/disable': (_) => {'data': {'id': 'c3', 'status': 'disabled'}},
      };

  Future<void> tapIt(WidgetTester tester, Finder f) async {
    await tester.ensureVisible(f);
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  test('Apps and Data links go to the two district leads, Classroom devices to IT and school leaders', () {
    expect([for (final t in roleTabs['it_admin']!) t.id], ['apps', 'devices', 'nodes', 'integrations', 'staffing', 'library', 'meals']);
    for (final role in roleTabs.keys.where((r) => r != 'it_admin')) {
      final ids = [for (final t in roleTabs[role]!) t.id];
      // APP-06: the superintendent is the second approver for apps and data links.
      // APP-04: a principal has a school's own Apps tab (PrincipalAppsScreen).
      expect(ids.contains('apps'), role == 'superintendent' || role == 'principal', reason: role);
      expect(ids.contains('integrations'), role == 'superintendent', reason: role);
      // APP-04: a principal (and so a vice principal) has Rooms & devices, a different screen.
      expect(ids.contains('devices'), role == 'principal', reason: role);
    }
  });

  testWidgets('apps: IT sees the waiting LTI tool and requests, and a refused approval says why', (tester) async {
    final fake = FakeServer(api(), role: 'it_admin');
    await launch(tester, fake);
    await openTab(tester, 'Apps');
    expect(find.text('Math Lab'), findsOneWidget);
    expect(find.text('Reader'), findsNothing); // already approved
    expect(find.text('Typing'), findsNothing); // not an LTI tool
    expect(find.text('Chess Coach'), findsOneWidget);
    expect(find.textContaining('asked by Kim Po'), findsOneWidget);

    await tapIt(tester, find.bySemanticsLabel('Approve Math Lab'));
    await tapIt(tester, find.widgetWithText(FilledButton, 'Approve').last);
    expect(fake.sent('POST', '/api/apps/a1/lti/approve'), hasLength(1));
    expect(find.textContaining('different district administrator'), findsOneWidget);
  });

  testWidgets('apps: a school request is approved after a confirm, and a marketplace one says where to go', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final fake = FakeServer(api(), role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Apps');
    await tapIt(tester, find.bySemanticsLabel('Approve request for Chess Coach'));
    await tapIt(tester, find.widgetWithText(TextButton, 'Cancel'));
    expect(fake.sent('PATCH', '/api/app-requests/r1'), isEmpty);
    await tapIt(tester, find.bySemanticsLabel('Approve request for Chess Coach'));
    await tapIt(tester, find.widgetWithText(FilledButton, 'Approve').last);
    expect(jsonDecode(fake.sent('PATCH', '/api/app-requests/r1').single.body), {'decision': 'approved'});
    await tapIt(tester, find.bySemanticsLabel('Deny request for Atlas'));
    await tapIt(tester, find.widgetWithText(FilledButton, 'Deny').last);
    expect(find.textContaining('privacy review'), findsOneWidget);
  });

  testWidgets('apps: IT requests pending LTI tools across all pages', (tester) async {
    final routes = api();
    routes['GET /api/apps'] = (r) {
      final offset = r.url.queryParameters['offset'];
      return {
        'data': [
          {'id': 'a$offset', 'name': 'Tool $offset', 'vendor': 'Acme', 'integrationType': 'lti13', 'registrationStatus': 'pending'},
        ],
        if (offset == '0') 'pagination': {'hasMore': true},
        if (offset == '100') 'page': {'nextOffset': 200},
      };
    };
    final fake = FakeServer(routes, role: 'it_admin');
    await launch(tester, fake);
    await openTab(tester, 'Apps');
    expect(fake.sent('GET', '/api/apps').map((r) => r.url.queryParameters), [
      for (final offset in ['0', '100', '200'])
        {'integrationType': 'lti13', 'registrationStatus': 'pending', 'limit': '100', 'offset': offset},
    ]);
    for (final offset in ['0', '100', '200']) {
      expect(find.text('Tool $offset'), findsOneWidget);
    }
  });

  testWidgets('APP-14 devices past the first page are read too', (tester) async {
    Map<String, Object?> device(String name) => {'id': name, 'name': name, 'kind': 'display', 'school': 'Oak', 'status': 'approved', 'capabilities': ['show']};
    final fake = FakeServer({...api(), 'GET /api/devices': (r) {
      if (r.url.queryParameters['offset'] == null) return {'data': [device('First')], 'page': {'nextOffset': 2000}};
      return {'data': [device('Later')], 'page': {'nextOffset': null}};
    }}, role: 'it_admin');
    await launch(tester, fake);
    await openTab(tester, 'Classroom devices');
    expect(find.text('First'), findsOneWidget);
    expect(find.text('Later'), findsOneWidget);
    expect(find.textContaining('didn’t load'), findsNothing);
  });

  testWidgets('devices: IT approves one and turns one down with a reason', (tester) async {
    final fake = FakeServer(api(), role: 'it_admin');
    await launch(tester, fake);
    await openTab(tester, 'Classroom devices');
    expect(find.text('Front board'), findsOneWidget);
    expect(find.text('Library kiosk'), findsOneWidget);
    expect(find.bySemanticsLabel('Approve Library kiosk'), findsNothing); // already approved

    await tapIt(tester, find.bySemanticsLabel('Approve Front board'));
    await tapIt(tester, find.widgetWithText(FilledButton, 'Approve').last);
    expect(jsonDecode(fake.sent('POST', '/api/devices/d1/decision').single.body), {'decision': 'approved', 'note': null});

    await tapIt(tester, find.bySemanticsLabel('Don\'t approve Cart 3'));
    // No reason, no decision.
    await tapIt(tester, find.widgetWithText(FilledButton, 'Don\'t approve').last);
    expect(fake.sent('POST', '/api/devices/d2/decision'), isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'Why, so the school knows'), 'Not on the district list');
    await tapIt(tester, find.widgetWithText(FilledButton, 'Don\'t approve').last);
    expect(jsonDecode(fake.sent('POST', '/api/devices/d2/decision').single.body), {'decision': 'rejected', 'note': 'Not on the district list'});
  });

  testWidgets('data links: approve only where someone else set it up; turning off asks first', (tester) async {
    final fake = FakeServer(api(), role: 'it_admin');
    await launch(tester, fake);
    await openTab(tester, 'Data links');
    expect(find.bySemanticsLabel('Approve State Ed-Fi'), findsNothing);
    expect(find.text('Waiting for another district lead to approve.'), findsOneWidget);
    expect(find.textContaining('students and class rosters'), findsOneWidget);

    await tapIt(tester, find.bySemanticsLabel('Approve District SIS'));
    expect(fake.sent('POST', '/api/integrations/connectors/c1/approve'), hasLength(1));

    await tapIt(tester, find.bySemanticsLabel('Turn off PowerSchool'));
    await tapIt(tester, find.text('Cancel'));
    expect(fake.sent('POST', '/api/integrations/connectors/c3/disable'), isEmpty);
    await tapIt(tester, find.bySemanticsLabel('Turn off PowerSchool'));
    await tapIt(tester, find.widgetWithText(FilledButton, 'Turn off'));
    expect(fake.sent('POST', '/api/integrations/connectors/c3/disable'), hasLength(1));
  });

  testWidgets('data links: off on this server says so and offers no actions', (tester) async {
    await launch(tester, FakeServer(api(linksOn: false), role: 'it_admin'));
    await openTab(tester, 'Data links');
    expect(find.textContaining('Data links are off on this server'), findsOneWidget);
    expect(find.text('Turn off'), findsNothing);
  });
}
