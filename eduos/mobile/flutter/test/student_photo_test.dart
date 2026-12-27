// PHOTO-01 on the phone: a principal can't lift a district rule; a guardian
// approves, withdraws and restores a child's photo; an adult confirms and
// withdraws their own, and it shows where a pass is checked and on the bus card.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/account_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/alerts_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/arrival_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/student_photo.dart';
import 'package:eduos_mobile_branding/ui/screens/time_capsule/history_widgets.dart' show HistoryPhotoView;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, launch, now;

Future<void> push(WidgetTester tester, Widget screen) async {
  tester.state<NavigatorState>(find.byType(Navigator).first).push(MaterialPageRoute<void>(builder: (_) => screen));
  await tester.pumpAndSettle();
}

Future<void> press(WidgetTester tester, Finder what) async {
  await tester.tap(what);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('a principal sets their school\'s rules and cannot lift the district\'s', (tester) async {
    final fake = FakeServer({
      'GET /api/student-photos/settings': (_) => {'data': {'enabled': true, 'storageReady': true, 'canEdit': false}},
      'GET /api/student-photos/restrictions': (_) => {'data': {'restrictions': [{'schoolId': null, 'place': 'run'}]}},
      'PUT /api/student-photos/restrictions': (_) => {'data': {}},
    }, role: 'principal');
    await launch(tester, fake);
    await push(tester, const PhotoRulesScreen());
    final locked = tester.widget<CheckboxListTile>(find.widgetWithText(CheckboxListTile, 'Don\'t show to bus drivers (set by the district)'));
    expect((locked.value, locked.onChanged), (true, null));
    expect(find.byType(SwitchListTile), findsNothing);
    await press(tester, find.text('Don\'t show at pick-up'));
    expect(jsonDecode(fake.sent('PUT', '/api/student-photos/restrictions').single.body), {'place': 'pickup', 'on': true});
  });

  testWidgets('a guardian approves a new photo, then withdraws and restores it', (tester) async {
    var approved = false, withdrawn = false;
    final fake = FakeServer({
      'GET /api/students/k1/profile-photo': (_) => {
            'data': approved
                ? {'approved': {'assetId': 'a1'}, 'canDecide': true}
                : {'pending': {'assetId': 'a1', 'alt': 'Ava smiling'}, 'canDecide': true}
          },
      'GET /api/students/k1/profile-photo/withdrawal': (_) => {'data': {'withdrawn': withdrawn}},
      'POST /api/students/k1/profile-photo/decision': (_) {
        approved = true;
        return {'data': {'status': 'approved'}};
      },
      'PUT /api/students/k1/profile-photo/withdrawal': (r) {
        withdrawn = (jsonDecode(r.body) as Map)['withdrawn'] as bool;
        return {'data': {}};
      },
    }, role: 'parent');
    await launch(tester, fake);
    await push(tester, const Scaffold(body: FamilyPhotoBlock(studentId: 'k1', name: 'Ava')));
    await press(tester, find.text('Approve photo of Ava'));
    await press(tester, find.text('Withdraw Ava\'s photo'));
    expect(fake.sent('PUT', '/api/students/k1/profile-photo/withdrawal'), isEmpty);
    await press(tester, find.text('Withdraw photo'));
    expect(withdrawn, true);
    await press(tester, find.text('Show Ava\'s photo to staff again'));
    expect(withdrawn, false);
  });

  testWidgets('an adult opens Account from the notice, confirms their photo, then withdraws it', (tester) async {
    Map<String, Object?>? approved, pending = {'assetId': 'a1', 'alt': 'Short grey hair'};
    final fake = FakeServer({
      'GET /api/notifications': (_) => {'data': {'unread': 1, 'items': [
            {'id': 'n1', 'kind': 'system', 'title': 'Please check EduOS', 'body': 'Open EduOS to review an item.', 'ref_type': 'user_photo_missing', 'created_at': now, 'read_at': null},
          ]}},
      'GET /api/memberships': (_) => {'data': <Object>[]},
      'GET /api/student-photos/settings': (_) => {'data': {'enabled': true}},
      'GET /api/users/u1/profile-photo': (_) => {'data': {'approved': approved, 'pending': pending, 'canUpload': true, 'canWithdraw': approved != null}},
      'POST /api/users/u1/profile-photo/decision': (_) {
        approved = pending;
        pending = null;
        return {'data': {'status': 'approved'}};
      },
      'POST /api/users/u1/profile-photo/withdraw': (_) {
        approved = null;
        return {'data': {'withdrawn': true}};
      },
    }, role: 'counselor');
    await launch(tester, fake);
    await push(tester, const Scaffold(body: AlertsScreen()));
    await press(tester, find.text('Please check EduOS'));
    expect(find.byType(AccountScreen), findsOneWidget);
    await press(tester, find.text('Use this photo'));
    expect(jsonDecode(fake.sent('POST', '/api/users/u1/profile-photo/decision').single.body), {'decision': 'approve'});
    await press(tester, find.text('Withdraw my photo'));
    expect(fake.sent('POST', '/api/users/u1/profile-photo/withdraw'), isEmpty);
    await press(tester, find.text('Withdraw photo'));
    expect(fake.sent('POST', '/api/users/u1/profile-photo/withdraw'), hasLength(1));
    expect(find.text('To add one, open Account on the EduOS website.'), findsOneWidget);
  });

  for (final (role, on) in [('pupil', true), ('counselor', false)]) {
    testWidgets('no photo card on Account for a $role when the district\'s photos are ${on ? 'on' : 'off'}', (tester) async {
      final fake = FakeServer({
        'GET /api/memberships': (_) => {'data': <Object>[]},
        'GET /api/student-photos/settings': (_) => {'data': {'enabled': on}},
        'GET /api/users/u1/profile-photo': (_) => {'data': {'approved': null, 'pending': null, 'canUpload': role != 'pupil', 'canWithdraw': false}},
      }, role: role);
      await launch(tester, fake);
      await push(tester, const AccountScreen());
      expect(find.text('Screens and privacy'), findsOneWidget);
      expect(find.text('Your profile photo'), findsNothing);
      expect(fake.sent('GET', '/api/users/u1/profile-photo'), role == 'pupil' ? isEmpty : isNotEmpty);
    });
  }

  testWidgets('a family sees the driver\'s photo only when the server sends one', (tester) async {
    Map<String, Object?> rider(String id, String name, Object? photo) => {
          'id': id, 'display_name': name, 'direction': 'am', 'status': 'expected', 'route_name': 'North', 'bus_label': 'Bus 12',
          'stop_name': 'Oak St', 'run_id': 'r1', 'events': <Object>[], 'driverPhoto': photo,
        };
    final fake = FakeServer({
      'GET /api/transport/today': (_) => {'data': {'riders': [rider('k1', 'Ava', {'assetId': 'd1', 'alt': 'Dana in a blue jacket'}), rider('k2', 'Ben', null)]}},
    }, role: 'parent');
    await launch(tester, fake);
    await push(tester, const Scaffold(body: ArrivalScreen()));
    expect(find.text('Driving this run now'), findsOneWidget);
    expect(find.byWidgetPredicate((w) => w is HistoryPhotoView && w.photo.label == 'Dana in a blue jacket'), findsOneWidget);
  });
}
