// APP-03: a teacher's Clubs & Sports tab on the phone, matching what the web
// app's activitiesLiveView offers a teacher.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/core/format.dart';
import 'package:eduos_mobile_branding/ui/screens/clubs_sports_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/teacher_clubs_sports_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'teacher_screens_test.dart' show FakeServer, launch, openTab;

const team = 'ffffffff-0000-4000-8000-0000000000c1';
const club = 'ffffffff-0000-4000-8000-0000000000c2';
const game = 'ffffffff-0000-4000-8000-0000000000c3';
const slip = 'ffffffff-0000-4000-8000-0000000000c4';

Map<String, Object? Function(http.Request)> school({List<String> coachOf = const [team], bool director = false}) {
  final soon = DateTime.now().add(const Duration(days: 2)).toUtc().toIso8601String();
  final earlier = DateTime.now().subtract(const Duration(days: 1)).toUtc().toIso8601String();
  return {
    'GET /api/activities': (_) => {'data': [
          {'id': team, 'kind': 'sport', 'title': 'Varsity Soccer', 'description': 'Fall team', 'meetingDetails': 'Mon and Wed, 4 PM', 'status': 'published', 'memberCount': 18},
          {'id': club, 'kind': 'club', 'title': 'Chess Club', 'status': 'draft', 'memberCount': 0},
        ]},
    'GET /api/events': (_) => {'data': [
          {'id': game, 'activity_id': team, 'title': 'Practice', 'starts_at': earlier, 'ends_at': earlier, 'status': 'published'},
          {'id': 'e2', 'activity_id': team, 'title': 'Home game vs Central', 'starts_at': soon, 'ends_at': soon, 'venue': 'Field 1', 'status': 'published'},
        ]},
    'GET /api/sports/my-roles': (_) => {'data': {'athleticDirector': director, 'coachOf': coachOf}},
    'GET /api/commerce/status': (_) => {'data': {'enabled': false}},
  };
}

Future<void> openClubs(WidgetTester tester) => openTab(tester, 'Clubs & Sports');

