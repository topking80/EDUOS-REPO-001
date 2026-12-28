// TEACH-05 on the phone: a teacher's portable work under Account.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'teacher_screens_test.dart' show FakeServer, Handler, course, launch;

const lessonId = 'ffffffff-0000-4000-8000-0000000000e1';
const claimId = 'ffffffff-0000-4000-8000-0000000000e2';
const packageId = 'ffffffff-0000-4000-8000-0000000000e3';
const importId = 'ffffffff-0000-4000-8000-0000000000e4';
const libraryId = 'ffffffff-0000-4000-8000-0000000000e5';
const unitId = 'ffffffff-0000-4000-8000-0000000000e6';

Map<String, Object?> sent(http.Request r) => jsonDecode(r.body) as Map<String, Object?>;

/// A teacher with one lesson, one package from another district, its approved
/// import and one library item.
Map<String, Handler> work({List<Object?> claims = const []}) => {
      'GET /api/memberships': (_) => {'data': []},
      'GET /api/portfolio/preview': (_) => {'data': {
        'items': [{'id': lessonId, 'kind': 'lesson', 'title': 'Fractions', 'approval': null, 'rights': null, 'schoolKeepsCopy': true}],
        'licenses': 1,
        'excluded': [{'kind': 'unit', 'title': 'Group notes', 'reason': 'may_mention_students'}],
      }},
      'GET /api/portfolio/claims': (_) => {'data': claims},
      'GET /api/portfolio/packages': (_) => {'data': [
        {'id': packageId, 'issuedAt': '2026-05-01T12:00:00Z', 'items': 3, 'district': 'Lake District', 'signed': true, 'olderSignature': false, 'withdrawn': false, 'fromHere': false},
      ]},
      'GET /api/portfolio/imports': (_) => {'data': [
        {'id': importId, 'fromDistrict': 'Lake District', 'status': 'reviewed', 'reviewedBy': 'Principal Diaz', 'note': null,
         'items': [{'decision': 'approved'}, {'decision': 'rejected'}], 'licenses': [{'stateCode': 'GA', 'number': '12345'}]},
      ]},
      'GET /api/portfolio/library': (_) => {'data': [
        {'id': libraryId, 'kind': 'lesson', 'title': 'Decimals', 'origin': 'Lake District', 'priorApproval': null, 'rights': null, 'approvedBy': 'Principal Diaz'},
      ]},
    };

Future<void> openAccount(WidgetTester tester) async {
  await tester.tap(find.byTooltip('Account'));
  await tester.pumpAndSettle();
}

Future<void> openWork(WidgetTester tester) async {
  await openAccount(tester);
  await tester.ensureVisible(find.text('My work: take it with you'));
  await tester.tap(find.text('My work: take it with you'));
  await tester.pumpAndSettle();
}

Future<void> press(WidgetTester tester, String label) async {
  final button = find.text(label).last;
  await tester.ensureVisible(button);
  await tester.tap(button);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('TEACH-05 a teacher claims rights, packages their work, brings a package in and adds its license', (tester) async {
    final fake = FakeServer({
      ...work(),
      'POST /api/portfolio/claims': (_) => {'data': {'id': claimId}},
      'POST /api/portfolio/packages': (_) => {'data': {'id': packageId, 'items': 1, 'licenses': 1, 'signed': true}},
      'POST /api/portfolio/imports': (_) => {'data': {'id': importId}},
      'POST /api/portfolio/imports/$importId/licenses': (_) => {'data': {'added': 1}},
    });
    await launch(tester, fake);
    await openWork(tester);
    expect(find.text('Lesson: Fractions'), findsOneWidget);
    expect(find.text('The school keeps a copy'), findsOneWidget);
    expect(find.text('Unit: Group notes'), findsOneWidget);
    expect(find.text('1 of 2 approved by Principal Diaz'), findsOneWidget);

    await press(tester, 'Claim rights');
    await press(tester, 'Send for review');
    expect(find.text('Add a registration number or a link.'), findsOneWidget);
    expect(fake.sent('POST', '/api/portfolio/claims'), isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'Registration or patent number'), 'TXu-1');
    await tester.enterText(find.widgetWithText(TextField, 'Statement'), 'Written before I joined.');
    await press(tester, 'Send for review');
    expect(sent(fake.sent('POST', '/api/portfolio/claims').single), {
      'itemKind': 'lesson', 'itemId': lessonId, 'claimType': 'copyright', 'registration': 'TXu-1', 'evidenceUrl': null, 'statement': 'Written before I joined.',
    });

    await press(tester, 'Make a package');
    expect(find.text('Package ready: 1 item, 1 license, signed.'), findsOneWidget);

    await press(tester, 'Bring into this district');
    expect(sent(fake.sent('POST', '/api/portfolio/imports').single), {'packageId': packageId});

    await press(tester, 'Add my 1 license here');
    expect(fake.sent('POST', '/api/portfolio/imports/$importId/licenses'), hasLength(1));
    expect(find.text('Added 1. This district verifies them.'), findsOneWidget);
  });

  testWidgets('TEACH-05 a library lesson is copied into a unit of the teacher\'s course', (tester) async {
    final fake = FakeServer({
      ...work(),
      'GET /api/learning/courses/$course': (_) => {'data': {'units': [{'id': unitId, 'seq': 1, 'title': 'Number sense'}]}},
      'POST /api/portfolio/library/$libraryId/copy': (_) => {'data': {'lessonId': lessonId}},
    });
    await launch(tester, fake);
    await openWork(tester);
    await press(tester, 'Copy into a course');
    await press(tester, 'Copy');
    expect(sent(fake.sent('POST', '/api/portfolio/library/$libraryId/copy').single), {'courseId': course, 'unitId': unitId});
    expect(find.text('Copied as a draft. Review it before publishing.'), findsOneWidget);
  });

  testWidgets('TEACH-05 a pending claim can be withdrawn, and a lost answer is not reported as saved', (tester) async {
    final fake = FakeServer({
      ...work(claims: [{'id': claimId, 'itemId': lessonId, 'status': 'pending'}]),
      'POST /api/portfolio/claims/$claimId/withdraw': (_) => http.Response('{"error":"server_error"}', 500),
    });
    await launch(tester, fake);
    await openWork(tester);
    expect(find.text('Rights claim: Waiting for review'), findsOneWidget);
    expect(find.text('Claim rights'), findsNothing);
    await press(tester, 'Withdraw claim');
    expect(find.text('We couldn\'t confirm whether that was saved. Check this screen before trying again.'), findsOneWidget);
    expect(find.text('Withdrawn.'), findsNothing);
  });

  for (final role in ['principal', 'superintendent']) {
    testWidgets('TEACH-05 a $role has no My work card', (tester) async {
      final fake = FakeServer({'GET /api/memberships': (_) => {'data': []}}, role: role);
      await launch(tester, fake);
      await openAccount(tester);
      expect(find.text('My work: take it with you'), findsNothing);
      expect(fake.requests.where((r) => r.url.path.startsWith('/api/portfolio')), isEmpty);
    });
  }
}
