// ATH-10: games and results. The athletic director reports a score once the
// game has ended and corrects one with a reason; the superintendent verifies
// a reported score (never one they reported); a teacher who isn't the
// athletic director gets no way in.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/contests_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const contests = '/api/athletics/contests';
  const results = '/api/athletics/contest-results';
  final past = DateTime.now().subtract(const Duration(days: 1)).toUtc().toIso8601String();
  Map<String, Object?> game(String id, String event, List<Map<String, Object?>> rs) => {'id': id, 'schoolId': 's1', 'eventId': event, 'hostRegistrationId': 'tr1', 'opponentName': 'Hawks',
      'contestKind': 'conference', 'status': 'scheduled', 'scheduledBy': 'u9', 'scheduledAt': now, 'results': rs};
  Map<String, Object?> reported({String by = 'u9'}) => {'id': 'r1', 'contestId': 'c1', 'homeScore': 3, 'awayScore': 1, 'outcome': 'final', 'status': 'reported', 'reportedBy': by, 'reportedAt': now};
  Map<String, Handler> server({required bool director, List<Map<String, Object?>>? list}) => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': director, 'coachOf': []}},
        'GET /api/activities': (_) => {'data': [{'id': 'a1', 'schoolId': 's1', 'kind': 'sport', 'title': 'Falcons Soccer', 'status': 'published'}]},
        'GET /api/events': (_) => {'data': [
              {'id': 'e1', 'school_id': 's1', 'activity_id': 'a1', 'event_kind': 'sport', 'title': 'Falcons vs Hawks', 'starts_at': past, 'ends_at': past},
              {'id': 'e2', 'school_id': 's1', 'activity_id': 'a1', 'event_kind': 'sport', 'title': 'Falcons vs Owls', 'starts_at': past, 'ends_at': past},
            ]},
        'GET /api/athletics/team-registrations': (_) => {'data': [{'id': 'tr1', 'schoolId': 's1', 'activityId': 'a1', 'associationRef': 'us-tx-uil', 'level': 'varsity', 'status': 'approved'}]},
        'GET $contests': (_) => {'data': list ?? [game('c1', 'e1', [reported()]), game('c2', 'e2', [])]},
      };

  Future<void> openScreen(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Game scores'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Game scores'));
    await tester.pumpAndSettle();
  }

  testWidgets('superintendent verifies a reported score with evidence', (tester) async {
    final fake = FakeServer({...server(director: false), 'POST $results/r1/verify': (_) => {'data': {...reported(), 'status': 'verified'}}}, role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Falcons Soccer vs Hawks'), findsNWidgets(2));
    expect(find.text('3–1 · Final'), findsOneWidget);
    expect(find.text('Report score'), findsNothing);
    await tester.tap(find.text('Verify'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Verification evidence'), 'Official scorebook');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$results/r1/verify').single.body), {'verificationEvidence': 'Official scorebook'});
  });

  testWidgets('superintendent sees no Verify on a score they reported', (tester) async {
    final fake = FakeServer(server(director: false, list: [game('c1', 'e1', [reported(by: 'u1')])]), role: 'superintendent');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('3–1 · Final'), findsOneWidget);
    expect(find.text('Verify'), findsNothing);
  });

  testWidgets('the athletic director reports a score and corrects one', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'POST $contests/c2/results': (_) => {'data': {...reported(), 'id': 'r2', 'contestId': 'c2'}},
      'POST $results/r1/correct': (_) => {'data': {...reported(), 'id': 'r3', 'supersedesId': 'r1'}},
    }, role: 'teacher');
    await launch(tester, fake);
    await openScreen(tester);
    expect(find.text('Verify'), findsNothing);

    await tester.ensureVisible(find.text('Report score'));
    await tester.tap(find.text('Report score'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Host team\'s score'), '2');
    await tester.enterText(find.widgetWithText(TextField, 'Opponent\'s score'), '2');
    await tester.tap(find.widgetWithText(FilledButton, 'Send'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$contests/c2/results').single.body), {'homeScore': 2, 'awayScore': 2, 'outcome': 'final'});

    await tester.ensureVisible(find.text('Correct score'));
    await tester.tap(find.text('Correct score'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Host team\'s score'), '3');
    await tester.enterText(find.widgetWithText(TextField, 'Opponent\'s score'), '2');
    // No reason yet: nothing is sent.
    await tester.tap(find.widgetWithText(FilledButton, 'Send'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '$results/r1/correct'), isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'Why correct it'), 'Late goal missed');
    await tester.tap(find.widgetWithText(FilledButton, 'Send'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$results/r1/correct').single.body), {'homeScore': 3, 'awayScore': 2, 'outcome': 'final', 'reason': 'Late goal missed'});
  });

  testWidgets('a teacher who is not the athletic director gets no way in', (tester) async {
    final fake = FakeServer(server(director: false), role: 'teacher');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Game scores'), findsNothing);
    expect(find.byType(ContestsEntry), findsOneWidget);
    expect(fake.sent('GET', contests), isEmpty);
  });
}
