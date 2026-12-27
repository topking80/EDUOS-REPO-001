// APP-04: a principal's Apps tab on the phone, with what the web's Apps tab gives a
// principal: app requests waiting at the school, grade passback for the school, the
// apps they can open and the school's outside learning sites.
import 'dart:convert';
import 'dart:io' show SocketException;

import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/ui/screens/principal_apps_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, openTab;

void main() {
  Map<String, Handler> api() => {
        'GET /api/app-requests': (_) => {'data': [
              {'id': 'r1', 'requested_name': 'Chess Coach', 'mine': false},
              {'id': 'r2', 'requested_name': 'Atlas', 'mine': false},
              {'id': 'r3', 'requested_name': 'My own ask', 'mine': true},
            ]},
        'GET /api/lti/grade-approvals': (_) => {'data': {
              'policy': {'enabled': true, 'teacherReviewRequired': true},
              'canApprove': true,
              'approvals': [
                {'appId': 'a1', 'schoolId': 's1', 'appName': 'Math Lab', 'approvedBy': 'Pat Lee', 'scores30d': 3, 'revokedAt': null},
                {'appId': 'a4', 'schoolId': 's1', 'appName': 'Old Tool', 'approvedBy': 'Pat Lee', 'scores30d': 0, 'revokedAt': '2026-12-01T00:00:00Z'},
              ],
              'candidates': [{'appId': 'a1', 'appName': 'Math Lab'}, {'appId': 'a2', 'appName': 'Reader'}],
            }},
        'PUT /api/lti/grade-approvals': (_) => {'data': {'approved': true}},
        'GET /api/my/apps': (_) => {'data': [
              {'id': 'a2', 'name': 'Reader', 'category': 'Reading', 'integrationType': 'lti13'},
              {'id': 'a3', 'name': 'Typing', 'category': 'Skills', 'integrationType': 'link'},
            ]},
        'POST /api/apps/a3/launch': (_) => {'data': {'url': 'https://typing.example.test/start', 'integrationType': 'link'}},
        'GET /api/school-sites': (_) => {'data': [
              {'id': 'x1', 'title': 'Star Maps', 'url': 'https://stars.example.test', 'status': 'approved', 'mine': false, 'provider': 'Sky Co'},
              {'id': 'x2', 'title': 'Word Garden', 'url': 'https://words.example.test', 'status': 'proposed', 'mine': false},
              {'id': 'x3', 'title': 'Fraction Fun', 'url': 'https://fractions.example.test', 'status': 'proposed', 'mine': true},
            ]},
        'POST /api/school-sites': (_) => {'data': {'id': 'x4', 'status': 'proposed'}},
        'POST /api/school-sites/x1/withdraw': (_) => {'data': {'id': 'x1', 'status': 'withdrawn'}},
        'POST /api/school-sites/x2/decide': (_) => {'data': {'id': 'x2', 'status': 'declined'}},
        'POST /api/school-sites/x3/withdraw': (_) => {'data': {'id': 'x3', 'status': 'withdrawn'}},
      };

  Future<void> tapIt(WidgetTester tester, Finder f) async {
    await tester.ensureVisible(f);
    await tester.pumpAndSettle();
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  Future<void> reason(WidgetTester tester, String text, String action) async {
    await tester.enterText(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), text);
    await tapIt(tester, find.widgetWithText(FilledButton, action).last);
  }

  Object? body(FakeServer fake, String method, String path) => jsonDecode(fake.sent(method, path).single.body);

  test('the Apps tab is first under a principal\'s More, after Pick-up, and a vice principal gets it too', () {
    // The web puts Apps second; on the phone the bar keeps the daily tabs (Pick-up is the release desk).
    expect([for (final t in roleTabs['principal']!.take(5)) t.id], ['overview', 'staffing', 'library', 'pickup', 'apps']);
    expect([for (final t in tabsFor('vice_principal')) t.id], contains('apps'));
    // Who must not: the roles the web gives no school Apps tab.
    for (final role in ['teacher', 'counselor', 'school_secretary', 'parent', 'pupil', 'driver']) {
      expect([for (final t in tabsFor(role)) t.id], isNot(contains('apps')), reason: role);
    }
  });

  testWidgets('waiting requests leave out the leader\'s own; grade passback turns off with a reason and approves a new tool', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Apps');
    expect(find.text('2 app requests from your school waiting.'), findsOneWidget);
    expect(find.textContaining('teachers review each score'), findsOneWidget);
    expect(find.text('Old Tool'), findsNothing); // turned off already
    expect(find.text('Approve grades from Math Lab'), findsNothing); // already approved
    expect(find.text('Approve grades from Reader'), findsOneWidget);

    await tapIt(tester, find.bySemanticsLabel('Turn off grade passback for Math Lab'));
    await reason(tester, 'Scores look wrong', 'Turn off');
    expect(body(fake, 'PUT', '/api/lti/grade-approvals'), {'appId': 'a1', 'schoolId': 's1', 'approved': false, 'reason': 'Scores look wrong'});
    expect(find.text('Turned off.'), findsOneWidget);

    fake.requests.clear();
    await tapIt(tester, find.text('Approve grades from Reader'));
    await tapIt(tester, find.widgetWithText(FilledButton, 'Approve').last);
    // The server takes the principal's own school: the phone never names one for an approval.
    expect(body(fake, 'PUT', '/api/lti/grade-approvals'), {'appId': 'a2', 'approved': true});
  });

  testWidgets('a plain link app opens from the phone; an LTI tool is sent to the web and never launched here', (tester) async {
    final opened = <Uri>[];
    final before = PrincipalAppsScreen.opener;
    PrincipalAppsScreen.opener = (u) async {
      opened.add(u);
      return true;
    };
    addTearDown(() => PrincipalAppsScreen.opener = before);
    final fake = FakeServer(api(), role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Apps');
    expect(find.bySemanticsLabel('Open Reader on the web'), findsOneWidget);
    expect(find.bySemanticsLabel('Open Reader'), findsNothing);
    await tapIt(tester, find.bySemanticsLabel('Open Typing'));
    expect(fake.sent('POST', '/api/apps/a3/launch'), hasLength(1));
    expect(fake.sent('POST', '/api/apps/a2/launch'), isEmpty);
    expect(opened.single.toString(), 'https://typing.example.test/start');
  });

  testWidgets('sites: a leader declines with a reason, takes one off, withdraws only their own, and suggests one', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Apps');
    // Nobody decides their own proposal.
    expect(find.bySemanticsLabel('Approve Fraction Fun'), findsNothing);
    expect(find.bySemanticsLabel('Withdraw Word Garden'), findsNothing);

    await tapIt(tester, find.bySemanticsLabel('Decline Word Garden'));
    await reason(tester, 'Has ads', 'Decline');
    expect(body(fake, 'POST', '/api/school-sites/x2/decide'), {'decision': 'declined', 'note': 'Has ads'});

    await tapIt(tester, find.bySemanticsLabel('Take off Star Maps'));
    await reason(tester, 'Site closed', 'Take off');
    expect(body(fake, 'POST', '/api/school-sites/x1/withdraw'), {'note': 'Site closed'});

    await tapIt(tester, find.bySemanticsLabel('Withdraw Fraction Fun'));
    await tapIt(tester, find.widgetWithText(FilledButton, 'Withdraw').last);
    expect(body(fake, 'POST', '/api/school-sites/x3/withdraw'), <String, Object?>{});

    await tester.enterText(find.widgetWithText(TextField, 'Name'), 'Moon Lab');
    await tester.enterText(find.widgetWithText(TextField, 'Address'), 'https://moon.example.test');
    await tapIt(tester, find.widgetWithText(FilledButton, 'Send'));
    // Empty optional fields are left out, as the server's key check expects.
    expect(body(fake, 'POST', '/api/school-sites'), {'title': 'Moon Lab', 'url': 'https://moon.example.test'});
    expect(find.text('Suggested. Another leader can approve it.'), findsOneWidget);
  });

  testWidgets('a write whose answer never comes says it may have saved and reads the list again', (tester) async {
    final routes = api();
    routes['POST /api/school-sites/x2/decide'] = (_) => throw const SocketException('no signal');
    final fake = FakeServer(routes, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Apps');
    final reads = fake.sent('GET', '/api/school-sites').length;
    await tapIt(tester, find.bySemanticsLabel('Approve Word Garden'));
    expect(find.text('We couldn\'t confirm whether that was saved. Check before trying again.'), findsOneWidget);
    expect(fake.sent('GET', '/api/school-sites').length, reads + 1);
  });

  testWidgets('one card that fails leaves the others, and a 409 reads the list again', (tester) async {
    final routes = api();
    routes['GET /api/lti/grade-approvals'] = (_) => http.Response('{"error":"forbidden"}', 403);
    routes['POST /api/school-sites/x2/decide'] = (_) => http.Response('{"error":"wrong_status"}', 409);
    final fake = FakeServer(routes, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Apps');
    expect(find.text('Grade passback from tools'), findsNothing);
    expect(find.text('Outside learning sites'), findsOneWidget);
    final reads = fake.sent('GET', '/api/school-sites').length;
    await tapIt(tester, find.bySemanticsLabel('Approve Word Garden'));
    expect(find.text('That site was already decided. Here is the latest list.'), findsOneWidget);
    expect(fake.sent('GET', '/api/school-sites').length, reads + 1);
  });
}
