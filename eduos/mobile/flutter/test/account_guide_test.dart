import 'package:eduos_mobile_branding/core/models.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'leader_screens_test.dart' show FakeServer, launch;

const _teacher = <String, Object?>{
  'userId': 'u-test', 'role': 'teacher', 'membershipRole': 'teacher', 'schoolId': 's1',
  'districtId': 'd1', 'helpGuideVersion': 1, 'displayName': 'Example Teacher',
};

FakeServer _server([Json changes = const {}]) => FakeServer({
  'GET /api/me': (_) => {..._teacher, ...changes},
  'GET /api/memberships': (_) => {'data': []},
}, role: 'teacher');

Future<void> _account(WidgetTester tester) async {
  await tester.tap(find.byTooltip('Account'));
  await tester.pumpAndSettle();
  await tester.scrollUntilVisible(find.text('Help requests'), 350, scrollable: find.byType(Scrollable).first);
}

Future<void> _tap(WidgetTester tester, String label) async {
  await tester.ensureVisible(find.text(label));
  await tester.tap(find.text(label));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('Account Help previews the Web steps, cancels and plays manually with no requests', (tester) async {
    final fake = _server();
    await launch(tester, fake);
    await _account(tester);
    fake.requests.clear();
    await _tap(tester, 'Preview steps');
    expect(find.textContaining('1. Open Help in Account.'), findsOneWidget);
    expect(find.textContaining('2. Choose Display'), findsOneWidget);
    await _tap(tester, 'Cancel');
    expect(find.text('Start'), findsNothing);
    await _tap(tester, 'Preview steps');
    await _tap(tester, 'Start');
    expect(find.textContaining('Step 1 of 2'), findsOneWidget);
    await _tap(tester, 'Next');
    expect(find.textContaining('Step 2 of 2'), findsOneWidget);
    await _tap(tester, 'Back');
    expect(find.textContaining('Step 1 of 2'), findsOneWidget);
    await _tap(tester, 'Stop');
    await _tap(tester, 'Preview steps');
    Focus.of(tester.element(find.text('Start'))).requestFocus();
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.text('Preview steps'), findsOneWidget);
    expect(fake.requests, isEmpty);
  });

  testWidgets('ordinary teacher Help stays available without a version', (tester) async {
    await launch(tester, _server({'helpGuideVersion': null}));
    await _account(tester);
    expect(find.text('Preview steps'), findsNothing);
  });

  testWidgets('queued Start rechecks profile, release and incident before acting', (tester) async {
    final fake = _server();
    final app = await launch(tester, fake);
    await _account(tester);
    final original = app.me;
    for (final change in <Json>[
      {'role': 'pupil'}, {'membershipRole': 'parent'}, {'schoolId': 's2'}, {'districtId': 'd2'},
      {'helpGuideVersion': 2}, {'userId': 'other'}, {'tenantKind': 'homeschool'},
    ]) {
      await _tap(tester, 'Preview steps');
      final start = tester.widget<OutlinedButton>(find.widgetWithText(OutlinedButton, 'Start')).onPressed!;
      app.me = Me.fromJson({..._teacher, ...change});
      start();
      await tester.pumpAndSettle();
      expect(find.text('Next'), findsNothing);
      app.me = original;
    }
    await _tap(tester, 'Preview steps');
    fake.incidents = [{'id': 'example', 'status': 'active', 'kind': 'evacuate', 'isDrill': true}];
    await app.refreshStatus();
    await tester.pumpAndSettle();
    expect(find.text('Start'), findsNothing);
    expect(find.text('Preview steps'), findsNothing);
  });
}
