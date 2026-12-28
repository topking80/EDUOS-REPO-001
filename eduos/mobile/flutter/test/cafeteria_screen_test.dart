import 'dart:async';
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/ui/screens/cafeteria_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch, openTab, today;

const base = '/api/meal-service';
const record = 'Record lunch for Sam Lee · 123';
const learner = {
  'id': 'u2',
  'displayName': 'Sam Lee',
  'localStudentNumber': '123'
};
const empty = {'data': []};
FakeServer server([String role = 'lunch_staff']) => FakeServer({
      'GET /api/schools': (_) => {
            'data': [
              {'id': 's1', 'name': 'Maple'}
            ]
          },
      'GET /api/school-operations/meal_service': (_) => empty,
      'GET $base/counts': (_) => {
            'data': [
              {'service': 'lunch', 'served': 2, 'voided': 1},
              if (role == 'superintendent' || role == 'it_admin')
                {'service': 'lunch', 'served': 4, 'voided': 0}
            ]
          },
      'GET $base/meals': (_) => {
            'data': [
              {
                ...learner,
                'id': 'm1',
                'service': 'lunch',
                'servedAt': '2026-02-01T11:00:00Z',
                'status': 'served'
              },
              {'status': 'voided', 'displayName': 'Hidden'}
            ]
          },
      'GET $base/learners': (_) => {
            'data': [learner]
          },
    }, role: role);

Future<void> tap(WidgetTester t, String text) async {
  await t.tap(find.text(text).last);
  await t.pumpAndSettle();
}

Future<void> search(WidgetTester t) async {
  await t.enterText(find.byType(TextField), ' Sam & Lee ');
  await tap(t, 'Search');
}

