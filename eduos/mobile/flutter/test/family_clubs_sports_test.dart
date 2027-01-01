import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/ui/screens/family_clubs_sports_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/teacher_clubs_sports_screen.dart' show TeamPagesScreen;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'app_test.dart' show FakeEduOs, signedInApp;
import 'teacher_screens_test.dart' show FakeServer, launch, openTab;

const club = {'schoolId': 's1', 'kind': 'club', 'title': 'Chess club', 'meetingDetails': 'Tuesday in room 4', 'status': 'published'};
const event = {'school_id': 's1', 'title': 'Chess final', 'starts_at': '2099-09-01T15:00:00Z', 'venue': 'Hall', 'status': 'published'};

void main() {
  testWidgets('APP-02 More opens published school listings without writes or child lookups', (tester) async {
    final fake = FakeEduOs();
    fake.extra['GET /api/activities'] = {'data': [
      club, {...club, 'schoolId': 's2', 'title': 'Other school'}, {...club, 'status': 'draft', 'title': 'Draft club'},
    ]};
    fake.extra['GET /api/events'] = {'data': [
      event, {...event, 'school_id': 's2', 'title': 'Other game'}, {...event, 'status': 'draft', 'title': 'Draft game'},
      {...event, 'starts_at': '2001-01-01T00:00:00Z', 'title': 'Past game'},
    ]};
    await signedInApp(tester, fake);
    fake.requests.clear();
    await openTab(tester, 'Clubs & Sports');
    expect(find.text('Tuesday in room 4'), findsOneWidget);
    expect(find.text('Other school'), findsNothing);
    expect(find.text('Draft club'), findsNothing);
    expect(tester.getSize(find.byType(ChoiceChip).last).height, greaterThanOrEqualTo(44));
    await tester.tap(find.text('Upcoming events'));
    await tester.pumpAndSettle();
    expect(find.text('Chess final'), findsOneWidget);
    expect(find.text('Hall'), findsOneWidget);
    for (final title in ['Other game', 'Draft game', 'Past game']) {
      expect(find.text(title), findsNothing);
    }
    expect(fake.requests.where((r) => r.method != 'GET'), isEmpty);
    expect(fake.requests.where((r) => ['/api/activities', '/api/events'].contains(r.url.path)).map((r) => r.url.path),
        ['/api/activities', '/api/events']);
    expect(fake.requests.lastWhere((r) => r.url.path == '/api/events').url.queryParameters, {'upcoming': 'true'});
    expect(fake.requests.where((r) => r.url.path.contains('/children') || r.url.path.contains('/students')), isEmpty);
  });

  testWidgets('APP-02 families compare participation by type within the published school list', (tester) async {
    final fake = FakeEduOs();
    fake.extra['GET /api/activities'] = {'data': [
      {...club, 'memberCount': 0},
      {...club, 'kind': 'sport', 'title': 'Track', 'memberCount': 1},
      {...club, 'kind': 'sport', 'schoolId': 's2', 'memberCount': 88},
      {...club, 'status': 'draft', 'memberCount': 99},
    ]};
    await signedInApp(tester, fake);
    await openTab(tester, 'Clubs & Sports');
    fake.requests.clear();
    expect(tester.getSize(find.widgetWithText(FilterChip, 'Teams only')).height, greaterThanOrEqualTo(44));
    await tester.tap(find.text('Teams only'));
    await tester.pumpAndSettle();
    expect(find.text('Track'), findsOneWidget);
    expect(find.text('1 active member'), findsOneWidget);
    expect(find.text('88 active members'), findsNothing);
    expect(find.text('Chess club'), findsNothing);
    await tester.tap(find.text('Clubs only'));
    await tester.pumpAndSettle();
    expect(find.text('0 active members'), findsOneWidget);
    expect(find.text('99 active members'), findsNothing);
    expect(find.text('Track'), findsNothing);
    await tester.tap(find.text('Clubs only'));
    await tester.pumpAndSettle();
    expect(find.text('Track'), findsOneWidget);
    expect(fake.requests, isEmpty);
  });

  testWidgets('APP-02 same-role profile change drops the first school and uses the new session', (tester) async {
    final fake = FakeEduOs();
    fake.extra['GET /api/memberships'] = {'data': [
      {'id': 'm-parent', 'role': 'parent', 'district_id': 'd1', 'district_name': 'Lake District', 'school_id': 's1', 'school_name': 'Maple Elementary', 'current': true},
      {'id': 'm-hill', 'role': 'parent', 'district_id': 'd2', 'district_name': 'Hill County', 'school_id': 's9', 'school_name': 'Hill Primary', 'current': false},
    ]};
    fake.extra['POST /api/session/membership'] = {'role': 'parent', 'districtId': 'd2', 'schoolId': 's9', 'csrfToken': 'csrf-1',
        'sessionToken': 'tok-2', 'expiresAt': DateTime.now().add(const Duration(hours: 8)).toIso8601String()};
    fake.extra['GET /api/me Bearer tok-2'] = {'userId': 'u-parent', 'displayName': 'Pat Parent', 'role': 'parent', 'districtId': 'd2', 'schoolId': 's9'};
    fake.extra['GET /api/activities'] = {'data': [club]};
    await signedInApp(tester, fake);
    await openTab(tester, 'Clubs & Sports');
    expect(find.text('Chess club'), findsOneWidget);
    expect(find.text('Member count unavailable'), findsOneWidget);
    await tester.tap(find.text('Teams only'));
    await tester.pumpAndSettle();
    expect(find.textContaining('No matches.'), findsOneWidget);
    fake.extra['GET /api/activities'] = {'data': [club, {...club, 'schoolId': 's9', 'title': 'Hill choir'}]};
    await tester.tap(find.byTooltip('Switch profile'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Family · Hill Primary · Hill County'));
    await tester.pumpAndSettle();
    if (find.byType(FamilyClubsSportsScreen).evaluate().isEmpty) await openTab(tester, 'Clubs & Sports');
    expect(find.text('Chess club'), findsNothing);
    expect(find.text('Hill choir'), findsOneWidget);
    expect(fake.requests.lastWhere((r) => r.url.path == '/api/activities').headers['authorization'], 'Bearer tok-2');
  });

  testWidgets('APP-02 offline and server errors retry into empty and capped results', (tester) async {
    var tries = 0;
    final fake = FakeServer({
      'GET /api/home': (_) => {'data': {'children': []}},
      'GET /api/activities': (_) {
        if (++tries == 1) throw http.ClientException('offline');
        if (tries == 2) return http.Response('{}', 503);
        return {'data': []};
      },
      // Keep 500 expired events below the background isolate threshold under fake time.
      'GET /api/events': (_) => {'data': List.filled(500, {'school_id': 's1', 'status': 'published', 'starts_at': '2001-01-01T00:00:00Z'})},
    }, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Clubs & Sports');
    expect(find.textContaining('offline'), findsWidgets);
    for (final message in ['Please try again.', 'No clubs or teams in these results.']) {
      await tester.tap(find.descendant(of: find.byType(FamilyClubsSportsScreen), matching: find.text('Retry')));
      await tester.pumpAndSettle();
      expect(find.text(message), findsWidgets);
    }
    await tester.tap(find.text('Upcoming events'));
    await tester.pumpAndSettle();
    expect(find.textContaining('first 500'), findsOneWidget);
    expect(find.text('No upcoming events in these results.'), findsOneWidget);
  });

  testWidgets('APP-02 listings past the first page are loaded and filtered together', (tester) async {
    final offsets = <String?>[];
    final fake = FakeServer({
      'GET /api/home': (_) => {'data': {'children': []}},
      'GET /api/activities': (request) {
        final offset = request.url.queryParameters['offset'];
        offsets.add(offset);
        return offset == null
            ? {'data': [club], 'page': {'limit': 1, 'offset': 0, 'nextOffset': 1}}
            : {'data': [{...club, 'kind': 'sport', 'title': 'Track'}], 'page': {'limit': 1, 'offset': 1, 'nextOffset': null}};
      },
    }, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Clubs & Sports');
    expect(offsets, [null, '1']);
    expect(find.textContaining('may be incomplete'), findsNothing);
    await tester.tap(find.text('Teams only'));
    await tester.pumpAndSettle();
    expect(find.text('Track'), findsOneWidget);
    expect(find.text('Chess club'), findsNothing);
  });

  testWidgets('APP-02 a family opens a team\'s pages and game film, with nothing to edit', (tester) async {
    final opened = <Uri>[];
    final opener = TeamPagesScreen.opener;
    TeamPagesScreen.opener = (uri) async {
      opened.add(uri);
      return true;
    };
    addTearDown(() => TeamPagesScreen.opener = opener);
    final fake = FakeServer({
      'GET /api/home': (_) => {'data': {'children': []}},
      'GET /api/activities': (_) => {'data': [
            {...club, 'id': 'a1'},
            {...club, 'id': 'a2', 'kind': 'sport', 'title': 'Track'},
          ]},
      'GET /api/activities/a2/links': (_) => {'data': [
            {'service': 'maxpreps', 'name': 'MaxPreps', 'url': 'https://www.maxpreps.com/track'},
          ]},
      'GET /api/activities/a2/film': (_) => {'data': [
            {'title': 'Spring meet', 'url': 'https://www.hudl.com/video/1', 'event': 'Meet at Central'},
          ]},
    }, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Clubs & Sports');
    // Only the sport has the button; the club doesn't.
    expect(find.widgetWithText(OutlinedButton, 'MaxPreps & Hudl'), findsOneWidget);
    await tester.tap(find.widgetWithText(OutlinedButton, 'MaxPreps & Hudl'));
    await tester.pumpAndSettle();
    expect(find.text('Set the team pages'), findsNothing);
    expect(find.byType(TextField), findsNothing);
    await tester.tap(find.text('Track on MaxPreps'));
    await tester.tap(find.text('Spring meet'));
    await tester.pumpAndSettle();
    expect(opened.map((u) => u.toString()), ['https://www.maxpreps.com/track', 'https://www.hudl.com/video/1']);
    expect(fake.requests.where((r) => r.method != 'GET'), isEmpty);
    expect(fake.requests.where((r) => r.url.path.contains('/children') || r.url.path.contains('/students')), isEmpty);
  });

  testWidgets('APP-02 direct mount under a non-family profile makes no listing requests', (tester) async {
    final fake = FakeServer({});
    final app = await launch(tester, fake);
    fake.requests.clear();
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: FamilyClubsSportsScreen()))));
    await tester.pumpAndSettle();
    expect(find.byType(ChoiceChip), findsNothing);
    expect(fake.requests.where((r) => ['/api/activities', '/api/events'].contains(r.url.path)), isEmpty);
  });
}
