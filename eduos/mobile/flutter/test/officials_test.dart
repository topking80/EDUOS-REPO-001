// ATH-08: who officiates each upcoming game. The athletic director asks for
// an official and withdraws one; the superintendent approves (never their own
// request) and retires an official; the principal only reads; a teacher who
// isn't the athletic director gets no way in.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/officials_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const officials = '/api/athletics/officials';
  const assignments = '/api/athletics/official-assignments';
  final later = DateTime.now().add(const Duration(days: 3)).toUtc().toIso8601String();
  Map<String, Object?> ref() => {'id': 'o1', 'associationRef': 'us-tx-uil', 'registrationRef': 'R-100', 'displayName': 'Pat Official', 'activityScope': ['a1'],
      'certifiedFrom': '2026-01-01', 'certifiedTo': '2099-12-31', 'certificationEvidence': 'UIL registry', 'recordedBy': 'u8', 'recordedAt': now, 'status': 'active'};
  Map<String, Object?> asked() => {'id': 'oa1', 'schoolId': 's1', 'contestId': 'e1', 'officialId': 'o1', 'role': 'referee', 'status': 'requested', 'requestedBy': 'u9', 'requestedAt': now};
  Map<String, Handler> server({required bool director, List<Map<String, Object?>>? list}) => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': director, 'coachOf': []}},
        'GET $officials': (_) => {'data': [ref()]},
        'GET /api/events': (_) => {'data': [
              {'id': 'e1', 'school_id': 's1', 'activity_id': 'a1', 'event_kind': 'sport', 'title': 'Falcons vs Hawks', 'starts_at': later, 'ends_at': later, 'school_name': 'Maple Elementary'},
              {'id': 'e0', 'school_id': 's1', 'activity_id': 'a1', 'event_kind': 'sport', 'title': 'Last week', 'starts_at': now, 'ends_at': now},
            ]},
        'GET $assignments': (r) => {'data': r.url.queryParameters['contestId'] == 'e1' ? (list ?? [asked()]) : []},
      };

  Finder screenList() => find.descendant(of: find.byType(OfficialsScreen), matching: find.byType(Scrollable)).first;

  Future<void> openOfficials(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Game officials'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Game officials'));
    await tester.pumpAndSettle();
  }

  testWidgets('superintendent approves an official on a game and retires an official', (tester) async {
    final fake = FakeServer({
      ...server(director: false),
      'POST $assignments/oa1/approve': (_) => {'data': {...asked(), 'status': 'approved'}},
      'POST $officials/o1/retire': (_) => {'data': {...ref(), 'status': 'retired'}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openOfficials(tester);

    expect(fake.sent('GET', '/api/events').single.url.queryParameters, {'kind': 'sport', 'upcoming': 'true'});
    expect(fake.sent('GET', assignments).single.url.queryParameters, {'contestId': 'e1'});
    expect(find.textContaining('Last week'), findsNothing);
    expect(find.text('Pat Official as Referee'), findsOneWidget);
    expect(find.text('Waiting for approval'), findsOneWidget);
    expect(find.text('Ask for an official'), findsNothing);

    await tester.tap(find.text('Approve'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$assignments/oa1/approve').single.body), <String, Object?>{});
    expect(find.text('Approved. The official is on this game.'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Retire'), 300, scrollable: screenList());
    await tester.tap(find.text('Retire'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'Certification lapsed');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$officials/o1/retire').single.body), {'reason': 'Certification lapsed'});
  });

  testWidgets('superintendent sees no Approve on a request they made themselves', (tester) async {
    final fake = FakeServer(server(director: false, list: [{...asked(), 'requestedBy': 'u1'}]), role: 'superintendent');
    await launch(tester, fake);
    await openOfficials(tester);
    expect(find.text('Waiting for approval'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsOneWidget);
  });

  testWidgets('a principal who is the athletic director asks for an official and withdraws one', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'POST $assignments': (_) => {'data': {...asked(), 'id': 'oa2'}},
      'POST $assignments/oa1/withdraw': (_) => {'data': {...asked(), 'status': 'withdrawn'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openOfficials(tester);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Retire'), findsNothing);
    expect(find.text('Registered officials'), findsNothing);

    await tester.scrollUntilVisible(find.text('Ask for approval'), 300, scrollable: screenList());
    await tester.tap(find.text('Ask for approval'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', assignments).single.body), {'contestId': 'e1', 'officialId': 'o1', 'role': 'referee'});
    expect(find.text('Sent to the superintendent for approval.'), findsOneWidget);

    await tester.ensureVisible(find.text('Withdraw'));
    await tester.tap(find.text('Withdraw'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'Game moved');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$assignments/oa1/withdraw').single.body), {'reason': 'Game moved'});
  });

  testWidgets('a principal who is not the athletic director only reads', (tester) async {
    final fake = FakeServer(server(director: false), role: 'principal');
    await launch(tester, fake);
    await openOfficials(tester);
    expect(find.text('Pat Official as Referee'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsNothing);
    expect(find.text('Ask for approval'), findsNothing);
  });

  testWidgets('a teacher who is not the athletic director gets no way in', (tester) async {
    final fake = FakeServer(server(director: false), role: 'teacher');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Game officials'), findsNothing);
    expect(find.byType(OfficialsEntry), findsOneWidget);
    expect(fake.sent('GET', officials), isEmpty);
  });
}
