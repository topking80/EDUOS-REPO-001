// AUD-01: the Activity card on a homeschool family's and a private school's
// Home. It shows the environment's audit trail in plain words, newest first,
// with no ids and only typed reasons as detail; a 403 hides it. Neither API
// lists relationships or guardian links, so the phone offers no Remove access.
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
final refused = http.Response('{"error":"not_allowed"}', 403);

/// The date and time as the card shows them.
String when(String at) => '${fmtDate(at)} · ${fmtTime(date(at))}';

/// Newest first, as the server sends them.
final familyLog = <Map<String, Object?>>[
  {'action': 'unrelate', 'resourceType': 'family_learner_relationship', 'resourceId': relId, 'detail': 'Moved out of state', 'at': '2027-03-10T12:00:00Z', 'by': 'Maria Lopez', 'role': 'owner'},
  {'action': 'relate', 'resourceType': 'family_learner_relationship', 'resourceId': relId, 'detail': 'learner=$learnerId;authority=view', 'at': '2027-03-09T12:00:00Z', 'by': 'Maria Lopez', 'role': 'owner'},
  {'action': 'accept', 'resourceType': 'family_invitation', 'resourceId': relId, 'detail': 'learners=1', 'at': '2027-03-08T12:00:00Z', 'by': 'Sam Rivera', 'role': 'co_educator'},
  {'action': 'teleport', 'resourceType': 'family_spaceship', 'resourceId': relId, 'detail': 'Moved out of state', 'at': '2027-03-07T12:00:00Z', 'by': 'Sam Rivera', 'role': 'co_educator'},
];

final schoolLog = <Map<String, Object?>>[
  {'action': 'link', 'resourceType': 'private_school_guardian_link', 'resourceId': relId, 'detail': 'learner=$learnerId', 'at': '2027-03-10T12:00:00Z', 'by': 'Rita Registrar', 'role': 'registrar'},
  {'action': 'withdraw', 'resourceType': 'private_school_learner', 'resourceId': learnerId, 'detail': 'The family moved away', 'at': '2027-03-09T12:00:00Z', 'by': 'Rita Registrar', 'role': 'registrar'},
  {'action': 'verify', 'resourceType': 'private_school', 'resourceId': relId, 'detail': 'REF-1 (by Trust Team);domain_verified', 'at': '2027-03-08T12:00:00Z', 'by': 'Platform', 'role': 'platform'},
];

/// A homeschool family session; [audit] answers GET /api/homeschool/audit.
FakeServer fakeFamily(String role, Object? Function() audit) => FakeServer(<String, Handler>{
      'GET /api/me': (_) => {'userId': 'u1', 'displayName': 'Maria Lopez', 'role': 'family_member', 'districtId': null, 'tenantKind': 'homeschool_family', 'familyRole': role},
      'GET /api/session/contexts': (_) => {'data': {'current': {'kind': 'homeschool_family', 'membershipId': 'fm1'},
            'contexts': [{'kind': 'homeschool_family', 'membershipId': 'fm1', 'label': 'Lopez Family', 'role': role}]}},
      'GET /api/homeschool/me': (_) => {'data': {'family': {'name': 'Lopez Family'}, 'role': role, 'familyEventsThisWeek': 0,
            'learners': [{'id': learnerId, 'displayName': 'Leo Lopez', 'gradeBand': '3', 'authority': 'full', 'upcomingThisWeek': 0}]}},
      'GET $familyAudit': (_) => audit(),
    }, role: 'parent');

/// A private-school session; [audit] answers GET /api/private-school/audit.
FakeServer fakeSchool(String role, Object? Function() audit) => FakeServer(<String, Handler>{
      'GET /api/me': (_) => {'userId': 'u1', 'displayName': 'Grace Hall', 'role': 'private_school_member', 'districtId': null, 'tenantKind': 'private_school', 'privateSchoolRole': role},
      'GET /api/session/contexts': (_) => {'data': {'current': {'kind': 'private_school', 'membershipId': 'pm1'},
            'contexts': [{'kind': 'private_school', 'membershipId': 'pm1', 'label': 'St. Anne Academy', 'role': role}]}},
      'GET /api/private-school/me': (_) => {'data': {'school': {'displayName': 'St. Anne Academy', 'status': 'active'}, 'role': role, 'campus': null}},
      'GET /api/private-school/learners': (_) => {'data': [{'id': learnerId, 'displayName': 'Sofia Lopez', 'gradeLevel': '5', 'enrollmentStatus': 'enrolled'}]},
      'GET /api/private-school/employees': (_) => refused,
      'GET $schoolAudit': (_) => audit(),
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
  for (final raw in [relId, learnerId, 'learner=', 'learners=', 'authority=', 'domain_verified', 'REF-1']) {
    expect(find.textContaining(raw), findsNothing, reason: raw);
  }
  expect(find.text('Remove access'), findsNothing, reason: 'no screen lists relationships or guardian links, so nothing to remove here');
  expect(fake.requests.where((r) => r.method != 'GET' && r.url.path.contains('/revoke')), isEmpty);
}

void main() {
  testWidgets('a homeschool owner reads the family activity in plain words, newest first, and opens the rest', (tester) async {
    final fake = fakeFamily('owner', () => {'data': familyLog});
    await start(tester, fake, 'homeschool_family');

    expect(fake.sent('GET', familyAudit), hasLength(1));
    expect(find.text('Activity'), findsOneWidget);
    expect(find.text('Changes made in this family, newest first. The owner sees everyone\'s; other members see their own.'), findsOneWidget);
    const removed = 'Maria Lopez removed a person\'s access to a learner', gave = 'Maria Lopez gave a person access to a learner';
    expect(find.text(removed), findsOneWidget);
    expect(find.text('${when('2027-03-10T12:00:00Z')}\nReason: Moved out of state'), findsOneWidget, reason: 'the typed reason is shown with the time');
    expect(find.text(gave), findsOneWidget);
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
  });

  testWidgets('a homeschool co-educator sees only what the server returns: their own entry, or an empty list', (tester) async {
    final fake = fakeFamily('co_educator', () => {'data': <Object?>[]});
    await start(tester, fake, 'homeschool_family');
    expect(find.text('Activity'), findsOneWidget);
    expect(find.text('Nothing recorded yet. Changes made here will show in this list.'), findsOneWidget);
    expect(find.textContaining('See all activity'), findsNothing);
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
  });

  test('revoking access is never queued offline', () {
    for (final path in ['/api/homeschool/relationships/$relId/revoke', '/api/private-school/guardian-links/$relId/revoke']) {
      expect(OfflineQueue.isQueueable('POST', path), isFalse, reason: path);
    }
  });
}
