// OPS-11 on the phone: staff drop-off and pick-up, and what the pass check refuses.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch;

Future<FakeServer> open(WidgetTester tester, Object verify) async {
  tester.view.physicalSize = const Size(800, 4000);
  addTearDown(tester.view.reset);
  final today = DateTime.now().toIso8601String().substring(0, 10);
  final moves = <Map<String, Object>>[];
  final fake = FakeServer({
    'GET /api/field-trips': (_) => {
          'data': [
            {'id': 't1', 'title': 'Museum day', 'status': 'approved', 'trip_date': today}
          ]
        },
    'GET /api/activities/t1/roll': (_) => {
          'data': {
            'learners': [
              {'studentId': 'k1', 'name': 'Ava Lopez', 'status': 'present'},
              {'studentId': 'k2', 'name': 'Ben Ortiz'}
            ]
          }
        },
    'GET /api/activities/t1/missing-alerts': (_) => {'data': {'alerts': []}},
    'GET /api/activities/t1/movements': (_) => {'data': {'movements': moves}},
    'POST /api/activities/t1/drop-offs': (_) {
      moves.add({'studentId': 'k1', 'name': 'Ava Lopez', 'kind': 'drop_off'});
      return {'data': {'recorded': 1}};
    },
    'POST /api/pickup/verify': (_) => verify,
    'POST /api/activities/t1/pickups': (_) {
      moves.add({'studentId': 'k1', 'name': 'Ava Lopez', 'kind': 'pick_up'});
      return {'data': {'released': 1}};
    },
  }, role: 'teacher');
  await launch(tester, fake);
  await tester.tap(find.text('Museum day'));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Drop-off and pick-up'));
  await tester.pumpAndSettle();
  return fake;
}

Future<void> press(WidgetTester tester, Finder what) async {
  await tester.tap(what);
  await tester.pumpAndSettle();
}

Future<void> check(WidgetTester tester) async {
  await tester.enterText(find.byType(TextField), 'ABCD1234');
  await press(tester, find.text('Check pass'));
}

void main() {
  const adult = {'name': 'Gran Lopez', 'relationship': 'Grandmother'};

  testWidgets('a release needs the custody order and photo ID confirmed, and offers only a child who is here', (tester) async {
    final fake = await open(tester, {
      'data': {
        'adult': adult,
        'students': [
          {'studentId': 'k1', 'name': 'Ava Lopez', 'eligible': true, 'custodyOrder': true, 'flagDetail': 'Fridays only'},
          {'studentId': 'k2', 'name': 'Ben Ortiz', 'eligible': true}
        ]
      }
    });
    await press(tester, find.text('Dropped off').first);
    expect(find.text('Ava Lopez: dropped off'), findsOneWidget);
    await check(tester);
    expect(find.text('Custody order for Ava Lopez: Fridays only'), findsOneWidget);
    expect(find.widgetWithText(CheckboxListTile, 'Ben Ortiz'), findsNothing);
    await press(tester, find.text('Release'));
    await press(tester, find.text('I checked the custody order allows this release'));
    await press(tester, find.text('Release'));
    expect(fake.sent('POST', '/api/activities/t1/pickups'), isEmpty);
    await press(tester, find.text('I checked a photo ID and it matches Gran Lopez'));
    await press(tester, find.text('Release'));
    expect(jsonDecode(fake.sent('POST', '/api/activities/t1/pickups').single.body),
        {'code': 'ABCD1234', 'studentIds': ['k1'], 'idChecked': true, 'custodyAcknowledged': true});
    expect(find.text('Ava Lopez: picked up'), findsOneWidget);
  });

  testWidgets('a do-not-release pass offers no release', (tester) async {
    await open(tester, {
      'data': {'blocked': true, 'instructions': 'Send the adult to the office.', 'adult': adult, 'students': []}
    });
    await check(tester);
    expect(find.text('Send the adult to the office.'), findsOneWidget);
    expect(find.text('Release'), findsNothing);
  });

  testWidgets('a role that cannot check passes is sent to the office', (tester) async {
    await open(tester, http.Response('{"error":"forbidden"}', 403));
    await check(tester);
    expect(find.text('Your role can\'t check passes. Ask the office to release.'), findsOneWidget);
    expect(find.text('Release'), findsNothing);
  });
}
