import 'dart:convert';
import 'package:flutter/material.dart';

import '../../app/app_controller.dart';
import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _availabilityLimit = 5;
const _maxCents = 1000000000000;
const _statusLabels = {
  'draft': 'Draft',
  'submitted': 'Submitted for approval',
  'approved': 'Approved',
  'returned': 'Returned for changes',
};
const budgetErrorMessages = {
  'school_budget_role_required': "You don't have access to school budgets.",
  'school_budget_approver_required': 'Only a district budget approver can do that.',
  'invalid_school_budget_query': 'Check the fiscal year (use YYYY-YY, like 2026-27).',
  'invalid_school_budget': 'Check the school and fiscal year (use YYYY-YY, like 2026-27).',
  'invalid_school_budget_line': 'Check the line number, category, description and amount.',
  'invalid_school_budget_submit': "Couldn't submit this budget.",
  'invalid_school_budget_decision': 'Check the decision and reason.',
  'invalid_school_budget_request': 'Check the budget details and try again.',
  'school_budget_not_found': "This budget couldn't be found.",
  'school_budget_line_not_found': "This budget line couldn't be found.",
  'school_budget_forbidden': "You can't do that for this budget.",
  'school_budget_conflict': "This budget changed or can't be changed in its current state.",
  'invalid_id': "This budget link isn't valid.",
};
final _yearPattern = RegExp(r'^\d{4}-\d{2}$');

/// OPS-15: budget against spending for one school or the district total, from
/// the report's own figures. Used and over budget are measured on committed
/// cents, the same base as the report's remaining cents.
({String used, String check, bool over}) budgetUse(Json row) {
  final budgeted = integer(row['budgetedCents']), committed = integer(row['committedCents']);
  final over = committed > budgeted;
  final pct = budgeted > 0 ? committed * 100 ~/ budgeted : null;
  final used = pct == null
      ? 'No approved budget'
      : pct == 0 && committed > 0
          ? 'Less than 1%'
          : '$pct%';
  final check = over
      ? 'Over budget by ${money(committed - budgeted)}'
      : budgeted > 0
          ? 'Within budget'
          : 'No approved budget';
  return (used: used, check: check, over: over);
}

final _moneyPattern = RegExp(r'^\d+(\.\d{1,2})?$');
final _categoryPattern = RegExp(r'^[A-Za-z0-9][A-Za-z0-9 ._/-]*$');

bool _validYear(String value) => _yearPattern.hasMatch(value)
    && int.tryParse(value.substring(5)) == (int.parse(value.substring(0, 4)) + 1) % 100;

int? _cents(String raw) {
  final text = raw.trim();
  if (!_moneyPattern.hasMatch(text)) return null;
  final parts = text.split('.');
  final whole = int.tryParse(parts.first);
  if (whole == null) return null;
  final fraction = parts.length == 2 ? '${parts.last}00'.substring(0, 2) : '00';
  if (whole > _maxCents ~/ 100) return null;
  final value = whole * 100 + int.parse(fraction);
  return value <= _maxCents ? value : null;
}

String _errorText(ApiException e, String fallback) => budgetErrorMessages[e.error]
    ?? (e.status == 429 ? 'Too many requests. Try again in a minute.' : fallback);

String _statusLabel(String status) => _statusLabels[status] ?? status.replaceAll('_', ' ');

String _stateText(String status, {required bool deciding}) => switch (status) {
      'approved' => "Approved budgets and their lines can't be changed.",
      'submitted' => deciding
          ? 'Review this budget, then approve it or return it for changes.'
          : 'This budget is waiting for a district decision.',
      'returned' => deciding
          ? "The school hasn't sent this returned budget back for a decision yet."
          : 'This budget was returned. Make changes, then submit it again.',
      _ => deciding
          ? "This budget is still a draft. The school hasn't sent it for a decision yet."
          : 'Add lines, then submit this budget for approval.',
    };

class _Availability {
  const _Availability(this.data);
  const _Availability.failed() : data = null;
  final Json? data;
}

class _BudgetData {
  const _BudgetData({this.forbidden = false});
  final bool forbidden;
}

class BudgetsScreen extends StatefulWidget {
  const BudgetsScreen({super.key});

  @override
  State<BudgetsScreen> createState() => _BudgetsScreenState();
}

