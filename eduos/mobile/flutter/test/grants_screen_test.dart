import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch, openTab;

const base = '/api/finance/grants';
const detail = '$base/g1';

FakeServer grants(String role, {String status = 'draft', String creator = 'u2'}) {
  final award = <String, Object?>{
    'id': 'g1', 'grantCode': 'ART', 'title': 'Arts', 'grantorName': 'Arts fund',
    'fiscalYear': '2026-27', 'startsOn': '2026-09-01', 'endsOn': '2027-06-30',
    'currency': 'USD', 'awardedCents': 2000, 'spentCents': 500, 'remainingCents': 1500,
    'status': status, 'createdBy': creator, 'notes': 'Keep receipts', 'reportingDueOn': '2027-07-01',
  };
  return FakeServer({
    if (role == 'superintendent')
      'GET /api/me': (_) => {'userId': 'u1', 'role': role, 'districtId': 'd1', 'displayName': 'District leader'},
    'GET $base': (_) => {'data': [award]},
    'GET $detail': (_) => {'data': {...award, 'expenditures': [
      {'amountCents': 500, 'category': 'Art', 'purpose': 'Brushes', 'recordedBy': 'u2', 'createdAt': '2026-10-01'},
    ]}},
    'POST $base': (_) => {'data': award},
    'POST $detail/activate': (_) {
      award['status'] = 'active';
      return {'data': award};
    },
    'POST $detail/close': (_) {
      award['status'] = 'closed';
      return {'data': award};
    },
    'POST $detail/expenditures': (_) => {'data': {'id': 'e1'}},
  }, role: role);
}

Future<void> open(WidgetTester tester, FakeServer fake) async {
  await launch(tester, fake);
  await openTab(tester, 'Grants');
}

Future<void> tap(WidgetTester tester, String label) async {
  final button = find.text(label);
  await tester.ensureVisible(button);
  await tester.tap(button);
  await tester.pumpAndSettle();
}

Future<void> fill(WidgetTester tester, Map<String, String> values) async {
  for (final entry in values.entries) {
    final field = find.byKey(ValueKey(entry.key));
    await tester.ensureVisible(field);
    await tester.enterText(field, entry.value);
  }
}

void main() {
  testWidgets('filters by consecutive fiscal years and status, then shows details', (tester) async {
    final fake = grants('principal', status: 'active');
    await open(tester, fake);
    expect(find.textContaining(r'Remaining $15.00'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '2026-29');
    await tap(tester, 'View grants');
    expect(find.textContaining('Enter consecutive years'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '2026-27');
    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Active').last);
    await tester.pumpAndSettle();
    await tap(tester, 'View grants');
    expect(fake.sent('GET', base).last.url.queryParameters, {'fiscal_year': '2026-27', 'status': 'active'});
    await tap(tester, 'View ART');
    expect(find.text('Keep receipts'), findsOneWidget);
    expect(find.textContaining('2027-07-01'), findsOneWidget);
    expect(find.textContaining('Brushes'), findsOneWidget);
    expect(find.text('Close grant'), findsNothing);
  });

  for (final role in ['principal', 'superintendent']) {
    testWidgets('$role creates a draft without blank optional fields', (tester) async {
      final fake = grants(role);
      await open(tester, fake);
      await tap(tester, 'Create a draft grant');
      const requiredFields = {
        'grantCode': 'ART', 'title': 'Arts', 'grantorName': 'Arts fund', 'fiscalYear': '2026-27',
        'startsOn': '2026-09-01', 'endsOn': '2027-06-30',
      };
      await fill(tester, {...requiredFields, 'awardedCents': '20.01', 'notes': '  '});
      await tap(tester, 'Create draft');
      expect(jsonDecode(fake.sent('POST', base).single.body), {
        ...requiredFields, 'awardedCents': 2001, if (role == 'principal') 'schoolId': 's1',
      });
      expect(find.text('Grant details'), findsOneWidget);
    });
  }

  testWidgets('a superintendent activates another draft and closes the active grant', (tester) async {
    final fake = grants('superintendent');
    await open(tester, fake);
    await tap(tester, 'View ART');
    await tap(tester, 'Activate grant');
    await tap(tester, 'Close grant');
    for (final action in ['activate', 'close']) {
      expect(jsonDecode(fake.sent('POST', '$detail/$action').single.body), isEmpty);
    }
    expect(find.text('Closed'), findsOneWidget);
    expect(find.text('Record expenditure'), findsNothing);
  });

  testWidgets('a superintendent cannot activate their own draft', (tester) async {
    await open(tester, grants('superintendent', creator: 'u1'));
    await tap(tester, 'View ART');
    expect(find.textContaining('Another superintendent'), findsOneWidget);
    expect(find.text('Activate grant'), findsNothing);
  });

  testWidgets('vice principal cannot create or approve a draft', (tester) async {
    await open(tester, grants('vice_principal'));
    expect(find.text('Create a draft grant'), findsNothing);
    await tap(tester, 'View ART');
    expect(find.text('Activate grant'), findsNothing);
    expect(find.text('Record expenditure'), findsNothing);
  });

  testWidgets('vice principal spending respects balance and preserves input after a conflict', (tester) async {
    final fake = grants('vice_principal', status: 'active');
    const path = '$detail/expenditures';
    fake.routes['POST $path'] = (_) => http.Response('{"error":"grant_conflict"}', 409);
    await open(tester, fake);
    await tap(tester, 'View ART');
    expect(find.text('Close grant'), findsNothing);
    await fill(tester, {'amountCents': '15.01', 'category': 'Art', 'purpose': 'Paper'});
    await tap(tester, 'Record expenditure');
    expect(fake.sent('POST', path), isEmpty);
    await fill(tester, {'amountCents': '15'});
    await tap(tester, 'Record expenditure');
    expect(find.textContaining('remaining balance'), findsOneWidget);
    expect(find.text('Paper'), findsOneWidget);
    fake.routes['POST $path'] = (_) => {'data': {'id': 'e2'}};
    await tap(tester, 'Record expenditure');
    expect(jsonDecode(fake.sent('POST', path).last.body), {'amountCents': 1500, 'category': 'Art', 'purpose': 'Paper'});
    expect(fake.sent('GET', detail).length, greaterThan(1));
  });

  testWidgets('a failed list request can be retried', (tester) async {
    final fake = grants('principal');
    final load = fake.routes.remove('GET $base')!;
    await open(tester, fake);
    fake.routes['GET $base'] = load;
    await tap(tester, 'Retry');
    expect(find.text('View ART'), findsOneWidget);
  });
}
