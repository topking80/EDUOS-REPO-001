// The bell in the app bar opens a person's notices, with or without an Alerts
// tab: a counselor's crisis alert is read there.
import 'package:eduos_mobile_branding/ui/screens/alerts_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now;

void main() {
  final notices = <String, Handler>{'GET /api/notifications': (_) => {'data': {'unread': 1, 'items': [
        {'id': 'n1', 'kind': 'wellbeing', 'title': 'Please check EduOS', 'body': 'A student needs a counselor.', 'created_at': now, 'read_at': null},
      ]}}};

  testWidgets('a role with no Alerts tab opens its notices from the bell', (tester) async {
    await launch(tester, FakeServer(notices, role: 'counselor'));
    await tester.tap(find.byTooltip('Alerts, 1 unread'));
    await tester.pumpAndSettle();
    expect(find.byType(AlertsScreen), findsOneWidget);
    expect(find.textContaining('A student needs a counselor.'), findsOneWidget);
  });

  testWidgets('during a live incident the bell stays off, so the safety screen stays in front', (tester) async {
    await launch(tester, FakeServer(notices, role: 'counselor', incidents: [
      {'id': 'i1', 'status': 'active', 'kind': 'lockdown', 'isDrill': true, 'schoolName': 'Maple Elementary', 'startedAt': now, 'message': 'Drill.'},
    ]));
    expect(tester.widget<IconButton>(find.ancestor(of: find.byIcon(Icons.notifications_none), matching: find.byType(IconButton))).onPressed, isNull);
  });
}
