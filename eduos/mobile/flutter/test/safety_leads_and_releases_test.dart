// SAFE-06 and release accountability on the phone. The superintendent names
// and removes district safety leads; a principal reads today's releases at
// their own school, and the district picks a school first. A principal gets
// no lead switches; a teacher and a parent get no ledger.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/safety_board.dart';
import 'package:eduos_mobile_branding/ui/screens/safety_leads_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/staff_pickup_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'leader_screens_test.dart' show FakeServer, launch;

const _leads = '/api/district-alerts/leads';
const _ledger = '/api/pickup/accountability';

List<http.Request> _sent(FakeServer fake, String method, String path) =>
    fake.requests.where((r) => r.method == method && r.url.path == path).toList();

Map<String, Object?> _ledgerBody(String school) {
  final now = DateTime.now().toIso8601String();
  return {
    'data': {
      'school': {'id': 's1', 'name': school},
      'totals': {'released': 1, 'verified': 2, 'denied': 1, 'blocked': 0, 'learners_released': 1},
      'events': [
        {'id': 'e1', 'event': 'released', 'at': now, 'reason': null, 'student_name': 'Ada Lovelace', 'adult_name': 'Gran Lovelace', 'relationship': 'Grandmother', 'recorded_by': 'Ms. Rivera'},
        {'id': 'e2', 'event': 'denied', 'at': now, 'reason': 'adult_not_approved', 'student_name': 'Ben Lovelace', 'adult_name': null, 'relationship': null, 'recorded_by': 'Mr. Lee'},
      ],
    },
  };
}

Future<void> _openSafety(WidgetTester tester) async {
  await tester.tap(find.byTooltip('Safety: start an alert'));
  await tester.pumpAndSettle();
}

