import 'package:eduos_mobile_branding/core/models.dart';
import 'package:eduos_mobile_branding/ui/screens/account_screen.dart';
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
  final search = find.byKey(const Key('guide-search'));

  testWidgets('Teacher searches the title and steps locally before manual preview', (tester) async {
    final fake = _server();
    await launch(tester, fake);
    await _account(tester);
    fake.requests.clear();
    await tester.ensureVisible(search);
    for (final query in [' ACCESSIBILITY ', 'Contrast', 'open help', '  ACCESSIBILITY   motion ', 'motion accessibility', 'display   HELP']) {
      await tester.enterText(search, query);
      await tester.pumpAndSettle();
      expect(find.text('1 guide'), findsOneWidget);
      expect(find.text('Preview steps'), findsOneWidget);
      expect(find.text('Start'), findsNothing);
    }
    await tester.enterText(search, 'motion unknown');
    await tester.pumpAndSettle();
    expect(find.text('No matching guides'), findsOneWidget);
    expect(find.text('Preview steps'), findsNothing);
    await tester.enterText(search, '   ');
    await tester.pumpAndSettle();
    expect(find.text('1 guide'), findsOneWidget);
    expect(find.text('Preview steps'), findsOneWidget);
    expect(find.text('Start'), findsNothing);
    await tester.enterText(search, 'missing topic');
    await tester.pumpAndSettle();
    expect(find.text('No matching guides'), findsOneWidget);
    expect(find.text('Preview steps'), findsNothing);
    expect(find.textContaining('Web guide v1'), findsNothing);
    final clear = find.byTooltip('Clear guide search');
    await tester.ensureVisible(clear);
    await tester.tap(clear);
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(search).controller!.text, isEmpty);
    await _tap(tester, 'Preview steps');
    expect(find.text('Start'), findsOneWidget);
    expect(find.textContaining('Step 1 of 2'), findsNothing);
    expect(fake.requests, isEmpty);
  });

  testWidgets('Replacing the teacher resets search and removing eligibility hides it', (tester) async {
    final app = await launch(tester, _server());
    await _account(tester);
    Future<void> replace(Json changes) async {
      app.me = Me.fromJson({..._teacher, ...changes});
      tester.element(find.byType(AccountScreen)).markNeedsBuild();
      await tester.pumpAndSettle();
    }

    await tester.enterText(search, 'missing topic');
    await tester.pumpAndSettle();
    expect(find.text('No matching guides'), findsOneWidget);
    await replace({'schoolId': 's2', 'userId': 'other'});
    expect(tester.widget<TextField>(search).controller!.text, isEmpty);
    expect(find.text('Preview steps'), findsOneWidget);
    for (final changes in <Json>[{'membershipRole': 'parent'}, {'role': 'parent'}, {'helpGuideVersion': 2}]) {
      await replace(changes);
      expect(search, findsNothing);
      expect(find.text('Preview steps'), findsNothing);
      await replace({});
      expect(search, findsOneWidget);
    }
  });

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

  testWidgets('Teacher Help explains requests without opening one or requiring a guide', (tester) async {
    final fake = _server({'helpGuideVersion': null});
    const path = '/api/support/requests';
    fake.routes['GET $path'] = (_) => {'data': <Object?>[]};
    await launch(tester, fake);
    await _account(tester);
    final intro = find.textContaining('To contact support, open Help requests');
    expect(intro, findsOneWidget);
    expect(find.textContaining('Leave out student names'), findsOneWidget);
    expect(search, findsNothing);
    expect(fake.requests.where((r) => r.url.path.startsWith(path)), isEmpty);

    await _tap(tester, 'Help requests');
    expect(find.text('My requests'), findsOneWidget);
    expect(fake.requests.where((r) => r.url.path == path && r.method == 'GET'), hasLength(1));
    expect(fake.posts(path), isEmpty);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.byType(AccountScreen), findsOneWidget);
  });

  testWidgets('Teacher orientation follows the current district profile', (tester) async {
    final fake = _server();
    final app = await launch(tester, fake);
    await _account(tester);
    final intro = find.textContaining('To contact support, open Help requests');
    expect(intro, findsOneWidget);
    fake.requests.clear();
    for (final change in <Json>[
      {'membershipRole': 'parent'}, {'role': 'parent'}, {'tenantKind': 'private_school'},
      {'role': 'pupil', 'membershipRole': 'pupil'},
    ]) {
      app.me = Me.fromJson({..._teacher, ...change});
      tester.element(find.byType(AccountScreen)).markNeedsBuild();
      await tester.pumpAndSettle();
      expect(intro, findsNothing);
      expect(search, findsNothing);
      if (change['role'] == 'pupil') {
        expect(find.text('Help requests'), findsNothing);
      } else {
        expect(find.text('Help requests'), findsOneWidget);
      }
    }
    expect(fake.requests.where((r) => r.url.path.startsWith('/api/support/')), isEmpty);
  });

  testWidgets('ordinary teacher Help stays available without a version', (tester) async {
    await launch(tester, _server({'helpGuideVersion': null}));
    await _account(tester);
    expect(search, findsNothing);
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