void main() {
  for (final role in ['parent', 'lunch_staff', 'principal', 'it_admin']) {
    testWidgets('$role meal account access and signed amounts', (t) async {
      final fake = server(role);
      const path = '$base/accounts/u2';
      fake.routes['GET /api/family/children'] = (_) => {
            'data': [
              {'id': 'u2', 'display_name': 'Sam Lee', 'school_name': 'Maple'}
            ]
          };
      fake.routes['GET $base/account-learners'] = (_) => {
            'data': [learner]
          };
      fake.routes['GET $base/prices'] = (_) => {
            'data': {
              'current': [
                {'service': 'lunch', 'category': 'paid', 'priceCents': 325}
              ]
            }
          };
      fake.routes['GET $path'] = (_) => {
            'data': {
              'balanceCents': -325,
              'entries': [
                {
                  'kind': 'charge',
                  'amountCents': -325,
                  'recordedAt': '2026-04-01T12:00:00Z'
                }
              ]
            }
          };
      fake.routes['POST $path/deposits'] = (_) => empty;
      fake.routes['POST $path/corrections'] = (_) => empty;
      fake.routes['GET $base/eligibility/u2'] = (_) => {
            'data': {
              'studentId': 'u2',
              'category': 'reduced',
              'recorded': true,
              'startsOn': '2026-09-01'
            }
          };
      await launch(t, fake);
      final district = role == 'it_admin';
      if (role == 'parent') {
        await openTab(t, 'Meal accounts');
        expect(find.text('Find account'), findsNothing);
        expect(find.text('School meal prices'), findsNothing);
        await tap(t, 'Sam Lee · Maple');
      } else {
        if (role != 'lunch_staff') await openTab(t, 'Meal counts');
        await tap(t, 'Meal accounts');
        if (district) {
          await tap(t, 'Choose a school');
          await tap(t, 'Maple');
        }
        await tap(t, 'School meal prices');
        expect(find.text(r'Lunch · paid · $3.25'), findsOneWidget);
        await t.enterText(find.byType(TextField).first, 'Sam');
        await tap(t, 'Find account');
        expect(
            fake
                .sent('GET', '$base/account-learners')
                .single
                .url
                .queryParameters,
            {'q': 'Sam', if (district) 'schoolId': 's1'});
        await tap(t, 'Sam Lee · 123');
      }
      expect(find.textContaining(r'Balance -$3.25'), findsOneWidget);
      expect(find.textContaining(r'Meal charge · -$3.25'), findsOneWidget);
      // The meal category can reveal a family's income: only the district and the
      // learner's principal ask for it, and only the district can change it.
      final reader = district || role == 'principal';
      expect(
          fake.requests
              .where((r) => r.url.path.contains('/eligibility'))
              .map((r) => '${r.method} ${r.url.path}'),
          reader ? ['GET $base/eligibility/u2'] : isEmpty);
      expect(find.text('Meal category: Reduced · since 2026-09-01'),
          reader ? findsOneWidget : findsNothing);
      expect(
          find.text('Save category'), district ? findsOneWidget : findsNothing);
      expect(find.text('Save price'), findsNothing);
      expect(find.text('Entry type'), district ? findsOneWidget : findsNothing);
      if (!district && role != 'lunch_staff') {
        expect(find.text('Record deposit'), findsNothing);
        expect(find.text('Record correction'), findsNothing);
        return;
      }
      if (district) {
        await tap(t, 'Deposit');
        await tap(t, 'Correction');
      }
      await t.enterText(
          find.byType(TextField).at(1), district ? '-2.50' : '10.25');
      if (district) {
        await tap(t, 'Record correction');
        expect(fake.sent('POST', '$path/corrections'), isEmpty);
        await t.enterText(find.byType(TextField).last, 'Receipt');
      }
      await tap(t, district ? 'Record correction' : 'Record deposit');
      final request = fake
          .sent('POST', district ? '$path/corrections' : '$path/deposits')
          .single;
      expect(jsonDecode(request.body), {
        'amountCents': district ? -250 : 1025,
        if (district) 'reason': 'Receipt'
      });
      expect(fake.sent('GET', path), hasLength(2));
    });
  }

  testWidgets(
      'phone deposit keeps a confirmed write separate from a failed refresh',
      (t) async {
    final fake = server();
    const path = '$base/accounts/u2';
    fake.routes['GET $base/account-learners'] = (_) => {
          'data': [learner]
        };
    fake.routes['GET $path'] = (_) => {
          'data': {'balanceCents': 0, 'entries': []}
        };
    fake.routes['POST $path/deposits'] = (_) {
      fake.routes['GET $path'] = (_) => http.Response('{}', 503);
      return empty;
    };
    final app = await launch(t, fake);
    t.view.physicalSize = const Size(390, 2600);
    await t.pumpWidget(AppScope(
        controller: app,
        child: const MaterialApp(
            home: MediaQuery(
                data: MediaQueryData(
                    textScaler: TextScaler.linear(2),
                    highContrast: true,
                    disableAnimations: true),
                child: Scaffold(body: CafeteriaScreen())))));
    await t.pumpAndSettle();
    await tap(t, 'Meal accounts');
    await t.enterText(find.byType(TextField), 'Sam');
    await tap(t, 'Find account');
    await tap(t, 'Sam Lee · 123');
    await t.enterText(find.byType(TextField).at(1), '4.10');
    await t.enterText(find.byType(TextField).last, 'Receipt 7');
    await tap(t, 'Record deposit');
    expect(jsonDecode(fake.sent('POST', '$path/deposits').single.body),
        {'amountCents': 410, 'note': 'Receipt 7'});
    expect(find.textContaining('Deposit recorded. Select the learner again'),
        findsOneWidget);
    expect(find.textContaining('Balance'), findsNothing);
    expect(find.text('Record deposit'), findsNothing);
    expect(t.takeException(), isNull);
  });

  testWidgets('school day, labelled actions, one confirmed POST on double tap',
      (t) async {
    final fake = server();
    final hold = Completer<Object?>();
    fake.routes['POST $base/meals'] = (_) => hold.future;
    await launch(t, fake);
    for (final path in ['counts', 'meals']) {
      expect(fake.sent('GET', '$base/$path').single.url.hasQuery, isFalse);
    }
    expect(find.text('Lunch · 2 served · 1 voided'), findsOneWidget);
    expect(find.textContaining('Hidden'), findsNothing);
    expect(find.bySemanticsLabel(RegExp('Void Sam Lee · 123 · Lunch · .+')),
        findsOneWidget);
    await search(t);
    expect(fake.sent('GET', '$base/learners').single.url.queryParameters,
        {'q': 'Sam & Lee'});
    expect(find.bySemanticsLabel(record), findsOneWidget);
    await t.tap(find.text(record));
    await t.tap(find.text(record));
    await t.pump();
    expect(
        t
            .widget<FilledButton>(find.widgetWithText(FilledButton, record))
            .onPressed,
        isNull);
    expect(find.text('Meal recorded.'), findsNothing);
    expect(jsonDecode(fake.sent('POST', '$base/meals').single.body),
        {'service': 'lunch', 'studentId': 'u2'});
    hold.complete({
      'data': {'id': 'm2'}
    });
    await t.pumpAndSettle();
    expect(find.text('Meal recorded.'), findsOneWidget);
    expect(find.text(record), findsNothing);
    expect(fake.sent('GET', '$base/counts'), hasLength(2));
  });

  testWidgets(
      'failed writes keep results, successful write with failed refresh clears stale totals',
      (t) async {
    final fake = server();
    await launch(t, fake);
    await search(t);
    for (final (status, code, message) in [
      (409, 'already_served', 'This learner already received this meal today.'),
      (403, 'forbidden', 'You don’t have access to this action.'),
      (500, 'internal_server_error', 'Could not verify the register.'),
      (0, 'offline', 'Could not verify the register.')
    ]) {
      fake.routes['POST $base/meals'] = (_) => status == 0
          ? throw http.ClientException('offline')
          : http.Response(jsonEncode({'error': code}), status);
      await tap(t, record);
      expect(find.textContaining(message), findsOneWidget);
      expect(find.textContaining('Meal recorded'), findsNothing);
      expect(find.text(record), findsOneWidget);
    }
    fake.routes['POST $base/meals'] = (_) => {
          'data': {'id': 'm2'}
        };
    fake.routes['GET $base/counts'] = (_) => http.Response('{}', 500);
    await tap(t, record);
    expect(find.textContaining('Meal recorded. Could not refresh'),
        findsOneWidget);
    expect(find.textContaining('2 served'), findsNothing);
    expect(find.text('Void'), findsNothing);
  });

  testWidgets(
      'void requires a reason, explains conflicts and guards double taps',
      (t) async {
    final fake = server();
    const path = '$base/meals/m1/void';
    await launch(t, fake);
    await tap(t, 'Void');
    expect(
        t
            .widget<FilledButton>(
                find.widgetWithText(FilledButton, 'Void meal'))
            .onPressed,
        isNull);
    await tap(t, 'Reason');
    await tap(t, 'Wrong learner');
    for (final (code, message) in [
      ('already_voided', 'This meal was already voided.'),
      ('not_school_day', 'Only today’s meals can be voided.')
    ]) {
      fake.routes['POST $path'] =
          (_) => http.Response(jsonEncode({'error': code}), 409);
      await tap(t, 'Void meal');
      expect(find.text(message), findsOneWidget);
    }
    final hold = Completer<Object?>();
    fake.routes['POST $path'] = (_) => hold.future;
    await t.tap(find.text('Void meal'));
    await t.tap(find.text('Void meal'));
    await t.pump();
    expect(fake.sent('POST', path), hasLength(3));
    expect(jsonDecode(fake.sent('POST', path).last.body),
        {'reason': 'wrong_learner'});
    fake.routes['GET $base/meals'] = (_) => empty;
    hold.complete({
      'data': {'status': 'voided'}
    });
    await t.pumpAndSettle();
    expect(find.text('Meal voided.'), findsOneWidget);
    expect(find.textContaining('No meals served'), findsOneWidget);
  });

  testWidgets('retry, empty search and no match', (t) async {
    final fake = server();
    fake.routes['GET $base/counts'] = (_) => http.Response('{}', 500);
    await launch(t, fake);
    expect(find.textContaining('Could not verify'), findsOneWidget);
    fake.routes['GET $base/counts'] = (_) => empty;
    await tap(t, 'Refresh counts');
    expect(find.text('Lunch · 0 served · 0 voided'), findsOneWidget);
    await tap(t, 'Search');
    expect(fake.sent('GET', '$base/learners'), isEmpty);
    fake.routes['GET $base/learners'] = (_) => empty;
    await search(t);
    expect(find.textContaining('No match.'), findsOneWidget);
  });

  testWidgets(
      'leaving the cached tab removes learner state and operations remain reachable',
      (t) async {
    final fake = server();
    await launch(t, fake);
    await search(t);
    await openTab(t, 'Staffing');
    expect(find.text(record, skipOffstage: false), findsNothing);
    await openTab(t, 'Meal service');
    expect(
        t.widget<TextField>(find.byType(TextField)).controller!.text, isEmpty);
    await tap(t, 'Meal operations');
    expect(find.text('Meal Service Console'), findsOneWidget);
    await tap(t, 'Back to register');
    expect(find.text('Meal register'), findsOneWidget);
  });

  testWidgets('sign-out removes typed text and results', (t) async {
    final app = await launch(t, server());
    await search(t);
    expect(find.text(record), findsOneWidget);
    await app.signOut();
    await t.pump();
    expect(find.text(record, skipOffstage: false), findsNothing);
    expect(find.text(' Sam & Lee ', skipOffstage: false), findsNothing);
  });

  testWidgets('keyboard search and snack selection at phone and desktop widths',
      (t) async {
    final fake = server();
    fake.routes['POST $base/meals'] = (_) => {
          'data': {'id': 'm2'}
        };
    final app = await launch(t, fake);
    for (final width in [390.0, 1200.0]) {
      t.view.physicalSize = Size(width, 1400);
      await t.pumpWidget(AppScope(
          controller: app,
          child: MaterialApp(
              theme: width == 390 ? ThemeData.light() : ThemeData.dark(),
              home: const Scaffold(body: CafeteriaScreen()))));
      await t.pumpAndSettle();
      await tap(t, width == 390 ? 'Lunch' : 'Snack');
      await tap(t, 'Snack');
      await t.enterText(find.byType(TextField), '123');
      await t.sendKeyEvent(LogicalKeyboardKey.tab);
      await t.pumpAndSettle();
      await t.sendKeyEvent(LogicalKeyboardKey.enter);
      await t.pumpAndSettle();
      await tap(t, 'Record snack for Sam Lee · 123');
      expect(jsonDecode(fake.sent('POST', '$base/meals').last.body),
          {'service': 'snack', 'studentId': 'u2'});
    }
  });

  for (final role in [
    'principal',
    'vice_principal',
    'superintendent',
    'it_admin'
  ]) {
    testWidgets('$role gets counts only', (t) async {
      final fake = server(role);
      await launch(t, fake);
      await openTab(t, 'Meal counts');
      final district = role == 'superintendent' || role == 'it_admin';
      expect(find.text('Lunch · ${district ? 6 : 2} served · 1 voided'),
          findsOneWidget);
      for (final label in [
        'Search',
        'Void',
        'Meal operations',
        'Meal register'
      ]) {
        expect(find.text(label), findsNothing);
      }
      expect(fake.sent('GET', '$base/meals'), isEmpty);
      final requests = fake.sent('GET', '$base/counts');
      expect(requests.single.url.queryParameters,
          district ? {'date': today()} : {});
      if (district) {
        await tap(t, 'All schools');
        await tap(t, 'Maple');
        await t.enterText(find.byType(TextField), '');
        await tap(t, 'Refresh counts');
        expect(find.textContaining('Enter a valid date'), findsOneWidget);
        expect(fake.sent('GET', '$base/counts'), hasLength(1));
      }
      await t.enterText(find.byType(TextField), '2026-02-30');
      await tap(t, 'Refresh counts');
      expect(find.textContaining('Enter a valid date'), findsOneWidget);
      expect(fake.sent('GET', '$base/counts'), hasLength(1));
      await t.enterText(find.byType(TextField), '2026-03-01');
      await tap(t, 'Refresh counts');
      expect(fake.sent('GET', '$base/counts').last.url.queryParameters,
          {'date': '2026-03-01', if (district) 'schoolId': 's1'});
    });
  }
  testWidgets('teacher has no tab and direct screen refuses without fetching',
      (t) async {
    final fake = server('teacher');
    final app = await launch(t, fake);
    expect(
        tabsFor('teacher', tv: false).any((tab) => tab.id == 'meals'), isFalse);
    await t.pumpWidget(AppScope(
        controller: app,
        child: const MaterialApp(home: Scaffold(body: CafeteriaScreen()))));
    expect(find.text('You don’t have access to this action.'), findsOneWidget);
    expect(fake.sent('GET', '$base/counts'), isEmpty);
  });
  testWidgets('narrow phone and double text size', (t) async {
    final app = await launch(t, server());
    t.view.physicalSize = const Size(320, 2600);
    await t.pumpWidget(AppScope(
        controller: app,
        child: const MaterialApp(
            home: MediaQuery(
                data: MediaQueryData(
                    textScaler: TextScaler.linear(2),
                    highContrast: true,
                    disableAnimations: true),
                child: Scaffold(body: CafeteriaScreen())))));
    await t.pumpAndSettle();
    await search(t);
    expect(find.text(record), findsOneWidget);
    await tap(t, 'Void');
    expect(t.takeException(), isNull);
  });

  testWidgets(
      'the district saves a meal category and a price whose answer is lost',
      (t) async {
    final fake = server('it_admin');
    const path = '$base/accounts/u2';
    var category = 'reduced';
    var prices = [
      {'service': 'lunch', 'category': 'paid', 'priceCents': 325}
    ];
    fake.routes['GET $base/account-learners'] = (_) => {
          'data': [learner]
        };
    fake.routes['GET $path'] = (_) => {
          'data': {'balanceCents': 0, 'entries': []}
        };
    fake.routes['GET $base/eligibility/u2'] = (_) => {
          'data': {
            'studentId': 'u2',
            'category': category,
            'recorded': true,
            'startsOn': category == 'free' ? '2026-12-26' : '2026-09-01'
          }
        };
    fake.routes['PUT $base/eligibility/u2'] = (r) {
      category = (jsonDecode(r.body) as Map)['category'] as String;
      return {
        'data': {'category': category, 'changed': true}
      };
    };
    fake.routes['GET $base/prices'] = (_) => {
          'data': {'current': prices}
        };
    fake.routes['PUT $base/prices/s1'] = (r) {
      // Saved, but the answer never arrives.
      prices = [...prices, (jsonDecode(r.body) as Map).cast<String, Object>()];
      throw http.ClientException('connection lost');
    };
    await launch(t, fake);
    Future<void> press(String text) async {
      await t.ensureVisible(find.text(text).last);
      await t.pumpAndSettle();
      await tap(t, text);
    }

    await openTab(t, 'Meal counts');
    await press('Meal accounts');
    await press('Choose a school');
    await press('Maple');
    await t.enterText(find.byType(TextField).first, 'Sam');
    await press('Find account');
    await press('Sam Lee · 123');
    await press('Reduced');
    await press('Free');
    await press('Save category');
    expect(jsonDecode(fake.sent('PUT', '$base/eligibility/u2').single.body),
        {'category': 'free'});
    expect(find.text('Meal category saved. It applies from today.'),
        findsOneWidget);
    expect(find.text('Meal category: Free · since 2026-12-26'), findsOneWidget);

    await press('School meal prices');
    expect(find.text(r'Free meals always cost $0.00.'), findsOneWidget);
    await t.enterText(
        find.widgetWithText(TextField, 'Price in dollars'), '1.50');
    await press('Save price');
    expect(jsonDecode(fake.sent('PUT', '$base/prices/s1').single.body),
        {'service': 'lunch', 'category': 'reduced', 'priceCents': 150});
    expect(
        find.text(
            'We couldn\'t confirm whether the price was saved. Check it before trying again.'),
        findsOneWidget);
    // The list is read again, so it shows the price the server kept.
    expect(fake.sent('GET', '$base/prices'), hasLength(2));
    expect(find.text(r'Lunch · reduced · $1.50'), findsOneWidget);
  });

  for (final role in ['lunch_staff', 'principal', 'it_admin']) {
    testWidgets('$role claim counts: counts by category only, for leaders',
        (t) async {
      final fake = server(role);
      fake.routes['GET $base/claim-counts'] = (r) =>
          r.url.queryParameters['from'] == '2026-12-05'
              ? http.Response('{"error":"invalid_range"}', 400)
              : {
                  'data': {
                    'from': '2026-12-01',
                    'to': '2026-12-20',
                    'schoolId': null,
                    'counts': [
                      {
                        'schoolId': 's1',
                        'schoolName': 'Maple',
                        'service': 'breakfast',
                        'free': 2,
                        'reduced': 1,
                        'paid': 0,
                        'total': 3
                      },
                      {
                        'schoolId': 's1',
                        'schoolName': 'Maple',
                        'service': 'lunch',
                        'free': 4,
                        'reduced': 2,
                        'paid': 7,
                        'total': 13
                      }
                    ]
                  }
                };
      await launch(t, fake);
      if (role == 'lunch_staff') {
        expect(find.text('Claim counts'), findsNothing);
        expect(fake.sent('GET', '$base/claim-counts'), isEmpty);
        return;
      }
      await openTab(t, 'Meal counts');
      await tap(t, 'Claim counts');
      expect(find.text('Meal accounts'), findsNothing);
      final district = role == 'it_admin';
      if (district) {
        await tap(t, 'All schools');
        await tap(t, 'Maple');
      }
      final from = find.widgetWithText(TextField, 'From');
      final to = find.widgetWithText(TextField, 'To');
      await t.enterText(from, '2026-12-21');
      await t.enterText(to, '2026-12-20');
      await tap(t, 'Show claim counts');
      expect(find.textContaining('on or before'), findsOneWidget);
      await t.enterText(from, '2026-02-30');
      await tap(t, 'Show claim counts');
      expect(find.textContaining('Enter valid dates'), findsOneWidget);
      expect(fake.sent('GET', '$base/claim-counts'), isEmpty);
      await t.enterText(from, '2026-12-01');
      await tap(t, 'Show claim counts');
      expect(fake.sent('GET', '$base/claim-counts').single.url.queryParameters, {
        'from': '2026-12-01',
        'to': '2026-12-20',
        if (district) 'schoolId': 's1'
      });
      expect(find.text('Maple · 2026-12-01 to 2026-12-20'), findsOneWidget);
      expect(find.text('Lunch · 4 free · 2 reduced · 7 paid · 13 total'),
          findsOneWidget);
      expect(find.text('All meals · 6 free · 3 reduced · 7 paid · 16 total'),
          findsOneWidget);
      await t.enterText(from, '2026-12-05');
      await tap(t, 'Show claim counts');
      expect(find.textContaining('at most 366 days'), findsOneWidget);
      expect(find.textContaining('Lunch · 4 free'), findsNothing);
      await tap(t, 'Back to meal counts');
      expect(find.text('Meal accounts'), findsOneWidget);
    });
  }
}
