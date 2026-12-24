// PARENT-08 (P8-1): switching between a district, a private school and a
// homeschool family. Each is its own session: after a switch every request
// carries the new session, nothing from the previous environment shows, and
// district routes aren't called outside a district.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_controller.dart';
import 'package:eduos_mobile_branding/core/key_value_store.dart';
import 'package:eduos_mobile_branding/core/session.dart';
import 'package:eduos_mobile_branding/main.dart' show EduOsApp;
import 'package:flutter/material.dart' show ChoiceChip, Size;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, server;

const district = 'district', family = 'homeschool_family', school = 'private_school';
const contexts = [
  {'kind': district, 'membershipId': 'dm1', 'label': 'Maple District · Maple Elementary', 'role': 'parent'},
  {'kind': family, 'membershipId': 'fm1', 'label': 'Lopez Family', 'role': 'owner'},
  {'kind': school, 'membershipId': 'pm1', 'label': 'St. Anne Academy', 'role': 'guardian'},
];

/// A server whose answers depend on the session token: 'tok' is the district,
/// 'tok-family' the homeschool, 'tok-school' the private school.
FakeServer fakeEduOs({String schoolRole = 'guardian', bool refuse = false, bool twoKids = false}) {
  String token(http.Request r) => (r.headers['authorization'] ?? '').replaceFirst('Bearer ', '');
  late FakeServer fake;
  Object? me(http.Request r) => switch (token(r)) {
        'tok-family' => {'userId': 'u1', 'displayName': 'Maria Lopez', 'role': 'family_member', 'districtId': null, 'tenantKind': family, 'familyRole': 'owner'},
        'tok-school' => {'userId': 'u1', 'displayName': 'Maria Lopez', 'role': 'private_school_member', 'districtId': null, 'tenantKind': school, 'privateSchoolRole': schoolRole},
        _ => {'userId': 'u1', 'displayName': 'Maria Lopez', 'role': 'parent', 'districtId': 'd1', 'schoolId': 's1', 'tenantKind': district},
      };
  Object? current(http.Request r) => switch (token(r)) {
        'tok-family' => {'kind': family, 'membershipId': 'fm1'},
        'tok-school' => {'kind': school, 'membershipId': 'pm1'},
        _ => {'kind': district},
      };
  // District routes refuse outside a district, as the server does.
  Object? districtOnly(http.Request r, Object? body) =>
      token(r) == 'tok' ? body : http.Response(jsonEncode({'error': 'district_context_required'}), 403);
  fake = FakeServer(<String, Handler>{
    'GET /api/me': me,
    'GET /api/session/contexts': (r) => {'data': {'current': current(r), 'contexts': contexts}},
    'GET /api/memberships': (r) => districtOnly(r, {'data': [{'id': 'dm1', 'role': 'parent', 'school_name': 'Maple Elementary', 'current': true}]}),
    'GET /api/branding/current': (r) => districtOnly(r, {'data': {'school': {'name': 'Maple Elementary'}, 'branding': {}}}),
    'GET /api/safety/status': (r) => districtOnly(r, {'data': {'incidents': [], 'canInitiate': false, 'canLead': false}}),
    'GET /api/notifications': (r) => districtOnly(r, {'data': {'unread': 0, 'items': []}}),
    'GET /api/home': (r) => districtOnly(r, {'data': {'children': [{'id': 'k1', 'display_name': 'Ava Lopez', 'grade_level': '7', 'school_name': 'Maple Elementary'}]}}),
    'GET /api/family/children/k1/summary': (r) => districtOnly(r, {'attendance': []}),
    'POST /api/session/context': (r) {
      if (refuse) return http.Response('{"error":"membership_not_found"}', 404);
      final b = jsonDecode(r.body) as Map;
      final tok = switch (b['kind']) { 'homeschool_family' => 'tok-family', 'private_school' => 'tok-school', _ => 'tok' };
      return {'sessionToken': tok, 'csrfToken': 'csrf-$tok', 'expiresAt': DateTime.now().add(const Duration(hours: 8)).toIso8601String()};
    },
    'GET /api/homeschool/me': (r) => token(r) == 'tok-family'
        ? {'data': {'family': {'name': 'Lopez Family'}, 'role': 'owner', 'familyEventsThisWeek': 2,
            'learners': [{'id': 'L1', 'displayName': 'Leo Lopez', 'gradeBand': '3-5', 'authority': 'full', 'upcomingThisWeek': 1}]}}
        : http.Response('{"error":"family_context_required"}', 403),
    'GET /api/homeschool/calendar': (r) => {'data': [
          {'id': 'e1', 'title': 'Museum trip', 'kind': 'field_trip', 'startsAt': '2027-03-10T14:00:00Z', 'allDay': false, 'cancelled': false},
          {'id': 'e2', 'title': 'Cancelled co-op', 'kind': 'coop', 'startsAt': '2027-03-11T14:00:00Z', 'cancelled': true},
        ]},
    'GET /api/private-school/me': (r) => token(r) == 'tok-school'
        ? {'data': {'school': {'displayName': 'St. Anne Academy', 'status': 'active'}, 'role': schoolRole, 'campus': {'name': 'North Campus'}}}
        : http.Response('{"error":"private_school_context_required"}', 403),
    'GET /api/private-school/learners': (r) => {'data': [
          {'id': 'p1', 'displayName': 'Sofia Lopez', 'gradeLevel': '5', 'enrollmentStatus': 'enrolled'},
          if (twoKids) {'id': 'p2', 'displayName': 'Mateo Lopez', 'gradeLevel': '2', 'enrollmentStatus': 'enrolled'},
        ]},
    'GET /api/private-school/schedule': (r) => {'data': [
          {'classId': 'c1', 'name': 'Grade 5 Math', 'subject': 'Math', 'weekday': 1, 'starts': '08:30', 'ends': '09:20', 'room': 'Room 4'},
          {'classId': 'c2', 'name': 'Choir', 'subject': 'Music', 'weekday': 3, 'starts': '13:00', 'ends': '13:45', 'room': null},
        ]},
    'GET /api/private-school/learners/p1/attendance': (r) => {'data': {'totals': {'present': 41, 'tardy': 2, 'absent': 1, 'excused': 1},
          'marks': [{'day': '2027-03-09', 'status': 'tardy', 'note': 'Bus late', 'classId': null, 'class': null}, {'day': '2027-03-08', 'status': 'absent', 'note': null, 'classId': 'c2', 'class': 'Choir'}]}},
    'GET /api/private-school/learners/p2/attendance': (r) => {'data': {'totals': {'present': 12, 'tardy': 0, 'absent': 0, 'excused': 0}, 'marks': []}},
    'GET /api/private-school/billing/mine': (r) => {'data': [
          {'id': 'b1', 'name': 'Lopez family', 'balanceCents': 50000, 'invoices': [
            {'id': 'i1', 'number': 'INV-7', 'title': 'Fall tuition', 'status': 'issued', 'dueOn': '2027-04-01', 'totalCents': 250000, 'balanceCents': 50000,
              'lines': [{'kind': 'tuition', 'description': 'Grade 5', 'learner': 'Sofia Lopez', 'amountCents': 300000}, {'kind': 'aid', 'description': 'Family aid', 'learner': null, 'amountCents': -50000}],
              'payments': [{'amountCents': 200000, 'receivedOn': '2027-03-01', 'receiptNumber': 'R-1'}],
              'refunds': [{'amountCents': 100, 'status': 'requested'}]},
            {'id': 'i2', 'number': 'INV-6', 'title': 'Entered twice', 'status': 'void', 'totalCents': 1000, 'balanceCents': 0, 'lines': [], 'payments': [], 'refunds': []},
          ]},
        ]},
    'GET /api/private-school/report-cards': (r) => {'data': [{'id': 'rc1', 'learnerId': 'p1', 'learner': 'Sofia Lopez', 'schoolYear': '2026-2027', 'term': 'Fall', 'status': 'published', 'publishedAt': '2027-01-15T15:00:00Z'}]},
    'GET /api/private-school/report-cards/rc1': (r) => {'data': {'id': 'rc1', 'learner': 'Sofia Lopez', 'schoolYear': '2026-2027', 'term': 'Fall', 'status': 'published',
          'comment': 'A strong term.', 'publishedAt': '2027-01-15T15:00:00Z', 'lines': [{'class': 'Grade 5 Math', 'grade': 'A-', 'comment': 'Careful work.', 'by': 'Ms. Grant'}]}},
  }, role: 'parent');
  return fake;
}

