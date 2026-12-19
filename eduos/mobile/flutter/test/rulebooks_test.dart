// ATH-05: a team's rulebook editions and local changes. The superintendent
// approves a change (never their own) and retires an edition; the athletic
// director proposes and withdraws a change; the principal only reads; a
// teacher who isn't the athletic director gets no way in.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/rulebooks_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  const books = '/api/athletics/rulebooks';
  const mods = '/api/athletics/rule-modifications';
  Map<String, Object?> book() => {'id': 'rb1', 'activityId': 'a1', 'associationRef': 'us-tx-uil', 'seasonLabel': '2026-27', 'effectiveFrom': '2026-08-01',
      'effectiveTo': '2099-06-30', 'title': 'Soccer Rules', 'editionLabel': '2026 edition', 'recordedBy': 'u8', 'recordedAt': now, 'status': 'active'};
  Map<String, Object?> change() => {'id': 'rm1', 'rulebookId': 'rb1', 'sectionRef': 'Rule 4-2', 'summary': 'Shin guards optional in practice', 'rationale': 'Heat policy',
      'proposedBy': 'u9', 'proposedAt': now, 'status': 'proposed'};
  Map<String, Handler> server({required bool director, List<Map<String, Object?>>? changes}) => {
        'GET /api/home': (_) => {'data': {'school_name': 'Maple Elementary', 'students': 412, 'schools': 2}},
        'GET /api/transport/today': (_) => {'data': {'routes': []}},
        'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': director, 'coachOf': []}},
        'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple Elementary'}]},
        'GET /api/activities': (_) => {'data': [
              {'id': 'a1', 'schoolId': 's1', 'kind': 'sport', 'title': 'Falcons Soccer', 'status': 'published'},
              {'id': 'c1', 'schoolId': 's1', 'kind': 'club', 'title': 'Chess Club', 'status': 'published'},
            ]},
        'GET $books': (r) => {'data': r.url.queryParameters['activityId'] == 'a1' ? [book()] : []},
        'GET $mods': (r) => {'data': r.url.queryParameters['rulebookId'] == 'rb1' ? (changes ?? [change()]) : []},
      };

  Finder screenList() => find.descendant(of: find.byType(RulebooksScreen), matching: find.byType(Scrollable)).first;

  Future<void> openRulebooks(WidgetTester tester) async {
    await tester.scrollUntilVisible(find.text('Team rulebooks'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Team rulebooks'));
    await tester.pumpAndSettle();
  }

  testWidgets('superintendent approves a change and retires the edition', (tester) async {
    final fake = FakeServer({
      ...server(director: false),
      'POST $mods/rm1/approve': (_) => {'data': {...change(), 'status': 'approved'}},
      'POST $books/rb1/retire': (_) => {'data': {...book(), 'status': 'retired'}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openRulebooks(tester);

    expect(fake.sent('GET', books).single.url.queryParameters, {'activityId': 'a1'});
    expect(find.text('Soccer Rules (2026 edition)'), findsOneWidget);
    expect(find.text('Falcons Soccer (Maple Elementary)'), findsOneWidget);
    expect(find.text('Chess Club'), findsNothing);
    expect(find.text('Rule 4-2: Shin guards optional in practice'), findsOneWidget);
    expect(find.text('Waiting for approval'), findsOneWidget);

    await tester.tap(find.text('Approve'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$mods/rm1/approve').single.body), <String, Object?>{});
    expect(find.text('Approved. The change applies to this team.'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Retire'), 300, scrollable: screenList());
    await tester.tap(find.text('Retire'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'New edition published');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$books/rb1/retire').single.body), {'reason': 'New edition published'});
  });

  testWidgets('superintendent sees no Approve on a change they proposed', (tester) async {
    final fake = FakeServer(server(director: false, changes: [{...change(), 'proposedBy': 'u1'}]), role: 'superintendent');
    await launch(tester, fake);
    await openRulebooks(tester);
    expect(find.text('Waiting for approval'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsOneWidget);
  });

  testWidgets('a principal who is the athletic director proposes and withdraws a change', (tester) async {
    final fake = FakeServer({
      ...server(director: true),
      'POST $mods': (_) => {'data': {...change(), 'id': 'rm2'}},
      'POST $mods/rm1/withdraw': (_) => {'data': {...change(), 'status': 'withdrawn'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openRulebooks(tester);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Retire'), findsNothing);

    await tester.scrollUntilVisible(find.text('Propose a change'), 300, scrollable: screenList());
    await tester.tap(find.text('Propose a change'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Rule or section'), 'Rule 7-1');
    await tester.enterText(find.widgetWithText(TextField, 'What changes'), 'Two water breaks per half');
    // The reason is missing: nothing is sent.
    await tester.tap(find.widgetWithText(FilledButton, 'Propose'));
    await tester.pumpAndSettle();
    expect(find.text('Fill in all three.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Why'), 'Heat policy');
    await tester.tap(find.widgetWithText(FilledButton, 'Propose'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', mods).single.body),
        {'rulebookId': 'rb1', 'sectionRef': 'Rule 7-1', 'summary': 'Two water breaks per half', 'rationale': 'Heat policy'});
    expect(find.text('Sent to the superintendent for approval.'), findsOneWidget);

    await tester.ensureVisible(find.text('Withdraw'));
    await tester.tap(find.text('Withdraw'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Reason'), 'No longer needed');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '$mods/rm1/withdraw').single.body), {'reason': 'No longer needed'});
  });

  testWidgets('a principal who is not the athletic director only reads', (tester) async {
    final fake = FakeServer(server(director: false), role: 'principal');
    await launch(tester, fake);
    await openRulebooks(tester);
    expect(find.text('Soccer Rules (2026 edition)'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
    expect(find.text('Withdraw'), findsNothing);
    expect(find.text('Retire'), findsNothing);
    expect(find.text('Propose a change'), findsNothing);
  });

  testWidgets('a teacher who is not the athletic director gets no way in', (tester) async {
    final fake = FakeServer(server(director: false), role: 'teacher');
    await launch(tester, fake);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, -20000));
    await tester.pumpAndSettle();
    expect(find.text('Team rulebooks'), findsNothing);
    expect(find.byType(RulebooksEntry), findsOneWidget);
    expect(fake.sent('GET', books), isEmpty);
  });
}
