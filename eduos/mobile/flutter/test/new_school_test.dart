import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'environment_switch_test.dart' show fakeEduOs;
import 'operations_screens_test.dart';

Future<void> openAccount(WidgetTester tester) async {
  await tester.tap(find.byTooltip('Account'));
  await tester.pumpAndSettle();
}

Future<void> show(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

Future<void> chooseZone(WidgetTester tester, String zone) async {
  await show(tester, find.text('Time zone'));
  await tester.tap(find.text(zone).last);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('a parent starts a homeschool from Account and lands in it', (tester) async {
    final fake = fakeEduOs();
    fake.routes['POST /api/homeschool/families'] = (_) => {'data': {'familyId': 'f1', 'membershipId': 'fm1'}};
    final app = await launch(tester, fake);
    await openAccount(tester);
    await show(tester, find.text('Start a homeschool'));

    // Nothing is sent without a name and a time zone.
    await show(tester, find.widgetWithText(FilledButton, 'Create family'));
    expect(find.text('Enter a family name and choose a time zone.'), findsOneWidget);
    expect(fake.sent('POST', '/api/homeschool/families'), isEmpty);

    await tester.enterText(find.byKey(const Key('new-family-name')), '  Lopez Family ');
    await chooseZone(tester, 'Central');
    await show(tester, find.widgetWithText(FilledButton, 'Create family'));

    expect(jsonDecode(fake.sent('POST', '/api/homeschool/families').single.body),
        {'name': 'Lopez Family', 'timeZone': 'America/Chicago'});
    expect(jsonDecode(fake.sent('POST', '/api/session/context').single.body),
        {'kind': 'homeschool_family', 'membershipId': 'fm1'});
    expect(app.me?.tenantKind, 'homeschool_family');
    expect(find.text('Lopez Family is ready.'), findsOneWidget);
    expect(find.text('Leo Lopez'), findsOneWidget);

    // Account opens in the family session (memberships are a district route), with sign out.
    final asked = fake.sent('GET', '/api/memberships').length;
    await openAccount(tester);
    expect(find.text('Something went wrong'), findsNothing);
    expect(fake.sent('GET', '/api/memberships'), hasLength(asked));
    expect(find.text('Sign out'), findsOneWidget);
  });

  testWidgets('a parent registers a private school; the campus defaults to Main campus', (tester) async {
    final fake = fakeEduOs(schoolRole: 'school_admin');
    fake.routes['POST /api/private-school/schools'] = (_) => {'data': {'schoolId': 'p1', 'membershipId': 'pm1'}};
    final app = await launch(tester, fake);
    await openAccount(tester);
    await show(tester, find.text('Register a private school'));
    await tester.enterText(find.byKey(const Key('new-school-legalName')), 'St. Anne Academy Inc.');
    await tester.enterText(find.byKey(const Key('new-school-name')), 'St. Anne Academy');
    await chooseZone(tester, 'Eastern');
    await show(tester, find.widgetWithText(FilledButton, 'Register school'));

    expect(jsonDecode(fake.sent('POST', '/api/private-school/schools').single.body), {
      'legalName': 'St. Anne Academy Inc.',
      'displayName': 'St. Anne Academy',
      'campusName': 'Main campus',
      'timeZone': 'America/New_York',
    });
    expect(jsonDecode(fake.sent('POST', '/api/session/context').single.body),
        {'kind': 'private_school', 'membershipId': 'pm1'});
    expect(app.me?.tenantKind, 'private_school');
    expect(find.text('St. Anne Academy is registered. The platform will verify the school.'), findsOneWidget);
  });

  testWidgets('a refusal is said plainly, keeps what was typed and switches nowhere', (tester) async {
    final fake = fakeEduOs();
    var status = 409;
    fake.routes['POST /api/homeschool/families'] =
        (_) => http.Response(status == 409 ? '{"error":"family_limit_reached"}' : '{"error":"internal"}', status);
    final app = await launch(tester, fake);
    await openAccount(tester);
    await show(tester, find.text('Start a homeschool'));
    await tester.enterText(find.byKey(const Key('new-family-name')), 'Lopez Family');
    await chooseZone(tester, 'Eastern');

    await show(tester, find.widgetWithText(FilledButton, 'Create family'));
    expect(find.text('You already own the most families allowed.'), findsOneWidget);
    expect(find.text('Lopez Family'), findsOneWidget);

    status = 500; // it may have been created
    await show(tester, find.widgetWithText(FilledButton, 'Create family'));
    expect(find.textContaining('Couldn\'t confirm it was created.'), findsOneWidget);
    expect(fake.sent('POST', '/api/session/context'), isEmpty);
    expect(app.me?.tenantKind, 'district');
  });

  testWidgets('a pupil is not offered a homeschool or a private school', (tester) async {
    await launch(tester, FakeServer({
      'GET /api/memberships': (_) => {'data': []},
    }, role: 'pupil'));
    await openAccount(tester);
    expect(find.text('Sign out'), findsOneWidget);
    expect(find.text('Start a homeschool'), findsNothing);
    expect(find.text('Register a private school'), findsNothing);
  });
}
