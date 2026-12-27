// PHOTO-01 on the phone: a principal can't lift a district rule; a guardian
// approves, withdraws and restores a child's photo.
import 'dart:convert';

import 'package:eduos_mobile_branding/ui/screens/student_photo.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, launch;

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
}
