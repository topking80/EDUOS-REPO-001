import 'dart:async';
import 'dart:convert';

import 'package:eduos_mobile_branding/app/app_scope.dart';
import 'package:eduos_mobile_branding/core/models.dart';
import 'package:eduos_mobile_branding/ui/screens/school_budgets_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'operations_screens_test.dart' show FakeServer, launch, openTab;

const budgetPath = '/api/finance/school-budgets';
const detailPath = '/api/finance/school-budgets/b1';
const availabilityPath = '/api/finance/school-budgets/b1/lines/l1/availability';

Map<String, Object?> budgetRow({String fiscalYear = '2026-27', String status = 'draft'}) => {
      'id': 'b1',
      'schoolId': 's1',
      'fiscalYear': fiscalYear,
      'status': status,
      'lineCount': 1,
      'totalCents': 1000,
    };

Map<String, Object?> budgetLine({String id = 'l1', int lineNo = 1, int amountCents = 1000}) => {
      'id': id,
      'lineNo': lineNo,
      'category': 'Supplies',
      'description': 'Paper',
      'amountCents': amountCents,
      'createdBy': 'u1',
      'createdAt': '2026-01-01T00:00:00Z',
    };

Map<String, Object?> budgetDetail({
  String status = 'draft',
  List<Map<String, Object?>>? lines,
  String? preparedBy,
  String? submittedBy,
}) =>
    {
      'id': 'b1',
      'schoolId': 's1',
      'fiscalYear': '2026-27',
      'status': status,
      'lineCount': (lines ?? [budgetLine()]).length,
      'totalCents': (lines ?? [budgetLine()]).fold<int>(0, (sum, line) => sum + integerFrom(line['amountCents'])),
      'lines': lines ?? [budgetLine()],
      if (preparedBy != null) 'preparedBy': preparedBy,
      if (submittedBy != null) 'submittedBy': submittedBy,
    };

int integerFrom(Object? value) => value is int ? value : int.tryParse('$value') ?? 0;

Finder semanticsWithAction(String label) => find.byWidgetPredicate(
      (w) => w is Semantics && w.properties.label == label && w.properties.onTap != null,
    );

Map<String, Object?> districtMe() => {
      'userId': 'u9',
      'displayName': 'District Leader',
      'role': 'superintendent',
      'membershipRole': 'superintendent',
      'districtId': 'd1',
    };

