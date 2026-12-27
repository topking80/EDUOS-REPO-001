import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/ui/screens/district_followups_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'leader_screens_test.dart' show FakeServer, Handler, launch;

const _me = {'userId': 'u-p', 'displayName': 'Pat Office', 'role': 'superintendent', 'districtId': 'd1'};
const _path = '/api/cos/followups';
const _item = {'title': 'Plan library hours', 'status': 'open', 'schoolId': 's1', 'schoolName': 'Elm School',
  'ownerName': 'Casey Office', 'dueOn': '2026-01-02', 'overdue': true};

FakeServer _office(Handler list) => FakeServer({
  'GET /api/me': (_) => _me,
  'GET $_path': list,
}, role: 'superintendent');

Future<void> _open(WidgetTester tester) async {
  final entry = find.text('District follow-ups');
  await tester.ensureVisible(entry);
  expect(tester.getSize(find.ancestor(of: entry, matching: find.byWidgetPredicate((w) => w is OutlinedButton))).height,
      greaterThanOrEqualTo(44));
  await tester.tap(entry);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('District opens two schools, filters on the server and never writes', (tester) async {
    final fake = _office((r) => {'data': switch (r.url.queryParameters['status']) {
      'active' => [_item, {..._item, 'schoolId': 's2', 'schoolName': 'Hill School', 'status': 'in_progress'}],
      'done' => [{'title': 'Agenda delivered', 'status': 'done', 'closeNote': 'Filed'}],
      _ => List.filled(300, {'title': 'Office schedule', 'status': 'open'}),
    }});
    await launch(tester, fake);
    expect(fake.requests.where((r) => r.url.path == _path), isEmpty);
    await _open(tester);
    expect(find.text('Elm School'), findsOneWidget);
    expect(find.text('Hill School'), findsOneWidget);
    expect(find.text('Due 2026-01-02 · Overdue'), findsNWidgets(2));
    expect(find.text('Owner: Casey Office'), findsNWidgets(2));
    for (final label in ['Done', 'All statuses']) {
      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text(label).last);
      await tester.pumpAndSettle();
      expect(find.text('Elm School'), findsNothing);
      expect(find.textContaining(label == 'Done' ? 'Closing note: Filed' : 'first 300'), findsOneWidget);
    }
    expect(fake.requests.where((r) => r.url.path.startsWith('/api/cos/')).map((r) => '${r.method} ${r.url.path}?${r.url.query}'),
        ['GET $_path?status=active', 'GET $_path?status=done', 'GET $_path?']);
  });

  testWidgets('offline, denied and malformed results stay distinct from empty', (tester) async {
    var count = 0;
    final fake = _office((_) {
      if (++count == 1) throw http.ClientException('offline');
      if (count == 2) return http.Response('{}', 403);
      if (count == 3) return {'data': [{}]};
      return {'data': []};
    });
    await launch(tester, fake);
    await _open(tester);
    for (final message in ['offline', 'Please try again.', 'Please try again.']) {
      expect(find.textContaining(message), findsWidgets);
      expect(find.text('No follow-ups match this status.'), findsNothing);
      await tester.tap(find.text('Retry'));
      await tester.pumpAndSettle();
    }
    expect(find.text('No follow-ups match this status.'), findsOneWidget);
    await tester.tap(find.text('Refresh'));
    await tester.pumpAndSettle();
    expect(count, 5);
  });

  for (final role in ['principal', 'superintendent']) {
    testWidgets('school-scoped $role has no entry or direct listing read', (tester) async {
      final fake = FakeServer({}, role: role);
      final app = await launch(tester, fake);
      expect(find.text('District follow-ups'), findsNothing);
      await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: DistrictFollowupsScreen())));
      await tester.pumpAndSettle();
      expect(find.textContaining('Choose a district'), findsOneWidget);
      expect(fake.requests.where((r) => r.url.path == _path), isEmpty);
    });
  }

  testWidgets('same-role district switch discards previous results and uses the new session', (tester) async {
    final fake = _office((r) => {'data': r.headers['authorization'] == 'Bearer tok-2' ? [
      {'title': 'Second district agenda', 'status': 'open'}
    ] : [_item]});
    fake.routes['GET /api/me'] = (r) => {..._me, if (r.headers['authorization'] == 'Bearer tok-2') 'districtId': 'd2'};
    fake.routes['POST /api/session/membership'] = (_) => {
      'sessionToken': 'tok-2', 'csrfToken': 'csrf-2', 'expiresAt': DateTime.now().add(const Duration(hours: 1)).toIso8601String(),
    };
    final app = await launch(tester, fake);
    await _open(tester);
    expect(find.text('Elm School'), findsOneWidget);
    await app.switchMembership('second');
    await tester.pumpAndSettle();
    expect(find.text('Elm School'), findsNothing);
    if (find.byType(DistrictFollowupsScreen).evaluate().isEmpty) await _open(tester);
    expect(find.text('Second district agenda'), findsOneWidget);
  });
}
