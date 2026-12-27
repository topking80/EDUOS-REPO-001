import 'dart:convert';

import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/ui/screens/school_notices_screen.dart';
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

  testWidgets('the superintendent posts, cancels and sets who gets notices',
      (tester) async {
    final posted = <Map<String, Object?>>[
      {
        'id': 'n1',
        'kind': 'in_service',
        'startDate': '2027-03-05',
        'endDate': '2027-03-05',
        'schoolIds': ['s2'],
        'cancelled': false
      }
    ];
    final fake = FakeServer({
      'GET $_path': (_) => {
            'data': {'notices': posted}
          },
      'GET /api/district-alerts': (_) => {
            'data': {
              'alerts': [],
              'canSend': true,
              'schools': [
                {'id': 's1', 'name': 'Maple'},
                {'id': 's2', 'name': 'Oak'}
              ]
            }
          },
      'GET /api/district-calendar-notice-settings': (_) => {
            'data': {
              'settings': [
                {
                  'kind': 'snow_day',
                  'groups': ['families', 'students', 'staff']
                },
                {
                  'kind': 'in_service',
                  'groups': ['staff']
                }
              ]
            }
          },
      'POST $_path': (_) => {
            'data': {'id': 'n2'}
          },
      'POST $_path/n1/cancel': (_) {
        posted.clear();
        return {
          'data': {'id': 'n1', 'cancelled': true}
        };
      },
      'PUT /api/district-calendar-notice-settings': (_) => {'data': {}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'School notices');
    expect(find.text('Oak'), findsOneWidget);

    await tester.tap(find.text('Pick the first day'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Post notice'));
    await tester.pumpAndSettle();
    expect(
        find.text(
            'This goes to families, students, staff at every school in the district now.'),
        findsOneWidget);
    await tester.tap(find.descendant(
        of: find.byType(AlertDialog), matching: find.text('Post notice')));
    await tester.pumpAndSettle();
    final today = DateTime.now().toIso8601String().split('T').first;
    expect(jsonDecode(fake.sent('POST', _path).single.body), {
      'kind': 'snow_day',
      'startDate': today,
      'endDate': today,
      'schoolIds': null
    });

    await tester.tap(find.bySemanticsLabel(RegExp('^Cancel notice: Teacher')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel the notice'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '$_path/n1/cancel'), hasLength(1));
    expect(find.text('Nothing posted for the coming year.'), findsOneWidget);

    await tester.tap(find.bySemanticsLabel('Families, Teacher in-service day'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save for teacher in-service days'));
    await tester.pumpAndSettle();
    expect(
        jsonDecode(fake
            .sent('PUT', '/api/district-calendar-notice-settings')
            .single
            .body),
        {
          'kind': 'in_service',
          'groups': ['staff', 'families']
        });
  });

  testWidgets('a principal who is not a safety lead gets no posting card',
      (tester) async {
    final fake = FakeServer({
      'GET /api/district-alerts': (_) => {
            'data': {'alerts': [], 'canSend': false}
          },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'School notices');
    expect(find.text('Post a notice'), findsNothing);
    expect(
        fake.sent('GET', '/api/district-calendar-notice-settings'), isEmpty);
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

  for (final withActive in [true, false]) {
    testWidgets(
        'calendar agenda prioritizes ${withActive ? 'active' : 'next'} notices on a small screen',
        (tester) async {
      final fake = FakeServer({
        'GET $_path': (request) {
          final from = DateTime.parse(request.url.queryParameters['from']!);
          String day(int offset) =>
              DateTime(from.year, from.month, from.day + 1 + offset)
                  .toIso8601String()
                  .split('T')
                  .first;
          Map<String, Object> row(String kind, int start, int end,
                  {bool cancelled = false}) =>
              {
                'kind': kind,
                'startDate': day(start),
                'endDate': day(end),
                'cancelled': cancelled,
              };
          return {
            'data': {
              'notices': [
                row('in_service', 3, 3),
                row('snow_day', -1, -1),
                if (withActive) row('snow_day', -1, 0),
                row('snow_day', 1, 2),
                row('in_service', 0, 0, cancelled: true),
              ],
            },
          };
        },
      }, role: 'teacher');
      await launch(tester, fake);
      tester.view.physicalSize = const Size(320, 640);
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull,
          reason: 'the compact Dashboard must lay out before opening More');
      await tester.tap(find.text('More').hitTestable());
      await tester.pumpAndSettle();
      final tab = find.text('School notices');
      await tester.ensureVisible(tab);
      await tester.pumpAndSettle();
      expect(tab.hitTestable(), findsOneWidget);
      await tester.tap(tab.hitTestable());
      await tester.pumpAndSettle();
      expect(find.byType(SchoolNoticesScreen), findsOneWidget);
      expect(fake.sent('GET', _path), hasLength(1));

      final agenda = find.descendant(
          of: find.byType(SchoolNoticesScreen),
          matching: find.byType(Scrollable));
      expect(find.text('Something went wrong'), findsNothing,
          reason: 'the calendar fixture must load successfully');
      expect(find.text('No school notices in this date range.'), findsNothing);
      final lead =
          find.text(withActive ? 'Happening now' : 'Next on the calendar');
      await tester.scrollUntilVisible(lead, 80, scrollable: agenda);
      await tester.pumpAndSettle();
      expect(lead.hitTestable(), findsOneWidget);
      expect(find.text(withActive ? 'Next on the calendar' : 'Happening now'),
          findsNothing);
      final firstNotice = find.text('Snow day').first;
      expect(tester.getTopLeft(lead).dy,
          lessThan(tester.getTopLeft(firstNotice).dy));

      final upcoming = find.text(withActive ? 'Upcoming' : 'More upcoming');
      await tester.scrollUntilVisible(upcoming, 100, scrollable: agenda);
      await tester.pumpAndSettle();
      expect(upcoming, findsOneWidget);
      await tester.scrollUntilVisible(find.text('Recently ended'), 100,
          scrollable: agenda);
      await tester.pumpAndSettle();
      expect(find.text('Recently ended'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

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
