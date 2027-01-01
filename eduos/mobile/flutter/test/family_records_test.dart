// A guardian's two records screens: who has opened a child's history, and
// releasing records the district prepared for a homeschool or private school.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch, openTab, now;

final home = {'data': {'children': [{'id': 'k1', 'display_name': 'Ava Lee', 'grade_level': '4', 'school_name': 'Maple Elementary'}]}};

Map<String, Object?> transfer(String id, String status, {String learner = 'Ava Lee'}) => {
      'id': id, 'direction': 'sent', 'learner': learner, 'to': null, 'sections': ['courses', 'attendance'], 'items': 12, 'status': status, 'sourceLearnerId': 'k1',
    };

void main() {
  testWidgets('a guardian sees who looked at their child\'s history', (tester) async {
    final fake = FakeServer({
      'GET /api/home': (_) => home,
      'GET /api/history/capsules': (_) => {'data': []},
      'GET /api/students/k1/history-access-log': (_) => {'data': [
            {'who': 'Taylor Teacher', 'access': 'teacher', 'action': 'view_timeline', 'items': 3, 'at': now},
            {'who': 'You', 'access': 'guardian', 'action': 'export_history', 'items': 9, 'at': now},
          ]},
      'GET /api/history/sharing': (_) => {'data': {'holdsOwnRights': [{'studentId': 'k1'}], 'grants': []}},
    }, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Time Capsules');
    expect(find.text('Records waiting for you to release'), findsNothing);
    await tester.tap(find.text('Who looked'));
    await tester.pumpAndSettle();
    expect(find.text('Who looked at Ava\'s history'), findsOneWidget);
    expect(find.textContaining('Taylor Teacher (teacher)'), findsOneWidget);
    expect(find.textContaining('You (guardian) downloaded a copy'), findsOneWidget);
    expect(find.textContaining('now holds their own record rights'), findsOneWidget);
  });

  testWidgets('an empty list after record rights move does not claim nobody looked', (tester) async {
    final fake = FakeServer({
      'GET /api/home': (_) => home,
      'GET /api/history/capsules': (_) => {'data': []},
      'GET /api/students/k1/history-access-log': (_) => {'data': []},
      'GET /api/history/sharing': (_) => {'data': {'holdsOwnRights': [{'studentId': 'k1'}], 'grants': []}},
    }, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Time Capsules');
    await tester.tap(find.text('Who looked'));
    await tester.pumpAndSettle();
    expect(find.text('No visits to show.'), findsOneWidget);
    expect(find.text('No one has opened this history yet.'), findsNothing);
    expect(find.textContaining('now holds their own record rights'), findsOneWidget);
  });

  testWidgets('an empty list with no sharing answer makes no claim about other visits', (tester) async {
    final fake = FakeServer({
      'GET /api/home': (_) => home,
      'GET /api/history/capsules': (_) => {'data': []},
      'GET /api/students/k1/history-access-log': (_) => {'data': []},
      'GET /api/history/sharing': (_) => http.Response('{"error":"internal_error"}', 500),
    }, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Time Capsules');
    await tester.tap(find.text('Who looked'));
    await tester.pumpAndSettle();
    expect(find.text('No visits to show.'), findsOneWidget);
    expect(find.text('No one has opened this history yet.'), findsNothing);
    expect(find.textContaining('now holds their own record rights'), findsNothing);
  });

  testWidgets('a list that fails to load offers Retry and claims nothing', (tester) async {
    var fails = true;
    final fake = FakeServer({
      'GET /api/home': (_) => home,
      'GET /api/history/capsules': (_) => {'data': []},
      'GET /api/students/k1/history-access-log': (_) => fails ? http.Response('{"error":"internal_error"}', 500) : {'data': []},
      'GET /api/history/sharing': (_) => {'data': {'holdsOwnRights': [], 'grants': []}},
    }, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Time Capsules');
    await tester.tap(find.text('Who looked'));
    await tester.pumpAndSettle();
    expect(find.text('No visits to show.'), findsNothing);
    fails = false;
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('No visits to show.'), findsOneWidget);
    expect(find.text('No one has opened this history yet.'), findsNothing);
  });

  testWidgets('a check for waiting records that fails says so', (tester) async {
    final fake = FakeServer({
      'GET /api/home': (_) => home,
      'GET /api/history/capsules': (_) => {'data': []},
      'GET /api/transfers': (_) => http.Response('{"error":"internal_error"}', 500),
    }, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Time Capsules');
    expect(find.textContaining('Couldn\'t check for records waiting'), findsOneWidget);
    expect(find.text('Records waiting for you to release'), findsNothing);
  });

  testWidgets('a guardian releases waiting records and is shown the code once', (tester) async {
    var released = false, lost = true;
    final fake = FakeServer({
      'GET /api/home': (_) => home,
      'GET /api/history/capsules': (_) => {'data': []},
      'GET /api/transfers': (_) => {'data': [transfer('t1', released ? 'ready' : 'awaiting_release'), transfer('t2', 'accepted', learner: 'Ben Lee')]},
      'POST /api/transfers/t1/release': (_) {
        if (lost) return http.Response('{"error":"internal_error"}', 500);
        released = true;
        return {'data': {'id': 't1', 'code': 'release-code-123'}};
      },
    }, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Time Capsules');
    expect(find.text('Records waiting for you to release'), findsOneWidget);
    expect(find.text('Courses and final grades, Attendance (yearly totals) · 12 records'), findsOneWidget);
    expect(find.text('Ben Lee'), findsNothing);

    Future<void> release() async {
      await tester.tap(find.widgetWithText(FilledButton, 'Release'));
      await tester.pumpAndSettle();
      expect(find.text('Release Ava Lee\'s records?'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'Release').last);
      await tester.pumpAndSettle();
    }

    await release();
    expect(find.textContaining('No answer came back.'), findsOneWidget);
    expect(find.text('Your records code'), findsNothing);

    lost = false;
    await release();
    expect(find.text('Your records code'), findsOneWidget);
    expect(find.text('release-code-123'), findsOneWidget);
    await tester.tapAt(const Offset(5, 5)); // the code isn't lost to a stray tap
    await tester.pumpAndSettle();
    expect(find.text('release-code-123'), findsOneWidget);
    await tester.tap(find.text('Done'));
    await tester.pumpAndSettle();
    expect(find.text('release-code-123'), findsNothing);
    expect(find.text('Records waiting for you to release'), findsNothing);
    expect(fake.sent('POST', '/api/transfers/t1/release'), hasLength(2));
  });
}
