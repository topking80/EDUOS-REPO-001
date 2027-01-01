// APP-09 (1.2c): the reading log. A learner adds books and removes only the
// ones they added; a family reads each child's log and can't change it; the
// school's leaders find a learner and keep their log; a librarian finds a
// learner only through the library's school-only search; district IT gets no
// student search. Library managers set a book's grade level.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, Handler, launch, openTab, today;

void main() {
  Map<String, Handler> api() => {
        'GET /api/library/my-loans': (_) => {'data': []},
        'GET /api/library/family-loans': (_) => {'data': []},
        'GET /api/library/inventory': (_) => {'data': [{'id': 'i1', 'barcode': '3900001', 'title': 'Holes'}]},
        'GET /api/library/loans': (_) => {'data': []},
        'GET /api/library/summary': (_) => {'data': {'totals': {}}},
        'GET /api/students': (_) => {'data': [{'id': 'st1', 'display_name': 'Ada Park', 'grade_level': '4', 'school_name': 'Maple'}]},
        'GET /api/library/reading/students': (_) => {'data': [{'id': 'st1', 'display_name': 'Ada Park', 'grade_level': '4'}]},
        'GET /api/library/reading/st1': (_) => {'data': {
              'records': [
                {'id': 'r1', 'title': 'Holes', 'reading_grade': 4, 'finished_on': today(), 'recorded_by': 'u1'},
                {'id': 'r2', 'title': 'Wonder', 'reading_grade': null, 'finished_on': today(), 'recorded_by': 'u9'},
              ],
              'byGrade': [{'readingGrade': 4, 'books': 1}, {'readingGrade': null, 'books': 1}],
            }},
        'POST /api/library/reading/st1': (_) => {'data': {'id': 'r3'}},
        'POST /api/library/reading/records/r2/void': (_) => {'data': {'id': 'r2'}},
        'PUT /api/library/items/i1/reading-grade': (_) => {'data': {'id': 'i1', 'reading_grade': 3}},
      };
  Object? body(FakeServer fake, String method, String path) => jsonDecode(fake.requests.where((r) => r.method == method && r.url.path == path).single.body);

  testWidgets('a learner adds a book and can remove only the ones they added', (tester) async {
    final fake = FakeServer(api(), role: 'pupil');
    await launch(tester, fake);
    await openTab(tester, 'My library');
    expect(find.text('Books I\'ve read'), findsOneWidget);
    expect(find.text('2 books: Grade 4, 1 · Grade level not set, 1'), findsOneWidget);
    expect(find.text('Remove'), findsOneWidget, reason: 'only Holes, which they added');
    await tester.ensureVisible(find.text('Add a book').first);
    await tester.tap(find.text('Add a book').first);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Book title'), 'Matilda');
    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Add a book'));
    await tester.tap(find.widgetWithText(FilledButton, 'Add a book'));
    await tester.pumpAndSettle();
    expect(body(fake, 'POST', '/api/library/reading/st1'), {'title': 'Matilda', 'finishedOn': today()});
    expect(find.text('Added to the reading log.'), findsOneWidget);
  });

  testWidgets('a family reads a child\'s log and cannot change it', (tester) async {
    final fake = FakeServer(api(), role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Library books');
    expect(find.text('Books Ada Park has read'), findsOneWidget);
    expect(find.text('Wonder'), findsOneWidget);
    expect(find.text('Remove'), findsNothing);
    expect(find.text('Add a book'), findsNothing);
  });

  for (final role in ['parent', 'pupil']) {
    testWidgets('$role can retry an unavailable reading-log lookup without losing loans', (tester) async {
      var unavailable = true;
      final routes = api();
      routes[role == 'parent' ? 'GET /api/library/family-loans' : 'GET /api/library/my-loans'] =
          (_) => {'data': [{'id': 'loan1', 'title': 'Matilda', 'due_at': today(), 'overdue': false}]};
      final lookup = routes['GET /api/students']!;
      routes['GET /api/students'] = (request) => unavailable
          ? http.Response('{"error":"unavailable"}', 503)
          : lookup(request);
      final fake = FakeServer(routes, role: role);
      await launch(tester, fake);
      await openTab(tester, role == 'parent' ? 'Library books' : 'My library');
      expect(find.text('Matilda'), findsOneWidget);
      expect(find.text('Couldn\'t load reading logs. Try again.'), findsOneWidget);
      expect(find.text('No reading logs available.'), findsNothing);
      expect(find.text('Wonder'), findsNothing);
      expect(fake.sent('GET', '/api/library/reading/st1'), isEmpty);
      final attempts = fake.sent('GET', '/api/students').length;
      unavailable = false;
      await tester.ensureVisible(find.widgetWithText(FilledButton, 'Retry'));
      await tester.tap(find.widgetWithText(FilledButton, 'Retry'));
      await tester.pumpAndSettle();
      expect(fake.sent('GET', '/api/students'), hasLength(attempts + 1));
      expect(find.text('Couldn\'t load reading logs. Try again.'), findsNothing);
      expect(find.text('Wonder'), findsOneWidget);
      expect(find.text('Matilda'), findsOneWidget);
      expect(find.text('Add a book'), role == 'pupil' ? findsOneWidget : findsNothing);
      expect(fake.sent('POST', '/api/library/reading/st1'), isEmpty);
      expect(fake.sent('POST', '/api/library/loans/loan1/renew'), isEmpty);
    });
  }

  testWidgets('a successful empty family reading-log lookup is not an error', (tester) async {
    final fake = FakeServer({...api(), 'GET /api/students': (_) => {'data': []}}, role: 'parent');
    await launch(tester, fake);
    await openTab(tester, 'Library books');
    expect(find.text('No library books on loan.'), findsOneWidget);
    expect(find.text('No reading logs available.'), findsOneWidget);
    expect(find.text('Couldn\'t load reading logs. Try again.'), findsNothing);
    expect(find.widgetWithText(FilledButton, 'Retry'), findsNothing);
    expect(fake.sent('GET', '/api/library/reading/st1'), isEmpty);
  });

  testWidgets('a principal finds a learner and removes a book after a question', (tester) async {
    final fake = FakeServer(api(), role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Library');
    await tester.ensureVisible(find.widgetWithText(TextField, 'Student name or number'));
    await tester.enterText(find.widgetWithText(TextField, 'Student name or number'), 'Ada');
    await tester.tap(find.text('Find'));
    await tester.pumpAndSettle();
    expect(fake.requests.where((r) => r.url.path == '/api/students').last.url.queryParameters['q'], 'Ada');
    await tester.ensureVisible(find.widgetWithText(OutlinedButton, 'Open'));
    await tester.tap(find.widgetWithText(OutlinedButton, 'Open'));
    await tester.pumpAndSettle();
    expect(find.text('Ada Park\'s reading log'), findsOneWidget);
    await tester.ensureVisible(find.text('Remove').last);
    await tester.tap(find.text('Remove').last);
    await tester.pumpAndSettle();
    expect(find.text('Remove Wonder?'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Remove'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/library/reading/records/r2/void'), hasLength(1));
  });

  testWidgets('a librarian finds a learner only through the library search and sets a book\'s grade level', (tester) async {
    final fake = FakeServer(api(), role: 'librarian');
    await launch(tester, fake);
    final search = find.widgetWithText(TextField, 'Student name or number');
    await tester.ensureVisible(search);
    await tester.enterText(search, 'A');
    await tester.tap(find.text('Find'));
    await tester.pumpAndSettle();
    expect(find.text('Type at least two letters of the name or number.'), findsOneWidget);
    expect(fake.sent('GET', '/api/library/reading/students'), isEmpty);
    await tester.enterText(search, 'Ada');
    await tester.tap(find.text('Find'));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', '/api/library/reading/students').single.url.queryParameters['q'], 'Ada');
    expect(fake.sent('GET', '/api/students'), isEmpty, reason: 'a librarian has no student directory');
    expect(find.text('Grade 4'), findsOneWidget);
    await tester.ensureVisible(find.widgetWithText(OutlinedButton, 'Open'));
    await tester.tap(find.widgetWithText(OutlinedButton, 'Open'));
    await tester.pumpAndSettle();
    expect(find.text('Ada Park\'s reading log'), findsOneWidget);

    await tester.ensureVisible(find.widgetWithText(TextField, 'Book barcode for its grade level'));
    await tester.enterText(find.widgetWithText(TextField, 'Book barcode for its grade level'), '3900001');
    await tester.ensureVisible(find.widgetWithText(DropdownButtonFormField<int?>, 'Grade level for this book'));
    await tester.tap(find.widgetWithText(DropdownButtonFormField<int?>, 'Grade level for this book'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Grade 3').last);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Save grade level'));
    await tester.tap(find.text('Save grade level'));
    await tester.pumpAndSettle();
    expect(body(fake, 'PUT', '/api/library/items/i1/reading-grade'), {'readingGrade': 3});
  });

  testWidgets('district IT sets grade levels but gets no student search', (tester) async {
    final fake = FakeServer(api(), role: 'it_admin');
    await launch(tester, fake);
    await openTab(tester, 'Library');
    expect(find.text('Book grade levels'), findsOneWidget);
    expect(find.text('Student name or number'), findsNothing);
    expect(fake.sent('GET', '/api/students'), isEmpty);
    expect(fake.sent('GET', '/api/library/reading/students'), isEmpty);
  });

  testWidgets('a sent title is cleared even when the next book\'s grade is picked while it is on its way', (tester) async {
    final post = Completer<Object?>();
    final fake = FakeServer({...api(), 'POST /api/library/reading/st1': (_) => post.future}, role: 'pupil');
    await launch(tester, fake);
    await openTab(tester, 'My library');
    await tester.tap(find.text('Add a book').first);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Book title'), 'Matilda');
    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Add a book'));
    await tester.tap(find.widgetWithText(FilledButton, 'Add a book'));
    await tester.pump();
    await tester.tap(find.byType(DropdownButtonFormField<int?>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Grade 4').last);
    await tester.pumpAndSettle();
    post.complete({'data': {'id': 'r3'}});
    await tester.pumpAndSettle();
    expect(find.text('Matilda'), findsNothing, reason: 'it was added, so it can\'t be added twice');
  });

  testWidgets('a book title being typed survives a reload and is cleared once added', (tester) async {
    final fake = FakeServer(api(), role: 'pupil');
    await launch(tester, fake);
    await openTab(tester, 'My library');
    await tester.tap(find.text('Add a book').first);
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Book title'), 'Matilda');

    tester.widget<RefreshIndicator>(find.ancestor(of: find.text('Books I\'ve read'), matching: find.byType(RefreshIndicator)).first).onRefresh();
    await tester.pumpAndSettle();

    expect(find.text('Matilda'), findsOneWidget, reason: 'the typed title is still there');
    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Add a book'));
    await tester.tap(find.widgetWithText(FilledButton, 'Add a book'));
    await tester.pumpAndSettle();
    expect(body(fake, 'POST', '/api/library/reading/st1'), {'title': 'Matilda', 'finishedOn': today()});
    expect(find.text('Matilda'), findsNothing);
  });
}
