// APP-04: a principal's Clubs & Sports tab on the phone, matching what the web
// app's activitiesLiveView offers a school leader.
import 'dart:convert';

import 'package:eduos_mobile_branding/app/role_tabs.dart';
import 'package:eduos_mobile_branding/ui/screens/lead_clubs_sports.dart';
import 'package:eduos_mobile_branding/ui/screens/teacher_clubs_sports_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'teacher_clubs_sports_test.dart' show school, team, club;
import 'teacher_screens_test.dart' show FakeServer, launch, openTab;

const coach = 'ffffffff-0000-4000-8000-0000000000d1';
const visitor = 'ffffffff-0000-4000-8000-0000000000d2';
const director = 'ffffffff-0000-4000-8000-0000000000d3';
const cert = 'ffffffff-0000-4000-8000-0000000000d4';
const account = 'ffffffff-0000-4000-8000-0000000000d5';

Map<String, Object? Function(http.Request)> leadSchool() => {
      ...school(coachOf: const []),
      'GET /api/activities/$team/staff': (_) => {'data': [
            {'user_id': coach, 'name': 'Sam Okafor', 'home_school': 'Maple Elementary', 'visiting': false},
          ]},
      'GET /api/network/colleagues': (_) => {'data': {'colleagues': [
            {'user_id': coach, 'name': 'Sam Okafor', 'roles': ['teacher'], 'schools': [{'name': 'Maple Elementary'}]},
            {'user_id': visitor, 'name': 'Jo Park', 'roles': ['teacher'], 'schools': [{'name': 'Oak Middle'}]},
          ]}},
      'GET /api/schools/s1/athletic-directors': (_) => {'data': {
            'directors': [{'id': director, 'userId': coach, 'name': 'Sam Okafor'}],
            'candidates': [
              {'userId': coach, 'name': 'Sam Okafor', 'role': 'teacher'},
              {'userId': visitor, 'name': 'Jo Park', 'role': 'vice_principal'},
            ]}},
      'GET /api/volunteers': (_) => {'data': [
            {'id': cert, 'userId': 'v1', 'name': 'Pat Lee', 'expiresOn': '2027-06-30', 'expired': false, 'adultIdSeen': true},
            {'id': 'c-old', 'userId': 'v4', 'name': 'Old Helper', 'expiresOn': '2027-06-30', 'expired': false, 'adultIdSeen': false},
          ]},
      'GET /api/users': (_) => {'data': [
            {'id': 'v1', 'displayName': 'Pat Lee', 'status': 'active'},
            {'id': account, 'displayName': 'Robin Diaz', 'status': 'active'},
            {'id': 'v3', 'displayName': 'Closed Account', 'status': 'disabled'},
          ]},
    };

Future<void> openClubs(WidgetTester tester) async {
  await openTab(tester, 'Clubs & Sports');
  // Room for the whole tab, so the cards at its end are built.
  tester.view.physicalSize = const Size(800, 9000);
  await tester.pumpAndSettle();
}

Future<void> tapConfirm(WidgetTester tester, String action) async {
  await tester.tap(find.descendant(of: find.byType(AlertDialog), matching: find.text(action)));
  await tester.pumpAndSettle();
}