class _BudgetsScreenState extends State<BudgetsScreen> {
  Key _loaderKey = UniqueKey();
  bool _skipCacheClear = true;
  final _year = TextEditingController();
  final _createYear = TextEditingController();
  String _appliedYear = '';
  String? _openId;
  String? _editingLineId;
  // Bumped each time Edit is pressed, so a reopened line starts from what the server has.
  int _editSession = 0;
  String? _yearError;
  String? _createError;
  List<Json>? _list;
  String? _listKey;
  Json? _detail;
  final Map<String, Json> _detailCache = {};
  final Map<String, _Availability> _availability = {};
  Map<String, _Availability> _shownAvailability = const {};
  List<Json>? _schools;
  Json? _report;
  String? _identity;
  int? _visits;
  int _generation = 0;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _identity = _identityOf(AppScope.read(context));
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final identity = _identityOf(AppScope.of(context));
    if (identity != _identity) {
      _reset(identity);
      return;
    }
    final visit = TabVisit.maybeOf(context);
    if (visit == null) return;
    final before = _visits;
    _visits = visit.visits;
    if (before != null && visit.active && visit.visits > before) _forgetSaved();
  }

  @override
  void dispose() {
    _year.dispose();
    _createYear.dispose();
    super.dispose();
  }

  String _identityOf(AppController app) {
    final me = app.me;
    return [
      me?.userId ?? '',
      me?.role ?? '',
      me?.membershipRole ?? '',
      me?.districtId ?? '',
      me?.schoolId ?? '',
    ].join('|');
  }

  void _reset(String identity) {
    _generation++;
    _identity = identity;
    _busy = false;
    _year.clear();
    _createYear.clear();
    _appliedYear = '';
    _openId = null;
    _editingLineId = null;
    _yearError = null;
    _createError = null;
    _forgetSaved();
    _newLoader();
  }

  void _forgetSaved() {
    _generation++;
    _list = null;
    _listKey = null;
    _detail = null;
    _detailCache.clear();
    _availability.clear();
    _shownAvailability = const {};
    _schools = null;
    _report = null;
  }

  void _newLoader() {
    _skipCacheClear = true;
    _loaderKey = UniqueKey();
  }

  Future<_BudgetData> _loadForLoader() {
    if (_skipCacheClear) {
      _skipCacheClear = false;
    } else {
      _forgetSaved();
    }
    return _load();
  }

  String _path() => _appliedYear.isEmpty
      ? '/api/finance/school-budgets'
      : Uri(
          path: '/api/finance/school-budgets',
          queryParameters: {'fiscalYear': _appliedYear},
        ).toString();

  Future<_BudgetData> _load() async {
    final generation = ++_generation;
    final app = AppScope.read(context);
    final me = app.me;
    final schoolId = me?.schoolId;
    final districtWide = me?.role == 'superintendent' && schoolId == null;
    final listKey = '${schoolId ?? ''}|$_appliedYear';
    try {
      if (_list == null || _listKey != listKey) {
        final list = objs((await app.api.get(_path()))['data']);
        if (generation != _generation) return const _BudgetData();
        _list = list;
        _listKey = listKey;
      }
      if (districtWide && _schools == null) {
        try {
          final payload = (await app.api.get('/api/schools'))['data'];
          if (generation != _generation) return const _BudgetData();
          if (payload is List) _schools = objs(payload);
        } on ApiException catch (e) {
          if (e.isUnauthorized) rethrow;
        } catch (_) {}
      }
      // OPS-15: the district-wide rollup, for the year in the filter.
      if (districtWide && _appliedYear.isNotEmpty && _report?['fiscalYear'] != _appliedYear) {
        _report = null;
        try {
          final report = obj((await app.api.get(Uri(
            path: '/api/finance/district-budget-report',
            queryParameters: {'fiscalYear': _appliedYear},
          ).toString()))['data']);
          if (generation != _generation) return const _BudgetData();
          _report = report;
        } on ApiException catch (e) {
          if (e.isUnauthorized) rethrow;
        } catch (_) {}
      }
      final open = _openId;
      if (open == null || open.isEmpty) {
        if (generation != _generation) return const _BudgetData();
        _detail = null;
        _shownAvailability = const {};
        return const _BudgetData();
      }
      var detail = _detailCache[open];
      if (detail == null) {
        try {
          detail = obj((await app.api.get(
            '/api/finance/school-budgets/${Uri.encodeComponent(open)}',
          ))['data']);
          if (generation != _generation) return const _BudgetData();
          _detailCache[open] = detail;
        } on ApiException catch (e) {
          if (e.status == 404) {
            detail = null;
          } else if (e.status == 403) {
            return const _BudgetData(forbidden: true);
          } else {
            rethrow;
          }
        }
      }
      if (generation != _generation) return const _BudgetData();
      _detail = detail;
      if (detail != null) {
        await _loadAvailability(app, open, detail, generation);
      } else {
        _shownAvailability = const {};
      }
      if (generation != _generation) return const _BudgetData();
      return const _BudgetData();
    } on ApiException catch (e) {
      if (e.status == 403) return const _BudgetData(forbidden: true);
      rethrow;
    }
  }

  Future<void> _loadAvailability(AppController app, String budgetId, Json detail, int generation) async {
    final lines = objs(detail['lines']).take(_availabilityLimit).toList();
    final shown = <String, _Availability>{};
    final missing = <Json>[];
    for (final line in lines) {
      final id = str(line['id']);
      final cached = _availability['$budgetId:$id'];
      if (cached == null) {
        missing.add(line);
      } else {
        shown[id] = cached;
      }
    }
    if (missing.isNotEmpty) {
      final fetched = await Future.wait<MapEntry<String, _Availability>>(missing.map((line) async {
        final id = str(line['id']);
        try {
          final response = await app.api.get(
            '/api/finance/school-budgets/${Uri.encodeComponent(budgetId)}/lines/${Uri.encodeComponent(id)}/availability',
          );
          return MapEntry(id, _Availability(obj(response['data'])));
        } catch (_) {
          return MapEntry(id, const _Availability.failed());
        }
      }));
      if (generation != _generation) return;
      for (final entry in fetched) {
        shown[entry.key] = entry.value;
        if (entry.value.data != null) _availability['$budgetId:${entry.key}'] = entry.value;
      }
    }
    if (generation != _generation) return;
    _shownAvailability = shown;
  }

  void _applyDetail(Json detail) {
    final id = str(detail['id']);
    _detailCache[id] = detail;
    if (id == _openId) _detail = detail;
    if (_list == null) return;
    final row = <String, Object?>{
      'id': id,
      'schoolId': detail['schoolId'],
      'fiscalYear': detail['fiscalYear'],
      'status': detail['status'],
      'lineCount': detail['lineCount'] ?? objs(detail['lines']).length,
      'totalCents': detail['totalCents'] ?? 0,
    };
    final i = _list!.indexWhere((item) => str(item['id']) == id);
    if (i < 0) {
      _list!.insert(0, row);
    } else {
      _list![i] = {..._list![i], ...row};
    }
  }

  void _applyLine(String budgetId, Json line, {bool removed = false}) {
    final detail = _detailCache[budgetId];
    if (detail == null) return;
    final lineId = str(line['id']);
    final lines = objs(detail['lines']).where((item) => str(item['id']) != lineId).toList();
    if (!removed) lines.add(Map<String, Object?>.from(line));
    lines.sort((a, b) {
      int cmp = integer(a['lineNo']).compareTo(integer(b['lineNo']));
      return cmp != 0 ? cmp : str(a['id']).compareTo(str(b['id']));
    });
    final total = lines.fold<int>(0, (sum, item) => sum + integer(item['amountCents']));
    _applyDetail({
      ...detail,
      'lines': lines,
      'lineCount': lines.length,
      'totalCents': total,
    });
    _availability.remove('$budgetId:$lineId');
    if (_shownAvailability.containsKey(lineId)) {
      _shownAvailability = {
        for (final entry in _shownAvailability.entries)
          if (entry.key != lineId) entry.key: entry.value,
      };
    }
  }

  void _applyYear() {
    final value = _year.text.trim();
    if (value.isNotEmpty && !_validYear(value)) {
      setState(() => _yearError = 'Enter a fiscal year like 2026-27, or leave it blank.');
      return;
    }
    setState(() {
      _yearError = null;
      _appliedYear = value;
      _openId = null;
      _editingLineId = null;
      _detail = null;
      _shownAvailability = const {};
      _newLoader();
    });
  }

  void _backToList() => setState(() {
        _openId = null;
        _detail = null;
        _shownAvailability = const {};
        _newLoader();
      });

  Future<void> _refreshAfterWrite(int generation, String success) async {
    if (!mounted || generation != _generation) return;
    final app = AppScope.read(context);
    final schoolId = app.me?.schoolId;
    final key = '${schoolId ?? ''}|$_appliedYear';
    try {
      final fresh = objs((await app.api.get(_path()))['data']);
      if (!mounted || generation != _generation) return;
      setState(() {
        _list = fresh;
        _listKey = key;
      });
      toast(context, success);
    } catch (_) {
      if (mounted && generation == _generation) {
        toast(context, "Saved. Couldn't refresh; try again in a minute.");
      }
    }
  }

  Future<bool> _write({
    required Future<Json?> Function() send,
    required String fallback,
    required String success,
    void Function(Json data)? apply,
  }) async {
    if (_busy) return false;
    final generation = _generation;
    setState(() => _busy = true);
    try {
      final data = await send();
      if (!mounted || generation != _generation) return false;
      if (data != null && data.isNotEmpty && apply != null) {
        setState(() => apply(data));
      }
      await _refreshAfterWrite(generation, success);
      return true;
    } on ApiException catch (e) {
      if (mounted && generation == _generation) toast(context, _errorText(e, fallback));
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<Json?> _dataOf(Future<Map<String, Object?>> request) async {
    final body = await request;
    return obj(body['data']);
  }

  Future<Json?> _dataOfWrite(Future<WriteResult> request) async {
    final result = await request;
    return result.json == null ? null : obj(result.json!['data']);
  }

  Future<void> _create(String fiscalYear, String schoolId) async {
    if (!_validYear(fiscalYear)) {
      setState(() => _createError = 'Enter a fiscal year like 2026-27.');
      return;
    }
    final app = AppScope.read(context);
    final generation = _generation;
    Json? created;
    final saved = await _write(
      send: () => _dataOfWrite(app.api.post(
        '/api/finance/school-budgets',
        {'schoolId': schoolId, 'fiscalYear': fiscalYear},
      )),
      fallback: "Couldn't create the budget.",
      success: 'Budget ready.',
      apply: (data) {
        created = data;
        _createYear.clear();
        _createError = null;
        _year.text = fiscalYear;
        _appliedYear = fiscalYear;
        _openId = str(data['id']);
        _applyDetail(data);
      },
    );
    if (saved && mounted && generation == _generation) {
      if (created != null) await _loadAvailability(app, str(created!['id']), created!, generation);
      if (mounted && generation == _generation) setState(() {});
    }
  }

  Future<bool> _saveLine(Json budget, Json? line, Draft draft, String category, String description, int amountCents, int lineNo) async {
    final app = AppScope.read(context);
    final budgetId = str(budget['id']);
    final editing = line != null;
    final generation = _generation;
    final saved = await _write(
      send: () async {
        if (!editing) {
          // A new line is cleared as soon as the server takes it, even if a reload started meanwhile.
          return draft.send(() => _dataOfWrite(app.api.post(
                '/api/finance/school-budgets/${Uri.encodeComponent(budgetId)}/lines',
                {'lineNo': lineNo, 'category': category, 'description': description, 'amountCents': amountCents},
              )));
        }
        final data = await _dataOf(app.api.patch(
          '/api/finance/school-budgets/${Uri.encodeComponent(budgetId)}/lines/${Uri.encodeComponent(str(line['id']))}',
          {'category': category, 'description': description, 'amountCents': amountCents},
        ));
        // The form now starts from what was saved, so words typed after this outlive a reload.
        draft.values['from'] = _lineContent(category, description, amountCents);
        return data;
      },
      fallback: "Couldn't save this line.",
      success: editing ? 'Line saved.' : 'Line added.',
      apply: (data) => _applyLine(budgetId, data),
    );
    if (!saved || !mounted || generation != _generation) return saved;
    final detail = _detailCache[budgetId];
    if (detail == null) return saved;
    await _loadAvailability(app, budgetId, detail, generation);
    if (mounted && generation == _generation) setState(() {});
    return saved;
  }

  Future<void> _removeLine(Json budget, Json line) async {
    final budgetId = str(budget['id']);
    final lineId = str(line['id']);
    final yes = await confirm(
      context,
      title: 'Remove line ${integer(line['lineNo'])}?',
      text: 'Remove ${str(line['category'])} from this budget?',
      action: 'Remove line',
      danger: true,
    );
    if (!yes || !mounted) return;
    final generation = _generation;
    final removed = await _write(
      send: () => _dataOf(AppScope.read(context).api.delete(
        '/api/finance/school-budgets/${Uri.encodeComponent(budgetId)}/lines/${Uri.encodeComponent(lineId)}',
      )),
      fallback: "Couldn't remove this line.",
      success: 'Line removed.',
      apply: (data) => _applyLine(budgetId, {'id': str(data['id'])}, removed: true),
    );
    if (!removed || !mounted || generation != _generation) return;
    final detail = _detailCache[budgetId];
    if (detail == null) return;
    await _loadAvailability(AppScope.read(context), budgetId, detail, generation);
    if (mounted && generation == _generation) setState(() {});
  }

  Future<void> _submit(Json detail) async {
    final budgetId = str(detail['id']);
    await _write(
      send: () => _dataOfWrite(AppScope.read(context).api.post(
        '/api/finance/school-budgets/${Uri.encodeComponent(budgetId)}/submit',
        const {},
      )),
      fallback: "Couldn't submit this budget.",
      success: 'Budget submitted for approval.',
      apply: _applyDetail,
    );
  }

  Future<void> _decide(Json detail, bool approve) async {
    String reason = '';
    if (!approve) {
      final answer = await promptText(
        context,
        title: 'Return this budget?',
        text: 'The school will see the reason and can send the budget back after changes.',
        label: 'Reason for returning',
        action: 'Return for changes',
      );
      if (answer == null || !mounted) return;
      reason = answer.trim();
    }
    final budgetId = str(detail['id']);
    await _write(
      send: () => _dataOfWrite(AppScope.read(context).api.post(
        '/api/finance/school-budgets/${Uri.encodeComponent(budgetId)}/decision',
        <String, Object?>{
          'approve': approve,
          if (reason.isNotEmpty) 'reason': reason,
        },
      )),
      fallback: "Couldn't save the decision.",
      success: approve ? 'Budget approved.' : 'Budget returned for changes.',
      apply: _applyDetail,
    );
  }

  String _schoolName(String id) {
    for (final school in _schools ?? const <Json>[]) {
      if (str(school['id']) == id) return str(school['name'], 'School not shown');
    }
    return 'School not shown';
  }

  String _budgetSchool(Json budget, {required bool show}) => show ? ' for ${_schoolName(str(budget['schoolId']))}' : '';

  String _availabilityText(String lineId, String key) {
    final av = _shownAvailability[lineId];
    if (av == null) return '—';
    if (av.data == null) return "Couldn't load";
    return money(av.data![key]);
  }

  Widget _button(String label, String semantics, VoidCallback? onPressed, {bool filled = false}) => Semantics(
        button: true,
        enabled: onPressed != null,
        label: semantics,
        onTap: onPressed,
        excludeSemantics: true,
        child: SizedBox(
          width: double.infinity,
          height: 48,
          child: filled
              ? FilledButton(onPressed: onPressed, child: Text(label))
              : OutlinedButton(onPressed: onPressed, child: Text(label)),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final role = app.me?.role ?? '';
    final schoolId = app.me?.schoolId;
    final canEdit = role == 'principal';
    final canDecide = role == 'superintendent' && schoolId == null;
    final mySchool = app.brand?.placeName ?? 'your school';
    // Above the keyed Loader, so a typed line outlives a new one. Another account starts empty.
    return KeepDrafts(key: ValueKey(_identity), child: Loader<_BudgetData>(
      key: _loaderKey,
      load: _loadForLoader,
      builder: (context, data, _) {
        if (data.forbidden) {
          return ListView(padding: const EdgeInsets.all(16), children: const [
            SectionCard(children: [Text("You don't have access to school budgets.")]),
          ]);
        }
        final showSchool = canDecide && _schools != null;
        final list = _list ?? const <Json>[];
        final detail = _detail;
        final failed = _shownAvailability.values.any((value) => value.data == null);
        return ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(title: 'Fiscal year', children: [
            TextField(
              controller: _year,
              keyboardType: TextInputType.text,
              textInputAction: TextInputAction.done,
              onSubmitted: (_) => _applyYear(),
              decoration: InputDecoration(
                labelText: 'Fiscal year',
                hintText: '2026-27',
                helperText: 'Format: YYYY-YY. Leave blank to see recent years.',
                errorText: _yearError,
              ),
            ),
            const SizedBox(height: 8),
            _button('View budgets', 'View budgets', _applyYear),
          ]),
          if (canEdit && schoolId != null)
            SectionCard(title: 'Create a budget', children: [
              const Text('Create a draft budget for your school and fiscal year.'),
              const SizedBox(height: 8),
              TextField(
                controller: _createYear,
                keyboardType: TextInputType.text,
                decoration: InputDecoration(
                  labelText: 'Fiscal year',
                  hintText: '2026-27',
                  errorText: _createError,
                ),
              ),
              const SizedBox(height: 8),
              _button(
                'Create draft budget',
                'Create draft budget for ${_createYear.text.trim().isEmpty ? 'a fiscal year' : _createYear.text.trim()} at $mySchool',
                _busy ? null : () => _create(_createYear.text.trim(), schoolId),
                filled: true,
              ),
            ]),
          if (canDecide) _districtCard(),
          SectionCard(title: 'Budgets', children: [
            if (list.isEmpty)
              EmptyState(_appliedYear.isEmpty ? 'No budgets yet.' : 'No budgets for $_appliedYear.')
            else
              for (final budget in list) _budgetRow(budget, showSchool),
          ]),
          if (_openId != null && detail == null)
            SectionCard(children: [
              const Text("This budget couldn't be found."),
              const SizedBox(height: 8),
              _button('Back to budgets', 'Back to budgets', _backToList),
            ]),
          if (detail != null) ...[
            _detailCard(detail, showSchool, canDecide),
            _linesCard(detail, canEdit, failed),
            if (canEdit && const {'draft', 'returned'}.contains(str(detail['status'])))
              SectionCard(title: 'Submit for approval', children: [
                const Text('Submitting sends this budget to district finance for a decision.'),
                const SizedBox(height: 8),
                _button(
                  const {'draft', 'returned'}.contains(str(detail['status'])) && objs(detail['lines']).isNotEmpty
                      ? 'Submit budget'
                      : 'Add a line first',
                  'Submit ${str(detail['fiscalYear'])}${_budgetSchool(detail, show: showSchool)} budget for approval',
                  _busy
                      ? null
                      : objs(detail['lines']).isEmpty
                          ? () => toast(context, 'Add a line first.')
                          : () => _submit(detail),
                  filled: true,
                ),
              ]),
            if (canDecide && str(detail['status']) == 'submitted') _decisionCard(detail, showSchool),
          ],
        ]);
      },
    ));
  }

  Widget _districtCard() {
    final report = _report;
    String amounts(Json row) {
      final use = budgetUse(row);
      return 'Budgeted ${money(row['budgetedCents'])} · Committed ${money(row['committedCents'])} · '
          'Invoiced ${money(row['invoicedCents'])} · Remaining ${money(row['remainingCents'])}\n'
          'Used ${use.used} · ${use.check}';
    }
    final error = Theme.of(context).colorScheme.error;
    TextStyle? flagged(Json row) => budgetUse(row).over ? TextStyle(color: error, fontWeight: FontWeight.w600) : null;
    final schools = report == null ? const <Json>[] : objs(report['schools']);
    final overCount = schools.where((school) => budgetUse(school).over).length;
    String counts(Json row) {
      final found = obj(row['budgetStatusCounts']).entries.where((e) => integer(e.value) > 0);
      return found.isEmpty ? 'No budget' : found.map((e) => '${integer(e.value)} ${e.key}').join(', ');
    }

    return SectionCard(title: 'District report', children: [
      if (_appliedYear.isEmpty)
        const Text('Enter a fiscal year above to compare every school.')
      else if (report == null)
        const EmptyState("Couldn't load the district report. Try again.")
      else if (schools.isEmpty)
        const EmptyState('No schools in this district yet.')
      else ...[
        Text(overCount == 0
            ? 'No school is over budget.'
            : '$overCount ${overCount == 1 ? 'school is' : 'schools are'} over budget.'),
        for (final school in schools)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(str(school['schoolName'])),
            subtitle: Text('${amounts(school)}\n${counts(school)}', style: flagged(school)),
          ),
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('District total'),
          subtitle: Text(amounts(obj(report['districtTotal'])), style: flagged(obj(report['districtTotal']))),
        ),
        const Text(
          "Committed is purchases on approved budgets that weren't rejected or cancelled. "
          'Invoiced is vendor invoices on those purchases. Remaining and Used compare committed with budgeted.',
        ),
      ],
    ]);
  }

  Widget _budgetRow(Json budget, bool showSchool) {
    final id = str(budget['id']);
    final fiscalYear = str(budget['fiscalYear']);
    final status = str(budget['status']);
    final selected = id == _openId;
    final school = _budgetSchool(budget, show: showSchool);
    void onTap() => setState(() {
          _openId = id;
          _editingLineId = null;
          _shownAvailability = const {};
          _newLoader();
        });
    return Semantics(
      button: true,
      label: '${selected ? 'Viewing' : 'View'} $fiscalYear budget$school, ${_statusLabel(status)}, '
          '${integer(budget['lineCount'])} lines, ${money(budget['totalCents'])}',
      onTap: onTap,
      excludeSemantics: true,
      child: ListTile(
        contentPadding: EdgeInsets.zero,
        selected: selected,
        title: Text('${showSchool ? '${_schoolName(str(budget['schoolId']))} · ' : ''}$fiscalYear'),
        subtitle: Text('${_statusLabel(status)} · ${integer(budget['lineCount'])} lines · ${money(budget['totalCents'])}'),
        trailing: const Icon(Icons.chevron_right),
        onTap: onTap,
      ),
    );
  }

  Widget _detailCard(Json detail, bool showSchool, bool deciding) => SectionCard(
        title: 'Budget ${str(detail['fiscalYear'])}${_budgetSchool(detail, show: showSchool)}',
        children: [
          StatusChip(
            str(detail['status']),
            text: _statusLabel(str(detail['status'])),
            tone: str(detail['status']) == 'returned' ? ChipTone.bad : null,
          ),
          const SizedBox(height: 8),
          Text('${objs(detail['lines']).length} lines · ${money(detail['totalCents'])}'),
          const SizedBox(height: 8),
          Text(_stateText(str(detail['status']), deciding: deciding)),
          if (str(detail['decisionReason']).isNotEmpty) ...[
            const SizedBox(height: 8),
            Text('Reason: ${str(detail['decisionReason'])}'),
          ],
        ],
      );

  Widget _linesCard(Json detail, bool canEdit, bool failed) {
    final budgetId = str(detail['id']);
    final lines = objs(detail['lines']);
    final editable = canEdit && const {'draft', 'returned'}.contains(str(detail['status']));
    return SectionCard(title: 'Budget lines', children: [
      if (lines.isEmpty) const EmptyState('No lines yet.'),
      for (final line in lines) ...[
        _lineRow(detail, line, editable),
        if (editable && _editingLineId == str(line['id'])) ...[
          const SizedBox(height: 8),
          _LineForm(
            key: ValueKey('edit-${str(line['id'])}'),
            line: line,
            draftId: 'budget-line/edit/${str(line['id'])}/$_editSession',
            onSave: (draft, category, description, cents, lineNo) =>
                _saveLine(detail, line, draft, category, description, cents, lineNo),
          ),
        ],
        const Divider(),
      ],
      if (lines.length > _availabilityLimit)
        const Notice('Availability shown for the first 5 lines.'),
      if (failed)
        const Notice("Some line availability couldn't load. Try again in a minute."),
      if (editable)
        _LineForm(
          key: ValueKey('add-$budgetId'),
          draftId: 'budget-line/add/$budgetId',
          onSave: (draft, category, description, cents, lineNo) =>
              _saveLine(detail, null, draft, category, description, cents, lineNo),
        ),
    ]);
  }

  Widget _lineRow(Json detail, Json line, bool editable) {
    final lineId = str(line['id']);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('Line ${integer(line['lineNo'])} · ${str(line['category'])}', style: Theme.of(context).textTheme.titleSmall),
      Text(str(line['description'])),
      const SizedBox(height: 4),
      Text('Amount: ${money(line['amountCents'])}'),
      Text('Committed: ${_availabilityText(lineId, 'committedCents')}'),
      Text('Remaining: ${_availabilityText(lineId, 'remainingCents')}'),
      if (editable) ...[
        const SizedBox(height: 8),
        Row(children: [
          Expanded(child: SizedBox(height: 48, child: OutlinedButton(
            onPressed: _busy ? null : () => setState(() {
              _editingLineId = _editingLineId == lineId ? null : lineId;
              _editSession++;
            }),
            child: Text(_editingLineId == lineId ? 'Done' : 'Edit'),
          ))),
          const SizedBox(width: 8),
          Expanded(child: SizedBox(height: 48, child: OutlinedButton(
            onPressed: _busy ? null : () => _removeLine(detail, line),
            child: const Text('Remove'),
          ))),
        ]),
      ],
    ]);
  }

  Widget _decisionCard(Json detail, bool showSchool) {
    final me = AppScope.read(context).me;
    final userId = me?.userId ?? '';
    final mine = [detail['preparedBy'], detail['submittedBy']].contains(userId);
    if (mine) {
      return const SectionCard(children: [Text('Another district approver must decide this budget.')]);
    }
    final fiscalYear = str(detail['fiscalYear']);
    final school = _budgetSchool(detail, show: showSchool);
    return SectionCard(title: 'Decision', children: [
      const Text('Approving locks the budget. Returning it lets the school make changes and submit again.'),
      const SizedBox(height: 8),
      _button(
        'Approve budget',
        'Approve $fiscalYear budget$school',
        _busy ? null : () => _decide(detail, true),
        filled: true,
      ),
      const SizedBox(height: 8),
      _button(
        'Return for changes',
        'Return $fiscalYear budget$school for changes',
        _busy ? null : () => _decide(detail, false),
      ),
    ]);
  }
}

