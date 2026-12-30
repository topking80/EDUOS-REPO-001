// Parent App phase 7: permission slips, club sign-ups, sports sharing and
// well-being consent in the family app.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/auth_service.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/ui/screens/family_forms_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, server;

/// SIGN-01: the server's sign-in address, and a system browser that comes back with a proof.
Handler signingRoute = (_) => {
      'data': {'authorizeUrl': 'https://idp.example/authorize'}
    };

const sha = 'a3f1c0de9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1';

Map<String, Object?> slip(
        {String decision = 'pending', bool canSign = true, String body = 'The team travels by bus to the regional meet.', String hash = sha}) =>
    {
      'id': 'sl1',
      'title': 'Regional meet trip',
      'body': body,
      'bodySha256': hash,
      'dueOn': '2027-03-12',
      'status': canSign ? 'open' : 'closed',
      'activityTitle': 'Track & Field',
      'studentId': 'k1',
      'studentName': 'Ava Lopez',
      'canSign': canSign,
      'decision': decision,
      if (decision != 'pending') ...{'signedName': 'Maria Lopez', 'signedAt': '2027-03-08T14:00:00Z'},
    };

Future<FakeServer> pumpForms(WidgetTester tester, Map<String, Handler> routes, {String role = 'parent', bool cancelSignIn = false}) async {
  tester.view.physicalSize = const Size(800, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final fake = FakeServer({'POST /api/signing/verifications': signingRoute, ...routes}, role: role);
  final kv = MemoryKeyValueStore();
  final sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok', csrfToken: 'csrf', expiresAt: DateTime.now().add(const Duration(hours: 8))));
  final auth = AuthService(
      authenticate: ({required url, required callbackUrlScheme}) async =>
          cancelSignIn ? throw PlatformException(code: 'CANCELED') : 'org.eduos.app:/oauth2redirect?verification=proof1');
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null, auth: auth);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: FamilyFormsScreen()))));
  await tester.pumpAndSettle();
  return fake;
}