void main() {
  test('every school-budget error code has plain wording', () {
    expect(budgetErrorMessages.keys, containsAll([
      'school_budget_role_required',
      'school_budget_approver_required',
      'invalid_school_budget_query',
      'invalid_school_budget',
      'invalid_school_budget_line',
      'invalid_school_budget_submit',
      'invalid_school_budget_decision',
      'invalid_school_budget_request',
      'school_budget_not_found',
      'school_budget_line_not_found',
      'school_budget_forbidden',
      'school_budget_conflict',
      'invalid_id',
    ]));
    for (final message in budgetErrorMessages.values) {
      expect(message, isNotEmpty);
    }
    expect(budgetErrorMessages['school_budget_conflict'], "This budget changed or can't be changed in its current state.");
  });

  testWidgets('principal lists budgets, rejects a bad year and filters by a good one', (tester) async {
    final fake = FakeServer({
      'GET $budgetPath': (r) {
        final year = r.url.queryParameters['fiscalYear'];
        final rows = <Map<String, Object?>>[
          if (year == null || year == '2026-27') budgetRow(),
          if (year == null || year == '2027-28') budgetRow(fiscalYear: '2027-28', status: 'submitted'),
        ];
        return {'data': rows};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');

    expect(find.byType(BudgetsScreen), findsOneWidget);
    expect(find.byType(AppBar), findsOneWidget);
    expect(find.descendant(of: find.byType(ListTile), matching: find.text('2026-27')), findsOneWidget);
    expect(find.descendant(of: find.byType(ListTile), matching: find.textContaining('Draft')), findsOneWidget);
    expect(semanticsWithAction('View budgets'), findsOneWidget);
    expect(semanticsWithAction('View 2026-27 budget, Draft, 1 lines, \$10.00'), findsOneWidget);
    expect(fake.sent('GET', budgetPath), hasLength(1));

    final filter = find.widgetWithText(TextField, 'Fiscal year').first;
    await tester.enterText(filter, '2026-28');
    await tester.tap(find.text('View budgets'));
    await tester.pump();
    expect(find.text('Enter a fiscal year like 2026-27, or leave it blank.'), findsOneWidget);
    expect(fake.sent('GET', budgetPath), hasLength(1));

    await tester.enterText(filter, '2027-28');
    await tester.tap(find.text('View budgets'));
    await tester.pumpAndSettle();
    expect(fake.sent('GET', budgetPath).last.url.queryParameters['fiscalYear'], '2027-28');
    expect(find.descendant(of: find.byType(ListTile), matching: find.text('2027-28')), findsOneWidget);
    expect(find.descendant(of: find.byType(ListTile), matching: find.text('2026-27')), findsNothing);
    expect(find.descendant(of: find.byType(ListTile), matching: find.textContaining('Submitted for approval')), findsOneWidget);
  });

  testWidgets('detail fetches five availability rows in parallel, notes the cap and marks failures', (tester) async {
    final calls = <String>[];
    final lines = [
      for (var n = 1; n <= 6; n++) budgetLine(id: 'l$n', lineNo: n),
    ];
    final fake = FakeServer({
      'GET $budgetPath': (_) => {'data': [budgetRow()]},
      'GET $detailPath': (_) => {'data': budgetDetail(lines: lines)},
      'GET /api/finance/school-budgets/b1/lines/l2/availability': (r) {
        calls.add(r.url.path);
        return http.Response('{"error":"rate_limited"}', 429);
      },
      'GET /api/finance/school-budgets/b1/lines/l1/availability': (r) {
        calls.add(r.url.path);
        return {'data': {'committedCents': 400, 'remainingCents': 600}};
      },
      'GET /api/finance/school-budgets/b1/lines/l3/availability': (r) {
        calls.add(r.url.path);
        return {'data': {'committedCents': 0, 'remainingCents': 1000}};
      },
      'GET /api/finance/school-budgets/b1/lines/l4/availability': (r) {
        calls.add(r.url.path);
        return {'data': {'committedCents': 0, 'remainingCents': 1000}};
      },
      'GET /api/finance/school-budgets/b1/lines/l5/availability': (r) {
        calls.add(r.url.path);
        return {'data': {'committedCents': 0, 'remainingCents': 1000}};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await tester.tap(find.widgetWithText(ListTile, '2026-27'));
    await tester.pumpAndSettle();

    expect(find.text('Availability shown for the first 5 lines.'), findsOneWidget);
    expect(find.text("Committed: Couldn't load"), findsOneWidget);
    expect(find.text("Remaining: Couldn't load"), findsOneWidget);
    expect(find.textContaining("Some line availability couldn't load"), findsOneWidget);
    expect(find.text('Committed: \$4.00'), findsOneWidget);
    expect(find.text('Remaining: \$6.00'), findsOneWidget);
    expect(calls, hasLength(5));
    expect(calls.any((path) => path.endsWith('/l6/availability')), isFalse);
  });

  testWidgets('principal creates, adds a line and submits with exact bodies', (tester) async {
    var saved = budgetDetail(lines: const []);
    final fake = FakeServer({
      'GET $budgetPath': (_) => {'data': <Map<String, Object?>>[]},
      'GET $detailPath': (_) => {'data': saved},
      'POST $budgetPath': (r) {
        expect(jsonDecode(r.body), {'schoolId': 's1', 'fiscalYear': '2026-27'});
        return {'data': saved};
      },
      'POST $budgetPath/b1/lines': (r) {
        expect(jsonDecode(r.body), {
          'lineNo': 1,
          'category': 'Supplies',
          'description': 'Paper',
          'amountCents': 125000,
        });
        saved = budgetDetail();
        return {'data': budgetLine(amountCents: 125000)};
      },
      'GET $availabilityPath': (_) => {'data': {'committedCents': 0, 'remainingCents': 125000}},
      'POST $budgetPath/b1/submit': (r) {
        expect(jsonDecode(r.body), isEmpty);
        saved = budgetDetail(status: 'submitted', lines: [budgetLine(amountCents: 125000)]);
        return {'data': saved};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');

    await tester.enterText(find.widgetWithText(TextField, 'Fiscal year').last, '2026-27');
    await tester.tap(find.text('Create draft budget'));
    await tester.pumpAndSettle();
    expect(find.text('Add a line first'), findsOneWidget);
    await tester.tap(find.text('Add a line first'));
    await tester.pumpAndSettle();
    expect(find.text('Add a line first.'), findsOneWidget);
    expect(fake.sent('POST', '$budgetPath/b1/submit'), isEmpty);

    await tester.enterText(find.widgetWithText(TextField, 'Line number'), '1');
    await tester.enterText(find.widgetWithText(TextField, 'Category'), 'Supplies');
    await tester.enterText(find.widgetWithText(TextField, 'Description'), 'Paper');
    await tester.enterText(find.widgetWithText(TextField, 'Amount (USD)'), '1250.00');
    await tester.tap(find.text('Add line'));
    await tester.pumpAndSettle();
    expect(find.text('Line 1 · Supplies'), findsOneWidget);
    expect(find.text('Submit budget'), findsOneWidget);

    await tester.tap(find.text('Submit budget'));
    await tester.pumpAndSettle();
    expect(find.text('Submitted for approval'), findsWidgets);
    expect(jsonDecode(fake.sent('POST', '$budgetPath/b1/submit').single.body), isEmpty);
  });

  testWidgets('district approver names schools and decides without a null reason key', (tester) async {
    final decisions = <Map<String, Object?>>[];
    final detail = budgetDetail(status: 'submitted', preparedBy: 'u3', submittedBy: 'u3');
    final fake = FakeServer({
      'GET /api/me': (_) => districtMe(),
      'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple'}]},
      'GET $budgetPath': (_) => {'data': [budgetRow(status: 'submitted')]},
      'GET $detailPath': (_) => {'data': detail},
      'GET $availabilityPath': (_) => {'data': {'committedCents': 0, 'remainingCents': 1000}},
      'POST $budgetPath/b1/decision': (r) {
        final body = Map<String, Object?>.from(jsonDecode(r.body) as Map);
        decisions.add(body);
        return {'data': budgetDetail(status: 'approved', preparedBy: 'u3', submittedBy: 'u3')};
      },
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');

    expect(find.textContaining('Maple'), findsWidgets);
    await tester.tap(find.widgetWithText(ListTile, 'Maple · 2026-27'));
    await tester.pumpAndSettle();
    expect(find.text('Approve budget'), findsOneWidget);
    expect(find.text('Return for changes'), findsOneWidget);
    expect(find.text("This budget is still a draft. The school hasn't sent it for a decision yet."), findsNothing);

    await tester.tap(find.text('Approve budget'));
    await tester.pumpAndSettle();
    expect(decisions.single, {'approve': true});
    expect(find.text('Approved'), findsWidgets);
    expect(find.text('Approve budget'), findsNothing);
  });

  testWidgets('a preparer or submitter cannot see their own decision actions', (tester) async {
    final fake = FakeServer({
      'GET /api/me': (_) => districtMe(),
      'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple'}]},
      'GET $budgetPath': (_) => {'data': [budgetRow(status: 'submitted')]},
      'GET $detailPath': (_) => {'data': budgetDetail(status: 'submitted', preparedBy: 'u9', submittedBy: 'u3')},
      'GET $availabilityPath': (_) => {'data': {'committedCents': 0, 'remainingCents': 1000}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await tester.tap(find.widgetWithText(ListTile, 'Maple · 2026-27'));
    await tester.pumpAndSettle();

    expect(find.text('Another district approver must decide this budget.'), findsOneWidget);
    expect(find.text('Approve budget'), findsNothing);
    expect(find.text('Return for changes'), findsNothing);
  });

  testWidgets('a 429 during the post-save refresh keeps the saved line and shows the toast', (tester) async {
    var listGets = 0;
    final fake = FakeServer({
      'GET $budgetPath': (r) {
        listGets++;
        if (listGets > 1) return http.Response('{"error":"rate_limited"}', 429);
        return {'data': [budgetRow()]};
      },
      'GET $detailPath': (_) => {'data': budgetDetail()},
      'GET $availabilityPath': (_) => {'data': {'committedCents': 0, 'remainingCents': 2000}},
      'PATCH $budgetPath/b1/lines/l1': (r) {
        expect(jsonDecode(r.body), {
          'category': 'Supplies',
          'description': 'Paper plus',
          'amountCents': 2000,
        });
        return {'data': budgetLine(amountCents: 2000)};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await tester.tap(find.widgetWithText(ListTile, '2026-27'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Edit'));
    await tester.pumpAndSettle();

    final editForm = find.byKey(const ValueKey('edit-l1'));
    await tester.enterText(find.descendant(of: editForm, matching: find.widgetWithText(TextField, 'Description')), 'Paper plus');
    await tester.enterText(find.descendant(of: editForm, matching: find.widgetWithText(TextField, 'Amount (USD)')), '20.00');
    await tester.tap(find.text('Save line'));
    await tester.pumpAndSettle();

    expect(listGets, 2);
    expect(find.text("Saved. Couldn't refresh; try again in a minute."), findsOneWidget);
    expect(find.text('Line 1 · Supplies'), findsOneWidget);
    expect(find.text('Amount: \$20.00'), findsOneWidget);
    expect(find.text('Something went wrong'), findsNothing);
  });

  testWidgets('pull-to-refresh reloads list, detail and availability once', (tester) async {
    var listGets = 0;
    var detailGets = 0;
    var availabilityGets = 0;
    final fake = FakeServer({
      'GET $budgetPath': (_) {
        listGets++;
        return {'data': [budgetRow()]};
      },
      'GET $detailPath': (_) {
        detailGets++;
        return {'data': budgetDetail()};
      },
      'GET $availabilityPath': (_) {
        availabilityGets++;
        return {'data': {'committedCents': 400, 'remainingCents': 600}};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await tester.tap(find.widgetWithText(ListTile, '2026-27'));
    await tester.pumpAndSettle();

    expect(listGets, 1);
    expect(detailGets, 1);
    expect(availabilityGets, 1);

    await tester.widget<RefreshIndicator>(find.byType(RefreshIndicator).first).onRefresh();
    await tester.pumpAndSettle();

    expect(listGets, 2);
    expect(detailGets, 2);
    expect(availabilityGets, 2);
    expect(find.text('Committed: \$4.00'), findsOneWidget);
  });

  testWidgets('a missing budget keeps its selection and offers a way back', (tester) async {
    var detailGets = 0;
    final fake = FakeServer({
      'GET $budgetPath': (_) => {'data': [budgetRow()]},
      'GET $detailPath': (_) {
        detailGets++;
        return http.Response('{"error":"school_budget_not_found"}', 404);
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await tester.tap(find.widgetWithText(ListTile, '2026-27'));
    await tester.pumpAndSettle();

    expect(find.text("This budget couldn't be found."), findsOneWidget);
    expect(detailGets, 1);

    await tester.tap(find.text('Back to budgets'));
    await tester.pumpAndSettle();

    expect(find.text("This budget couldn't be found."), findsNothing);
    expect(find.descendant(of: find.byType(ListTile), matching: find.text('2026-27')), findsOneWidget);
    expect(detailGets, 1);
  });

  testWidgets('an idempotent create loads availability and reuses it on reopen', (tester) async {
    var listGets = 0;
    var availabilityGets = 0;
    final fake = FakeServer({
      'GET $budgetPath': (_) {
        listGets++;
        return {'data': listGets == 1 ? <Map<String, Object?>>[] : [budgetRow()]};
      },
      'POST $budgetPath': (_) => {'data': budgetDetail()},
      'GET $availabilityPath': (_) {
        availabilityGets++;
        return {'data': {'committedCents': 400, 'remainingCents': 600}};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await tester.enterText(find.widgetWithText(TextField, 'Fiscal year').last, '2026-27');
    await tester.tap(find.text('Create draft budget'));
    await tester.pumpAndSettle();

    expect(find.text('Committed: \$4.00'), findsOneWidget);
    expect(availabilityGets, 1);

    await tester.tap(find.widgetWithText(ListTile, '2026-27'));
    await tester.pumpAndSettle();
    expect(availabilityGets, 1);
  });

  testWidgets('a school switch during a write unlocks the new screen', (tester) async {
    final post = Completer<Object?>();
    final fake = FakeServer({
      'GET $budgetPath': (_) => {'data': [budgetRow()]},
      'GET $detailPath': (_) => {'data': budgetDetail(lines: const [])},
      'POST $budgetPath': (_) => post.future,
    }, role: 'principal');
    final app = await launch(tester, fake);
    await openTab(tester, 'Budgets');
    FilledButton createButton() => tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Create draft budget'));

    await tester.enterText(find.widgetWithText(TextField, 'Fiscal year').last, '2026-27');
    await tester.tap(find.text('Create draft budget'));
    await tester.pump();
    expect(createButton().onPressed, isNull);

    app.me = const Me(userId: 'u2', displayName: 'Other Principal', role: 'principal', districtId: 'd1', schoolId: 's2');
    app.notifyListeners();
    await tester.pumpAndSettle();
    expect(createButton().onPressed, isNotNull);

    post.complete({'data': budgetDetail(lines: const [])});
    await tester.pumpAndSettle();
    expect(createButton().onPressed, isNotNull);
  });

  testWidgets('an oversized amount never reaches the save handler', (tester) async {
    final fake = FakeServer({
      'GET $budgetPath': (_) => {'data': [budgetRow()]},
      'GET $detailPath': (_) => {'data': budgetDetail(lines: const [])},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await tester.tap(find.widgetWithText(ListTile, '2026-27'));
    await tester.pumpAndSettle();

    await tester.enterText(find.widgetWithText(TextField, 'Line number'), '1');
    await tester.enterText(find.widgetWithText(TextField, 'Category'), 'Supplies');
    await tester.enterText(find.widgetWithText(TextField, 'Description'), 'Paper');
    await tester.enterText(find.widgetWithText(TextField, 'Amount (USD)'), '99999999999999999999999999.99');
    await tester.tap(find.text('Add line'));
    await tester.pumpAndSettle();

    expect(find.textContaining('Enter a line number (1-9999)'), findsOneWidget);
    expect(fake.sent('POST', '$budgetPath/b1/lines'), isEmpty);
  });

  testWidgets('a generation bump during a line save does not stick busy state', (tester) async {
    final patch = Completer<Object?>();
    final fake = FakeServer({
      'GET $budgetPath': (_) => {'data': [budgetRow()]},
      'GET $detailPath': (_) => {'data': budgetDetail()},
      'GET $availabilityPath': (_) => {'data': {'committedCents': 0, 'remainingCents': 1000}},
      'PATCH $budgetPath/b1/lines/l1': (_) => patch.future,
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await tester.tap(find.widgetWithText(ListTile, '2026-27'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Edit'));
    await tester.pumpAndSettle();

    final editForm = find.byKey(const ValueKey('edit-l1'));
    await tester.enterText(find.descendant(of: editForm, matching: find.widgetWithText(TextField, 'Amount (USD)')), '20.00');
    await tester.tap(find.text('Save line'));
    await tester.pump();
    expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Save line')).onPressed, isNull);

    await tester.widget<RefreshIndicator>(find.byType(RefreshIndicator).first).onRefresh();
    await tester.pumpAndSettle();

    patch.complete({'data': budgetLine(amountCents: 2000)});
    await tester.pumpAndSettle();

    expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Create draft budget')).onPressed, isNotNull);
  });

  testWidgets('saving a 6th line does not fetch its availability and follows the first-5 rule', (tester) async {
    final calls = <String>[];
    var saved = budgetDetail(lines: [
      for (var n = 1; n <= 5; n++) budgetLine(id: 'l$n', lineNo: n),
    ]);
    final fake = FakeServer({
      'GET $budgetPath': (_) => {'data': [budgetRow()]},
      'GET $detailPath': (_) => {'data': saved},
      'GET /api/finance/school-budgets/b1/lines/l1/availability': (r) { calls.add(r.url.path); return {'data': {'committedCents': 0, 'remainingCents': 1000}}; },
      'GET /api/finance/school-budgets/b1/lines/l2/availability': (r) { calls.add(r.url.path); return {'data': {'committedCents': 0, 'remainingCents': 1000}}; },
      'GET /api/finance/school-budgets/b1/lines/l3/availability': (r) { calls.add(r.url.path); return {'data': {'committedCents': 0, 'remainingCents': 1000}}; },
      'GET /api/finance/school-budgets/b1/lines/l4/availability': (r) { calls.add(r.url.path); return {'data': {'committedCents': 0, 'remainingCents': 1000}}; },
      'GET /api/finance/school-budgets/b1/lines/l5/availability': (r) { calls.add(r.url.path); return {'data': {'committedCents': 0, 'remainingCents': 1000}}; },
      'GET /api/finance/school-budgets/b1/lines/l6/availability': (r) { calls.add(r.url.path); return {'data': {'committedCents': 9, 'remainingCents': 1}}; },
      'POST $budgetPath/b1/lines': (r) {
        final body = Map<String, Object?>.from(jsonDecode(r.body) as Map);
        expect(body['lineNo'], 6);
        saved = budgetDetail(lines: [
          for (var n = 1; n <= 6; n++) budgetLine(id: 'l$n', lineNo: n),
        ]);
        return {'data': budgetLine(id: 'l6', lineNo: 6)};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await tester.tap(find.widgetWithText(ListTile, '2026-27'));
    await tester.pumpAndSettle();
    expect(calls.where((p) => p.endsWith('/l6/availability')).length, 0);

    await tester.enterText(find.widgetWithText(TextField, 'Line number'), '6');
    await tester.enterText(find.widgetWithText(TextField, 'Category'), 'Supplies');
    await tester.enterText(find.widgetWithText(TextField, 'Description'), 'Paper');
    await tester.enterText(find.widgetWithText(TextField, 'Amount (USD)'), '10.00');
    await tester.ensureVisible(find.text('Add line'));
    await tester.tap(find.text('Add line'));
    await tester.pumpAndSettle();

    expect(find.text('Availability shown for the first 5 lines.'), findsOneWidget);
    expect(calls.where((p) => p.endsWith('/l6/availability')).length, 0);
  });

  testWidgets('removing a line reloads availability so a promoted 5th line is fetched', (tester) async {
    final calls = <String>[];
    var saved = budgetDetail(lines: [
      for (var n = 1; n <= 6; n++) budgetLine(id: 'l$n', lineNo: n),
    ]);
    final fake = FakeServer({
      'GET $budgetPath': (_) => {'data': [budgetRow()]},
      'GET $detailPath': (_) => {'data': saved},
      'GET /api/finance/school-budgets/b1/lines/l1/availability': (r) { calls.add(r.url.path); return {'data': {'committedCents': 0, 'remainingCents': 1000}}; },
      'GET /api/finance/school-budgets/b1/lines/l2/availability': (r) { calls.add(r.url.path); return {'data': {'committedCents': 0, 'remainingCents': 1000}}; },
      'GET /api/finance/school-budgets/b1/lines/l3/availability': (r) { calls.add(r.url.path); return {'data': {'committedCents': 0, 'remainingCents': 1000}}; },
      'GET /api/finance/school-budgets/b1/lines/l4/availability': (r) { calls.add(r.url.path); return {'data': {'committedCents': 0, 'remainingCents': 1000}}; },
      'GET /api/finance/school-budgets/b1/lines/l5/availability': (r) { calls.add(r.url.path); return {'data': {'committedCents': 0, 'remainingCents': 1000}}; },
      'GET /api/finance/school-budgets/b1/lines/l6/availability': (r) { calls.add(r.url.path); return {'data': {'committedCents': 600, 'remainingCents': 400}}; },
      'DELETE $budgetPath/b1/lines/l1': (_) {
        saved = budgetDetail(lines: [
          for (var n = 2; n <= 6; n++) budgetLine(id: 'l$n', lineNo: n),
        ]);
        return {'data': {'id': 'l1'}};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await tester.tap(find.widgetWithText(ListTile, '2026-27'));
    await tester.pumpAndSettle();
    expect(calls.where((p) => p.endsWith('/l6/availability')).length, 0);

    await tester.tap(find.widgetWithText(OutlinedButton, 'Remove').first);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Remove line'));
    await tester.pumpAndSettle();

    expect(calls.where((p) => p.endsWith('/l6/availability')).length, 1);
    expect(find.text('Committed: \$6.00'), findsOneWidget);
  });

  testWidgets('a district superintendent compares schools for the filtered year', (tester) async {
    const reportPath = '/api/finance/district-budget-report';
    final school = {'schoolId': 's1', 'schoolName': 'Maple', 'budgetedCents': 125050, 'committedCents': 0,
      'invoicedCents': 0, 'remainingCents': 125050, 'budgetStatusCounts': {'draft': 0, 'submitted': 0, 'approved': 1, 'returned': 0}};
    final fake = FakeServer({
      'GET /api/me': (_) => districtMe(),
      'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Maple'}]},
      'GET $budgetPath': (_) => {'data': <Object?>[]},
      'GET $reportPath': (_) => {'data': {'fiscalYear': '2026-27', 'schools': [school], 'districtTotal': school}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    expect(find.text('Enter a fiscal year above to compare every school.'), findsOneWidget);
    expect(fake.sent('GET', reportPath), isEmpty);

    await tester.enterText(find.byType(TextField).first, '2026-27');
    await tester.tap(find.text('View budgets'));
    await tester.pumpAndSettle();

    expect(fake.sent('GET', reportPath).single.url.queryParameters, {'fiscalYear': '2026-27'});
    await tester.scrollUntilVisible(find.text('District total'), 200, scrollable: find.byType(Scrollable).first);
    expect(find.textContaining('Budgeted \$1250.50'), findsWidgets);
    expect(find.textContaining('1 approved'), findsOneWidget);
  });

  test('budget against spending gives the share used and flags over budget in plain words', () {
    ({String used, String check, bool over}) use(int budgetedCents, int committedCents) =>
        budgetUse({'budgetedCents': budgetedCents, 'committedCents': committedCents});
    expect(use(100000, 40000), (used: '40%', check: 'Within budget', over: false));
    expect(use(100000, 99999), (used: '99%', check: 'Within budget', over: false));
    expect(use(100000, 100000), (used: '100%', check: 'Within budget', over: false));
    expect(use(100000, 100001), (used: '100%', check: 'Over budget by \$0.01', over: true));
    expect(use(100000, 250000), (used: '250%', check: 'Over budget by \$1500.00', over: true));
    expect(use(100000, 1), (used: 'Less than 1%', check: 'Within budget', over: false));
    expect(use(0, 0), (used: 'No approved budget', check: 'No approved budget', over: false));
    expect(use(0, 500), (used: 'No approved budget', check: 'Over budget by \$5.00', over: true));
  });

  testWidgets('the district report shows used and flags a school over budget', (tester) async {
    const reportPath = '/api/finance/district-budget-report';
    Map<String, Object?> row(String? id, String? name, int budgeted, int committed) => {
          'schoolId': id, 'schoolName': name, 'budgetedCents': budgeted, 'committedCents': committed,
          'invoicedCents': 0, 'remainingCents': budgeted - committed,
          'budgetStatusCounts': {'draft': 0, 'submitted': 0, 'approved': 1, 'returned': 0},
        };
    final fake = FakeServer({
      'GET /api/me': (_) => districtMe(),
      'GET /api/schools': (_) => {'data': [{'id': 's1', 'name': 'Lincoln'}, {'id': 's2', 'name': 'Maple'}]},
      'GET $budgetPath': (_) => {'data': <Object?>[]},
      'GET $reportPath': (_) => {'data': {'fiscalYear': '2026-27',
        'schools': [row('s1', 'Lincoln', 100000, 40000), row('s2', 'Maple', 50000, 60000)],
        'districtTotal': row(null, null, 150000, 100000)}},
    }, role: 'superintendent');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await tester.enterText(find.byType(TextField).first, '2026-27');
    await tester.tap(find.text('View budgets'));
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(find.textContaining('Remaining and Used compare committed with budgeted.'), 200,
        scrollable: find.byType(Scrollable).first);
    expect(find.text('1 school is over budget.'), findsOneWidget);
    expect(find.textContaining('Used 40% · Within budget'), findsOneWidget);
    expect(find.textContaining('Used 120% · Over budget by \$100.00'), findsOneWidget);
    expect(find.textContaining('Used 66% · Within budget'), findsOneWidget);
  });

  testWidgets('a principal never asks for the district report', (tester) async {
    final fake = FakeServer({'GET $budgetPath': (_) => {'data': <Object?>[]}}, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await tester.enterText(find.byType(TextField).first, '2026-27');
    await tester.tap(find.text('View budgets'));
    await tester.pumpAndSettle();

    expect(find.text('District report'), findsNothing);
    expect(fake.sent('GET', '/api/finance/district-budget-report'), isEmpty);
  });

  Finder lineField(String label) => find.widgetWithText(TextField, label);
  String typed(WidgetTester tester, Finder f) => tester.widget<TextField>(f).controller!.text;
  Future<void> openBudget(WidgetTester tester) async {
    await tester.tap(find.widgetWithText(ListTile, '2026-27'));
    await tester.pumpAndSettle();
  }

  Future<void> pull(WidgetTester tester) async {
    tester.widget<RefreshIndicator>(find.byType(RefreshIndicator).first).onRefresh();
    await tester.pumpAndSettle();
  }

  Future<void> typeLine(WidgetTester tester) async {
    await tester.enterText(lineField('Line number'), '2');
    await tester.enterText(lineField('Category'), 'Books');
    await tester.enterText(lineField('Description'), 'Readers');
    await tester.enterText(lineField('Amount (USD)'), '40.00');
  }

  testWidgets('a new line being typed survives a reload, even one that starts while it is being sent', (tester) async {
    final post = Completer<Object?>();
    final fake = FakeServer({
      'GET $budgetPath': (_) => {'data': [budgetRow()]},
      'GET $detailPath': (_) => {'data': budgetDetail(lines: const [])},
      'POST $budgetPath/b1/lines': (_) => post.future,
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await openBudget(tester);
    await typeLine(tester);
    await pull(tester);
    expect(typed(tester, lineField('Description')), 'Readers');

    await tester.tap(find.text('Add line'));
    await tester.pump();
    await pull(tester);
    post.complete({'data': budgetLine(id: 'l2', lineNo: 2)});
    await tester.pumpAndSettle();
    expect(fake.sent('POST', '$budgetPath/b1/lines'), hasLength(1));
    for (final label in ['Line number', 'Category', 'Description', 'Amount (USD)']) {
      expect(typed(tester, lineField(label)), '', reason: '$label was sent, so it can\'t be sent twice');
    }
  });

  testWidgets('an edited line survives a reload, and reopening it starts from the server', (tester) async {
    final fake = FakeServer({
      'GET $budgetPath': (_) => {'data': [budgetRow()]},
      'GET $detailPath': (_) => {'data': budgetDetail()},
      'GET $availabilityPath': (_) => {'data': {'committedCents': 0, 'remainingCents': 1000}},
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await openBudget(tester);
    await tester.tap(find.text('Edit'));
    await tester.pumpAndSettle();
    Finder edited() => find.descendant(of: find.byKey(const ValueKey('edit-l1')), matching: lineField('Description'));
    await tester.enterText(edited(), 'Card stock');
    await pull(tester);
    expect(typed(tester, edited()), 'Card stock');

    await tester.tap(find.text('Done'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Edit'));
    await tester.pumpAndSettle();
    expect(typed(tester, edited()), 'Paper');
  });

  testWidgets('after a save, an open line shows what the server has and keeps what is typed next', (tester) async {
    var line = budgetLine();
    final fake = FakeServer({
      'GET $budgetPath': (_) => {'data': [budgetRow()]},
      'GET $detailPath': (_) => {'data': budgetDetail(lines: [line])},
      'GET $availabilityPath': (_) => {'data': {'committedCents': 0, 'remainingCents': 1000}},
      'PATCH $budgetPath/b1/lines/l1': (r) {
        line = {...line, ...Map<String, Object?>.from(jsonDecode(r.body) as Map)};
        return {'data': line};
      },
    }, role: 'principal');
    await launch(tester, fake);
    await openTab(tester, 'Budgets');
    await openBudget(tester);
    await tester.tap(find.text('Edit'));
    await tester.pumpAndSettle();
    Finder edited(String label) => find.descendant(of: find.byKey(const ValueKey('edit-l1')), matching: lineField(label));
    Future<void> save(String label, String value) async {
      await tester.enterText(edited(label), value);
      await tester.tap(find.text('Save line'));
      await tester.pumpAndSettle();
    }

    await save('Amount (USD)', '50.00');
    await pull(tester);
    await save('Amount (USD)', '10.00');
    await pull(tester);
    expect(typed(tester, edited('Amount (USD)')), '10.00', reason: 'not the 50.00 saved before');

    await save('Description', 'Card');
    await tester.enterText(edited('Description'), 'Card stock');
    await pull(tester);
    expect(typed(tester, edited('Description')), 'Card stock');
  });

  testWidgets('a typed line does not follow the principal to another school', (tester) async {
    final fake = FakeServer({
      'GET /api/me': (r) => {'userId': 'u-p', 'role': 'principal', 'districtId': 'd1',
        'schoolId': r.headers['authorization'] == 'Bearer tok-2' ? 's2' : 's1'},
      'POST /api/session/membership': (_) => {'sessionToken': 'tok-2', 'csrfToken': 'csrf-2',
        'expiresAt': DateTime.now().add(const Duration(hours: 1)).toIso8601String()},
      'GET $budgetPath': (_) => {'data': [budgetRow()]},
      'GET $detailPath': (_) => {'data': budgetDetail(lines: const [])},
    }, role: 'principal');
    final app = await launch(tester, fake);
    await tester.pumpWidget(AppScope(controller: app, child: const MaterialApp(home: Scaffold(body: BudgetsScreen()))));
    await tester.pumpAndSettle();
    await openBudget(tester);
    await typeLine(tester);
    await app.switchMembership('second');
    await tester.pumpAndSettle();
    await openBudget(tester);
    expect(typed(tester, lineField('Description')), '');
    expect(typed(tester, lineField('Amount (USD)')), '');
  });
}