String _lineContent(String category, String description, int cents) => jsonEncode([category, description, cents]);

class _LineForm extends StatefulWidget {
  const _LineForm({super.key, this.line, required this.draftId, required this.onSave});
  final Json? line;
  final String draftId;
  final Future<bool> Function(Draft draft, String category, String description, int cents, int lineNo) onSave;

  @override
  State<_LineForm> createState() => _LineFormState();
}

class _LineFormState extends State<_LineForm> {
  late final Draft _draft;
  TextEditingController get _lineNo => _draft.text('lineNo');
  TextEditingController get _category => _draft.text('category');
  TextEditingController get _description => _draft.text('description');
  TextEditingController get _amount => _draft.text('amount');
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _draft = Draft.of(context, widget.draftId);
    final line = widget.line;
    if (line == null) return;
    // After a reload the draft still holds what was typed, unless the line changed on the server:
    // then it is filled again, so old words don't overwrite it.
    final from = _lineContent(str(line['category']), str(line['description']), integer(line['amountCents']));
    if (_draft.values['from'] != from) {
      _draft.values['from'] = from;
      _lineNo.text = '${integer(line['lineNo'])}';
      _category.text = str(line['category']);
      _description.text = str(line['description']);
      _amount.text = (integer(line['amountCents']) / 100).toStringAsFixed(2);
    }
  }

  Future<void> _save() async {
    final lineNo = int.tryParse(_lineNo.text.trim());
    final category = _category.text.trim();
    final description = _description.text.trim();
    final cents = _cents(_amount.text);
    if (widget.line == null && (lineNo == null || lineNo < 1 || lineNo > 9999)
        || !_categoryPattern.hasMatch(category) || category.length > 80
        || description.isEmpty || description.length > 500 || cents == null) {
      setState(() => _error = 'Enter a line number (1-9999), category, description and amount (like 1250.00).');
      return;
    }
    setState(() {
      _error = null;
      _busy = true;
    });
    await widget.onSave(_draft, category, description, cents, lineNo ?? integer(widget.line?['lineNo']));
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (widget.line == null)
          TextField(
            controller: _lineNo,
            keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'Line number'),
          ),
        TextField(
          controller: _category,
          maxLength: 80,
          decoration: const InputDecoration(labelText: 'Category'),
        ),
        TextField(
          controller: _description,
          maxLength: 500,
          decoration: const InputDecoration(labelText: 'Description'),
        ),
        TextField(
          controller: _amount,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: const InputDecoration(labelText: 'Amount (USD)', hintText: '0.00'),
        ),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!)),
        const SizedBox(height: 8),
        SizedBox(
          width: double.infinity,
          height: 48,
          child: FilledButton.tonal(
            onPressed: _busy ? null : _save,
            child: Text(widget.line == null ? 'Add line' : 'Save line'),
          ),
        ),
      ]);
}
