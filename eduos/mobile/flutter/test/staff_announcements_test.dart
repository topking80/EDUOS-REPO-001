// A principal's post to all staff is read by staff who can't hold a conversation:
// under Messages, or under Alerts for a coach and a school officer.
import 'package:eduos_mobile_branding/ui/screens/alerts_screen.dart';
import 'package:eduos_mobile_branding/ui/screens/messages_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'operations_screens_test.dart' show FakeServer, Handler, launch, now, openTab;

void main() {
  final routes = <String, Handler>{
    'GET /api/comms/announcements': (_) => {'data': [
          {'id': 'an1', 'scope': 'school', 'title': 'Staff meeting', 'body': 'Library, 3 PM.', 'author_name': 'Pat Principal', 'created_at': now, 'read': false},
        ]},
    'POST /api/comms/announcements/an1/read': (_) => {'data': {'read': true}},
  };

  for (final (role, tab, screen) in [('nurse', 'Messages', MessagesScreen), ('coach', 'Alerts', AlertsScreen), ('sro', 'Alerts', AlertsScreen)]) {
    testWidgets('$role reads a post to staff under $tab and is offered no conversation', (tester) async {
      final fake = FakeServer(routes, role: role);
      await launch(tester, fake);
      await openTab(tester, tab);
      expect(find.byType(screen), findsOneWidget);
      expect(find.text('Library, 3 PM.'), findsOneWidget);
      expect(find.text('Conversations'), findsNothing);
      await tester.tap(find.text('Mark read'));
      await tester.pumpAndSettle();
      expect(fake.sent('POST', '/api/comms/announcements/an1/read'), hasLength(1));
      expect(fake.sent('GET', '/api/comms/threads'), isEmpty);
    });
  }
}
