// AUD-01: the Activity card on a homeschool family's and a private school's
// Home. It shows the environment's audit trail in plain words, newest first,
// with no ids and only typed reasons as detail; "You" goes by user id; a 403
// hides it. Remove access lists each relationship or guardian link to those
// who may remove it, and Remove asks first; everyone else gets no list.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/core/format.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/models.dart';
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/main.dart' show EduOsApp;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, server;

const relId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', learnerId = '11111111-2222-4333-8444-555555555555';
const familyAudit = '/api/homeschool/audit', schoolAudit = '/api/private-school/audit';
const familyAccess = '/api/homeschool/relationships', schoolAccess = '/api/private-school/guardian-links';
const familyRevoke = '/api/homeschool/relationships/$relId/revoke', schoolRevoke = '/api/private-school/guardian-links/$relId/revoke';
final refused = http.Response('{"error":"not_allowed"}', 403);

/// The date and time as the card shows them.
String when(String at) => '${fmtDate(at)} · ${fmtTime(date(at))}';

/// Newest first, as the server sends them. The signed-in person is u1 (Maria
/// Lopez); u7 is another Maria Lopez, whose entry keeps the name.
final familyLog = <Map<String, Object?>>[
  {'action': 'unrelate', 'resourceType': 'family_learner_relationship', 'resourceId': relId, 'detail': 'Moved out of state', 'at': '2027-03-10T12:00:00Z', 'by': 'Maria Lopez', 'byUserId': 'u1', 'role': 'owner'},
  {'action': 'relate', 'resourceType': 'family_learner_relationship', 'resourceId': relId, 'detail': 'learner=$learnerId;authority=view', 'at': '2027-03-09T12:00:00Z', 'by': 'Maria Lopez', 'byUserId': 'u7', 'role': 'owner'},
  {'action': 'accept', 'resourceType': 'family_invitation', 'resourceId': relId, 'detail': 'learners=1', 'at': '2027-03-08T12:00:00Z', 'by': 'Sam Rivera', 'byUserId': 'u3', 'role': 'co_educator'},
  {'action': 'teleport', 'resourceType': 'family_spaceship', 'resourceId': relId, 'detail': 'Moved out of state', 'at': '2027-03-07T12:00:00Z', 'by': 'Sam Rivera', 'byUserId': 'u3', 'role': 'co_educator'},
];

final schoolLog = <Map<String, Object?>>[
  {'action': 'link', 'resourceType': 'private_school_guardian_link', 'resourceId': relId, 'detail': 'learner=$learnerId', 'at': '2027-03-10T12:00:00Z', 'by': 'Rita Registrar', 'byUserId': 'u2', 'role': 'registrar'},
  {'action': 'withdraw', 'resourceType': 'private_school_learner', 'resourceId': learnerId, 'detail': 'The family moved away', 'at': '2027-03-09T12:00:00Z', 'by': 'Rita Registrar', 'byUserId': 'u2', 'role': 'registrar'},
  {'action': 'verify', 'resourceType': 'private_school', 'resourceId': relId, 'detail': 'REF-1 (by Trust Team);domain_verified', 'at': '2027-03-08T12:00:00Z', 'by': 'Platform', 'byUserId': null, 'role': 'platform'},
];

/// What the access lists send: no user or learner ids.
final familyLinks = <Map<String, Object?>>[
  {'id': relId, 'adultName': 'Gwen Ortiz', 'learnerName': 'Leo Lopez', 'relationship': 'parent', 'authority': 'view', 'since': '2026-11-02T15:00:00Z'},
];
final schoolLinks = <Map<String, Object?>>[
  {'id': relId, 'adultName': 'Gwen Lin', 'learnerName': 'Sofia Lopez', 'relationship': 'legal_guardian', 'authority': 'full', 'since': '2026-09-01T15:00:00Z'},
];

