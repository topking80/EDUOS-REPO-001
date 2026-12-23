// ATH-07 slice 5: return-to-play holds and physical status on the phone. A
// coach sees only Cleared, Not cleared or the expiry for their own team and
// can only mark an athlete "Removed from play" (never a reason, a step list or
// a place button); the athletic trainer and the nurse open an athlete's holds,
// place one and record the next concussion step, and lift on the web; a
// guardian sees the status, the expiry and the plain step list, never a reason
// word. Health writes are never queued offline.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/activity_ops_screens.dart';
import 'package:eduos_mobile_branding/ui/widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'family_forms_test.dart' show pumpForms;
import 'operations_screens_test.dart' show FakeServer, Handler, launch, server;

const _physicals = '/api/activities/a1/physicals';
const _rtp = '/api/students/c1/return-to-play';
final _condition = RegExp('injur|concussion|illness', caseSensitive: false);

Map<String, Object?> _list({bool danHeld = false}) => {
      'data': {
        'activityId': 'a1',
        'summary': {'cleared': danHeld ? 0 : 1, 'expiring': 0, 'expired': 0, 'missing': 0, 'not_cleared': danHeld ? 2 : 1},
        'students': [
          {'studentId': 'c1', 'name': 'Carol C', 'grade': '10', 'jersey': 9, 'status': 'not_cleared', 'expiresOn': '2027-08-12'},
          {'studentId': 'c2', 'name': 'Dan D', 'grade': '10', 'jersey': 4, 'status': danHeld ? 'not_cleared' : 'cleared', 'expiresOn': '2027-08-12'},
        ],
      }
    };

