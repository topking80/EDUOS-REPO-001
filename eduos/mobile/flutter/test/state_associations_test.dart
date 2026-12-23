// ATH-14 state association accounts, slice 1: the superintendent and district
// IT list pending and active associations with how many districts vouched,
// vouch for one (a short confirmation first) and propose one with its first
// admin. A teacher and a principal get no way in and send no request.
// Slice 2: the superintendent alone links the district to an active
// association and unlinks one with a reason; district IT keeps the slice 1 view.
// ATH-13 slice 1: the district's state association notices, read only: the
// superintendent and the school's principal read them, a coach only a
// suspension naming them on My teams; a teacher the server answers with none
// sees no card. Nothing is written.
// ATH-13 slice 2: every reader sees each notice's appeals; the superintendent
// (or the school's principal) files one with its grounds and withdraws it; a
// coach and the athletic director read the appeal and get no button.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/state_associations_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab;

void main() {
  const path = '/api/district/associations';
  const links = '/api/district/association-links';
  Map<String, Object?> uil() => {'id': 'sa1', 'name': 'University Interscholastic League', 'shortName': 'UIL', 'state': 'TX', 'status': 'pending', 'vouches': 2,
      'vouchedByUs': false, 'proposedByUs': false};
  Map<String, Object?> tapps() => {'id': 'sa2', 'name': 'Texas Association of Private and Parochial Schools', 'shortName': 'TAPPS', 'state': 'TX', 'status': 'pending',
      'vouches': 1, 'vouchedByUs': true, 'proposedByUs': true};
  Map<String, Object?> chsaa() => {'id': 'sa3', 'name': 'Colorado High School Activities Association', 'shortName': 'CHSAA', 'state': 'CO', 'status': 'active', 'vouches': 3,
      'vouchedByUs': false, 'proposedByUs': false};
  Map<String, Handler> server() => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple District', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/apps': (_) => {'data': []},
        'GET /api/app-requests': (_) => {'data': []},
        'GET $path': (_) => {'data': [uil(), tapps(), chsaa()]},
        'GET $links': (_) => {'data': []},
      };

  Finder screenList() => find.descendant(of: find.byType(StateAssociationsScreen), matching: find.byType(Scrollable)).first;

  Future<void> openScreen(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Associations and vouching'), 300, scrollable: find.byType(Scrollable).first);
    await tester.ensureVisible(find.text('Associations and vouching'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Associations and vouching'));
    await tester.pumpAndSettle();
  }

  Future<void> tapIt(WidgetTester tester, Finder f) async {
    await tester.ensureVisible(f);
    await tester.pumpAndSettle();
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  testWidgets('the superintendent lists pending and active associations with their vouches', (tester) async {
    final fake = FakeServer(server(), role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(fake.sent('GET', path), hasLength(1));
    expect(find.text('University Interscholastic League'), findsOneWidget);
    expect(find.text('UIL · TX · 2 of 3 districts vouched'), findsOneWidget);
    expect(find.text('TAPPS · TX · 1 of 3 districts vouched'), findsOneWidget);
    expect(find.text('Your district proposed it.'), findsOneWidget);
    expect(find.text('Your district vouched for it.'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('CHSAA · CO · 3 of 3 districts vouched'), 300, scrollable: screenList());
    expect(find.text('Active'), findsWidgets);
    // Only the pending association this district hasn't vouched for has a Vouch button.
    expect(find.text('Vouch'), findsOneWidget);
  });

  testWidgets('vouching asks first, then posts to the association\'s vouch path', (tester) async {
    final fake = FakeServer({
      ...server(),
      'POST $path/sa1/vouch': (_) => {'data': {'status': 'active', 'vouches': 3}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    await tapIt(tester, find.text('Vouch'));
    expect(find.text('Vouch for University Interscholastic League?'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '$path/sa1/vouch'), isEmpty);

    await tapIt(tester, find.text('Vouch'));
    await tester.tap(find.widgetWithText(FilledButton, 'Vouch').last);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$path/sa1/vouch').single.body), <String, Object?>{});
    expect(fake.sent('POST', '$path/sa2/vouch'), isEmpty);
    expect(find.text('Vouched. It\'s active now.'), findsOneWidget);
    expect(fake.sent('GET', path), hasLength(2), reason: 'the list reloads');
  });

  testWidgets('district IT proposes an association with its first admin', (tester) async {
    final fake = FakeServer({
      ...server(),
      'POST $path': (_) => {'data': {'id': 'sa4', 'status': 'pending'}},
    }, role: 'it_admin');
    await launch(tester, fake);
    await openTab(tester, 'Apps');
    await openScreen(tester);
    await tapIt(tester, find.text('Propose an association'));
    await tester.enterText(find.widgetWithText(TextField, 'Association name'), '  Kansas State High School Activities Association ');
    await tester.enterText(find.widgetWithText(TextField, 'Short name'), 'KSHSAA');
    await tester.enterText(find.widgetWithText(TextField, 'State'), 'ks');
    await tester.enterText(find.widgetWithText(TextField, 'Website'), 'http://kshsaa.example');
    await tester.enterText(find.widgetWithText(TextField, 'Staff page address'), 'https://kshsaa.example/staff');
    await tester.enterText(find.widgetWithText(TextField, 'Sports'), 'Football, Volleyball, ,Track');
    await tester.enterText(find.widgetWithText(TextField, 'First admin\'s name'), 'Pat Lee');
    await tester.enterText(find.widgetWithText(TextField, 'First admin\'s work email'), 'Pat.Lee@KSHSAA.example');
    // A website that isn't https: nothing is sent.
    await tapIt(tester, find.widgetWithText(FilledButton, 'Propose'));
    expect(find.text('Both addresses start with https://.'), findsOneWidget);
    expect(fake.sent('POST', path), isEmpty);

    await tester.enterText(find.widgetWithText(TextField, 'Website'), 'https://kshsaa.example');
    await tapIt(tester, find.widgetWithText(FilledButton, 'Propose'));
    expect(jsonDecode(fake.sent('POST', path).single.body), {
      'name': 'Kansas State High School Activities Association',
      'shortName': 'KSHSAA',
      'state': 'KS',
      'website': 'https://kshsaa.example',
      'staffPageUrl': 'https://kshsaa.example/staff',
      'sports': ['Football', 'Volleyball', 'Track'],
      'firstAdminName': 'Pat Lee',
      'firstAdminEmail': 'pat.lee@kshsaa.example',
    });
    expect(find.text('Proposed. It goes live once three districts vouch, yours included if you vouch.'), findsOneWidget);
  });

  testWidgets('a refused vouch says why', (tester) async {
    final fake = FakeServer({
      ...server(),
      'POST $path/sa1/vouch': (_) => http.Response('{"error":"already_vouched"}', 409),
    }, role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    await tapIt(tester, find.text('Vouch'));
    await tester.tap(find.widgetWithText(FilledButton, 'Vouch').last);
    await tester.pumpAndSettle();
    expect(find.text('Your district already vouched for it.'), findsOneWidget);
  });

  for (final role in ['teacher', 'principal']) {
    testWidgets('a $role gets no way in and sends no request', (tester) async {
      final fake = FakeServer({
        ...server(),
        'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': true, 'coachOf': []}},
      }, role: role);
      await launch(tester, fake);
      await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
      await tester.pumpAndSettle();
      expect(find.text('Associations and vouching'), findsNothing);
      expect(find.text('State associations'), findsNothing);
      expect(fake.sent('GET', path), isEmpty);
    });
  }

  testWidgets('the superintendent links the district to an active association', (tester) async {
    final fake = FakeServer({
      ...server(),
      'POST $links': (_) => {'data': {'associationId': 'sa3', 'linkedAt': now}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(fake.sent('GET', links), hasLength(1));
    await tester.scrollUntilVisible(find.text('Link'), 300, scrollable: screenList());
    expect(find.text('Linked to your district'), findsOneWidget);
    expect(find.text('Your district isn\'t linked to an association.'), findsOneWidget);
    // Only the active association gets a Link button; pending ones wait for vouches.
    expect(find.text('Link'), findsOneWidget);
    await tapIt(tester, find.text('Link'));
    expect(find.text('Link your district to Colorado High School Activities Association?'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Link').last);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', links).single.body), {'associationId': 'sa3'});
    expect(find.text('Linked to CHSAA.'), findsOneWidget);
    expect(fake.sent('GET', links), hasLength(2), reason: 'the list reloads');
  });

  testWidgets('unlinking says the rosters are deleted at once and posts the reason', (tester) async {
    final fake = FakeServer({
      ...server(),
      'GET $links': (_) => {'data': [{'associationId': 'sa3', 'name': 'Colorado High School Activities Association', 'shortName': 'CHSAA', 'state': 'CO', 'linkedAt': now}]},
      'POST $links/sa3/remove': (_) => {'data': {'removedRosters': 2}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    await tester.scrollUntilVisible(find.text('Unlink'), 300, scrollable: screenList());
    expect(find.text('Link'), findsNothing, reason: 'the district is already linked to it');
    await tapIt(tester, find.text('Unlink'));
    expect(find.text('Unlink from CHSAA?'), findsOneWidget);
    expect(find.textContaining('deletes CHSAA\'s copies of your district\'s rosters at once'), findsOneWidget);
    // No reason: nothing is sent.
    await tester.tap(find.widgetWithText(FilledButton, 'Unlink'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '$links/sa3/remove'), isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), '  We left the association  ');
    await tester.tap(find.widgetWithText(FilledButton, 'Unlink'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$links/sa3/remove').single.body), {'reason': 'We left the association'});
    expect(find.text('Unlinked. Deleted 2 rosters from CHSAA.'), findsOneWidget);
  });

  testWidgets('district IT keeps the slice 1 view: no links and no links request', (tester) async {
    final fake = FakeServer(server(), role: 'it_admin');
    await launch(tester, fake);
    await openTab(tester, 'Apps');
    await openScreen(tester);
    await tester.drag(screenList(), const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('CHSAA · CO · 3 of 3 districts vouched'), findsOneWidget);
    expect(find.text('Linked to your district'), findsNothing);
    expect(find.text('Link'), findsNothing);
    expect(find.text('Unlink'), findsNothing);
    expect(fake.sent('GET', links), isEmpty);
  });

  testWidgets('a principal sees no Link and sends no links request', (tester) async {
    final fake = FakeServer(server(), role: 'principal');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Link'), findsNothing);
    expect(find.text('Linked to your district'), findsNothing);
    expect(fake.sent('GET', links), isEmpty);
    expect(fake.sent('POST', links), isEmpty);
  });

  const noticesPath = '/api/athletics/association-notices';
  Map<String, Object?> fine() => {'sanctionRef': 'sn1', 'associationName': 'University Interscholastic League', 'status': 'in_force', 'version': 1, 'kind': 'fine',
      'targetKind': 'school', 'schoolName': 'Maple Elementary', 'reasonCode': 'administrative', 'summary': 'Late entry forms for the region meet.',
      'fineAmountCents': 25000, 'fineDueOn': '2099-02-01', 'fineStatus': 'unpaid', 'appealBy': '2099-01-31',
      'history': [{'version': 1, 'change': 'issued', 'note': null, 'receivedAt': '2026-12-20T15:00:00Z'}]};
  Map<String, Object?> suspension() => {...fine(), 'sanctionRef': 'sn2', 'kind': 'coach_suspension', 'targetKind': 'coach', 'teamSport': 'Soccer', 'teamLevel': 'varsity',
      'coachName': 'Casey Coach', 'reasonCode': 'conduct', 'summary': 'Conduct toward an official.', 'fineAmountCents': null, 'fineDueOn': null, 'fineStatus': null,
      'startsOn': '2099-02-01', 'games': 2};

  testWidgets('the superintendent reads the district\'s notices; a fine is recorded only', (tester) async {
    final fake = FakeServer({...server(), 'GET $noticesPath': (_) => {'data': [fine(), suspension()]}}, role: 'superintendent');
    await launch(tester, fake);
    await tester.scrollUntilVisible(find.text('State association notices'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.text('Fine: Maple Elementary'), findsOneWidget);
    expect(find.text('A fine is recorded only. Pay the association directly.'), findsOneWidget);
    expect(find.text('Coach suspension: Casey Coach, Soccer Varsity, Maple Elementary'), findsOneWidget);
    expect(find.textContaining('\$250.00 due'), findsOneWidget);
    expect(find.textContaining('2 games'), findsOneWidget);
    expect(fake.requests.where((r) => r.method != 'GET'), isEmpty, reason: 'reading writes nothing');
  });

  testWidgets('a coach reads only their own suspension on My teams', (tester) async {
    final fake = FakeServer({
      'GET /api/coach/teams': (_) => {'data': {'teams': [{'id': 'a1', 'kind': 'sport', 'title': 'Soccer', 'role': 'coach', 'events': [], 'results': [], 'roster': []}], 'elsewhere': []}},
      'GET $noticesPath': (_) => {'data': [suspension()]},
    }, role: 'coach');
    await launch(tester, fake);
    await tester.pumpAndSettle();
    expect(find.text('State association notices'), findsOneWidget);
    expect(find.text('Coach suspension: Casey Coach, Soccer Varsity, Maple Elementary'), findsOneWidget);
    expect(find.textContaining('Fine:'), findsNothing);
    expect(find.textContaining('Pay the association directly'), findsNothing);
  });

  Map<String, Object?> openAppeal() => {'appealRef': 'ap1', 'version': 1, 'status': 'open', 'grounds': 'The official\'s report names another coach.',
      'hearingOn': '2099-03-08', 'decision': null, 'filedAt': '2026-12-21T15:00:00Z', 'updatedAt': '2026-12-21T15:00:00Z',
      'history': [{'direction': 'sent', 'change': 'filed', 'note': null, 'hearingOn': null, 'decision': null, 'at': '2026-12-21T15:00:00Z'},
        {'direction': 'received', 'change': 'hearing_set', 'note': null, 'hearingOn': '2099-03-08', 'decision': null, 'at': '2026-12-22T15:00:00Z'}]};

  testWidgets('the superintendent files an appeal with its grounds, on one line', (tester) async {
    final fake = FakeServer({
      ...server(),
      'GET $noticesPath': (_) => {'data': [{...fine(), 'appeals': [], 'canAppeal': true, 'canWithdraw': true}]},
      'POST $noticesPath/sn1/appeal': (_) => {'data': {'appealRef': 'ap9', 'version': 1}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await tester.scrollUntilVisible(find.text('Appeal'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.text('Withdraw appeal'), findsNothing, reason: 'nothing open to withdraw');
    await tapIt(tester, find.text('Appeal'));
    expect(find.text('Appeal this sanction?'), findsOneWidget);
    await tester.enterText(find.byType(TextField).last, 'The entry forms were\nsent on time.');
    await tester.tap(find.widgetWithText(FilledButton, 'Appeal'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$noticesPath/sn1/appeal').single.body), {'grounds': 'The entry forms were sent on time.'});
    expect(find.text('Appeal filed. The association has it now.'), findsOneWidget);
    expect(fake.sent('GET', noticesPath).length, greaterThanOrEqualTo(2), reason: 'the card reloads');
  });

  testWidgets('the principal withdraws the open appeal with a reason, and sees its hearing date', (tester) async {
    final fake = FakeServer({
      ...server(),
      'GET $noticesPath': (_) => {'data': [{...suspension(), 'appeals': [openAppeal()], 'canAppeal': false, 'canWithdraw': true}]},
      'POST $noticesPath/sn2/appeal/withdraw': (_) => {'data': {'appealRef': 'ap1', 'status': 'withdrawn'}},
    }, role: 'principal');
    await launch(tester, fake);
    await tester.scrollUntilVisible(find.text('Withdraw appeal'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.text('Appeal open'), findsOneWidget);
    expect(find.textContaining('Hearing on'), findsOneWidget);
    expect(find.text('Appeal'), findsNothing);
    await tapIt(tester, find.text('Withdraw appeal'));
    await tester.enterText(find.byType(TextField).last, 'The coach accepts the suspension');
    await tester.tap(find.widgetWithText(FilledButton, 'Withdraw'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$noticesPath/sn2/appeal/withdraw').single.body), {'reason': 'The coach accepts the suspension'});
  });

  testWidgets('a coach reads their own suspension\'s appeal and gets no button', (tester) async {
    final fake = FakeServer({
      'GET /api/coach/teams': (_) => {'data': {'teams': [{'id': 'a1', 'kind': 'sport', 'title': 'Soccer', 'role': 'coach', 'events': [], 'results': [], 'roster': []}], 'elsewhere': []}},
      'GET $noticesPath': (_) => {'data': [{...suspension(), 'appeals': [openAppeal()], 'canAppeal': false, 'canWithdraw': false}]},
    }, role: 'coach');
    await launch(tester, fake);
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Appeal open'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.textContaining('another coach'), findsOneWidget);
    expect(find.text('Appeal'), findsNothing);
    expect(find.text('Withdraw appeal'), findsNothing);
    expect(fake.requests.where((r) => r.method != 'GET'), isEmpty);
  });

  testWidgets('a teacher the server answers with no notices sees no card', (tester) async {
    final fake = FakeServer({...server(), 'GET $noticesPath': (_) => {'data': []}}, role: 'teacher');
    await launch(tester, fake);
    await tester.pumpAndSettle();
    expect(find.text('State association notices'), findsNothing);
    expect(find.textContaining('Casey Coach'), findsNothing);
  });
}
