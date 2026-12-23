// ATH-14 part C: medical action cards for traveling teams on the phone. The
// trainer the host athletic director assigned reads the visiting team's cards
// (the four plain fields only) and marks an athlete treated, never offline; a
// trainer whose own team travels sends its cards on the web, and reads its own
// school's athletes' shared cards under "Our athletes" (db/353); a
// guardian declines the district sports slip in Family Forms (a yes needs a
// fresh sign-in, SIGN-01, so it is signed on the web), and a learner is never
// asked for it.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/family_forms_screen.dart' show sportsSlipSignOnWeb;
import 'package:eduos_mobile_branding/ui/screens/travel_cards_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'family_forms_test.dart' show pumpForms;
import 'operations_screens_test.dart' show FakeServer, Handler, now, server;

const _games = '/api/athletics/medical-cards/games';
const _home = '/api/athletics/medical-cards/home';

Map<String, Object?> _game(String id, String side) => {
      'id': id,
      'side': side,
      'sport': 'Falcons Soccer',
      'level': 'varsity',
      'otherSchoolName': 'Lakeside High',
      'otherDistrictName': 'Lakeside',
      'startsAt': DateTime.now().add(const Duration(days: 1)).toUtc().toIso8601String(),
      'expiresAt': null,
    };

Map<String, Object?> _card(String id, String name, String condition, {bool treated = false}) => {
      'id': id,
      'athleteName': name,
      'conditionName': condition,
      'whatToDo': 'Two puffs of the inhaler, then sit down.',
      'medicineLocation': 'Team bag',
      'whoToCall': 'Coach Lee, 555-0102',
      // Never sent by the API; the screen must not show a field outside the four.
      'clinicalText': 'CLINICAL-SECRET diagnosis',
      'receivedAt': now,
      'expiresAt': now,
      'treatedAt': treated ? now : null,
      'treatedBy': treated ? 'Tess Trainer' : null,
    };

Future<FakeServer> _pump(WidgetTester tester, Map<String, Handler> routes) async {
  tester.view.physicalSize = const Size(800, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final fake = FakeServer(routes, role: 'athletic_trainer');
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: TravelCardsScreen()))));
  await tester.pumpAndSettle();
  return fake;
}