void main() {
  testWidgets('a parent reads the slip, types their name, ticks the box and gives permission', (tester) async {
    var answered = false;
    final fake = await pumpForms(tester, {
      'GET /api/my/permission-slips': (_) => {
            'data': [slip(decision: answered ? 'granted' : 'pending')]
          },
      'POST /api/permission-slips/sl1/sign': (_) {
        answered = true;
        return {
          'data': {'id': 'sig1', 'decision': 'granted'}
        };
      },
    });
    expect(find.text('Regional meet trip'), findsOneWidget);
    expect(find.text('Track & Field · Ava Lopez · due Fri, Mar 12'), findsOneWidget);
    expect(find.text('The team travels by bus to the regional meet.'), findsOneWidget);
    expect(find.text('Waiting for you'), findsOneWidget);

    await tester.tap(find.text('Give permission'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/permission-slips/sl1/sign'), isEmpty, reason: 'no name or tick yet');
    expect(find.text('Type your full name and tick the box to sign.'), findsOneWidget);

    await tester.enterText(find.byType(TextField), 'Maria Lopez');
    await tester.tap(find.byType(Checkbox));
    ScaffoldMessenger.of(tester.element(find.byType(FamilyFormsScreen))).removeCurrentSnackBar();
    await tester.pumpAndSettle();
    await tester.tap(find.text('Give permission'));
    await tester.pumpAndSettle();
    final body = jsonDecode(fake.sent('POST', '/api/permission-slips/sl1/sign').single.body) as Map;
    expect(body, {'verificationId': 'proof1', 'studentId': 'k1', 'decision': 'granted', 'signedName': 'Maria Lopez', 'consent': true, 'bodySha256': sha});
    expect(jsonDecode(fake.sent('POST', '/api/signing/verifications').single.body), {
      'kind': 'permission_slip',
      'subject': {'slipId': 'sl1', 'studentId': 'k1', 'decision': 'granted'},
      'next': 'native',
      'appRedirect': 'org.eduos.app:/oauth2redirect',
    });
    expect(find.text('Permission given'), findsOneWidget);
    expect(find.text('Answered by Maria Lopez · Mon, Mar 8'), findsOneWidget);
    expect(find.text('Change to decline'), findsOneWidget, reason: 'an open slip can still be changed');
  });

  testWidgets('if the school changed the slip, the parent is told and sees the new text before signing', (tester) async {
    var changed = false;
    await pumpForms(tester, {
      'GET /api/my/permission-slips': (_) => {
            'data': [changed ? slip(body: 'Updated: the bus leaves at 6:30.', hash: 'b' * 64) : slip()]
          },
      'POST /api/permission-slips/sl1/sign': (_) {
        changed = true;
        return http.Response(jsonEncode({'error': 'permission_slip_text_changed'}), 409);
      },
    });
    await tester.enterText(find.byType(TextField), 'Maria Lopez');
    await tester.tap(find.byType(Checkbox));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Decline'));
    await tester.pumpAndSettle();
    expect(find.text('The school changed this slip. Read it again before you sign.'), findsOneWidget);
    expect(find.text('Updated: the bus leaves at 6:30.'), findsOneWidget);
    expect(find.byType(Checkbox).evaluate().map((e) => (e.widget as Checkbox).value), [false], reason: 'the new text needs a fresh tick');
  });

  testWidgets('a closed slip shows the answer but no form', (tester) async {
    await pumpForms(tester, {
      'GET /api/my/permission-slips': (_) => {
            'data': [slip(decision: 'declined', canSign: false)]
          }
    });
    expect(find.text('Declined'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
  });

  testWidgets('a learner sees their slips but can\'t sign', (tester) async {
    await pumpForms(
        tester,
        {
          'GET /api/my/permission-slips': (_) => {
                'data': [slip()]
              }
        },
        role: 'pupil');
    expect(find.text('Regional meet trip'), findsOneWidget);
    expect(find.text('Give permission'), findsNothing);
  });

  testWidgets('APP-02 slips that fail to load say so, and Retry reads only the slips', (tester) async {
    var failing = true;
    final fake = await pumpForms(tester, {
      'GET /api/my/permission-slips': (_) => failing ? http.Response('{"error":"internal_error"}', 500) : {'data': [slip()]},
      'GET /api/my/club-approvals': (_) => {'data': []},
    });
    expect(find.textContaining('couldn’t be loaded'), findsOneWidget);
    expect(find.text('No permission slips right now.'), findsNothing);
    failing = false;
    await tester.tap(find.text('Retry permission slips'));
    await tester.pumpAndSettle();
    expect(find.text('Regional meet trip'), findsOneWidget);
    expect(find.text('Retry permission slips'), findsNothing);
    expect(fake.sent('GET', '/api/my/permission-slips'), hasLength(2));
    expect(fake.sent('GET', '/api/my/club-approvals'), hasLength(1));
  });

  testWidgets('nothing to sign says so', (tester) async {
    await pumpForms(tester, {
      'GET /api/my/permission-slips': (_) => {'data': []}
    });
    expect(find.text('No permission slips right now.'), findsOneWidget);
  });

  Map<String, Handler> consents({String? wellbeingError, bool assocBroken = false}) {
    var club = 'pending', maxpreps = false, assoc = false, wb = 'opted_out';
    return {
      'GET /api/my/permission-slips': (_) => {'data': []},
      'GET /api/my/club-approvals': (_) => {
            'data': [
              {'id': 'm1', 'activity_title': 'Robotics Club', 'status': club, 'student_name': 'Ben Lopez'}
            ]
          },
      'POST /api/activity-memberships/m1/consent': (r) {
        club = (jsonDecode(r.body) as Map)['decision'] as String;
        return {
          'data': {'id': 'm1'}
        };
      },
      'GET /api/family/sports-sharing': (_) => {
            'data': [
              {
                'studentId': 'k1',
                'name': 'Ava Lopez',
                'teams': ['Track & Field'],
                'maxpreps': maxpreps ? {'since': '2027-03-01'} : null,
                'hudl': null
              },
              {'studentId': 'k2', 'name': 'Ben Lopez', 'teams': [], 'maxpreps': null, 'hudl': null},
            ]
          },
      'PUT /api/family/sports-sharing/k1': (r) {
        maxpreps = (jsonDecode(r.body) as Map)['maxpreps'] as bool;
        return {
          'data': {'saved': true}
        };
      },
      'GET /api/family/association-consents': (_) => assocBroken
          ? http.Response('{"error":"boom"}', 500)
          : {
              'data': {
                'agreements': [
                  {'id': 'ag1', 'associationName': 'State Athletic Association', 'purpose': 'eligibility'}
                ],
                'students': [
                  {
                    'studentId': 'k1',
                    'name': 'Ava Lopez',
                    'teams': ['Track & Field'],
                    'consents': {'ag1': assoc ? '2027-03-01' : null}
                  }
                ],
                'shares': 'If you agree, the athletic director can confirm your child\'s eligibility. Grades, attendance and reasons are never shared.'
              }
            },
      'PUT /api/family/association-consents/k1': (r) {
        assoc = (jsonDecode(r.body) as Map)['share'] as bool;
        return {
          'data': {'saved': true, 'attestationsWithdrawn': 0}
        };
      },
      'GET /api/wellbeing/consent': (_) => {
            'data': {
              'enabled': true,
              'noticeVersion': 'v3',
              'notice': 'Check-ins are short and go to a counselor.',
              'retentionDays': 180,
              'children': [
                {'id': 'k1', 'name': 'Ava Lopez', 'decision': wb, 'needsNewDecision': false, 'active': wb == 'opted_in'}
              ]
            }
          },
      'POST /api/wellbeing/consent': (r) {
        if (wellbeingError != null) return http.Response(jsonEncode({'error': wellbeingError}), 409);
        wb = (jsonDecode(r.body) as Map)['decision'] as String;
        return {
          'data': {'decision': wb}
        };
      },
    };
  }

  testWidgets('a parent approves a club sign-up', (tester) async {
    final fake = await pumpForms(tester, consents());
    expect(find.text('Club sign-ups'), findsOneWidget);
    await tester.tap(find.text('Approve'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/activity-memberships/m1/consent').single.body), {'decision': 'active'});
    expect(find.text('Approved'), findsOneWidget);
  });

  testWidgets('backing out of the sign-in sends nothing and leaves the switch off', (tester) async {
    final fake = await pumpForms(tester, consents(), cancelSignIn: true);
    await tester.tap(find.text('Ava Lopez: share with MaxPreps'));
    await tester.pumpAndSettle();
    expect(find.text('Sign-in cancelled. Nothing was signed.'), findsOneWidget);
    expect(fake.sent('PUT', '/api/family/sports-sharing/k1'), isEmpty);
    expect(tester.widget<SwitchListTile>(find.widgetWithText(SwitchListTile, 'Ava Lopez: share with MaxPreps')).value, isFalse);
  });

  testWidgets('sports sharing: only athletes are listed, each service is a separate yes', (tester) async {
    final fake = await pumpForms(tester, consents());
    expect(find.text('Ava Lopez: share with MaxPreps'), findsOneWidget);
    expect(find.textContaining('Ben Lopez: share with'), findsNothing, reason: 'not on a team');
    expect(tester.widget<SwitchListTile>(find.widgetWithText(SwitchListTile, 'Ava Lopez: share with MaxPreps')).value, isFalse,
        reason: 'off until a parent says yes');
    await tester.tap(find.text('Ava Lopez: share with MaxPreps'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PUT', '/api/family/sports-sharing/k1').single.body), {
      'maxpreps': true,
      'verifications': {'maxpreps': 'proof1'}
    });
    expect(tester.widget<SwitchListTile>(find.widgetWithText(SwitchListTile, 'Ava Lopez: share with MaxPreps')).value, isTrue);
    expect(tester.widget<SwitchListTile>(find.widgetWithText(SwitchListTile, 'Ava Lopez: share with Hudl')).value, isFalse);
  });

  testWidgets('athletic association eligibility sharing is its own choice, with what is and isn\'t shared', (tester) async {
    final fake = await pumpForms(tester, consents());
    expect(find.textContaining('Grades, attendance and reasons are never shared.'), findsOneWidget);
    expect(find.text('Saying no later withdraws anything already sent that lists your child.'), findsOneWidget);
    await tester.tap(find.text('Ava Lopez: share eligibility with State Athletic Association'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PUT', '/api/family/association-consents/k1').single.body), {'agreementId': 'ag1', 'share': true, 'verificationId': 'proof1'});
  });

  testWidgets('well-being: opting in names the notice the parent read; a changed notice says so', (tester) async {
    final fake = await pumpForms(tester, consents());
    expect(find.text('Check-ins are short and go to a counselor.'), findsOneWidget);
    expect(find.text('Notice v3 · kept 180 days'), findsOneWidget);
    await tester.tap(find.text('Opt Ava in'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/wellbeing/consent').single.body), {'studentId': 'k1', 'decision': 'opted_in', 'noticeVersion': 'v3', 'verificationId': 'proof1'});
    expect(find.text('Opted in'), findsOneWidget);
  });

  testWidgets('well-being: a notice changed since the parent read it is refused and explained', (tester) async {
    await pumpForms(tester, consents(wellbeingError: 'notice_changed_please_reread'));
    await tester.tap(find.text('Opt Ava in'));
    await tester.pumpAndSettle();
    expect(find.text('The notice changed. Please read it again.'), findsOneWidget);
    expect(find.text('Opted in'), findsNothing);
  });

  testWidgets('one section failing to load leaves the others', (tester) async {
    await pumpForms(tester, consents(assocBroken: true));
    expect(find.textContaining('share eligibility with'), findsNothing);
    expect(find.text('Ava Lopez: share with MaxPreps'), findsOneWidget);
    expect(find.text('Club sign-ups'), findsOneWidget);
    expect(find.text('Well-being check-ins'), findsOneWidget);
  });

  testWidgets('a learner sees only permission slips; the parent-only lists are never asked for', (tester) async {
    final fake = await pumpForms(tester, consents(), role: 'pupil');
    for (final path in ['/api/my/club-approvals', '/api/family/sports-sharing', '/api/family/association-consents', '/api/wellbeing/consent']) {
      expect(fake.sent('GET', path), isEmpty, reason: path);
    }
    expect(find.text('Club sign-ups'), findsNothing);
  });
}