Future<FakeServer> _pump(WidgetTester tester, String role, Widget screen, Map<String, Handler> routes) async {
  tester.view.physicalSize = const Size(800, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final fake = FakeServer(routes, role: role);
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(AppScope(controller: app, child: MaterialApp(home: Scaffold(body: screen))));
  await tester.pumpAndSettle();
  return fake;
}

void main() {
  test('return-to-play writes are never queued offline', () {
    expect(OfflineQueue.isQueueable('POST', _rtp), isFalse);
    expect(OfflineQueue.isQueueable('POST', '/api/return-to-play/h1/steps'), isFalse);
  });

  testWidgets('a coach sees Not cleared with no reason and marks a cleared athlete Removed from play', (tester) async {
    var marked = false;
    final fake = await _pump(tester, 'coach', const ActivityPhysicalsScreen(activityId: 'a1', title: 'S2 Soccer', coach: true), {
      'GET $_physicals': (_) => _list(danHeld: marked),
      'POST /api/students/c2/return-to-play': (_) {
        marked = true;
        return {'data': {'id': 'h9', 'cleared': false}};
      },
    });
    expect(find.text('Not cleared'), findsOneWidget);
    expect(find.text('Physical on file'), findsOneWidget);
    expect(find.text('Expires on 12 Aug 2027'), findsNWidgets(2));
    expect(find.textContaining('1 not cleared'), findsOneWidget);
    expect(find.bySemanticsLabel('Removed from play: Dan D'), findsOneWidget);
    expect(find.bySemanticsLabel('Removed from play: Carol C'), findsNothing, reason: 'already not cleared');
    // Negative: a coach gets no reason, no step list, no place button and never reads the holds.
    expect(find.textContaining(_condition), findsNothing);
    expect(find.text('Place hold'), findsNothing);
    expect(find.text('Steps'), findsNothing);
    await tester.tap(find.text('Carol C'));
    await tester.pumpAndSettle();
    expect(find.byType(ReturnToPlayScreen), findsNothing);
    expect(fake.sent('GET', _rtp), isEmpty);

    // Cancel sends nothing.
    await tester.tap(find.bySemanticsLabel('Removed from play: Dan D'));
    await tester.pumpAndSettle();
    expect(find.text('Remove Dan D from play?'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/students/c2/return-to-play'), isEmpty);

    await tester.tap(find.bySemanticsLabel('Removed from play: Dan D'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Removed from play'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/students/c2/return-to-play').single.body), {'reason': 'removed_by_coach'});
    expect(find.text('Dan D is not cleared to play until the nurse or athletic trainer checks.'), findsOneWidget);
    expect(find.text('Not cleared'), findsNWidgets(2));
    expect(find.text('Removed from play'), findsNothing, reason: 'both athletes are now not cleared');
  });

  testWidgets('a coach offline is told nothing was saved; a repeat mark says already marked', (tester) async {
    var offline = true;
    await _pump(tester, 'coach', const ActivityPhysicalsScreen(activityId: 'a1', title: 'S2 Soccer', coach: true), {
      'GET $_physicals': (_) => _list(),
      'POST /api/students/c2/return-to-play': (_) =>
          offline ? throw http.ClientException('offline') : http.Response('{"error":"hold_open"}', 409, headers: {'content-type': 'application/json'}),
    });
    for (final message in ['You\'re offline. Nothing was saved.', 'Already marked.']) {
      await tester.tap(find.bySemanticsLabel('Removed from play: Dan D'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Removed from play'));
      await tester.pumpAndSettle();
      expect(find.text(message), findsOneWidget);
      offline = false;
    }
  });

  testWidgets("a viewer who isn't marked as this team's coach gets no Removed from play button", (tester) async {
    await _pump(tester, 'teacher', const ActivityPhysicalsScreen(activityId: 'a1', title: 'S2 Soccer'), {'GET $_physicals': (_) => _list()});
    expect(find.text('Not cleared'), findsOneWidget);
    expect(find.text('Removed from play'), findsNothing);
  });

  testWidgets('the trainer opens an athlete, reads the holds and steps, records a step and places a hold; lifting is on the web', (tester) async {
    var done = 1;
    final holds = <Map<String, Object?>>[];
    Map<String, Object?> data() => {
          'data': {
            'cleared': false,
            'steps': ['Light aerobic activity', 'Moderate activity', 'Heavy non-contact activity', 'Full-contact practice', 'Return to competition'],
            'credentials': ['MD', 'DO', 'NP', 'PA'],
            'holds': [
              ...holds,
              {
                'id': 'h1', 'reason': 'concussion', 'placedAt': '2026-12-18T12:00:00Z', 'placedBy': 'Tess Trainer', 'liftedAt': null, 'liftedBy': null, 'credential': null,
                'steps': [
                  {'stepNo': 1, 'name': 'Light aerobic activity', 'doneOn': '2026-12-20'},
                  if (done > 1) {'stepNo': 2, 'name': 'Moderate activity', 'doneOn': '2026-12-21'},
                ],
              },
              {
                'id': 'h0', 'reason': 'injury', 'placedAt': '2026-10-01T12:00:00Z', 'placedBy': 'Nina Nurse', 'liftedAt': '2026-10-09T12:00:00Z', 'liftedBy': 'Nina Nurse',
                'credential': 'MD', 'steps': [],
              },
            ],
          }
        };
    final fake = await _pump(tester, 'athletic_trainer', const ActivityPhysicalsScreen(activityId: 'a1', title: 'S2 Soccer'), {
      'GET $_physicals': (_) => _list(),
      'GET $_rtp': (_) => data(),
      'POST /api/return-to-play/h1/steps': (r) {
        if ((jsonDecode(r.body) as Map)['doneOn'] == '2026-12-20') return http.Response('{"error":"one_step_a_day"}', 409, headers: {'content-type': 'application/json'});
        done = 2;
        return {'data': {'step': 2, 'total': 5}};
      },
      'POST $_rtp': (_) {
        holds.add({'id': 'h2', 'reason': 'illness', 'placedAt': '2026-12-22T12:00:00Z', 'placedBy': 'Tess Trainer', 'liftedAt': null, 'liftedBy': null, 'credential': null, 'steps': []});
        return {'data': {'id': 'h2', 'cleared': false}};
      },
    });
    expect(find.textContaining('Open an athlete to place a return-to-play hold'), findsOneWidget);
    expect(find.text('Removed from play'), findsNothing, reason: 'the trainer places holds, not coach marks');
    await tester.tap(find.text('Carol C'));
    await tester.pumpAndSettle();
    expect(find.byType(ReturnToPlayScreen), findsOneWidget);
    // Each hold is its own card titled with its reason (the reason dropdown keeps its items in the tree too).
    Finder card(String placed) => find.ancestor(of: find.text(placed), matching: find.byType(SectionCard));
    expect(find.descendant(of: card('Placed 18 Dec 2026 by Tess Trainer'), matching: find.text('Concussion')), findsOneWidget);
    expect(find.text('1. Light aerobic activity: done 20 Dec 2026'), findsOneWidget);
    expect(find.text('2. Moderate activity: not yet'), findsOneWidget);
    expect(find.descendant(of: card('Placed 1 Oct 2026 by Nina Nurse · lifted 9 Oct 2026 by Nina Nurse (MD note)'), matching: find.text('Injury')), findsOneWidget);
    expect(find.text('Lifted'), findsOneWidget);
    expect(find.text('To lift this hold, upload the clinician\'s clearance note on the web.'), findsOneWidget, reason: 'only the open hold');
    expect(find.text('Lift hold'), findsNothing, reason: 'the note is a file: web only');

    // A date that isn't YYYY-MM-DD sends nothing; a refusal is explained.
    final day = find.widgetWithText(TextField, 'Next step done on');
    await tester.enterText(day, 'yesterday');
    await tester.tap(find.bySemanticsLabel('Record step for Carol C'));
    await tester.pumpAndSettle();
    expect(find.text('Enter the date as YYYY-MM-DD.'), findsOneWidget);
    expect(fake.sent('POST', '/api/return-to-play/h1/steps'), isEmpty);
    await tester.enterText(day, '2026-12-20');
    await tester.tap(find.bySemanticsLabel('Record step for Carol C'));
    await tester.pumpAndSettle();
    expect(find.text('Only one step a day. Pick a later date.'), findsOneWidget);
    await tester.enterText(day, '2026-12-21');
    await tester.tap(find.bySemanticsLabel('Record step for Carol C'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/return-to-play/h1/steps').last.body), {'doneOn': '2026-12-21'});
    expect(find.text('Step 2 of 5 recorded.'), findsOneWidget);
    expect(find.text('2. Moderate activity: done 21 Dec 2026'), findsOneWidget);

    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    expect(find.text('Removed from play by a coach'), findsNothing, reason: 'staff place injury, concussion or illness only');
    await tester.tap(find.text('Illness').last);
    await tester.pumpAndSettle();
    await tester.tap(find.bySemanticsLabel('Place hold for Carol C'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', _rtp).single.body), {'reason': 'illness'});
    expect(find.text('Hold placed. Not cleared to play.'), findsOneWidget);
    expect(find.descendant(of: card('Placed 22 Dec 2026 by Tess Trainer'), matching: find.text('Illness')), findsOneWidget);
  });

  testWidgets('the nurse opens a team from the Health office; a hold placed offline is not saved or queued', (tester) async {
    final fake = FakeServer({
      'GET /api/sports/physical-teams': (_) => {'data': [{'id': 'a1', 'title': 'S2 Soccer'}]},
      'GET $_physicals': (_) => _list(),
      'GET $_rtp': (_) => {'data': {'cleared': false, 'steps': ['Light aerobic activity'], 'credentials': ['MD'], 'holds': []}},
      'POST $_rtp': (_) => throw http.ClientException('offline'),
    }, role: 'nurse');
    await launch(tester, fake);
    await tester.scrollUntilVisible(find.text('Sports physicals and return to play'), 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.bySemanticsLabel('S2 Soccer physicals'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Carol C'));
    await tester.pumpAndSettle();
    expect(find.text('No return-to-play holds.'), findsOneWidget);
    await tester.tap(find.bySemanticsLabel('Place hold for Carol C'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', _rtp), hasLength(1));
    expect(find.text('You\'re offline. Nothing was saved.'), findsOneWidget);
  });

  testWidgets('a guardian sees status, expiry and the plain step list, never a reason word', (tester) async {
    final fake = await pumpForms(tester, {
      'GET /api/family/sports-sharing': (_) => {
            'data': [
              {'studentId': 'k1', 'name': 'Ava Lopez', 'teams': ['Track & Field'], 'maxpreps': null, 'hudl': null},
              {'studentId': 'k2', 'name': 'Ben Lopez', 'teams': [], 'maxpreps': null, 'hudl': null},
              {'studentId': 'k3', 'name': 'Cal Lopez', 'teams': ['Soccer'], 'maxpreps': null, 'hudl': null},
            ]
          },
      'GET /api/students/k1/physical-clearance': (_) => {'data': {'studentId': 'k1', 'status': 'not_cleared', 'clearedOn': '2026-08-01', 'expiresOn': '2027-08-12'}},
      'GET /api/students/k1/return-to-play': (_) => {
            'data': {
              'cleared': false,
              'holds': [
                // The API never sends a reason to a guardian; the screen must not show one if it did.
                {'placedOn': '2026-12-18', 'reason': 'concussion', 'steps': [{'name': 'Light aerobic activity', 'doneOn': '2026-12-20'}, {'name': 'Moderate activity', 'doneOn': null}]},
                {'placedOn': '2026-12-19', 'reason': 'injury', 'steps': []},
              ],
            }
          },
      'GET /api/students/k3/physical-clearance': (_) => {'data': {'studentId': 'k3', 'status': 'cleared', 'clearedOn': '2026-08-01', 'expiresOn': '2027-08-12'}},
    });
    await tester.scrollUntilVisible(find.text('Sports physical: Cal Lopez'), 300, scrollable: find.byType(Scrollable).first);
    expect(find.text('Sports physical: Ava Lopez'), findsOneWidget);
    expect(find.text('Sports physical: Ben Lopez'), findsNothing, reason: 'not on a team');
    expect(find.text('Not cleared'), findsOneWidget);
    expect(find.text('Physical on file'), findsOneWidget);
    expect(find.text('Expires on 12 Aug 2027'), findsNWidgets(2));
    expect(find.text('The school nurse or athletic trainer will tell you when your child may play.'), findsOneWidget);
    expect(find.text('1. Light aerobic activity: done 20 Dec 2026'), findsOneWidget);
    expect(find.text('2. Moderate activity: not yet'), findsOneWidget);
    expect(find.textContaining(_condition), findsNothing);
    expect(find.text('Place hold'), findsNothing);
    expect(find.text('Record step'), findsNothing);
    expect(fake.sent('GET', '/api/students/k3/return-to-play'), isEmpty, reason: 'steps are read only while a hold is open');
    expect(fake.sent('GET', '/api/students/k2/physical-clearance'), isEmpty);
  });
}
