// HSP-10 reminders on the phone: a staff member's private-school Home shows their own
// neutral notices, marks one read and opens their records from it; an empty or refused
// list shows no card; a guardian never asks; marking read is never queued offline.
import 'package:eduos_mobile_branding/core/offline_queue.dart';
import 'package:eduos_mobile_branding/ui/widgets.dart' show SectionCard;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'private_school_employees_test.dart' show fakeSchool, start, tap;

const path = '/api/private-school/notices';

Map<String, Object?> notice(String id, {String? readAt}) => {
      'id': id, 'title': 'Please check EduOS', 'body': 'Open EduOS to see an item that needs attention.',
      'refType': 'employee_credential', 'refId': 'c5', 'createdAt': '2026-12-20T15:00:00Z', 'readAt': readAt,
    };

void main() {
  testWidgets('a teacher sees their notices, marks one read and opens My record', (tester) async {
    final fake = fakeSchool('teacher');
    final mine = [notice('n2'), notice('n1', readAt: '2026-12-21T15:00:00Z')];
    fake.routes['GET $path'] = (_) => {'data': mine};
    fake.routes['POST $path/n2/read'] = (_) {
      mine.first['readAt'] = '2026-12-24T15:00:00Z';
      return {'data': mine.first};
    };
    await start(tester, fake);

    expect(find.text('Notices'), findsOneWidget);
    expect(find.text('Please check EduOS'), findsNWidgets(2));
    expect(find.textContaining('Open EduOS to see an item that needs attention.'), findsNWidgets(2));
    expect(find.text('Read'), findsOneWidget);
    expect(find.text('Mark read'), findsOneWidget);
    final card = find.ancestor(of: find.text('Notices'), matching: find.byType(SectionCard));
    expect(find.descendant(of: card, matching: find.textContaining(RegExp('licen|first aid|cpr|Grace|Hall|expir', caseSensitive: false))), findsNothing,
        reason: 'no kind, name or reason in a notice');
    expect(fake.sent('GET', '/api/private-school/employees'), isEmpty, reason: 'a teacher can\'t be a manager, so the list isn\'t asked');

    final reads = fake.sent('GET', path).length;
    await tap(tester, find.text('Mark read'));
    expect(fake.sent('POST', '$path/n2/read'), hasLength(1));
    expect(find.text('Marked read.'), findsOneWidget);
    expect(fake.sent('GET', path), hasLength(reads + 1), reason: 'the list is read again');
    expect(find.text('Mark read'), findsNothing);
    expect(find.text('Read'), findsNWidgets(2));

    await tap(tester, find.text('Open Employee records').first);
    expect(find.text('What the school keeps about your credentials, contracts and first and last days. Only you, the school administrator and HR representatives see it.'), findsOneWidget);
  });

  testWidgets('the school administrator opens Staff records from a notice', (tester) async {
    final fake = fakeSchool('school_admin');
    fake.routes['GET $path'] = (_) => {'data': [notice('n3')]};
    await start(tester, fake);
    expect(find.text('Notices'), findsOneWidget);
    await tap(tester, find.text('Open Employee records'));
    expect(find.text('Only the school administrator and HR representatives see these. Opening someone else\'s record is logged.'), findsOneWidget);
  });

  for (final (name, reply) in <(String, Object)>[('empty', {'data': <Object>[]}), ('refused', http.Response('{"error":"not_allowed"}', 403))]) {
    testWidgets('no card for an $name list', (tester) async {
      final fake = fakeSchool('finance');
      fake.routes['GET $path'] = (_) => reply;
      await start(tester, fake);
      expect(fake.sent('GET', path), hasLength(1));
      expect(find.text('Notices'), findsNothing);
      expect(find.text('Open Employee records'), findsNothing);
      expect(find.text('My record'), findsOneWidget, reason: 'the rest of Home still shows');
    });
  }

  testWidgets('a guardian never asks for notices', (tester) async {
    final fake = fakeSchool('guardian');
    fake.routes['GET $path'] = (_) => {'data': [notice('n4')]};
    await start(tester, fake);
    expect(find.text('Sofia Lopez'), findsOneWidget);
    expect(find.text('Notices'), findsNothing);
    expect(fake.requests.where((r) => r.url.path.startsWith(path)), isEmpty);
  });

  test('marking a notice read is never queued offline', () {
    expect(OfflineQueue.isQueueable('POST', '$path/11111111-2222-4333-8444-555555555555/read'), isFalse);
  });
}