void main() {
  test('a principal (and so a vice principal) has a native Clubs & Sports tab, in the web\'s place after Transport', () {
    final ids = [for (final t in tabsFor('principal')) t.id];
    expect(tabsFor('principal').where((t) => t.id == 'activities' && t.native), hasLength(1));
    expect(ids.indexOf('activities'), ids.indexOf('transport') + 1);
    expect(tabsFor('vice_principal').any((t) => t.id == 'activities'), isTrue);
    expect(tabsFor('superintendent').any((t) => t.id == 'activities'), isFalse, reason: 'not this piece');
  });

  testWidgets('a principal gets every activity\'s tools, coaches, volunteers, athletic directors and ticketing', (tester) async {
    final fake = FakeServer(leadSchool(), role: 'principal');
    await launch(tester, fake);
    await openClubs(tester);
    expect(find.byType(TeacherClubsSportsScreen), findsOneWidget);
    for (final label in ['Permission slips', 'Attendance']) {
      expect(find.bySemanticsLabel('$label: Varsity Soccer'), findsOneWidget, reason: label);
      expect(find.bySemanticsLabel('$label: Chess Club'), findsOneWidget, reason: 'a principal runs every activity: $label');
    }
    expect(find.bySemanticsLabel('Physicals: Varsity Soccer'), findsOneWidget);
    expect(find.bySemanticsLabel('Coaches: Varsity Soccer'), findsOneWidget);
    expect(find.bySemanticsLabel('Advisors: Chess Club'), findsOneWidget);
    expect(find.bySemanticsLabel('Eligibility: Varsity Soccer'), findsNothing, reason: 'eligibility is the coach\'s and the athletic director\'s only');
    expect(find.text('Scheduling & officials'), findsOneWidget);
    expect(find.text('Ticketing & revenue'), findsOneWidget);
    expect(find.text('Trips and programs'), findsOneWidget);
    expect(find.text('Volunteers'), findsOneWidget);
    expect(find.text('Pat Lee'), findsOneWidget);
    expect(find.descendant(of: find.widgetWithText(ListTile, 'Pat Lee'), matching: find.text('Certified')), findsOneWidget);
    expect(find.descendant(of: find.widgetWithText(ListTile, 'Old Helper'), matching: find.text('Needs ID check')), findsOneWidget,
        reason: 'certified before the ID check (db/425)');
    expect(find.text('Athletic directors'), findsOneWidget);
    expect(fake.requests.where((r) => r.method != 'GET'), isEmpty);

    // Team pages: a principal can set them, as on the web.
    fake.routes['GET /api/activities/$team/links'] = (_) => {'data': []};
    await tester.tap(find.bySemanticsLabel('MaxPreps & Hudl: Varsity Soccer'));
    await tester.pumpAndSettle();
    expect(find.text('Set the team pages'), findsOneWidget);
  });

  testWidgets('coaches: assigning and removing each ask first and send exactly the assignment', (tester) async {
    final fake = FakeServer({
      ...leadSchool(),
      'POST /api/activities/$team/staff': (_) => {'data': {'id': 'x', 'coachProfile': true}},
      'POST /api/activities/$team/staff/$coach/end': (_) => {'data': {'ended': true}},
    }, role: 'principal');
    await launch(tester, fake);
    await openClubs(tester);
    await tester.tap(find.bySemanticsLabel('Coaches: Varsity Soccer'));
    await tester.pumpAndSettle();
    expect(find.text('Sam Okafor'), findsOneWidget, reason: 'already the coach, so not offered again');
    expect(find.bySemanticsLabel('Assign Sam Okafor'), findsNothing);

    await tester.tap(find.bySemanticsLabel('Assign Jo Park'));
    await tester.pumpAndSettle();
    await tapConfirm(tester, 'Cancel');
    expect(fake.sent('POST', '/api/activities/$team/staff'), isEmpty);
    await tester.tap(find.bySemanticsLabel('Assign Jo Park'));
    await tester.pumpAndSettle();
    await tapConfirm(tester, 'Assign');
    expect(jsonDecode(fake.sent('POST', '/api/activities/$team/staff').single.body), {'userId': visitor, 'staffRole': 'coach'});
    expect(find.text('Jo Park can now coach here from their coach profile.'), findsOneWidget);

    await tester.tap(find.bySemanticsLabel('Remove Sam Okafor'));
    await tester.pumpAndSettle();
    expect(find.text('They stay a teacher here.'), findsOneWidget);
    await tapConfirm(tester, 'Remove');
    expect(fake.sent('POST', '/api/activities/$team/staff/$coach/end'), hasLength(1));
  });

  testWidgets('a vice principal reads the coaches but cannot assign or remove them', (tester) async {
    final fake = FakeServer(leadSchool(), role: 'vice_principal');
    await launch(tester, fake);
    await openClubs(tester);
    await tester.tap(find.bySemanticsLabel('Coaches: Varsity Soccer'));
    await tester.pumpAndSettle();
    expect(find.text('Sam Okafor'), findsOneWidget);
    expect(find.text('Only the principal assigns coaches.'), findsOneWidget);
    expect(find.bySemanticsLabel('Remove Sam Okafor'), findsNothing);
    expect(find.text('Add a coach'), findsNothing);
    expect(fake.sent('GET', '/api/network/colleagues'), isEmpty);
  });

  testWidgets('athletic directors: naming sends the chosen person; removing asks first; the server\'s refusal is said in plain words', (tester) async {
    var named = 0;
    final fake = FakeServer({
      ...leadSchool(),
      'POST /api/schools/s1/athletic-directors': (_) =>
          ++named == 1 ? {'data': {'id': 'n'}} : http.Response('{"error":"already_athletic_director"}', 409),
      'POST /api/athletic-directors/$director/revoke': (_) => {'data': {'revoked': true}},
    }, role: 'principal');
    await launch(tester, fake);
    await openClubs(tester);
    await tester.tap(find.text('Name athletic director'));
    await tester.pumpAndSettle();
    expect(find.text('Choose a staff member first.'), findsOneWidget);
    expect(fake.sent('POST', '/api/schools/s1/athletic-directors'), isEmpty);

    await tester.tap(find.byType(DropdownButtonFormField<String>).last);
    await tester.pumpAndSettle();
    expect(find.text('Sam Okafor (teacher)'), findsNothing, reason: 'already named');
    await tester.tap(find.text('Jo Park (vice principal)').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Name athletic director'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/schools/s1/athletic-directors').single.body), {'userId': visitor});
    expect(find.text('Athletic director named.'), findsOneWidget);

    // The list read again still offers them (another device named them first): the server's refusal is shown.
    await tester.tap(find.byType(DropdownButtonFormField<String>).last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Jo Park (vice principal)').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Name athletic director'));
    await tester.pumpAndSettle();
    expect(find.text('Already an athletic director.'), findsOneWidget);

    await tester.tap(find.bySemanticsLabel('Remove Sam Okafor as athletic director'));
    await tester.pumpAndSettle();
    await tapConfirm(tester, 'Cancel');
    expect(fake.sent('POST', '/api/athletic-directors/$director/revoke'), isEmpty);
    await tester.tap(find.bySemanticsLabel('Remove Sam Okafor as athletic director'));
    await tester.pumpAndSettle();
    await tapConfirm(tester, 'Remove');
    expect(fake.sent('POST', '/api/athletic-directors/$director/revoke'), hasLength(1));
  });

  testWidgets('volunteers: certifying needs an account, a date and the photo ID box; an answer that never came says so and reads the list again', (tester) async {
    final fake = FakeServer({
      ...leadSchool(),
      'POST /api/volunteers/certifications': (_) => http.Response('{"error":"internal_error"}', 503),
      'POST /api/volunteers/certifications/$cert/end': (_) => {'data': {'id': cert}},
      'GET /api/volunteers/access-log': (_) => {'data': []},
    }, role: 'principal');
    await launch(tester, fake);
    await openClubs(tester);
    await tester.tap(find.text('Certify'));
    await tester.pumpAndSettle();
    expect(find.text('Choose a volunteer account and the date the certification ends.'), findsOneWidget);

    await tester.tap(find.widgetWithText(DropdownButtonFormField<String>, 'Volunteer account'));
    await tester.pumpAndSettle();
    expect(find.text('Closed Account'), findsNothing, reason: 'only active accounts');
    await tester.tap(find.text('Robin Diaz').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Certified until: pick a date'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Certify'));
    await tester.pumpAndSettle();
    expect(find.text('See the volunteer\'s photo ID and tick the box first.'), findsOneWidget);
    expect(fake.sent('POST', '/api/volunteers/certifications'), isEmpty, reason: 'nothing is sent until the box is ticked');
    await tester.tap(find.widgetWithText(CheckboxListTile, 'I saw photo ID showing this volunteer is an adult'));
    await tester.pumpAndSettle();
    final reads = fake.sent('GET', '/api/volunteers').length;
    await tester.tap(find.text('Certify'));
    await tester.pumpAndSettle();
    final body = jsonDecode(fake.sent('POST', '/api/volunteers/certifications').single.body) as Map;
    expect(body.keys, unorderedEquals(['userId', 'expiresOn', 'adultIdSeen']), reason: 'the server refuses any other field; no birth date or ID details');
    expect(body['userId'], account);
    expect(body['adultIdSeen'], isTrue);
    expect(find.text('We couldn\'t confirm whether that certification was saved. Check before trying again.'), findsOneWidget);
    expect(fake.sent('GET', '/api/volunteers').length, reads + 1);

    await tester.tap(find.bySemanticsLabel('End certification: Pat Lee'));
    await tester.pumpAndSettle();
    await tapConfirm(tester, 'End certification');
    expect(fake.sent('POST', '/api/volunteers/certifications/$cert/end'), hasLength(1));

    await tester.tap(find.text('Who opened rosters'));
    await tester.pumpAndSettle();
    expect(find.text('No volunteer has opened a roster yet.'), findsOneWidget);
  });

  testWidgets('a teacher gets none of the school leader\'s parts and never asks for them', (tester) async {
    final fake = FakeServer(leadSchool());
    await launch(tester, fake);
    await openClubs(tester);
    expect(find.byType(TeacherClubsSportsScreen), findsOneWidget);
    expect(find.byType(VolunteersCard), findsNothing);
    expect(find.byType(AthleticDirectorsCard), findsNothing);
    expect(find.bySemanticsLabel('Coaches: Varsity Soccer'), findsNothing);
    expect(find.bySemanticsLabel('Permission slips: Chess Club'), findsNothing);
    expect(find.text('Ticketing & revenue'), findsNothing);
    for (final path in ['/api/volunteers', '/api/users', '/api/schools/s1/athletic-directors', '/api/activities/$team/staff', '/api/activities/$club/staff']) {
      expect(fake.sent('GET', path), isEmpty, reason: path);
    }
  });
}
