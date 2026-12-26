// APP-14 (1.11): staff access reviews on the phone. A principal sets Good
// standing or Up for review and proposes a suspension, after a confirmation;
// the superintendent and IT admin filter by school, open a review, set any
// standing and confirm or decline proposals. Other roles never reach it, and
// no write goes in the offline queue.
import 'dart:convert';

import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/ui/screens/access_reviews_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab;

const _path = '/api/access-reviews';

Map<String, Object?> _person(String m, String name, String standing, {String school = 's1', String? proposed}) => {
      'membership_id': m, 'user_id': 'u-$m', 'display_name': name, 'role': 'teacher', 'school_id': school,
      'membership_status': 'active', 'standing': standing,
      'proposal_id': proposed == null ? null : 'p-$m', 'proposed_standing': proposed,
      'proposed_by': proposed == null ? null : 'u-principal', 'proposed_at': proposed == null ? null : now,
    };

Map<String, Handler> _server({List<Map<String, Object?>>? staff}) => {
      'GET $_path': (_) => {'data': {'staff': staff ?? [
            _person('m1', 'Avery Green', 'green'),
            _person('m2', 'Blake Red', 'red'),
            _person('m3', 'Casey Waiting', 'yellow', proposed: 'red'),
          ], 'windows': [
            {'id': 'w1', 'school_id': null, 'kind': 'term_start', 'opened_by': 'u-sup', 'opened_at': now},
          ]}},
      'GET /api/schools': (_) => {'data': [
            {'id': 's1', 'name': 'Maple Elementary', 'status': 'active'},
            {'id': 's2', 'name': 'Oak Middle', 'status': 'active'},
          ]},
      'POST $_path/memberships/m1': (r) => {'data': {'id': 'st1', 'membership_id': 'm1', 'standing': jsonDecode(r.body)['standing'],
            'state': const {'red', 'black'}.contains(jsonDecode(r.body)['standing']) ? 'proposed' : 'in_effect'}},
      'POST $_path/standings/p-m3/decision': (r) => {'data': {'id': 'p-m3', 'state': jsonDecode(r.body)['decision'] == 'confirm' ? 'in_effect' : 'declined'}},
      'POST $_path/windows': (_) => {'data': {'id': 'w2', 'kind': 'mid_year', 'markedYellow': 4}},
    };

Future<void> _open(WidgetTester tester) async {
  await openTab(tester, 'Staffing');
  await tester.scrollUntilVisible(find.text('Open access reviews'), 300, scrollable: find.byType(Scrollable).first);
  await tester.tap(find.text('Open access reviews'));
  await tester.pumpAndSettle();
  expect(find.byType(AccessReviewsScreen), findsOneWidget);
}

Map<String, dynamic> _body(http.Request r) => jsonDecode(r.body) as Map<String, dynamic>;