Future<void> switchTo(WidgetTester tester, String label) async {
  await tester.tap(find.byTooltip('Switch profile or school'));
  await tester.pumpAndSettle();
  await tester.tap(find.textContaining(label));
  await tester.pumpAndSettle();
}

const districtRoutes = ['/api/branding/current', '/api/safety/status', '/api/notifications', '/api/memberships', '/api/home'];

void main() {
  testWidgets('P8-3: a guardian reads their tuition statement', (tester) async {
    tester.view.physicalSize = const Size(400, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await launch(tester, fakeEduOs());
    await switchTo(tester, 'St. Anne');
    await tester.tap(find.text('Tuition and fees'));
    await tester.pumpAndSettle();
    expect(find.text('Balance \$500.00'), findsOneWidget);
    expect(find.text('\$500.00 due of \$2500.00 by Thu, Apr 1'), findsOneWidget);
    expect(find.text('Tuition: Grade 5 (Sofia Lopez)'), findsOneWidget);
    expect(find.text('-\$500.00'), findsOneWidget);
    expect(find.text('Paid Mon, Mar 1 · receipt R-1'), findsOneWidget);
    expect(find.text('Void'), findsOneWidget);
    expect(find.text('Refunded'), findsNothing); // only an approved refund counts
  });

  testWidgets('the switcher lists every environment, by kind, with the current one marked', (tester) async {
    await launch(tester, fakeEduOs());
    await tester.tap(find.byTooltip('Switch profile or school'));
    await tester.pumpAndSettle();
    expect(find.text('School district · Maple District · Maple Elementary · Family'), findsOneWidget);
    expect(find.text('Homeschool · Lopez Family · Owner'), findsOneWidget);
    expect(find.text('Private school · St. Anne Academy · Guardian'), findsOneWidget);
    expect(find.text('In use'), findsOneWidget);
    expect(find.text('Each one is separate: nothing from one shows in another.'), findsOneWidget);
  });

  testWidgets('switching to a homeschool family: a new session, only family routes, nothing from the district', (tester) async {
    final fake = fakeEduOs();
    final app = await launch(tester, fake);
    expect(find.text('Ava Lopez'), findsWidgets, reason: 'the district child, before');
    app.familyChild.value = 'k1';
    await switchTo(tester, 'Lopez Family');

    expect(jsonDecode(fake.sent('POST', '/api/session/context').single.body), {'kind': family, 'membershipId': 'fm1'},
        reason: 'the app names the membership only; the server derives the role');
    expect(app.me?.tenantKind, family);
    expect(app.familyChild.value, isNull);
    expect(find.text('Lopez Family'), findsOneWidget);
    expect(find.text('Leo Lopez'), findsOneWidget);
    expect(find.text('Ava Lopez'), findsNothing, reason: 'no district child in the homeschool');
    final after = fake.requests.skipWhile((r) => r.url.path != '/api/session/context').skip(1).toList();
    expect(after.map((r) => r.headers['authorization']).toSet(), {'Bearer tok-family'}, reason: 'every later request is the family session');
    expect(after.where((r) => districtRoutes.contains(r.url.path)), isEmpty, reason: 'no district calls outside a district');
    expect(app.brand, isNull);
    expect([app.queueOwner?.tenantKind, app.queueOwner?.contextId], [family, 'fm1'], reason: 'queued writes belong to this one family');
  });

  testWidgets('a district session keeps its pre-PARENT-08 queue owner (no context ID), so earlier queued writes still replay', (tester) async {
    final app = await launch(tester, fakeEduOs());
    expect([app.queueOwner?.tenantKind, app.queueOwner?.contextId], [district, null]);
    expect(app.queueOwner?.key, 'https://eduos.example.test|u1|d1|parent|s1|district|-');
  });

  testWidgets('the homeschool calendar leaves out cancelled events; switching back reaches the district again', (tester) async {
    final fake = fakeEduOs();
    final app = await launch(tester, fake);
    await switchTo(tester, 'Lopez Family');
    await tester.tap(find.text('Calendar'));
    await tester.pumpAndSettle();
    expect(find.text('Museum trip'), findsOneWidget);
    expect(find.text('Cancelled co-op'), findsNothing);
    await switchTo(tester, 'Maple District');
    expect(jsonDecode(fake.sent('POST', '/api/session/context').last.body), {'kind': district, 'membershipId': 'dm1'});
    expect(app.me?.tenantKind, district);
    expect(find.text('Leo Lopez'), findsNothing);
  });

  testWidgets('a private-school guardian sees the school and their own children', (tester) async {
    final fake = fakeEduOs();
    await launch(tester, fake);
    await switchTo(tester, 'St. Anne Academy');
    expect(find.text('St. Anne Academy'), findsOneWidget);
    expect(find.text('Private school · Guardian · North Campus'), findsOneWidget);
    expect(find.text('Sofia Lopez'), findsOneWidget);
    expect(fake.sent('GET', '/api/private-school/learners').single.headers['authorization'], 'Bearer tok-school');
  });

  testWidgets('private-school staff are pointed to the web and their learner list isn\'t loaded', (tester) async {
    final fake = fakeEduOs(schoolRole: 'teacher');
    await launch(tester, fake);
    await switchTo(tester, 'St. Anne Academy');
    expect(find.text('School work for staff is in EduOS on the web.'), findsOneWidget);
    expect(fake.sent('GET', '/api/private-school/learners'), isEmpty);
  });

  testWidgets('a refused switch leaves the person where they were', (tester) async {
    final fake = fakeEduOs(refuse: true);
    final app = await launch(tester, fake);
    await switchTo(tester, 'Lopez Family');
    expect(find.text('Couldn\'t switch. You\'re still in the same place.'), findsOneWidget);
    expect(app.me?.tenantKind, district);
    expect(fake.requests.last.headers['authorization'], 'Bearer tok');
  });

  test('environment keys keep different memberships apart', () {
    expect(AppController.contextKey(family, 'fm1'), isNot(AppController.contextKey(family, 'fm2')));
    expect(AppController.contextKey(district, 'dm1'), AppController.contextKey(district, 'dm2'));
  });

  test('a saved session keeps its environment; older saved sessions read as a district', () {
    final s = Session(serverUrl: server, token: 't', csrfToken: 'c', expiresAt: DateTime.utc(2030), tenantKind: family);
    expect(Session.fromJson(s.toJson())!.tenantKind, family);
    final old = s.toJson()..remove('tenantKind');
    expect(Session.fromJson(old)!.tenantKind, district);
  });

  Future<(FakeServer, AppController)> restartIn(WidgetTester tester, String token, String kind) async {
    tester.view.physicalSize = const Size(800, 2600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final fake = fakeEduOs(), kv = MemoryKeyValueStore(), sessions = SessionStore(kv);
    await sessions.saveServer(server);
    await sessions.save(Session(serverUrl: server, token: token, csrfToken: 'c', expiresAt: DateTime.now().add(const Duration(hours: 8)), tenantKind: kind));
    final app = AppController(store: kv, httpClientFactory: fake.client, safetyPollInterval: null);
    addTearDown(app.dispose);
    await app.start();
    await tester.pumpWidget(EduOsApp(controller: app));
    await tester.pumpAndSettle();
    return (fake, app);
  }

  testWidgets('reopening the app inside a homeschool session makes no district calls', (tester) async {
    final (fake, app) = await restartIn(tester, 'tok-family', family);
    expect(app.me?.tenantKind, family);
    expect(find.text('Leo Lopez'), findsOneWidget);
    expect(fake.requests.where((r) => districtRoutes.contains(r.url.path)), isEmpty);
  });

  testWidgets('a wrong environment hint is corrected by the server: the district still loads', (tester) async {
    final (fake, app) = await restartIn(tester, 'tok', family);
    expect(app.me?.tenantKind, district);
    expect(app.brand?.schoolName, 'Maple Elementary');
    expect(fake.sent('GET', '/api/memberships'), hasLength(1));
  });

  // ---- P8-2: a private-school guardian's views ----
  testWidgets('This week lists the children\'s classes by day', (tester) async {
    await launch(tester, fakeEduOs());
    await switchTo(tester, 'St. Anne Academy');
    await tester.tap(find.text('This week'));
    await tester.pumpAndSettle();
    expect(find.text('Monday'), findsOneWidget);
    expect(find.text('Wednesday'), findsOneWidget);
    expect(find.text('Tuesday'), findsNothing, reason: 'days without classes are left out');
    expect(find.text('08:30–09:20 · Room 4 · Math'), findsOneWidget);
    expect(find.text('Choir'), findsOneWidget);
  });

  testWidgets('Attendance shows each child\'s totals and marks, one child at a time', (tester) async {
    await launch(tester, fakeEduOs(twoKids: true));
    await switchTo(tester, 'St. Anne Academy');
    await tester.tap(find.text('Attendance'));
    await tester.pumpAndSettle();
    expect(find.text('Sofia\'s attendance'), findsOneWidget);
    expect(find.text('Present 41 · Late 2 · Absent 1 · Excused 1'), findsOneWidget);
    expect(find.text('Bus late'), findsOneWidget);
    expect(find.textContaining('Choir'), findsOneWidget);
    await tester.tap(find.widgetWithText(ChoiceChip, 'Mateo Lopez'));
    await tester.pumpAndSettle();
    expect(find.text('Mateo\'s attendance'), findsOneWidget);
    expect(find.text('Bus late'), findsNothing, reason: 'one child\'s marks never show under another');
  });

  testWidgets('Report cards lists published cards and opens each one\'s class lines', (tester) async {
    await launch(tester, fakeEduOs());
    await switchTo(tester, 'St. Anne Academy');
    await tester.tap(find.text('Report cards'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Sofia Lopez · Fall 2026-2027'));
    await tester.pumpAndSettle();
    expect(find.text('A strong term.'), findsOneWidget);
    expect(find.text('Grade: A-'), findsOneWidget);
    expect(find.text('Careful work.'), findsOneWidget);
  });

  testWidgets('private-school staff see the web note on the guardian views and none of them is requested', (tester) async {
    final fake = fakeEduOs(schoolRole: 'teacher');
    await launch(tester, fake);
    await switchTo(tester, 'St. Anne Academy');
    for (final tab in ['This week', 'Attendance', 'Report cards']) {
      await tester.tap(find.text(tab));
      await tester.pumpAndSettle();
      expect(find.text('School work for staff is in EduOS on the web.'), findsOneWidget, reason: tab);
    }
    for (final path in ['/api/private-school/schedule', '/api/private-school/report-cards', '/api/private-school/learners']) {
      expect(fake.sent('GET', path), isEmpty, reason: path);
    }
  });
}