/// A homeschool family session; [audit] answers GET /api/homeschool/audit and
/// [access] GET /api/homeschool/relationships.
FakeServer fakeFamily(String role, Object? Function() audit, {Object? Function()? access}) => FakeServer(<String, Handler>{
      'GET /api/me': (_) => {'userId': 'u1', 'displayName': 'Maria Lopez', 'role': 'family_member', 'districtId': null, 'tenantKind': 'homeschool_family', 'familyRole': role},
      'GET /api/session/contexts': (_) => {'data': {'current': {'kind': 'homeschool_family', 'membershipId': 'fm1'},
            'contexts': [{'kind': 'homeschool_family', 'membershipId': 'fm1', 'label': 'Lopez Family', 'role': role}]}},
      'GET /api/homeschool/me': (_) => {'data': {'family': {'name': 'Lopez Family'}, 'role': role, 'familyEventsThisWeek': 0,
            'learners': [{'id': learnerId, 'displayName': 'Leo Lopez', 'gradeBand': '3', 'authority': 'full', 'upcomingThisWeek': 0}]}},
      'GET $familyAudit': (_) => audit(),
      'GET $familyAccess': (_) => (access ?? () => {'data': familyLinks})(),
      'POST $familyRevoke': (_) => {'data': {'revoked': true}},
    }, role: 'parent');

/// A private-school session; [audit] answers GET /api/private-school/audit and
/// [access] GET /api/private-school/guardian-links.
FakeServer fakeSchool(String role, Object? Function() audit, {Object? Function()? access}) => FakeServer(<String, Handler>{
      'GET /api/me': (_) => {'userId': 'u1', 'displayName': 'Grace Hall', 'role': 'private_school_member', 'districtId': null, 'tenantKind': 'private_school', 'privateSchoolRole': role},
      'GET /api/session/contexts': (_) => {'data': {'current': {'kind': 'private_school', 'membershipId': 'pm1'},
            'contexts': [{'kind': 'private_school', 'membershipId': 'pm1', 'label': 'St. Anne Academy', 'role': role}]}},
      'GET /api/private-school/me': (_) => {'data': {'school': {'displayName': 'St. Anne Academy', 'status': 'active'}, 'role': role, 'campus': null}},
      'GET /api/private-school/learners': (_) => {'data': [{'id': learnerId, 'displayName': 'Sofia Lopez', 'gradeLevel': '5', 'enrollmentStatus': 'enrolled'}]},
      'GET /api/private-school/employees': (_) => refused,
      'GET $schoolAudit': (_) => audit(),
      'GET $schoolAccess': (_) => (access ?? () => {'data': schoolLinks})(),
      'POST $schoolRevoke': (_) => {'data': {'revoked': true}},
    }, role: 'parent');

Future<void> start(WidgetTester tester, FakeServer fake, String kind) async {
  tester.view.physicalSize = const Size(800, 2600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final kv = MemoryKeyValueStore(), sessions = SessionStore(kv);
  await sessions.saveServer(server);
  await sessions.save(Session(serverUrl: server, token: 'tok-$kind', csrfToken: 'c', expiresAt: DateTime.now().add(const Duration(hours: 8)), tenantKind: kind));
  final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
  addTearDown(app.dispose);
  await app.start();
  await tester.pumpWidget(EduOsApp(controller: app));
  await tester.pumpAndSettle();
}

Future<void> tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await tester.pumpAndSettle();
}

/// Nothing on screen is an id or a key=value detail, and no write was sent.
void expectNoIdsOrWrites(FakeServer fake) {
  for (final raw in [relId, learnerId, 'learner=', 'learners=', 'authority=', 'domain_verified', 'REF-1', 'u1', 'u7']) {
    expect(find.textContaining(raw), findsNothing, reason: raw);
  }
  expect(fake.requests.where((r) => r.method != 'GET' && r.url.path.contains('/revoke')), isEmpty);
}

/// No Remove access card, and the list was never asked for.
void expectNoAccessList(FakeServer fake) {
  expect(find.text('Remove access'), findsNothing);
  expect(fake.sent('GET', familyAccess) + fake.sent('GET', schoolAccess), isEmpty, reason: 'only those who may remove access ask for the list');
}

