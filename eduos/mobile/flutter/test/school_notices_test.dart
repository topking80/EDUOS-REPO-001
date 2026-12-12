import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch, openTab;

const _path = '/api/district-calendar-notices';

void main() {
  testWidgets(
      'school notices use a bounded calendar query and label current notices',
      (tester) async {
    final fake = FakeServer({
      'GET $_path': (_) => {
            'data': {
              'notices': [
                {
                  'kind': 'snow_day',
                  'startDate': '2026-12-12T00:00:00.000Z',
                  'endDate': '2026-12-12'
                },
                {
                  'kind': 'in_service',
                  'startDate': '2026-12-13',
                  'endDate': '2026-12-14'
                },
                {
                  'kind': 'snow_day',
                  'startDate': '2026-12-15',
                  'endDate': '2026-12-15',
                  'cancelled': true
                },
                {
                  'kind': 'in_service',
                  'startDate': '2026-02-31',
                  'endDate': '2026-03-02'
                },
              ],
            },
          },
    }, role: 'superintendent');
    await launch(tester, fake);
    expect(fake.sent('GET', _path), isEmpty);
    await openTab(tester, 'School notices');

    final q = fake.sent('GET', _path).single.url.queryParameters;
    expect(q.keys, unorderedEquals(['from', 'to']));
    final from = DateTime.parse('${q['from']}T00:00:00Z');
    final to = DateTime.parse('${q['to']}T00:00:00Z');
    expect(to.difference(from).inDays, 31);
    expect(find.text('Snow day'), findsOneWidget);
    expect(find.text('Teacher in-service day'), findsOneWidget);
    expect(find.text('Saturday, December 12, 2026'), findsOneWidget);
    expect(find.textContaining('December 14'), findsOneWidget);
    expect(
        find.byWidgetPredicate((w) =>
            w is Image &&
            w.image is AssetImage &&
            (w.image as AssetImage).assetName ==
                'assets/branding/school-calendar.png' &&
            w.excludeFromSemantics),
        findsOneWidget);
    expect(
        fake.requests
            .where((r) => r.url.path == _path)
            .every((r) => r.method == 'GET'),
        isTrue);
  });

  testWidgets('failure and a truly empty calendar are distinct',
      (tester) async {
    var attempts = 0;
    final fake = FakeServer({
      'GET $_path': (_) => ++attempts == 1
          ? http.Response('{"error":"forbidden"}', 403)
          : {
              'data': {'notices': []}
            },
    }, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'School notices');
    expect(find.text('No school notices in this date range.'), findsNothing);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('No school notices in this date range.'), findsOneWidget);
  });

  testWidgets('a small screen can scroll its More menu to School notices',
      (tester) async {
    await launch(tester, FakeServer({}, role: 'parent'));
    tester.view.physicalSize = const Size(390, 320);
    await tester.pumpAndSettle();
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
    final notices = find.text('School notices');
    await tester.ensureVisible(notices);
    await tester.pumpAndSettle();
    await tester.tap(notices);
    await tester.pumpAndSettle();
    expect(find.text('No school notices in this date range.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  test('the navigation does not offer district notices outside eligible roles',
      () {
    for (final role in [
      'family_member',
      'private_school_member',
      'it_admin',
      'chief_of_staff'
    ]) {
      expect(
          tabsFor(role).map((tab) => tab.id), isNot(contains('school-notices')),
          reason: role);
    }
  });
}
