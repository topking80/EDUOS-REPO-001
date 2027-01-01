// HSP-03b on the phone: a private-school administrator sees their school groups on Home,
// starts one, and adds or removes the school they are in now. Nobody else is offered the
// card, a viewer of a group is offered no change, and none of it is queued offline.
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'private_school_employees_test.dart' show bodyOf, fakeSchool, start, tap;

const path = '/api/private-school/operators';

Map<String, Object?> group(String id, String name, String role) =>
    {'operator_id': id, 'membership_id': 'm-$id', 'operator_name': name, 'role': role, 'operator_status': 'active'};
Map<String, Object?> member(String id, String name, String status) => {'association_id': 'a-$id', 'school_id': id, 'school_name': name, 'school_status': status};

void main() {
  testWidgets('the administrator sees their groups, and removes this school after confirming', (tester) async {
    final fake = fakeSchool('school_admin');
    fake.routes['GET /api/private-school/me'] = (_) => {'data': {'school': {'id': 'ps1', 'displayName': 'St. Anne Academy', 'status': 'active'}, 'role': 'school_admin', 'campus': null}};
    final schools = [member('ps1', 'St. Anne Academy', 'active'), member('ps2', 'St. Mark School', 'pending_verification')];
    fake.routes['GET $path'] = (_) => {'data': [group('op1', 'Northstar', 'operator_owner'), group('op2', 'Audit Group', 'group_auditor')]};
    fake.routes['GET $path/op1/schools'] = (_) => {'data': schools};
    fake.routes['GET $path/op2/schools'] = (_) => {'data': <Object>[]};
    fake.routes['DELETE $path/op1/schools/ps1'] = (_) {
      schools.removeAt(0);
      return {'data': {'ended': true, 'schoolId': 'ps1'}};
    };
    fake.routes['POST $path/op1/schools'] = (_) => http.Response('{"error":"school_already_associated"}', 409);
    await start(tester, fake);

    expect(find.text('School groups'), findsOneWidget);
    expect(find.text('Northstar · Owner'), findsOneWidget);
    expect(find.text('Audit Group · Auditor'), findsOneWidget);
    expect(find.text('St. Mark School · Waiting for verification'), findsOneWidget);
    expect(find.text('No schools yet.'), findsOneWidget);
    expect(find.textContaining('school to Audit Group'), findsNothing, reason: 'an auditor is offered no change');

    await tap(tester, find.text('Remove this school from Northstar'));
    await tap(tester, find.text('Cancel'));
    expect(fake.sent('DELETE', '$path/op1/schools/ps1'), isEmpty);
    await tap(tester, find.text('Remove this school from Northstar'));
    await tap(tester, find.text('Remove'));
    expect(fake.sent('DELETE', '$path/op1/schools/ps1'), hasLength(1));
    expect(find.text('Removed from the group.'), findsOneWidget);
    expect(find.text('St. Anne Academy · Verified'), findsNothing, reason: 'the list is read again');

    await tap(tester, find.text('Add this school to Northstar'));
    expect(bodyOf(fake.sent('POST', '$path/op1/schools').single), {'schoolId': 'ps1'});
    expect(find.text('This school is already in that group.'), findsOneWidget);
  });

  testWidgets('the administrator starts a group, and a short name is not sent', (tester) async {
    final fake = fakeSchool('school_admin');
    final groups = <Map<String, Object?>>[];
    fake.routes['GET $path'] = (_) => {'data': groups};
    fake.routes['GET $path/op1/schools'] = (_) => {'data': <Object>[]};
    fake.routes['POST $path'] = (_) {
      groups.add(group('op1', 'Northstar', 'operator_owner'));
      return {'data': {'operatorId': 'op1', 'membershipId': 'm-op1', 'role': 'operator_owner'}};
    };
    await start(tester, fake);
    expect(find.text('You don\'t belong to a school group.'), findsOneWidget);

    await tap(tester, find.text('Start a group'));
    await tester.enterText(find.widgetWithText(TextField, 'Organization\'s legal name'), ' Northstar Schools Inc. ');
    await tester.enterText(find.widgetWithText(TextField, 'Group name'), 'N');
    await tap(tester, find.text('Start group'));
    expect(fake.sent('POST', path), isEmpty);
    expect(find.text('Enter both names (2 characters or more).'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextField, 'Group name'), 'Northstar');
    await tap(tester, find.text('Start group'));
    expect(bodyOf(fake.sent('POST', path).single), {'legalName': 'Northstar Schools Inc.', 'displayName': 'Northstar'});
    expect(find.text('Northstar · Owner'), findsOneWidget);
  });

  testWidgets('a group whose schools can\'t be read offers no change', (tester) async {
    final fake = fakeSchool('school_admin');
    fake.routes['GET $path'] = (_) => {'data': [group('op1', 'Northstar', 'group_admin')]};
    fake.routes['GET $path/op1/schools'] = (_) => http.Response('{"error":"server_error"}', 500);
    await start(tester, fake);
    expect(find.text('Northstar · Group administrator'), findsOneWidget);
    expect(find.text('Couldn\'t load this group\'s schools.'), findsOneWidget);
    expect(find.textContaining('school to Northstar'), findsNothing);
    expect(find.textContaining('school from Northstar'), findsNothing);
  });

  for (final role in ['registrar', 'teacher', 'guardian']) {
    testWidgets('a $role never asks for school groups', (tester) async {
      final fake = fakeSchool(role);
      fake.routes['GET $path'] = (_) => {'data': [group('op1', 'Northstar', 'operator_owner')]};
      await start(tester, fake);
      expect(find.text('School groups'), findsNothing);
      expect(fake.requests.where((r) => r.url.path.startsWith(path)), isEmpty);
    });
  }

  testWidgets('the owner invites, cancels and removes people; a removal is confirmed first', (tester) async {
    final fake = fakeSchool('school_admin');
    fake.routes['GET $path'] = (_) => {'data': [group('op1', 'Northstar', 'operator_owner'), group('op2', 'Audit Group', 'group_auditor')]};
    fake.routes['GET $path/op1/schools'] = (_) => {'data': <Object>[]};
    fake.routes['GET $path/op2/schools'] = (_) => {'data': <Object>[]};
    final people = [
      {'membershipId': 'm1', 'name': 'Ona Owner', 'email': 'ona@north.test', 'role': 'operator_owner'},
      {'membershipId': 'm2', 'name': 'Gil Admin', 'email': 'gil@north.test', 'role': 'group_admin'},
    ];
    final invitations = [{'id': 'i1', 'email': 'new@north.test', 'role': 'group_auditor', 'expiresAt': '2030-01-01T00:00:00Z'}];
    fake.routes['GET $path/op1/people'] = (_) => {'data': {'people': people, 'invitations': invitations}};
    fake.routes['DELETE $path/op1/people/m2'] = (_) {
      people.removeLast();
      return {'data': {'removed': true}};
    };
    fake.routes['POST $path/op1/invitations/i1/revoke'] = (_) {
      invitations.clear();
      return {'data': {'revoked': true}};
    };
    fake.routes['POST $path/op1/invitations'] = (_) => {'data': {'link': '/app/#/private-school-group-invite/abc'}};
    await start(tester, fake);
    expect(fake.sent('GET', '$path/op2/people'), isEmpty, reason: 'only an owner asks who is in a group');

    await tap(tester, find.text('People in Northstar'));
    expect(find.text('Gil Admin · gil@north.test · Group administrator'), findsOneWidget);
    expect(find.text('new@north.test · Auditor · invited, not joined yet'), findsOneWidget);
    expect(find.text('Remove Ona Owner'), findsNothing);

    await tap(tester, find.text('Remove Gil Admin'));
    await tap(tester, find.text('Cancel'));
    expect(fake.sent('DELETE', '$path/op1/people/m2'), isEmpty);
    await tap(tester, find.text('Remove Gil Admin'));
    await tap(tester, find.text('Remove'));
    expect(fake.sent('DELETE', '$path/op1/people/m2'), hasLength(1));

    await tap(tester, find.text('Cancel invitation for new@north.test'));
    expect(fake.sent('POST', '$path/op1/invitations/i1/revoke'), hasLength(1));

    await tester.enterText(find.widgetWithText(TextField, 'Their email'), ' pat@north.test ');
    await tap(tester, find.text('Create invitation link'));
    expect(bodyOf(fake.sent('POST', '$path/op1/invitations').single), {'email': 'pat@north.test', 'role': 'group_admin'});
    expect(find.textContaining('/app/#/private-school-group-invite/abc'), findsOneWidget);
  });

  test('no group change is queued offline', () {
    const id = '11111111-2222-4333-8444-555555555555';
    expect(OfflineQueue.isQueueable('POST', path), isFalse);
    expect(OfflineQueue.isQueueable('POST', '$path/$id/schools'), isFalse);
    expect(OfflineQueue.isQueueable('DELETE', '$path/$id/schools/$id'), isFalse);
    expect(OfflineQueue.isQueueable('POST', '$path/$id/invitations'), isFalse);
    expect(OfflineQueue.isQueueable('DELETE', '$path/$id/people/$id'), isFalse);
  });

  testWidgets('a new group\'s names and an invitation email survive a reload', (tester) async {
    final fake = fakeSchool('school_admin');
    fake.routes['GET $path'] = (_) => {'data': [group('op1', 'Northstar', 'operator_owner')]};
    fake.routes['GET $path/op1/schools'] = (_) => {'data': <Object>[]};
    fake.routes['GET $path/op1/people'] = (_) => {'data': {'people': <Object>[], 'invitations': <Object>[]}};
    fake.routes['POST $path/op1/invitations'] = (_) => {'data': {'link': '/app/#/private-school-group-invite/abc'}};
    await start(tester, fake);
    await tap(tester, find.text('Start a group'));
    await tester.enterText(find.widgetWithText(TextField, 'Organization\'s legal name'), 'Southwind Inc.');
    await tap(tester, find.text('People in Northstar'));
    await tester.enterText(find.widgetWithText(TextField, 'Their email'), 'kim@south.test');

    tester.widget<RefreshIndicator>(find.ancestor(of: find.text('School groups'), matching: find.byType(RefreshIndicator)).first).onRefresh();
    await tester.pumpAndSettle();

    expect(find.text('Southwind Inc.'), findsOneWidget, reason: 'the new group\'s tile opens again with the name in it');
    await tap(tester, find.text('People in Northstar'));
    expect(find.text('kim@south.test'), findsOneWidget);
    await tap(tester, find.text('Create invitation link'));
    expect(bodyOf(fake.sent('POST', '$path/op1/invitations').single), {'email': 'kim@south.test', 'role': 'group_admin'});
    expect(find.text('kim@south.test'), findsNothing);
    expect(find.text('Southwind Inc.'), findsOneWidget, reason: 'sending one form leaves the other');
  });
}