void main() {
  testWidgets('a homeschool owner reads the family activity in plain words, newest first, and opens the rest', (tester) async {
    final fake = fakeFamily('owner', () => {'data': familyLog});
    await start(tester, fake, 'homeschool_family');

    expect(fake.sent('GET', familyAudit), hasLength(1));
    expect(find.text('Activity'), findsOneWidget);
    expect(find.text('Changes made in this family, newest first. The owner sees everyone\'s; other members see their own.'), findsOneWidget);
    const removed = 'You removed a person\'s access to a learner', gave = 'Maria Lopez gave a person access to a learner';
    expect(find.text(removed), findsOneWidget);
    expect(find.text('${when('2027-03-10T12:00:00Z')}\nReason: Moved out of state'), findsOneWidget, reason: 'the typed reason is shown with the time');
    expect(find.text(gave), findsOneWidget, reason: 'a namesake keeps their name: "You" goes by user id');
    expect(find.text(when('2027-03-09T12:00:00Z')), findsOneWidget, reason: 'an id-only detail is left out');
    expect(find.text('Sam Rivera accepted an invitation and joined'), findsOneWidget);
    expect(tester.getTopLeft(find.text(removed)).dy, lessThan(tester.getTopLeft(find.text(gave)).dy), reason: 'newest first');
    expect(find.text('Sam Rivera changed a record'), findsNothing, reason: 'the card shows the latest three');
    expectNoIdsOrWrites(fake);

    await tap(tester, find.text('See all activity (4)'));
    expect(find.text('Sam Rivera changed a record'), findsOneWidget, reason: 'an unknown code reads as a plain change');
    expect(find.text(when('2027-03-07T12:00:00Z')), findsOneWidget, reason: 'an unknown entry never shows its detail');
    expect(fake.sent('GET', familyAudit), hasLength(1), reason: 'the full list is the one already loaded');
    expectNoIdsOrWrites(fake);
  });

  testWidgets('a homeschool member the server refuses: no Activity card', (tester) async {
    final fake = fakeFamily('guardian_viewer', () => refused);
    await start(tester, fake, 'homeschool_family');
    expect(find.text('Leo Lopez'), findsOneWidget);
    expect(fake.sent('GET', familyAudit), hasLength(1), reason: 'asked once, answered 403');
    expect(find.text('Activity'), findsNothing);
    expect(find.textContaining('See all activity'), findsNothing);
    expect(find.text('Couldn\'t load this.'), findsNothing, reason: 'a refusal hides the card; it is not an error');
    expectNoIdsOrWrites(fake);
    expectNoAccessList(fake);
  });

  testWidgets('a homeschool co-educator sees only what the server returns: their own entry, or an empty list', (tester) async {
    final fake = fakeFamily('co_educator', () => {'data': <Object?>[]});
    await start(tester, fake, 'homeschool_family');
    expect(find.text('Activity'), findsOneWidget);
    expect(find.text('Nothing recorded yet. Changes made here will show in this list.'), findsOneWidget);
    expect(find.textContaining('See all activity'), findsNothing);
    expectNoAccessList(fake);
  });

  testWidgets('a private-school administrator reads the school activity in plain words', (tester) async {
    final fake = fakeSchool('school_admin', () => {'data': schoolLog});
    await start(tester, fake, 'private_school');

    expect(find.text('Activity'), findsOneWidget);
    expect(find.text('Changes made in this school, newest first. The school administrator sees everyone\'s; others see their own.'), findsOneWidget);
    expect(find.text('Rita Registrar linked a guardian to a learner'), findsOneWidget);
    expect(find.text('Rita Registrar withdrew a learner'), findsOneWidget);
    expect(find.text('${when('2027-03-09T12:00:00Z')}\nReason: The family moved away'), findsOneWidget);
    expect(find.text('Platform verified the school'), findsOneWidget);
    expect(find.textContaining('You '), findsNothing, reason: 'none of these entries is the signed-in person\'s');
    expect(find.text(when('2027-03-08T12:00:00Z')), findsOneWidget, reason: 'the platform reference is not a reason');
    expect(find.textContaining('See all activity'), findsNothing, reason: 'three entries fit on the card');
    expectNoIdsOrWrites(fake);
  });

  testWidgets('a private-school guardian the server refuses: no Activity card', (tester) async {
    final fake = fakeSchool('guardian', () => refused);
    await start(tester, fake, 'private_school');
    expect(find.text('Sofia Lopez'), findsOneWidget);
    expect(fake.sent('GET', schoolAudit), hasLength(1));
    expect(find.text('Activity'), findsNothing);
    expectNoIdsOrWrites(fake);
    expectNoAccessList(fake);
  });

  testWidgets('a failed load says so and can be retried; it is not shown as an empty list', (tester) async {
    var calls = 0;
    final fake = fakeSchool('teacher', () => ++calls == 1 ? http.Response('{"error":"internal"}', 500) : {'data': [schoolLog.first]});
    await start(tester, fake, 'private_school');
    expect(find.text('Couldn\'t load this.'), findsWidgets);
    expect(find.text('Activity'), findsNothing);
    await tap(tester, find.widgetWithText(TextButton, 'Retry').last);
    expect(fake.sent('GET', schoolAudit), hasLength(2));
    expect(find.text('Rita Registrar linked a guardian to a learner'), findsOneWidget);
    expectNoAccessList(fake);
  });

  testWidgets('a homeschool owner removes a person\'s access to a learner, with a reason', (tester) async {
    final fake = fakeFamily('owner', () => {'data': familyLog});
    await start(tester, fake, 'homeschool_family');
    expect(find.text('Remove access'), findsOneWidget);
    expect(find.text('Gwen Ortiz can see Leo Lopez'), findsOneWidget);
    expect(find.text('Parent · View only · Since ${fmtDate('2026-11-02T15:00:00Z')}'), findsOneWidget);
    expect(fake.sent('GET', familyAccess), hasLength(1));
    expectNoIdsOrWrites(fake);

    // Cancel sends nothing.
    await tap(tester, find.widgetWithText(TextButton, 'Remove'));
    expect(find.text('Remove Gwen Ortiz\'s access to Leo Lopez?'), findsOneWidget);
    await tap(tester, find.widgetWithText(TextButton, 'Cancel'));
    expect(fake.sent('POST', familyRevoke), isEmpty);

    await tap(tester, find.widgetWithText(TextButton, 'Remove'));
    await tester.enterText(find.byType(TextField).last, 'Tutoring ended');
    await tap(tester, find.widgetWithText(FilledButton, 'Remove'));
    final sent = fake.sent('POST', familyRevoke);
    expect(sent, hasLength(1));
    expect(jsonDecode(sent.single.body), {'reason': 'Tutoring ended'});
    expect(find.text('Gwen Ortiz can no longer see Leo Lopez.'), findsOneWidget);
    expect(fake.sent('GET', familyAccess), hasLength(2), reason: 'the list reloads');
  });

  testWidgets('a private-school administrator removes a guardian link after confirming', (tester) async {
    final fake = fakeSchool('school_admin', () => {'data': schoolLog});
    await start(tester, fake, 'private_school');
    expect(find.text('Gwen Lin can see Sofia Lopez'), findsOneWidget);
    expect(find.text('Legal guardian · Full access · Since ${fmtDate('2026-09-01T15:00:00Z')}'), findsOneWidget);
    expectNoIdsOrWrites(fake);
    await tap(tester, find.widgetWithText(TextButton, 'Remove'));
    expect(find.text('Remove Gwen Lin\'s access to Sofia Lopez?'), findsOneWidget);
    expect(find.byType(TextField), findsNothing, reason: 'the guardian-link revoke takes no reason');
    await tap(tester, find.widgetWithText(FilledButton, 'Remove'));
    expect(fake.sent('POST', schoolRevoke), hasLength(1));
    expect(find.text('Gwen Lin can no longer see Sofia Lopez.'), findsOneWidget);
    expect(fake.sent('GET', schoolAccess), hasLength(2));
  });

  testWidgets('a registrar is offered the list too, and a refused read hides the card', (tester) async {
    final fake = fakeSchool('registrar', () => {'data': <Object?>[]}, access: () => refused);
    await start(tester, fake, 'private_school');
    expect(fake.sent('GET', schoolAccess), hasLength(1));
    expect(find.text('Remove access'), findsNothing);
    expect(find.text('Couldn\'t load this.'), findsNothing);
  });

  testWidgets('a private-school teacher gets no Remove access', (tester) async {
    final fake = fakeSchool('teacher', () => {'data': <Object?>[]});
    await start(tester, fake, 'private_school');
    expect(find.text('Activity'), findsOneWidget);
    expectNoAccessList(fake);
  });

  test('revoking access is never queued offline', () {
    for (final path in ['/api/homeschool/relationships/$relId/revoke', '/api/private-school/guardian-links/$relId/revoke']) {
      expect(OfflineQueue.isQueueable('POST', path), isFalse, reason: path);
    }
  });
}
