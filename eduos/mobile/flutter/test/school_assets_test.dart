import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/ui/screens/school_assets_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'leader_screens_test.dart' show FakeServer, launch;

void main() {
  testWidgets('register keeps loaded rows on failure and retries the same offset', (tester) async {
    var attempts = 0;
    final fake = FakeServer({
      'GET /api/facilities/assets': (r) {
        expect(r.url.queryParameters['limit'], '50');
        if (++attempts == 1) {
          return {'data': List.generate(50, (i) => {'name': 'Desk', 'tag': 'T$i', 'status': 'retired'}), 'nextOffset': 50};
        }
        expect(r.url.queryParameters['offset'], '50');
        if (attempts == 2) return http.Response('{}', 400);
        return {'data': [{'name': 'Lamp', 'tag': 'Final', 'status': 'in_repair'}], 'nextOffset': null};
      },
    });
    final app = await launch(tester, fake);
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: SchoolAssetsScreen())));
    await tester.pumpAndSettle();
    expect(find.text('50 loaded · More available'), findsOneWidget);
    await tester.tap(find.text('Load more equipment'));
    await tester.pumpAndSettle();
    expect(find.text('Could not load the next page.'), findsOneWidget);
    await tester.tap(find.text('Retry loading equipment'));
    await tester.pumpAndSettle();
    expect(find.text('51 loaded'), findsOneWidget);
    expect(find.text('Load more equipment'), findsNothing);
    await tester.scrollUntilVisible(find.text('Lamp · Final'), 800, scrollable: find.byType(Scrollable).first);
    expect(find.text('In repair'), findsOneWidget);
    expect(attempts, 3);
  });

  testWidgets('same-role school switch resets the loaded list', (tester) async {
    final fake = FakeServer({
      'GET /api/me': (r) => {'userId': 'u-p', 'role': 'principal', 'districtId': 'd1',
        'schoolId': r.headers['authorization'] == 'Bearer tok-2' ? 's2' : 's1'},
      'POST /api/session/membership': (_) => {'sessionToken': 'tok-2', 'csrfToken': 'csrf-2',
        'expiresAt': DateTime.now().add(const Duration(hours: 1)).toIso8601String()},
      'GET /api/facilities/assets': (r) => {'data': [
        {'name': r.headers['authorization'] == 'Bearer tok-2' ? 'Lamp' : 'Desk', 'tag': 'T1', 'status': 'retired'}
      ], 'nextOffset': null},
    });
    final app = await launch(tester, fake);
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: SchoolAssetsScreen())));
    await tester.pumpAndSettle();
    expect(find.text('Desk · T1'), findsOneWidget);
    await app.switchMembership('second');
    await tester.pumpAndSettle();
    expect(find.text('Desk · T1'), findsNothing);
    expect(find.text('Lamp · T1'), findsOneWidget);
  });

  testWidgets('district register names the school of two assets with the same tag', (tester) async {
    final fake = FakeServer({
      'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple'}, {'id': 's2', 'name': 'Oak'}]},
      'GET /api/facilities/assets': (_) => {'data': [
        {'id': 'a1', 'school_id': 's1', 'name': 'Projector cart', 'tag': 'AV-1', 'category': 'audio_visual', 'condition': 'good', 'status': 'in_service'},
        {'id': 'a2', 'school_id': 's2', 'name': 'Projector cart', 'tag': 'AV-1', 'category': 'audio_visual', 'condition': 'good', 'status': 'in_service'},
      ], 'nextOffset': null},
    }, role: 'superintendent');
    final app = await launch(tester, fake);
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: SchoolAssetsScreen())));
    await tester.pumpAndSettle();
    expect(find.text('Projector cart · AV-1'), findsNWidgets(2));
    expect(find.text('Maple · Audio / visual · Good'), findsOneWidget);
    expect(find.text('Oak · Audio / visual · Good'), findsOneWidget);
    expect(find.text('Add an asset'), findsNothing);
  });

  testWidgets('district register still shows when the school list fails', (tester) async {
    final fake = FakeServer({
      'GET /api/schools': (_) => http.Response('{}', 503),
      'GET /api/facilities/assets': (_) => {'data': [
        {'id': 'a1', 'school_id': 's1', 'name': 'Projector cart', 'tag': 'AV-1', 'category': 'audio_visual', 'condition': 'good', 'status': 'in_service'},
      ], 'nextOffset': null},
    }, role: 'it_admin');
    final app = await launch(tester, fake);
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: SchoolAssetsScreen())));
    await tester.pumpAndSettle();
    expect(find.text('Projector cart · AV-1'), findsOneWidget);
    expect(find.text('Audio / visual · Good'), findsOneWidget);
  });

  for (final role in ['maintenance', 'principal']) {
    testWidgets('$role register shows no school name and never reads the school list', (tester) async {
      final fake = FakeServer({
        'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple'}]},
        'GET /api/facilities/assets': (_) => {'data': [
          {'id': 'a1', 'school_id': 's1', 'name': 'Projector cart', 'tag': 'AV-1', 'category': 'audio_visual', 'condition': 'good', 'status': 'in_service'},
        ], 'nextOffset': null},
      }, role: role);
      final app = await launch(tester, fake);
      await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: SchoolAssetsScreen())));
      await tester.pumpAndSettle();
      expect(find.text('Audio / visual · Good'), findsOneWidget);
      expect(find.textContaining('Maple'), findsNothing);
      expect(fake.requests.where((r) => r.url.path == '/api/schools'), isEmpty);
    });
  }
}