Future<void> _tapVisible(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('the superintendent names a principal as a safety lead and removes a lead after confirming', (tester) async {
    var leads = <Map<String, Object?>>[
      {'userId': 'u-vp', 'name': 'Val Vice', 'namedAt': '2026-12-01T15:00:00Z'},
    ];
    final fake = FakeServer({
      'GET $_leads': (_) => {
            'data': {
              'leads': leads,
              'eligible': [
                {'id': 'u-vp', 'name': 'Val Vice', 'role': 'vice_principal'},
                {'id': 'u-pat', 'name': 'Pat Principal', 'role': 'principal'},
              ],
            },
          },
      'PUT $_leads/u-pat': (_) {
        leads = [...leads, {'userId': 'u-pat', 'name': 'Pat Principal', 'namedAt': '2026-12-24T15:00:00Z'}];
        return {'data': {'userId': 'u-pat', 'on': true}};
      },
      'PUT $_leads/u-vp': (_) {
        leads = leads.where((l) => l['userId'] != 'u-vp').toList();
        return {'data': {'userId': 'u-vp', 'on': false}};
      },
    }, role: 'superintendent');
    await launch(tester, fake);
    await _openSafety(tester);
    await _tapVisible(tester, find.text('Safety leads'));

    expect(find.text('Safety leads (1)'), findsOneWidget);
    expect(find.text('Val Vice'), findsOneWidget, reason: 'a lead is not offered again');
    expect(find.text('Vice principal'), findsNothing);
    expect(find.text('Principal'), findsOneWidget);

    await tester.tap(find.text('Name as lead'));
    await tester.pumpAndSettle();
    expect(jsonDecode(_sent(fake, 'PUT', '$_leads/u-pat').single.body), {'on': true});
    expect(_sent(fake, 'GET', _leads), hasLength(2), reason: 'the list reloads after a change');
    expect(find.text('Safety leads (2)'), findsOneWidget);
    expect(find.text('Name as lead'), findsNothing);

    await tester.tap(find.text('Remove').first);
    await tester.pumpAndSettle();
    expect(find.text('Remove Val Vice as a safety lead?'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(_sent(fake, 'PUT', '$_leads/u-vp'), isEmpty, reason: 'nothing changes without confirming');

    await tester.tap(find.text('Remove').first);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Remove'));
    await tester.pumpAndSettle();
    expect(jsonDecode(_sent(fake, 'PUT', '$_leads/u-vp').single.body), {'on': false});
    expect(find.text('Safety leads (1)'), findsOneWidget);
    expect(find.text('Vice principal'), findsOneWidget, reason: 'a removed lead can be named again');
  });

  testWidgets('a refused name says who can be a lead and keeps the list', (tester) async {
    final fake = FakeServer({
      'GET $_leads': (_) => {
            'data': {
              'leads': <Object?>[],
              'eligible': [
                {'id': 'u-pat', 'name': 'Pat Principal', 'role': 'principal'},
              ],
            },
          },
      'PUT $_leads/u-pat': (_) => http.Response('{"error":"not_eligible"}', 400),
    }, role: 'superintendent');
    await launch(tester, fake);
    await _openSafety(tester);
    await _tapVisible(tester, find.text('Safety leads'));
    await tester.tap(find.text('Name as lead'));
    await tester.pumpAndSettle();
    expect(find.text('Only an active principal or vice principal can be a safety lead.'), findsOneWidget);
    expect(find.text('Safety leads (0)'), findsOneWidget);
    expect(find.text('Name as lead'), findsOneWidget);
  });

  testWidgets('a principal gets no lead switches', (tester) async {
    final fake = FakeServer({
      'GET $_leads': (_) => {
            'data': {
              'leads': [
                {'userId': 'u-vp', 'name': 'Val Vice', 'namedAt': '2026-12-01T15:00:00Z'},
              ],
              'eligible': [
                {'id': 'u-pat', 'name': 'Pat Principal', 'role': 'principal'},
              ],
            },
          },
    });
    await launch(tester, fake);
    await _openSafety(tester);
    expect(find.byType(SafetyCenterScreen), findsOneWidget);
    expect(find.text('District safety'), findsNothing);
    expect(find.text('Safety leads'), findsNothing);
    expect(find.text('Today\'s releases'), findsNothing);

    // Even on the screen, with a server that answers, a principal is offered no switch.
    Navigator.of(tester.element(find.byType(SafetyCenterScreen))).push(MaterialPageRoute<void>(builder: (_) => const SafetyLeadsScreen()));
    await tester.pumpAndSettle();
    expect(find.text('Val Vice'), findsOneWidget);
    expect(find.text('Remove'), findsNothing);
    expect(find.text('Name as lead'), findsNothing);
    expect(find.text('Principals and vice principals'), findsNothing);
    expect(fake.requests.where((r) => r.method == 'PUT'), isEmpty);
  });

  testWidgets('a principal reads today\'s releases at their own school', (tester) async {
    final fake = FakeServer({'GET $_ledger': (_) => _ledgerBody('Maple Elementary')});
    await launch(tester, fake);
    await tester.tap(find.text('Pick-up').last);
    await tester.pumpAndSettle();
    expect(_sent(fake, 'GET', _ledger), isEmpty, reason: 'loaded only when opened');

    await tester.tap(find.text('Releases'));
    await tester.pumpAndSettle();
    expect(_sent(fake, 'GET', _ledger).single.url.queryParameters, isEmpty, reason: 'the server gives a principal their own school');
    expect(find.byType(DropdownButtonFormField<String>), findsNothing, reason: 'a principal picks no school');
    expect(find.text('Today\'s releases · Maple Elementary'), findsOneWidget);
    expect(find.text('Learners released'), findsOneWidget);
    expect(find.text('Passes checked'), findsOneWidget);
    expect(find.text('Ada Lovelace → Gran Lovelace (Grandmother)'), findsOneWidget);
    expect(find.textContaining('Recorded by Ms. Rivera'), findsOneWidget);
    expect(find.text('Ben Lovelace → No adult on file'), findsOneWidget);
    expect(find.textContaining('Adult not approved'), findsOneWidget);
    expect(find.text('Refused'), findsNWidgets(2), reason: 'the total and the event');

    await tester.tap(find.text('Refresh'));
    await tester.pumpAndSettle();
    expect(_sent(fake, 'GET', _ledger), hasLength(2));
  });

  testWidgets('a district leader picks a school before the ledger loads', (tester) async {
    final fake = FakeServer({
      'GET /api/schools': (_) => {
            'data': [
              {'id': 's1', 'name': 'Maple Elementary'},
              {'id': 's2', 'name': 'Oak Middle'},
              {'id': 's3', 'name': 'Closed School', 'status': 'inactive'},
            ],
          },
      'GET $_ledger': (r) => r.url.queryParameters['schoolId'] == 's2' ? _ledgerBody('Oak Middle') : null,
    }, role: 'superintendent');
    await launch(tester, fake);
    await _openSafety(tester);
    await _tapVisible(tester, find.text('Today\'s releases'));

    expect(find.text('Choose a school to see today\'s releases.'), findsOneWidget);
    expect(_sent(fake, 'GET', _ledger), isEmpty, reason: 'nothing is read before a school is chosen');
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    expect(find.text('Closed School'), findsNothing);
    await tester.tap(find.text('Oak Middle').last);
    await tester.pumpAndSettle();
    expect(_sent(fake, 'GET', _ledger).single.url.queryParameters, {'schoolId': 's2'});
    expect(find.text('Today\'s releases · Oak Middle'), findsOneWidget);
    expect(find.text('Ada Lovelace → Gran Lovelace (Grandmother)'), findsOneWidget);
  });

  testWidgets('a teacher gets no ledger', (tester) async {
    final fake = FakeServer({}, role: 'teacher');
    await launch(tester, fake);
    await _openSafety(tester);
    expect(find.text('Today\'s releases'), findsNothing);
    tester.state<NavigatorState>(find.byType(Navigator).first).push(MaterialPageRoute<void>(builder: (_) => const Scaffold(body: StaffPickupScreen())));
    await tester.pumpAndSettle();
    expect(find.text('Check a pick-up pass'), findsOneWidget);
    expect(find.text('Releases'), findsNothing);
    expect(find.byType(ReleaseLedger), findsNothing);
    expect(_sent(fake, 'GET', _ledger), isEmpty);
  });

  testWidgets('a parent gets no ledger', (tester) async {
    final fake = FakeServer({}, role: 'parent', canInitiate: false, canLead: false);
    await launch(tester, fake);
    await tester.tap(find.text('Pick-up').last);
    await tester.pumpAndSettle();
    expect(find.text('Releases'), findsNothing);
    expect(find.text('Today\'s releases'), findsNothing);
    expect(find.byType(ReleaseLedger), findsNothing);
    expect(_sent(fake, 'GET', _ledger), isEmpty);
  });
}
