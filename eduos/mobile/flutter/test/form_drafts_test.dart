// A reload rebuilds everything under a screen's Loader. What a person has typed
// or picked in a form stays, and is gone once sent or once they leave.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'leader_screens_test.dart' as leader;
import 'operations_screens_test.dart' show FakeServer, launch;

const _requests = '/api/support/requests';

/// What pulling the list down does, for the screen that holds [inside].
Future<void> _reload(WidgetTester tester, Finder inside) async {
  tester.widget<RefreshIndicator>(find.ancestor(of: inside, matching: find.byType(RefreshIndicator)).first).onRefresh();
  await tester.pumpAndSettle();
}

/// From the Account screen.
Future<void> _openHelp(WidgetTester tester) async {
  final row = find.text('Help requests');
  await tester.scrollUntilVisible(row, 150, scrollable: find.descendant(of: find.byType(ListView).last, matching: find.byType(Scrollable)).first);
  await tester.ensureVisible(row);
  await tester.pumpAndSettle();
  await tester.tap(row);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('an announcement being typed survives a reload and is gone once posted', (tester) async {
    final fake = leader.FakeServer({
      'POST /api/comms/announcements': (_) => {'data': {'recipients': 380}},
    });
    await leader.launch(tester, fake);
    final title = find.widgetWithText(TextField, 'Title');
    Future<void> show() async {
      await tester.scrollUntilVisible(title, 300, scrollable: find.byType(Scrollable).first);
      await tester.pumpAndSettle();
    }

    await show();
    await tester.enterText(title, 'Picture day');
    await tester.enterText(find.widgetWithText(TextField, 'Message'), 'Friday, wear a smile.');
    await _reload(tester, title);
    await show();
    expect(find.text('Picture day'), findsOneWidget);
    expect(find.text('Friday, wear a smile.'), findsOneWidget);

    await tester.ensureVisible(find.text('Post'));
    await tester.tap(find.text('Post'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.posts('/api/comms/announcements').single.body)['title'], 'Picture day');
    await show();
    expect(find.text('Picture day'), findsNothing);
  });

  testWidgets('a help request keeps its words and choices through a reload, but not after leaving', (tester) async {
    final fake = FakeServer({
      'GET /api/memberships': (_) => {'data': <Object?>[]},
      'GET $_requests': (_) => {'data': <Object?>[]},
    }, role: 'teacher');
    await launch(tester, fake);
    await tester.tap(find.byTooltip('Account'));
    await tester.pumpAndSettle();
    await _openHelp(tester);
    await tester.tap(find.byType(DropdownButton<String>).first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Something is broken').last);
    await tester.pumpAndSettle();
    final subject = find.widgetWithText(TextField, 'Short title');
    await tester.enterText(subject, 'Projector');
    await _reload(tester, subject);
    expect(find.text('Projector'), findsOneWidget);
    expect(find.text('Something is broken'), findsOneWidget);

    await tester.pageBack();
    await tester.pumpAndSettle();
    await _openHelp(tester);
    expect(find.text('Projector'), findsNothing);
    expect(find.text('Something is broken'), findsNothing);
  });
}
