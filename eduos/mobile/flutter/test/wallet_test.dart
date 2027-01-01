// APP-02: a family's wallet on the phone. A link is made with the chosen name and
// length, shown once, and turned off only after saying yes.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'leader_screens_test.dart' show FakeServer, launch;

const _me = {'userId': 'u-p', 'displayName': 'Pat Parent', 'role': 'parent', 'districtId': 'd1'};

void main() {
  testWidgets('a parent makes a share link and turns one off after confirming', (tester) async {
    final fake = FakeServer({
      'GET /api/me': (_) => _me,
      'GET /api/memberships': (_) => {'data': []},
      'GET /api/wallet': (_) => {'data': {'issuerReady': true, 'profile': 'Open Badges 3.0', 'credentials': [
            {'id': 'c1', 'title': 'Reading award', 'learner': 'Ava Lee', 'school': 'Maple', 'issuedAt': '2026-12-01', 'revoked': false, 'shares': [
              {'id': 's1', 'nameDisplay': 'initials', 'expiresAt': '2027-02-01', 'views': 2, 'state': 'active'},
            ]},
          ]}},
      'POST /api/wallet/credentials/c1/shares': (_) => {'data': {'url': 'https://school.example/verify/#d.t', 'note': 'Anyone with this link can see it.'}},
      'POST /api/wallet/shares/s1/revoke': (_) => {'data': {'id': 's1', 'revoked': true}},
    }, role: 'parent');
    await launch(tester, fake);
    tester.view.physicalSize = const Size(800, 4000);
    await tester.tap(find.byTooltip('Account'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Wallet'));
    await tester.pumpAndSettle();
    expect(find.text('Viewed 2 times'), findsOneWidget);

    await tester.tap(find.text('Make share link'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Make link'));
    await tester.pumpAndSettle();
    expect(fake.posts('/api/wallet/credentials/c1/shares').single.body, '{"nameDisplay":"initials","days":30}');
    expect(find.text('https://school.example/verify/#d.t'), findsOneWidget);
    await tester.tapAt(const Offset(5, 5)); // the link isn't lost to a stray tap
    await tester.pumpAndSettle();
    expect(find.text('https://school.example/verify/#d.t'), findsOneWidget);
    await tester.tap(find.text('Done'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Turn off'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(fake.posts('/api/wallet/shares/s1/revoke'), isEmpty);
    await tester.tap(find.text('Turn off'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Turn off'));
    await tester.pumpAndSettle();
    expect(fake.posts('/api/wallet/shares/s1/revoke'), hasLength(1));
  });
}
