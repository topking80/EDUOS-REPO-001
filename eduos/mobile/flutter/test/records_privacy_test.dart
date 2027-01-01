// APP-04: the records office's Student history cards on the phone: records
// and privacy for one student, preservation, and fund payments to approve.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch, openTab;

final _hub = <String, Object? Function(http.Request)>{
  'GET /api/history/capsules': (_) => {'data': []},
  'GET /api/history/capsule-invitations': (_) => {'data': []},
  'GET /api/history/capsule-milestones': (_) => {'data': []},
};

Map<String, Object?> _privacy({List<Map<String, Object?>> restrictions = const []}) => {
      'data': {
        'student': {'id': 'k1', 'name': 'Ava Lee'},
        'guardians': [{'id': 'g1', 'name': 'Sam Lee', 'restricted': false}],
        'restrictions': restrictions,
        'transition': null,
        'grants': [],
        'emergency': [{'id': 'e1', 'person': 'Pat Nurse', 'role': 'nurse', 'reason': 'Allergy check', 'openedAt': '2026-10-02T12:00:00Z', 'reviewed': false}],
      }
    };

Future<void> _openPrivacy(WidgetTester tester) async {
  await openTab(tester, 'Time Capsules');
  await tester.tap(find.text('Records & privacy'));
  await tester.pumpAndSettle();
  await tester.enterText(find.byType(TextField), 'Ava');
  await tester.tap(find.text('Search'));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Open'));
  await tester.pumpAndSettle();
}

Future<void> _scrollTo(WidgetTester tester, Finder f) => tester.scrollUntilVisible(f, 200, scrollable: find.byType(Scrollable).last);

