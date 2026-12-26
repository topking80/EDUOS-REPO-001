// ATH-07: a learner sees their own sports physical status on the phone.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, launch, openTab;

void main() {
  testWidgets('a learner on hold sees only that they are not cleared', (tester) async {
    tester.view.physicalSize = const Size(400, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await launch(tester, FakeServer({
      'GET /api/activities': (_) => {'data': []},
      'GET /api/events': (_) => {'data': []},
      'GET /api/my/sports-clearance': (_) => {
            'data': [
              {'status': 'not_cleared', 'clearedOn': '2026-09-01', 'expiresOn': '2027-09-01'}
            ]
          },
    }, role: 'pupil'));
    await openTab(tester, 'Clubs & Sports');
    expect(find.text('Not cleared'), findsOneWidget);
    expect(find.text('Expires 2027-09-01'), findsOneWidget);
    expect(find.text('The school nurse or athletic trainer will tell you when you may play.'), findsOneWidget);
  });
}
