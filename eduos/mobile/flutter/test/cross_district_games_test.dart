// ATH-14 part B slice 1: open challenges and games with other districts. The
// athletic director withdraws a challenge with a reason code, accepts a board
// challenge with a date and time, confirms, declines and schedules a game;
// the principal only reads; a teacher who isn't the athletic director, and a
// parent, get no way in. Slice 3: the athletic director reads the other team's
// roster for an agreed game as names with Eligible or Not eligible. State
// associations slice 2: on a scheduled game the host athletic director marks
// state oversight; the other side never sees Mark; on an overseen game each
// side's athletic director sends its own roster to the association. Slice 3:
// the host marks a playoff game with the playoff switch on; on an overseen
// playoff game each side reads the association's officials as name and role.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/cross_district_games_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const challenges = '/api/athletics/challenges';
  const board = '/api/athletics/challenge-board';
  const games = '/api/athletics/cross-district-games';
  String day(int days) => DateTime.now().add(Duration(days: days)).toIso8601String().substring(0, 10);
  final agreedAt = DateTime.now().add(const Duration(days: 5));
  final agreedDay = DateTime(agreedAt.year, agreedAt.month, agreedAt.day, 18);
  Map<String, Object?> mine() => {'id': 'c1', 'schoolId': 's1', 'schoolName': 'Maple High', 'activityId': 'a1', 'sport': 'Soccer', 'registrationId': 'tr1',
      'level': 'varsity', 'associationRef': 'us-tx-uil', 'genderDivision': 'girls', 'groupingName': null, 'windowFrom': day(2), 'windowTo': day(30), 'homeAway': 'either',
      'note': null, 'contact': {'email': 'ad@maple.example'}, 'status': 'open', 'reasonCode': null, 'postedAt': now, 'closedAt': null, 'sha256': 'abc'};
  Map<String, Object?> theirs() => {'id': 'b1', 'districtId': 'd2', 'districtName': 'River District', 'schoolName': 'River High', 'sport': 'Soccer', 'level': 'varsity',
      'associationRef': 'us-tx-uil', 'genderDivision': 'girls', 'groupingName': null, 'windowFrom': day(3), 'windowTo': day(20), 'homeAway': 'either', 'note': null,
      'contact': {'email': 'ad@river.example', 'phone': '555-0100'}, 'postedAt': now};
  Map<String, Object?> game(String id, {bool agreed = false, bool confirmed = false}) => {'id': id, 'schoolId': 's1', 'schoolName': 'Maple High', 'sport': 'Soccer',
      'activityId': 'a1', 'registrationId': 'tr1', 'level': 'varsity', 'posted': false, 'otherDistrictName': 'River District', 'otherSchoolName': 'River High $id',
      'otherContact': {'email': 'ad@river.example'}, 'ownContact': {'email': 'ad@maple.example'}, 'isHost': true,
      'proposedStartsAt': agreedDay.toUtc().toIso8601String(), 'status': 'proposed', 'reasonCode': null,
      'confirmedAt': agreed || confirmed ? now : null, 'otherConfirmedAt': agreed ? now : null, 'approvedAt': agreed ? now : null, 'otherApprovedAt': agreed ? now : null,
      'contestId': null, 'createdAt': now};
  Map<String, Handler> server({required bool director}) => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple High', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': director, 'coachOf': []}},
        'GET $challenges': (_) => {'data': {'enabled': true, 'signingReady': true, 'director': director, 'challenges': [mine()]}},
        'GET $board': (_) => {'data': {'enabled': true, 'challenges': [theirs()]}},
        'GET $games': (_) => {'data': [game('g1', agreed: true), game('g2')]},
        'GET $games/g1/roster': (_) => {'data': {'shared': true, 'canShare': true, 'asOf': now, 'athletes': [
              {'name': 'Ana Ruiz', 'eligible': true},
              {'name': 'Ben Okafor', 'eligible': false},
            ]}},
        'GET /api/athletics/team-registrations': (_) => {'data': [
              {'id': 'tr1', 'schoolId': 's1', 'activityId': 'a1', 'associationRef': 'us-tx-uil', 'level': 'varsity', 'status': 'approved'},
              {'id': 'tr9', 'schoolId': 's2', 'activityId': 'a9', 'associationRef': 'us-tx-uil', 'level': 'varsity', 'status': 'approved'},
            ]},
        'GET /api/activities': (_) => {'data': [{'id': 'a1', 'schoolId': 's1', 'kind': 'sport', 'title': 'Falcons Soccer', 'status': 'published'}]},
        'GET /api/events': (_) => {'data': [
              {'id': 'e1', 'school_id': 's1', 'activity_id': 'a1', 'event_kind': 'sport', 'title': 'Falcons vs River', 'starts_at': agreedDay.toUtc().toIso8601String(),
                'ends_at': agreedDay.toUtc().toIso8601String()},
            ]},
      };

  Finder screenList() => find.descendant(of: find.byType(CrossDistrictGamesScreen), matching: find.byType(Scrollable)).first;

  Future<void> openScreen(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Challenges and games'), 300, scrollable: find.byType(Scrollable).first);
    // The entry can sit below the first list on a long home screen; bring it on screen before tapping.
    await tester.ensureVisible(find.text('Challenges and games'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Challenges and games'));
    await tester.pumpAndSettle();
  }

  Future<void> tapInList(WidgetTester tester, Finder f) async {
    await tester.scrollUntilVisible(f, 300, scrollable: screenList());
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  testWidgets('the athletic director withdraws a challenge with a reason code and accepts one from the board', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'POST $challenges/c1/withdraw': (_) => {'data': {'id': 'c1', 'status': 'withdrawn', 'reasonCode': 'team_unavailable', 'closedAt': now}},
      'POST $board/b1/accept': (_) => {'data': {'id': 'g3', 'status': 'proposed', 'proposedStartsAt': now, 'isHost': true}},
    }, role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Soccer, Varsity, Girls'), findsOneWidget);
    expect(find.text('River High (River District), Soccer'), findsOneWidget);
    expect(find.text('Contact: ad@river.example · 555-0100'), findsOneWidget);

    await tester.tap(find.text('Withdraw'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Our schedule is full'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('The team isn\'t available').last);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Withdraw'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$challenges/c1/withdraw').single.body), {'reasonCode': 'team_unavailable'});
    expect(find.text('Withdrawn. It\'s off the board.'), findsOneWidget);

    await tapInList(tester, find.text('Accept'));
    expect(find.text('Propose this game'), findsOneWidget);
    expect(find.text('Falcons Soccer, Varsity'), findsOneWidget);
    final at = DateTime.now().add(const Duration(days: 4));
    final typed = at.toIso8601String().substring(0, 10);
    // Outside the challenge's dates: nothing is sent.
    await tester.enterText(find.widgetWithText(TextField, 'Game day'), day(40));
    await tester.tap(find.widgetWithText(FilledButton, 'Propose'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '$board/b1/accept'), isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'Game day'), typed);
    await tester.enterText(find.widgetWithText(TextField, 'Start time'), '17:30');
    await tester.enterText(find.widgetWithText(TextField, 'Work phone to share (optional)'), '555-0199');
    await tester.tap(find.widgetWithText(FilledButton, 'Propose'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$board/b1/accept').single.body), {
      'registrationId': 'tr1',
      'startsAt': DateTime(at.year, at.month, at.day, 17, 30).toUtc().toIso8601String(),
      'weHost': true,
      'shareEmail': true,
      'phone': '555-0199',
    });
  });

  testWidgets('the athletic director confirms, declines and schedules games', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'POST $games/g2/confirm': (_) => {'data': {'id': 'g2', 'confirmedAt': now}},
      'POST $games/g2/decline': (_) => {'data': {'id': 'g2', 'status': 'declined', 'reasonCode': 'date_unavailable'}},
      'POST $games/g1/schedule': (_) => {'data': {'id': 'g1', 'status': 'scheduled', 'contestId': 'k1'}},
    }, role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Soccer with River High g1 (River District)'), findsOneWidget);
    // Only the agreed game can be scheduled, and only the unconfirmed one confirmed.
    expect(find.text('Schedule'), findsOneWidget);
    expect(find.text('Confirm'), findsOneWidget);

    await tapInList(tester, find.text('Confirm'));
    expect(jsonDecode(fake.sent('POST', '$games/g2/confirm').single.body), <String, Object?>{});
    expect(find.text('Confirmed. The other school is told.'), findsOneWidget);

    // The games are listed in order, so the last Decline is the second game's.
    await tapInList(tester, find.text('Decline').last);
    expect(find.text('Why decline this game?'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Decline'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$games/g2/decline').single.body), {'reasonCode': 'date_unavailable'});

    await tapInList(tester, find.text('Schedule'));
    expect(find.text('Schedule this game'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Schedule game'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$games/g1/schedule').single.body), {'eventId': 'e1', 'contestKind': 'non_conference'});
  });

  testWidgets('the athletic director reads the other team\'s roster for an agreed game only', (tester) async {
    final fake = FakeServer(server(director: true), role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    await tester.scrollUntilVisible(find.text('Ben Okafor: Not eligible'), 300, scrollable: screenList());
    expect(find.text('Their roster'), findsOneWidget);
    expect(find.text('Ana Ruiz: Eligible'), findsOneWidget);
    expect(find.text('Share roster'), findsNothing, reason: 'sharing is on the web');
    expect(fake.sent('GET', '$games/g1/roster'), hasLength(1));
    expect(fake.sent('GET', '$games/g2/roster'), isEmpty, reason: 'g2 is not agreed');
  });

  testWidgets('a roster the other district does not share reads as not shared', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'GET $games/g1/roster': (_) => {'data': {'shared': false, 'canShare': false}},
    }, role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    await tester.scrollUntilVisible(find.text('Not shared. Their district decides whether to share eligibility.'), 300, scrollable: screenList());
    expect(find.textContaining('Eligible'), findsNothing);
  });

  testWidgets('the principal only reads: no board and no buttons', (tester) async {
    final fake = FakeServer(server(director: false), role: 'principal');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Soccer, Varsity, Girls'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Soccer with River High g2 (River District)'), 300, scrollable: screenList());
    expect(find.text('Their contact: ad@river.example'), findsWidgets);
    expect(find.text('Challenges from other districts'), findsNothing);
    for (final b in ['Withdraw', 'Accept', 'Confirm', 'Decline', 'Schedule']) {
      expect(find.text(b), findsNothing);
    }
    expect(fake.sent('GET', board), isEmpty);
    expect(fake.sent('GET', '/api/athletics/team-registrations'), isEmpty);
    expect(fake.sent('GET', '$games/g1/roster'), isEmpty, reason: 'only the athletic director reads the roster');
    expect(find.text('Their roster'), findsNothing);
  });

  testWidgets('a teacher who is not the athletic director gets no way in', (tester) async {
    final fake = FakeServer(server(director: false), role: 'teacher');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Challenges and games'), findsNothing);
    expect(find.byType(CrossDistrictGamesEntry), findsOneWidget);
    expect(fake.sent('GET', challenges), isEmpty);
    expect(fake.sent('GET', games), isEmpty);
    expect(fake.sent('GET', board), isEmpty);
  });

  testWidgets('a parent gets no way in and sends no request', (tester) async {
    final fake = FakeServer(server(director: false), role: 'parent');
    await launch(tester, fake);
    expect(find.text('Challenges and games'), findsNothing);
    expect(fake.sent('GET', challenges), isEmpty);
    expect(fake.sent('GET', games), isEmpty);
    expect(fake.sent('GET', board), isEmpty);
  });

  Map<String, Object?> scheduled(String id, {required bool host}) => {...game(id, agreed: true), 'status': 'scheduled', 'isHost': host, 'contestId': 'k1'};
  Map<String, Object?> uil() => {'associationId': 'sa1', 'name': 'University Interscholastic League', 'shortName': 'UIL'};

  testWidgets('the host athletic director marks a scheduled game as state-overseen', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'GET $games': (_) => {'data': [scheduled('g5', host: true)]},
      'GET $games/g5/oversight': (_) => {'data': {'overseenBy': null, 'choices': [uil()]}},
      'POST $games/g5/oversight': (_) => {'data': {'overseenBy': uil()}},
    }, role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    await tester.scrollUntilVisible(find.text('Mark'), 300, scrollable: screenList());
    expect(find.text('State oversight'), findsOneWidget);
    expect(find.text('University Interscholastic League (UIL)'), findsOneWidget);
    expect(find.text('Send roster to the association'), findsNothing, reason: 'not overseen yet');
    await tester.ensureVisible(find.text('Mark'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Mark'));
    await tester.pumpAndSettle();
    expect(find.text('Mark as overseen by UIL?'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Mark'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$games/g5/oversight').single.body), {'associationId': 'sa1', 'playoff': false});
    expect(find.text('Marked. UIL oversees this game.'), findsOneWidget);
    expect(fake.sent('GET', '$games/g5/oversight'), hasLength(2), reason: 'the games reload');
  });

  testWidgets('the other side never sees Mark', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'GET $games': (_) => {'data': [scheduled('g6', host: false)]},
      'GET $games/g6/oversight': (_) => {'data': {'overseenBy': null, 'choices': [uil()]}},
    }, role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    await tester.scrollUntilVisible(find.text('Not overseen. The host school\'s athletic director marks it.'), 300, scrollable: screenList());
    expect(find.text('Mark'), findsNothing);
    expect(find.text('This is a playoff game'), findsNothing);
    expect(find.text('Send roster to the association'), findsNothing);
    expect(fake.sent('POST', '$games/g6/oversight'), isEmpty);
  });

  testWidgets('the host marks a playoff game with the playoff switch on', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'GET $games': (_) => {'data': [scheduled('g9', host: true)]},
      'GET $games/g9/oversight': (_) => {'data': {'overseenBy': null, 'playoff': false, 'choices': [uil()]}},
      'POST $games/g9/oversight': (_) => {'data': {'overseenBy': uil(), 'playoff': true}},
    }, role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    await tester.scrollUntilVisible(find.text('Mark'), 300, scrollable: screenList());
    await tester.ensureVisible(find.text('This is a playoff game'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('This is a playoff game'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Mark'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Mark'));
    await tester.pumpAndSettle();
    expect(find.textContaining('As a playoff game, UIL assigns the officials'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Mark'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$games/g9/oversight').single.body), {'associationId': 'sa1', 'playoff': true});
    expect(find.text('Marked. UIL oversees this playoff game.'), findsOneWidget);
  });

  testWidgets('on an overseen playoff game each side reads the association\'s officials by name and role', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'GET $games': (_) => {'data': [scheduled('g10', host: false)]},
      'GET $games/g10/oversight': (_) => {'data': {'overseenBy': uil(), 'playoff': true, 'choices': [uil()]}},
      'GET $games/g10/association-officials': (_) => {'data': [
            {'name': 'Dana Cole', 'role': 'referee', 'assignedAt': now},
            {'name': 'Lee Park', 'role': 'line', 'assignedAt': now},
          ]},
    }, role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    await tester.scrollUntilVisible(find.text('Lee Park: Line official'), 300, scrollable: screenList());
    expect(find.text('Playoff'), findsOneWidget);
    expect(find.text('UIL assigns the officials for this playoff game.'), findsOneWidget);
    expect(find.text('Officials from the association'), findsOneWidget);
    expect(find.text('Dana Cole: Referee'), findsOneWidget);
    expect(find.text('Mark'), findsNothing);
    expect(fake.sent('GET', '$games/g10/association-officials'), hasLength(1));
  });

  testWidgets('each side sends its own roster for an overseen game to the right path', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'GET $games': (_) => {'data': [scheduled('g7', host: false)]},
      'GET $games/g7/oversight': (_) => {'data': {'overseenBy': uil(), 'choices': [uil()]}},
      'POST $games/g7/send-association-roster': (_) => {'data': {'sent': 14}},
    }, role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    await tester.scrollUntilVisible(find.text('Send roster to the association'), 300, scrollable: screenList());
    expect(find.text('Overseen by University Interscholastic League (UIL).'), findsOneWidget);
    expect(find.text('Mark'), findsNothing);
    expect(find.text('Officials from the association'), findsNothing, reason: 'not a playoff game');
    expect(fake.sent('GET', '$games/g7/association-officials'), isEmpty);
    await tester.ensureVisible(find.text('Send roster to the association'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send roster to the association'));
    await tester.pumpAndSettle();
    expect(find.text('Send your roster to UIL?'), findsOneWidget);
    expect(find.textContaining('name, school, grade and whether they\'re eligible, only for athletes whose guardian signed the district sports slip'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '$games/g7/send-association-roster'), isEmpty);

    await tester.tap(find.text('Send roster to the association'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Send roster'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$games/g7/send-association-roster').single.body), <String, Object?>{});
    expect(find.text('Sent 14 athletes to UIL.'), findsOneWidget);
  });

  testWidgets('the principal sees no state oversight and sends no oversight request', (tester) async {
    final fake = FakeServer({
      ...server(director: false),
      'GET $games': (_) => {'data': [scheduled('g8', host: true)]},
    }, role: 'principal');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('State oversight'), findsNothing);
    expect(fake.sent('GET', '$games/g8/oversight'), isEmpty);
  });
}