void main() {
  test('access review writes are never queued offline', () {
    for (final p in ['$_path/windows', '$_path/memberships/m1', '$_path/standings/p1/decision']) {
      expect(OfflineQueue.isQueueable('POST', p), isFalse, reason: p);
    }
  });

  testWidgets('a principal sets Up for review and proposes a suspension after a confirmation', (tester) async {
    final fake = FakeServer(_server(), role: 'principal');
    await launch(tester, fake);
    await _open(tester);

    // Standings are words, not only colour.
    expect(find.text('Good standing'), findsWidgets);
    expect(find.text('Suspended'), findsOneWidget);
    expect(find.textContaining('Waiting for the district: Suspended'), findsOneWidget);
    expect(find.text('The district decides this account now.'), findsOneWidget);
    // No district controls for a principal.
    expect(find.text('Open review'), findsNothing);
    expect(find.text('Confirm'), findsNothing);
    expect(find.text('Suspend'), findsNothing);
    expect(fake.sent('GET', _path).single.url.queryParameters, isEmpty);
    expect(fake.sent('GET', '/api/schools'), isEmpty);

    await tester.tap(find.bySemanticsLabel('Up for review: Avery Green'));
    await tester.pumpAndSettle();
    final set = fake.sent('POST', '$_path/memberships/m1');
    expect(_body(set.single), {'standing': 'yellow'});
    expect(set.single.headers['idempotency-key'], isNull, reason: 'never an offline-queue write');
    expect(find.text('Avery Green: Up for review.'), findsOneWidget);

    // Going back sends nothing.
    await tester.tap(find.bySemanticsLabel('Propose suspension: Avery Green'));
    await tester.pumpAndSettle();
    expect(find.text('Suspend Avery Green?'), findsOneWidget);
    expect(find.textContaining('won\'t be able to sign in'), findsOneWidget);
    expect(find.textContaining('Nothing changes until they confirm it.'), findsOneWidget);
    await tester.tap(find.text('Go back'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '$_path/memberships/m1'), hasLength(1));

    await tester.tap(find.bySemanticsLabel('Propose suspension: Avery Green'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send to the district'));
    await tester.pumpAndSettle();
    expect(_body(fake.sent('POST', '$_path/memberships/m1').last), {'standing': 'red'});
    expect(find.text('Sent to the district to sign off.'), findsOneWidget);
  });

  testWidgets('a principal is told plainly when a change is already waiting', (tester) async {
    final fake = FakeServer({
      ..._server(),
      'POST $_path/memberships/m1': (_) => http.Response('{"error":"access_review_pending"}', 409),
    }, role: 'principal');
    await launch(tester, fake);
    await _open(tester);
    await tester.tap(find.bySemanticsLabel('Up for review: Avery Green'));
    await tester.pumpAndSettle();
    expect(find.text('A change to this account is already waiting for the district.'), findsOneWidget);
  });

  testWidgets('a write whose answer never arrives is reported as unconfirmed and the list is read again', (tester) async {
    // The server may have saved the change before the connection dropped (ApiClient reports both as status 0).
    final fake = FakeServer({
      ..._server(),
      'POST $_path/memberships/m1': (_) => throw http.ClientException('connection closed'),
    }, role: 'principal');
    await launch(tester, fake);
    await _open(tester);
    final reads = fake.sent('GET', _path).length;
    await tester.tap(find.bySemanticsLabel('Up for review: Avery Green'));
    await tester.pumpAndSettle();
    expect(find.text('We couldn\'t confirm whether that change was saved. Check the list before trying again.'), findsOneWidget);
    expect(find.textContaining('Nothing was sent'), findsNothing);
    expect(fake.sent('GET', _path).length, greaterThan(reads), reason: 'the list is read again');
  });

  testWidgets('a superintendent filters by school, opens a review, cancels an account and decides proposals', (tester) async {
    final fake = FakeServer(_server(), role: 'superintendent');
    await launch(tester, fake);
    await _open(tester);

    // Filter by school.
    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'All schools').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Oak Middle').last);
    await tester.pumpAndSettle();
    expect(fake.sent('GET', _path).last.url.queryParameters, {'schoolId': 's2'});

    // Open a mid-year review for one school.
    await tester.tap(find.text('Start of term'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Mid-year').last);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'All schools').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Maple Elementary').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open review'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Every active account in good standing at Maple Elementary becomes Up for review'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Open review').last);
    await tester.pumpAndSettle();
    expect(_body(fake.sent('POST', '$_path/windows').single), {'kind': 'mid_year', 'schoolId': 's1'});
    expect(find.text('Review opened. 4 accounts are now Up for review.'), findsOneWidget);

    // Cancelling an account names the person and says it can't be undone.
    await tester.tap(find.bySemanticsLabel('Cancel account: Avery Green'));
    await tester.pumpAndSettle();
    expect(find.text('Cancel Avery Green\'s account?'), findsOneWidget);
    expect(find.textContaining('can\'t be undone'), findsWidgets);
    expect(find.textContaining('goes to the district'), findsNothing);
    await tester.tap(find.text('Cancel the account'));
    await tester.pumpAndSettle();
    expect(_body(fake.sent('POST', '$_path/memberships/m1').single), {'standing': 'black'});

    // The district can restore a suspended account; it isn't a principal-only row.
    expect(find.bySemanticsLabel('Good standing: Blake Red'), findsOneWidget);

    // Confirming a suspension asks first; declining doesn't.
    await tester.tap(find.bySemanticsLabel('Confirm Suspended for Casey Waiting'));
    await tester.pumpAndSettle();
    expect(find.text('Suspend Casey Waiting?'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Suspend'));
    await tester.pumpAndSettle();
    expect(_body(fake.sent('POST', '$_path/standings/p-m3/decision').single), {'decision': 'confirm'});
    await tester.tap(find.bySemanticsLabel('Decline Suspended for Casey Waiting'));
    await tester.pumpAndSettle();
    expect(_body(fake.sent('POST', '$_path/standings/p-m3/decision').last), {'decision': 'decline'});
    expect(find.text('Declined. Casey Waiting\'s standing stays as it was.'), findsOneWidget);
  });

  testWidgets('an IT admin opens a review for every school', (tester) async {
    final fake = FakeServer(_server(), role: 'it_admin');
    await launch(tester, fake);
    await _open(tester);
    expect(find.text('Oak Middle'), findsNothing); // filter shows All schools until chosen
    await tester.tap(find.text('Open review'));
    await tester.pumpAndSettle();
    expect(find.textContaining('at every school'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Open review').last);
    await tester.pumpAndSettle();
    expect(_body(fake.sent('POST', '$_path/windows').single), {'kind': 'term_start'});
  });

  testWidgets('every control is labelled and at least 44 px', (tester) async {
    final handle = tester.ensureSemantics();
    final fake = FakeServer(_server(), role: 'superintendent');
    await launch(tester, fake);
    await _open(tester);
    final buttons = tester.widgetList<ButtonStyleButton>(find.byWidgetPredicate((w) => w is ButtonStyleButton)).toList();
    expect(buttons.length, greaterThan(5));
    for (final b in buttons) {
      final size = tester.getSize(find.byWidget(b));
      expect(size.height, greaterThanOrEqualTo(44));
      expect(size.width, greaterThanOrEqualTo(44));
    }
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    handle.dispose();
  });

  for (final role in ['vice_principal', 'teacher', 'school_secretary', 'nurse']) {
    testWidgets('a $role never reaches access reviews', (tester) async {
      final fake = FakeServer(_server(), role: role);
      await launch(tester, fake);
      await openTab(tester, 'Staffing');
      expect(find.text('Open access reviews'), findsNothing);

      // Even opened directly, the screen calls nothing.
      Navigator.of(tester.element(find.byType(Scaffold).first)).push(MaterialPageRoute<void>(builder: (_) => const AccessReviewsScreen()));
      await tester.pumpAndSettle();
      expect(find.text('This workspace is not available for your role.'), findsOneWidget);
      expect(fake.sent('GET', _path), isEmpty);
      expect(fake.requests.where((r) => r.method == 'POST' && r.url.path.startsWith(_path)), isEmpty);
    });
  }
}