void main() {
  testWidgets('principal: restricts a guardian, places a legal hold, and sees who looked', (tester) async {
    final fake = FakeServer({
      ..._hub,
      'GET /api/students': (_) => {'data': [{'id': 'k1', 'display_name': 'Ava Lee', 'local_student_number': '1001', 'grade_level': '4'}]},
      'GET /api/students/k1/history-privacy': (_) => _privacy(),
      'GET /api/students/k1/guardians': (_) => {'data': [{'userId': 'g1', 'name': 'Sam Lee', 'relationship': 'parent', 'status': 'active'}]},
      'GET /api/students/k1/history-access-log': (_) => {'data': [{'who': 'You', 'access': 'school_lead', 'action': 'read', 'at': '2026-10-03T12:00:00Z'}]},
      'GET /api/students/k1/legal-holds': (_) => {'data': {'student': {'id': 'k1', 'name': 'Ava Lee'}, 'onHold': false, 'canRelease': false, 'holds': []}},
      'GET /api/health/students/k1/reads': (_) => {'data': [{'user': 'Pat Nurse', 'role': 'nurse', 'recordType': 'visit', 'readAt': '2026-10-03T12:00:00Z'}]},
      'POST /api/students/k1/custody-restrictions': (_) => {'data': {'id': 'r1'}},
      'POST /api/students/k1/legal-holds': (_) => {'data': {'id': 'h1'}},
    }, role: 'principal');
    await launch(tester, fake);
    await _openPrivacy(tester);
    expect(find.text('Ava Lee: records & privacy'), findsOneWidget);
    // The server logs this read; the phone opens it once.
    expect(fake.sent('GET', '/api/students/k1/history-privacy'), hasLength(1));

    await tester.tap(find.text('Restrict access'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Restrict'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/students/k1/custody-restrictions'), isEmpty, reason: 'a basis under 5 characters is refused before sending');
    await tester.enterText(find.widgetWithText(TextField, 'Basis (order number, what was received)'), 'Order 22-114');
    await tester.tap(find.text('Restrict'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/students/k1/custody-restrictions').single.body),
        {'userId': 'g1', 'kind': 'court_order', 'basis': 'Order 22-114', 'documentRef': null, 'endsOn': null});
    expect(find.text('Restricted.'), findsOneWidget);

    await _scrollTo(tester, find.text('Place a legal hold'));
    await tester.tap(find.text('Place a legal hold'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Why'), 'Records request from counsel');
    await tester.tap(find.text('Place hold'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/students/k1/legal-holds').single.body), {'reason': 'Records request from counsel', 'matterRef': null});
    // The superintendent lifts holds; a principal gets no Lift button.
    expect(find.bySemanticsLabel('Lift the legal hold'), findsNothing);

    await _scrollTo(tester, find.textContaining('Visit ·'));
    expect(find.textContaining('You (school leader)'), findsOneWidget);
    expect(find.textContaining('Pat Nurse (Nurse): Visit'), findsOneWidget);
  });

  testWidgets('principal: an answer that never arrives says it may have been saved and reads again', (tester) async {
    final fake = FakeServer({
      ..._hub,
      'GET /api/students': (_) => {'data': [{'id': 'k1', 'display_name': 'Ava Lee'}]},
      'GET /api/students/k1/history-privacy': (_) => _privacy(restrictions: [
            {'id': 'r1', 'person': 'Sam Lee', 'kind': 'disputed', 'basis': 'Custody dispute', 'setBy': 'Pat Principal', 'setAt': '2026-10-01T12:00:00Z'}
          ]),
      'GET /api/students/k1/guardians': (_) => {'data': []},
      'GET /api/students/k1/history-access-log': (_) => {'data': []},
      'GET /api/students/k1/legal-holds': (_) => null,
      'GET /api/health/students/k1/reads': (_) => {'data': []},
      'POST /api/custody-restrictions/r1/lift': (_) => throw http.ClientException('connection closed'),
    }, role: 'principal');
    await launch(tester, fake);
    await _openPrivacy(tester);
    await tester.tap(find.text('Lift'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).last, 'Order vacated');
    await tester.tap(find.widgetWithText(FilledButton, 'Lift'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/custody-restrictions/r1/lift'), hasLength(1));
    expect(find.text('We couldn\'t confirm whether that was saved. Check before trying again.'), findsOneWidget);
    expect(fake.sent('GET', '/api/students/k1/history-privacy'), hasLength(2));
    // No legal hold card when the server doesn't return one.
    expect(find.text('Place a legal hold'), findsNothing);
  });

  testWidgets('principal: records a translation language for a linked guardian, and a refusal says why', (tester) async {
    var refused = false;
    final fake = FakeServer({
      ..._hub,
      'GET /api/students': (_) => {'data': [{'id': 'k1', 'display_name': 'Ava Lee'}]},
      'GET /api/students/k1/history-privacy': (_) => _privacy(),
      'GET /api/students/k1/translation': (_) => {'data': {'languages': ['es', 'zh-Hans', 'tl', 'vi'], 'people': [
            {'userId': 'g1', 'name': 'Sam Lee', 'relationship': 'parent', 'enabled': false, 'language': 'vi', 'version': 2, 'turnedOffByThem': true}
          ]}},
      'PUT /api/students/k1/translation/g1': (_) => refused
          ? http.Response('{"error":"link_not_found"}', 404)
          : {'data': {'enabled': true, 'language': 'es', 'version': 3}},
    }, role: 'principal');
    await launch(tester, fake);
    await _openPrivacy(tester);
    await _scrollTo(tester, find.text('Save'));
    expect(find.textContaining('Translation isn\'t available yet.'), findsOneWidget);
    expect(find.text('parent · turned off by them'), findsOneWidget);
    // A stored language on a setting that is off still reads as Off.
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Spanish').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PUT', '/api/students/k1/translation/g1').single.body), {'enabled': true, 'language': 'es', 'version': 2});
    expect(find.text('Saved.'), findsOneWidget);

    refused = true;
    await _scrollTo(tester, find.text('Save'));
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('PUT', '/api/students/k1/translation/g1').last.body), {'enabled': false, 'version': 2});
    expect(find.text('That link has ended.'), findsOneWidget);
  });

  testWidgets('principal: a language picked and not saved stays picked when the screen redraws', (tester) async {
    final fake = FakeServer({
      ..._hub,
      'GET /api/students': (_) => {'data': [{'id': 'k1', 'display_name': 'Ava Lee'}]},
      'GET /api/students/k1/history-privacy': (_) => _privacy(),
      'GET /api/students/k1/translation': (_) => {'data': {'languages': ['es'], 'people': [
            {'userId': 'g1', 'name': 'Sam Lee', 'relationship': 'parent', 'enabled': false, 'language': null, 'version': 1}
          ]}},
    }, role: 'principal');
    await launch(tester, fake);
    await _openPrivacy(tester);
    await _scrollTo(tester, find.text('Save'));
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Spanish').last);
    await tester.pumpAndSettle();

    tester.platformDispatcher.platformBrightnessTestValue = Brightness.dark;
    addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
    await tester.pumpAndSettle();
    expect(find.text('Spanish'), findsOneWidget);
  });

  testWidgets('principal: a fund payment needs the no-conflict confirmation before it is approved', (tester) async {
    final fake = FakeServer({
      ..._hub,
      'GET /api/preservation-fund/approvals': (_) => {
            'data': {
              'rule': 'Every payment needs three approvals.',
              'me': 'u1',
              'waiting': [
                {'id': 'd1', 'amountCents': 125000, 'categoryLabel': 'Storage', 'payee': 'Archive Co', 'school': {'name': 'Maple Elementary'}, 'description': 'Backup drives',
                  'requestedBy': 'Dana Admin', 'requestedById': 'u9', 'panel': {'principal': 0, 'principalNeeded': 1, 'districtAdmins': 1, 'districtAdminsNeeded': 2}, 'votes': [], 'mySeat': 'school_principal'},
                // The person who asked never approves their own request.
                {'id': 'd2', 'amountCents': 5000, 'categoryLabel': 'Storage', 'payee': 'Own Co', 'school': {'name': 'Maple Elementary'}, 'description': 'Mine',
                  'requestedBy': 'Staff Member', 'requestedById': 'u1', 'panel': {}, 'votes': [], 'mySeat': 'school_principal'},
              ],
            }
          },
      'POST /api/preservation-fund/disbursements/d1/vote': (_) => {'data': {'id': 'd1', 'status': 'pending'}},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Time Capsules');
    await tester.tap(find.text('Fund payments to approve'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Archive Co'), findsOneWidget);
    expect(find.textContaining('Own Co'), findsNothing);
    await tester.tap(find.widgetWithText(FilledButton, 'Approve'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Approve').last);
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/preservation-fund/disbursements/d1/vote'), isEmpty);
    await tester.tap(find.byType(CheckboxListTile));
    await tester.tap(find.widgetWithText(FilledButton, 'Approve').last);
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/preservation-fund/disbursements/d1/vote').single.body), {'decision': 'approve', 'noConflict': true});
  });

  testWidgets('principal: preservation shows each school\'s counts and no settings', (tester) async {
    final fake = FakeServer({
      ..._hub,
      'GET /api/history/preservation': (_) => {
            'data': {
              'policy': {'verifyEveryDays': 90, 'capacityAlertPercent': 80}, 'canEdit': false, 'storageReady': true, 'lastCheckedAt': null,
              'problems': [{'kind': 'missing', 'school': 'Maple Elementary', 'at': '2026-10-02T12:00:00Z', 'text': 'A photo at Maple Elementary is missing from storage'}],
              'schools': [{'school': 'Maple Elementary', 'studentsWithMedia': 12, 'usedBytes': 52428800, 'archiveBytes': 0, 'nearLimit': 1, 'atLimit': 0,
                'activeHolds': 2, 'integrity': {'ok': 40, 'mismatch': 1, 'missing': 1}}],
            }
          },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Time Capsules');
    await tester.tap(find.text('Preservation'));
    await tester.pumpAndSettle();
    expect(find.textContaining('every 90 days'), findsOneWidget);
    expect(find.textContaining('is missing from storage'), findsOneWidget);
    expect(find.text('Students with photos: 12'), findsOneWidget);
    expect(find.text('Checked OK: 40 · problems: 2'), findsOneWidget);
    expect(find.text('Legal holds: 2'), findsOneWidget);
    expect(find.textContaining('settings'), findsNothing);
  });

  // Negative: families and students have Time Capsules but are not the records office (src/history-privacy-routes.js OFFICE).
  for (final role in ['parent', 'pupil']) {
    testWidgets('$role: sees none of the records office\'s cards and never asks for them', (tester) async {
      final fake = FakeServer({
        ..._hub,
        'GET /api/home': (_) => {'data': {'children': []}},
        'GET /api/family/history-transfers': (_) => {'data': []},
      }, role: role);
      await launch(tester, fake);
      await openTab(tester, 'Time Capsules');
      for (final label in ['Student history', 'Records & privacy', 'Preservation', 'Fund payments to approve']) {
        expect(find.text(label), findsNothing);
      }
      expect(fake.requests.where((r) => r.url.path.contains('history-privacy') || r.url.path.contains('preservation') || r.url.path.contains('legal-holds')), isEmpty);
    });
  }

  testWidgets('principal: ending a guardian\'s app access asks first and says how many pick-up passes ended', (tester) async {
    final fake = FakeServer({
      ..._hub,
      'GET /api/students': (_) => {'data': [{'id': 'k1', 'display_name': 'Ava Lee'}]},
      'GET /api/students/k1/history-privacy': (_) => _privacy(),
      'GET /api/students/k1/guardians': (_) => {'data': [{'userId': 'g1', 'name': 'Sam Lee', 'relationship': 'parent', 'status': 'active'}]},
      'GET /api/students/k1/history-access-log': (_) => {'data': []},
      'GET /api/students/k1/legal-holds': (_) => null,
      'GET /api/health/students/k1/reads': (_) => {'data': []},
      'POST /api/students/k1/guardians/g1/disable': (_) => {'data': {'status': 'disabled', 'passesCancelled': 2}},
    }, role: 'principal');
    await launch(tester, fake);
    await _openPrivacy(tester);
    await _scrollTo(tester, find.text('End access'));
    await tester.tap(find.text('End access'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '/api/students/k1/guardians/g1/disable'), isEmpty, reason: 'nothing is sent until the principal confirms');
    await tester.tap(find.text('End access'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).last, 'Court order received');
    await tester.tap(find.widgetWithText(FilledButton, 'End access'));
    await tester.pumpAndSettle();
    expect(jsonDecode(fake.sent('POST', '/api/students/k1/guardians/g1/disable').single.body), {'reason': 'Court order received'});
    expect(find.text('Access ended. Pick-up passes cancelled: 2.'), findsOneWidget);
  });

  testWidgets('a vice principal with no seat on the fund panel sees an empty list, not an error', (tester) async {
    final fake = FakeServer({
      ..._hub,
      'GET /api/preservation-fund/approvals': (_) => {
            'data': {
              'rule': 'Every payment needs three approvals.',
              'me': 'u1',
              'waiting': [
                {'id': 'd1', 'amountCents': 125000, 'categoryLabel': 'Storage', 'payee': 'Archive Co', 'school': {'name': 'Maple Elementary'}, 'description': 'Backup drives',
                  'requestedBy': 'Dana Admin', 'requestedById': 'u9', 'panel': {}, 'votes': [], 'mySeat': null},
              ],
            }
          },
    }, role: 'vice_principal');
    await launch(tester, fake);
    await openTab(tester, 'Time Capsules');
    await tester.tap(find.text('Fund payments to approve'));
    await tester.pumpAndSettle();
    expect(find.text('No fund payments are waiting for your approval.'), findsOneWidget);
    expect(find.text('Approve'), findsNothing);
  });
}
