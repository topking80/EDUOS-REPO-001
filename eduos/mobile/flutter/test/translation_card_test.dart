// I18N-01: a guardian's own translation setup on Account: shown, turned off
// only after confirming, and never shown as off when it didn't load.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'leader_screens_test.dart' show FakeServer, launch;

const _me = {'userId': 'u-p', 'displayName': 'Pat Parent', 'role': 'parent', 'districtId': 'd1'};

Future<void> _account(WidgetTester tester, FakeServer fake) async {
  await launch(tester, fake);
  tester.view.physicalSize = const Size(800, 4000);
  await tester.tap(find.byTooltip('Account'));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('a parent sees each child\'s setting and turns one off after confirming', (tester) async {
    final fake = FakeServer({
      'GET /api/me': (_) => _me,
      'GET /api/memberships': (_) => {'data': []},
      'GET /api/me/translation': (_) => {'data': [
            {'studentId': 'c1', 'student': 'Alice', 'enabled': true, 'language': 'es'},
            {'studentId': 'c2', 'student': 'Ben', 'enabled': false, 'language': null},
          ]},
      'POST /api/me/translation/c1/off': (_) => {'data': {'studentId': 'c1', 'enabled': false}},
    }, role: 'parent');
    await _account(tester, fake);
    expect(find.text('Alice: On, Spanish'), findsOneWidget);
    expect(find.text('Ben: Off'), findsOneWidget);
    expect(find.textContaining('Translation isn\'t available yet.'), findsOneWidget);

    await tester.tap(find.text('Turn off'));
    await tester.pumpAndSettle();
    expect(find.text('Only the school can turn it back on.'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(fake.posts('/api/me/translation/c1/off'), isEmpty);

    await tester.tap(find.text('Turn off'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Turn off'));
    await tester.pumpAndSettle();
    expect(fake.posts('/api/me/translation/c1/off'), hasLength(1));
    expect(find.text('Turned off.'), findsOneWidget);
  });

  testWidgets('a setup that fails to load says so, not that it is off', (tester) async {
    final fake = FakeServer({
      'GET /api/me': (_) => _me,
      'GET /api/memberships': (_) => {'data': []},
    }, role: 'parent');
    await _account(tester, fake);
    expect(find.text('Couldn\'t load your translation setup.'), findsOneWidget);
    expect(find.text('Turn off'), findsNothing);
    expect(find.textContaining(': Off'), findsNothing);
  });
}