void main() {
  test('a teacher has a native Clubs & Sports tab; a learner keeps their own screen', () {
    expect(tabsFor('teacher').where((t) => t.id == 'activities' && t.native), hasLength(1));
    expect(tabsFor('parent').where((t) => t.id == 'activities' && t.native), hasLength(1));
    expect(tabsFor('pupil').where((t) => t.id == 'activities' && t.native), hasLength(1));
  });

  testWidgets('a coach sees the school\'s clubs and teams, upcoming events and the tools for their own team', (tester) async {
    await launch(tester, FakeServer(school()));
    await openClubs(tester);
    expect(find.byType(TeacherClubsSportsScreen), findsOneWidget);
    expect(find.byType(ClubsSportsScreen), findsNothing);
    expect(find.text('Varsity Soccer'), findsOneWidget);
    expect(find.text('Chess Club'), findsOneWidget);
    expect(find.text('Draft'), findsOneWidget, reason: 'a teacher sees drafts, as on the web');
    expect(find.text('Home game vs Central'), findsOneWidget);
    expect(find.text('Paid tickets and live video are not enabled. No payment is collected here.'), findsOneWidget);
    expect(find.text('My teams'), findsOneWidget);
    expect(find.text('Scheduling & officials'), findsOneWidget);
    for (final label in ['Eligibility', 'Permission slips', 'Attendance', 'Physicals']) {
      expect(find.bySemanticsLabel('$label: Varsity Soccer'), findsOneWidget, reason: label);
      expect(find.bySemanticsLabel('$label: Chess Club'), findsNothing, reason: 'not their club: $label');
    }
    expect(find.bySemanticsLabel('MaxPreps & Hudl: Varsity Soccer'), findsOneWidget);
    expect(find.bySemanticsLabel('MaxPreps & Hudl: Chess Club'), findsNothing, reason: 'clubs have no team pages');

    await tester.tap(find.bySemanticsLabel('Attendance: Varsity Soccer'));
    await tester.pumpAndSettle();
    expect(find.text('Practice'), findsOneWidget);
    expect(find.text('Home game vs Central'), findsNothing, reason: 'attendance opens from the event\'s start');
  });

  testWidgets('a teacher who coaches nothing gets the list only: no team tools, no My teams', (tester) async {
    final fake = FakeServer({
      ...school(coachOf: const []),
      'GET /api/activities/$team/links': (_) => {'data': [
            {'service': 'hudl', 'name': 'Hudl', 'url': 'https://www.hudl.com/team/1'},
          ]},
    });
    await launch(tester, fake);
    await openClubs(tester);
    expect(find.text('Varsity Soccer'), findsOneWidget);
    expect(find.text('My teams'), findsNothing);
    expect(find.text('Scheduling & officials'), findsNothing);
    for (final label in ['Eligibility', 'Permission slips', 'Attendance', 'Physicals']) {
      expect(find.bySemanticsLabel('$label: Varsity Soccer'), findsNothing, reason: label);
    }
    // Anyone at the school reads the team pages; only the coach can change them.
    await tester.tap(find.bySemanticsLabel('MaxPreps & Hudl: Varsity Soccer'));
    await tester.pumpAndSettle();
    expect(find.text('Varsity Soccer on Hudl'), findsOneWidget);
    expect(find.text('Set the team pages'), findsNothing);
    expect(fake.requests.where((r) => r.method != 'GET'), isEmpty);
  });

  testWidgets('permission slips: sending asks first, sends the exact text, and an unconfirmed answer reads the list again', (tester) async {
    var answer = 'offline';
    final fake = FakeServer({
      ...school(),
      'GET /api/activities/$team/permission-slips': (_) => {'data': [
            {'id': slip, 'title': 'Away game at Central', 'dueOn': '2027-01-15', 'status': 'open',
             'summary': {'granted': 1, 'declined': 0, 'pending': 1},
             'learners': [
               {'studentId': 'k1', 'name': 'Ada Lovelace', 'decision': 'granted'},
               {'studentId': 'k2', 'name': 'Ben Ortiz', 'decision': 'pending'},
             ]},
          ]},
      'POST /api/activities/$team/permission-slips': (_) => switch (answer) {
            'offline' => throw http.ClientException('no network'),
            'refused' => http.Response('{"error":"due_date_in_past"}', 400),
            _ => {'data': {'id': 's2'}},
          },
      'POST /api/permission-slips/$slip/close': (_) => {'data': {'closed': true}},
    });
    await launch(tester, fake);
    await openClubs(tester);
    await tester.tap(find.bySemanticsLabel('Permission slips: Varsity Soccer'));
    await tester.pumpAndSettle();
    expect(find.text('Away game at Central'), findsOneWidget);
    expect(find.textContaining('1 given · 0 declined · 1 waiting'), findsOneWidget);

    // Nothing is sent until the form is complete.
    await tester.tap(find.text('Send permission slip'));
    await tester.pumpAndSettle();
    expect(find.text('Add a title, the details (10+ characters) and a due date.'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextField, 'Title'), 'Home tournament');
    await tester.enterText(find.widgetWithText(TextField, 'Details guardians will sign'), 'Saturday at the school field, 9 AM to 3 PM.');
    await tester.tap(find.text('Pick a due date'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    final reads = fake.sent('GET', '/api/activities/$team/permission-slips').length;

    // Cancelling the question sends nothing.
    await tester.tap(find.text('Send permission slip'));
    await tester.pumpAndSettle();
    expect(find.text('Send this slip to families?'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/activities/$team/permission-slips'), isEmpty);

    await tester.tap(find.text('Send permission slip'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    expect(find.text('We couldn\'t confirm whether that slip was saved. Check before trying again.'), findsOneWidget);
    expect(fake.sent('GET', '/api/activities/$team/permission-slips').length, greaterThan(reads), reason: 'it reads the list again');
    final sent = jsonDecode(fake.sent('POST', '/api/activities/$team/permission-slips').single.body) as Map<String, Object?>;
    expect(sent, {'title': 'Home tournament', 'body': 'Saturday at the school field, 9 AM to 3 PM.', 'dueOn': isoDate(DateTime.now())});

    answer = 'refused';
    await tester.tap(find.text('Send permission slip'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    expect(find.text('The due date has passed.'), findsOneWidget);
    expect(find.widgetWithText(TextField, 'Home tournament'), findsOneWidget, reason: 'a refused slip keeps what was typed');

    answer = 'ok';
    await tester.tap(find.text('Send permission slip'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    expect(find.text('Slip sent to families.'), findsOneWidget);
    expect(find.widgetWithText(TextField, 'Home tournament'), findsNothing);

    // Closing asks first.
    await tester.tap(find.bySemanticsLabel('Close slip: Away game at Central'));
    await tester.pumpAndSettle();
    expect(find.text('Guardians can no longer answer it.'), findsOneWidget);
    await tester.tap(find.text('Close slip'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/permission-slips/$slip/close'), hasLength(1));
    expect(find.text('Slip closed.'), findsOneWidget);
  });

  testWidgets('team pages: the coach saves a link, is told when it is on the wrong site, and takes one down only after asking', (tester) async {
    var refuse = false;
    final fake = FakeServer({
      ...school(),
      'GET /api/activities/$team/links': (_) => {'data': [
            {'service': 'hudl', 'name': 'Hudl', 'url': 'https://www.hudl.com/team/1'},
          ]},
      'GET /api/activities/$team/film': (_) => {'data': []},
      'PUT /api/activities/$team/links/maxpreps': (_) =>
          refuse ? http.Response('{"error":"link_must_be_on_that_service"}', 400) : {'data': {'service': 'maxpreps'}},
      'POST /api/activities/$team/links/hudl/remove': (_) => {'data': {'removed': true}},
    });
    await launch(tester, fake);
    await openClubs(tester);
    await tester.tap(find.bySemanticsLabel('MaxPreps & Hudl: Varsity Soccer'));
    await tester.pumpAndSettle();
    expect(find.text('Varsity Soccer on Hudl'), findsOneWidget);

    // An empty box with no link sends nothing.
    await tester.tap(find.bySemanticsLabel('Save MaxPreps link'));
    await tester.pumpAndSettle();
    expect(find.text('Paste the team page\'s link first.'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextField, 'MaxPreps team page'), 'https://www.maxpreps.com/team/1');
    await tester.tap(find.bySemanticsLabel('Save MaxPreps link'));
    await tester.pumpAndSettle();
    expect(find.text('Saved.'), findsOneWidget);
    expect(jsonDecode(fake.sent('PUT', '/api/activities/$team/links/maxpreps').single.body), {'url': 'https://www.maxpreps.com/team/1'});

    refuse = true;
    await tester.enterText(find.widgetWithText(TextField, 'MaxPreps team page'), 'https://example.com/team');
    await tester.tap(find.bySemanticsLabel('Save MaxPreps link'));
    await tester.pumpAndSettle();
    expect(find.text('Use a link on MaxPreps\'s site.'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextField, 'Hudl team page'), '');
    await tester.tap(find.bySemanticsLabel('Save Hudl link'));
    await tester.pumpAndSettle();
    expect(find.text('Take down the Hudl link?'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/activities/$team/links/hudl/remove'), isEmpty);
    await tester.tap(find.bySemanticsLabel('Save Hudl link'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Take down'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/activities/$team/links/hudl/remove'), hasLength(1));
    expect(find.text('Taken down.'), findsOneWidget);
  });

  testWidgets('eligibility: pass or fail by named rule; only the athletic director gets the certify step', (tester) async {
    final fake = FakeServer({
      ...school(),
      'GET /api/activities/$team/eligibility': (_) => {'data': {
            'policy': {'minCoursePercent': 70, 'minAttendancePercent': 90, 'windowDays': 30, 'physicalRule': 'block'},
            'students': [
              {'name': 'Ada Lovelace', 'jersey': 7, 'status': 'eligible', 'reasons': [], 'warnings': []},
              {'name': 'Ben Ortiz', 'status': 'not_eligible', 'reasons': [{'text': 'Below 70% in Math'}], 'warnings': []},
            ]}},
    });
    await launch(tester, fake);
    await openClubs(tester);
    await tester.tap(find.bySemanticsLabel('Eligibility: Varsity Soccer'));
    await tester.pumpAndSettle();
    expect(find.textContaining('at least 70% in every active course and 90% attendance over the last 30 days. A current physical is needed to play.'), findsOneWidget);
    expect(find.text('Ada Lovelace · #7'), findsOneWidget);
    expect(find.text('Below 70% in Math'), findsOneWidget);
    expect(find.text('Not eligible'), findsOneWidget);
    expect(find.text('Certify to the association'), findsNothing, reason: 'a coach who isn\'t the athletic director');
  });
}