void main() {
  testWidgets('the assigned trainer reads the visiting team\'s cards and marks one treated', (tester) async {
    var treated = false;
    final fake = await _pump(tester, {
      'GET $_games': (_) => {'data': [_game('xg1', 'receive')]},
      'GET $_home': (_) => {'data': []},
      'GET /api/athletics/cross-district-games/xg1/medical-cards': (_) => {
            'data': [_card('mc1', 'Dee Park', 'Asthma', treated: true), _card('mc2', 'Eli Moss', 'Bee sting allergy', treated: treated)]
          },
      'POST /api/athletics/medical-cards/mc2/treated': (_) {
        treated = true;
        return {'data': {'id': 'mc2', 'treatedAt': now}};
      },
    });
    expect(find.text('Falcons Soccer with Lakeside High'), findsOneWidget);
    expect(find.text('Dee Park: Asthma'), findsOneWidget);
    expect(find.text('Eli Moss: Bee sting allergy'), findsOneWidget);
    expect(find.text('What to do: Two puffs of the inhaler, then sit down.'), findsNWidgets(2));
    expect(find.text('Medicine: Team bag'), findsNWidgets(2));
    expect(find.text('Who to call: Coach Lee, 555-0102'), findsNWidgets(2));
    expect(find.textContaining('CLINICAL-SECRET'), findsNothing);
    expect(find.text('Treated'), findsOneWidget);
    expect(find.text('Mark Dee Park treated'), findsNothing, reason: 'already treated');
    expect(find.text('No shared action cards for your school\'s athletes.'), findsOneWidget);

    await tester.tap(find.text('Mark Eli Moss treated'));
    await tester.pumpAndSettle();
    final post = fake.sent('POST', '/api/athletics/medical-cards/mc2/treated').single;
    expect(jsonDecode(post.body), isEmpty);
    expect(find.text('Treated'), findsNWidgets(2));
    expect(find.text('Mark Eli Moss treated'), findsNothing);
  });

  testWidgets('a trainer whose own team travels sends on the web and reads its own athletes\' cards here', (tester) async {
    final fake = await _pump(tester, {
      'GET $_games': (_) => {'data': [_game('xg2', 'send')]},
      'GET $_home': (_) => {
            'data': [
              {
                'id': 'hc1',
                'studentId': 'k1',
                'athleteName': 'Gia Hart',
                'teams': ['Falcons Soccer', 'Track'],
                'conditionName': 'Peanut allergy',
                'whatToDo': 'Use her EpiPen and call 911.',
                'medicineLocation': 'Front office',
                'whoToCall': null,
                'updatedAt': now,
                // Never sent by the API; the screen must not show a field outside the four.
                'clinicalText': 'CLINICAL-SECRET diagnosis',
              }
            ]
          },
    });
    expect(find.text('No games assigned to you right now.'), findsOneWidget);
    expect(find.text('Your own team has 1 game away in another district. Send its cards on the web.'), findsOneWidget);
    expect(fake.requests.where((r) => r.url.path.contains('/cross-district-games/')), isEmpty,
        reason: 'the traveling side never reads the visiting cards');
    final ours = find.text('Gia Hart: Peanut allergy');
    await tester.ensureVisible(ours);
    await tester.pumpAndSettle();
    expect(find.text('Our athletes'), findsOneWidget);
    expect(ours, findsOneWidget);
    expect(find.text('Falcons Soccer, Track'), findsOneWidget);
    expect(find.text('What to do: Use her EpiPen and call 911.'), findsOneWidget);
    expect(find.text('Medicine: Front office'), findsOneWidget);
    expect(find.textContaining('Who to call'), findsNothing);
    expect(find.textContaining('CLINICAL-SECRET'), findsNothing);
    expect(fake.sent('GET', _home), hasLength(1));
    expect(find.textContaining('Mark '), findsNothing, reason: 'nothing to mark at home');
  });

  testWidgets('a guardian declines the district sports slip in Family Forms; a yes is signed on the web (SIGN-01)', (tester) async {
    var answered = false;
    Map<String, Object?> slip() => {
          'id': 'ss1',
          'version': 1,
          'seasonName': 'Fall 2099',
          'startsOn': '2099-08-01',
          'endsOn': '2099-11-30',
          'statement': 'Your child\'s action card goes to the host school\'s athletic director and trainer.',
          'statementSha256': 'b' * 64,
          'studentId': 'k1',
          'studentName': 'Ava Lopez',
          'decision': answered ? 'declined' : null,
          'signedName': answered ? 'Maria Lopez' : null,
          'signedAt': answered ? now : null,
          'signedByMe': answered,
        };
    final routes = <String, Handler>{
      'GET /api/family/sports-slips': (_) => {'data': [slip()]},
      'POST /api/family/sports-slips/ss1/sign': (_) {
        answered = true;
        return {'data': {'id': 'sig1', 'decision': 'declined'}};
      },
    };
    final fake = await pumpForms(tester, routes);
    final decline = find.widgetWithText(OutlinedButton, 'Decline');
    await tester.scrollUntilVisible(decline, 300, scrollable: find.byType(Scrollable).first);
    expect(find.text('District sports slip: Ava Lopez'), findsOneWidget);
    expect(find.text('Waiting for you'), findsOneWidget);
    // The phone can't make the fresh sign-in a yes needs, so it offers no Sign and says where to sign.
    expect(find.widgetWithText(FilledButton, 'Sign'), findsNothing);
    expect(find.text(sportsSlipSignOnWeb), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Type your full name to decline'), 'Maria Lopez');
    await tester.tap(find.text('I have read this and I am this learner\'s parent or guardian.'));
    await tester.pumpAndSettle();
    await tester.tap(decline);
    await tester.pumpAndSettle();
    final body = jsonDecode(fake.sent('POST', '/api/family/sports-slips/ss1/sign').single.body) as Map;
    expect(body, {'studentId': 'k1', 'decision': 'declined', 'signedName': 'Maria Lopez', 'consent': true, 'statementSha256': 'b' * 64});
    expect(fake.sent('POST', '/api/signing/verifications'), isEmpty);
    await tester.scrollUntilVisible(find.text('Declined'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.text('Declined'), findsOneWidget);
  });

  testWidgets('a learner never asks for the district sports slip', (tester) async {
    final fake = await pumpForms(tester, {'GET /api/family/sports-slips': (_) => {'data': []}}, role: 'pupil');
    expect(fake.sent('GET', '/api/family/sports-slips'), isEmpty);
    expect(find.textContaining('District sports slip'), findsNothing);
  });
}
