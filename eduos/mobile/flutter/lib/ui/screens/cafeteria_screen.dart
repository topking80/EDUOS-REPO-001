import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'operations_screen.dart';

const _services = {
  'breakfast': 'Breakfast',
  'lunch': 'Lunch',
  'snack': 'Snack',
  'supper': 'Supper'
};
const _reasons = {
  'duplicate': 'Duplicate',
  'wrong_learner': 'Wrong learner',
  'not_taken': 'Meal not taken',
  'other': 'Other'
};
const _refused = 'You don’t have access to this action.';

String _learner(Json row) {
  final name = [row['displayName'], row['localStudentNumber']]
      .whereType<String>()
      .where((s) => s.isNotEmpty)
      .join(' · ');
  return name.isEmpty ? 'Learner unavailable' : name;
}

String _message(ApiException e) => switch (e.error) {
      'already_served' => 'This learner already received this meal today.',
      'already_voided' => 'This meal was already voided.',
      'not_school_day' => 'Only today’s meals can be voided.',
      'learner_not_found' => 'Learner unavailable. Search again.',
      'date_required' || 'invalid_date' => 'Enter a valid date (YYYY-MM-DD).',
      'school_id_required' || 'invalid_school_id' => 'Choose a school.',
      _ => switch (e.status) {
          400 => 'Check the details and try again.',
          403 => _refused,
          409 => 'The record changed. Refresh and check it.',
          429 => 'Too many requests. Try again in a minute.',
          _ => 'Could not verify the register. Refresh before trying again.',
        }
    };

class CafeteriaScreen extends StatefulWidget {
  const CafeteriaScreen({super.key});
  @override
  State<CafeteriaScreen> createState() => _CafeteriaScreenState();
}

class _CafeteriaScreenState extends State<CafeteriaScreen> {
  bool _operations = false;
  // Keep an unfinished work item when staff return to the register.
  OperationsScreen? _queue;
  @override
  Widget build(BuildContext context) {
    final role = AppScope.of(context).me?.role;
    final district = role == 'it_admin' || role == 'superintendent';
    if (role != 'lunch_staff' && role != 'principal' && !district) {
      return const EmptyState(_refused);
    }
    if (role != 'lunch_staff') return _Register(district: district);
    // The shell keeps inactive tabs mounted. Drop learner data on every exit.
    final active = TabVisit.maybeOf(context)?.active ?? true;
    return Column(children: [
      OutlinedButton(
          onPressed: () => setState(() {
                _queue ??= OperationsScreen(domain: opsTabDomains['meals']);
                _operations = !_operations;
              }),
          child: Text(_operations ? 'Back to register' : 'Meal operations')),
      Expanded(
          child: Stack(fit: StackFit.expand, children: [
        if (_queue != null)
          Offstage(
              offstage: !_operations,
              child: ExcludeFocus(excluding: !_operations, child: _queue!)),
        if (active && !_operations) const _Register(staff: true),
      ])),
    ]);
  }
}

class _Register extends StatefulWidget {
  const _Register({this.staff = false, this.district = false});
  final bool staff, district;
  @override
  State<_Register> createState() => _RegisterState();
}

class _RegisterState extends State<_Register> {
  final _scroll = ScrollController();
  final _search = TextEditingController();
  late final _date = TextEditingController(
      text: widget.district ? isoDate(DateTime.now()) : '');
  String _school = '', _service = 'lunch', _status = '';
  String? _voidId, _reason;
  List<Json>? _schools, _counts;
  List<Json> _results = [], _meals = [];
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _run(_refresh);
  }

  @override
  void dispose() {
    _scroll.dispose();
    _search.dispose();
    _date.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _status = '';
    });
    try {
      await action();
    } on ApiException catch (e) {
      _status = _message(e);
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        if (_status.isNotEmpty && _scroll.hasClients) _scroll.jumpTo(0);
      }
    }
  }

  void _clearReport() {
    _counts = null;
    _meals = [];
    _status = '';
  }

  Future<void> _refresh() async {
    _clearReport();
    final api = AppScope.read(context).api;
    final day = _date.text.trim();
    final parsed = DateTime.tryParse(day);
    if ((widget.district && day.isEmpty) ||
        (day.isNotEmpty && (parsed == null || isoDate(parsed) != day))) {
      throw const ApiException(400, 'invalid_date');
    }
    final query = {
      if (day.isNotEmpty) 'date': day,
      if (_school.isNotEmpty) 'schoolId': _school
    };
    final path = Uri(
            path: '/api/meal-service/counts',
            queryParameters: query.isEmpty ? null : query)
        .toString();
    if (widget.district) {
      _schools ??= objs((await api.get('/api/schools'))['data']);
    }
    if (!mounted) return;
    final data = await Future.wait(
        [api.get(path), if (widget.staff) api.get('/api/meal-service/meals')]);
    _counts = objs(data.first['data']);
    if (widget.staff) {
      _meals = objs(data.last['data'])
          .reversed
          .where((m) => m['status'] == 'served')
          .toList();
    }
  }

  void _find() => _run(() async {
        _results = [];
        final q = _search.text.trim();
        if (q.isEmpty) {
          _status = 'Enter a learner name or school number.';
          return;
        }
        final path =
            Uri(path: '/api/meal-service/learners', queryParameters: {'q': q})
                .toString();
        _results = objs((await AppScope.read(context).api.get(path))['data']);
        _status = _results.isEmpty
            ? 'No match. Try another name or number.'
            : 'Choose a learner to record the meal.';
      });

  void _save(String path, Json body, String message) => _run(() async {
        await AppScope.read(context).api.post(path, body);
        if (!mounted) return;
        _search.clear();
        _results = [];
        _voidId = null;
        _reason = null;
        try {
          await _refresh();
          _status = message;
        } on ApiException {
          _status =
              '$message Could not refresh totals and meals. Refresh counts to try again.';
        }
      });

  Widget _choice(String label, Map<String, String> options, String? value,
          ValueChanged<String> select) =>
      DropdownButtonFormField<String>(
        isExpanded: true,
        value: value,
        decoration: InputDecoration(labelText: label),
        items: [
          for (final e in options.entries)
            DropdownMenuItem(
                value: e.key,
                child:
                    Text(e.value, overflow: TextOverflow.ellipsis, maxLines: 1))
        ],
        onChanged: _busy ? null : (v) => select(v!),
      );

  Widget _meal(Json m) {
    final id = str(m['id']);
    final label =
        '${_learner(m)} · ${_services[m['service']]} · ${fmtTime(date(m['servedAt']))}';
    return SectionCard(children: [
      Text(label),
      if (_voidId != id)
        OutlinedButton(
            onPressed: _busy
                ? null
                : () => setState(() {
                      _voidId = id;
                      _reason = null;
                      _status = '';
                    }),
            child: Text('Void', semanticsLabel: 'Void $label'))
      else ...[
        _choice(
            'Reason', _reasons, _reason, (v) => setState(() => _reason = v)),
        Wrap(children: [
          FilledButton(
              onPressed: _busy || _reason == null
                  ? null
                  : () => _save(
                      '/api/meal-service/meals/${Uri.encodeComponent(id)}/void',
                      {'reason': _reason},
                      'Meal voided.'),
              child: const Text('Void meal')),
          TextButton(
              onPressed: _busy ? null : () => setState(() => _voidId = null),
              child: const Text('Cancel')),
        ]),
      ]
    ]);
  }

  Widget _total(String service) {
    final rows = _counts!.where((r) => r['service'] == service);
    int sum(String key) => rows.fold(0, (n, r) => n + integer(r[key]));
    return Text(
        '${_services[service]} · ${sum('served')} served · ${sum('voided')} voided');
  }

  @override
  Widget build(BuildContext context) {
    return ListView.builder(
        controller: _scroll,
        padding: const EdgeInsets.all(16),
        itemCount: 1 + _meals.length,
        itemBuilder: (context, i) {
          if (i > 0) return _meal(_meals[i - 1]);
          return SectionCard(
              title: widget.staff ? 'Meal register' : 'Daily meal counts',
              children: [
                if (_busy) const LinearProgressIndicator(),
                if (_status.isNotEmpty)
                  Semantics(liveRegion: true, child: Text(_status)),
                if (widget.staff) ...[
                  _choice('Meal service', _services, _service,
                      (v) => setState(() => _service = v)),
                  TextField(
                      controller: _search,
                      enabled: !_busy,
                      maxLength: 64,
                      enableSuggestions: false,
                      autocorrect: false,
                      decoration: const InputDecoration(
                          label: Text('Learner name or school number',
                              maxLines: 2)),
                      textInputAction: TextInputAction.search,
                      onSubmitted: (_) => _find(),
                      onChanged: (_) => setState(() {
                            _results = [];
                            _status = '';
                          })),
                  OutlinedButton(
                      onPressed: _busy ? null : _find,
                      child: const Text('Search')),
                  for (final learner in _results)
                    FilledButton(
                        onPressed: _busy
                            ? null
                            : () => _save(
                                '/api/meal-service/meals',
                                {
                                  'service': _service,
                                  'studentId': learner['id']
                                },
                                'Meal recorded.'),
                        child:
                            Text('Record $_service for ${_learner(learner)}')),
                  const Text('Today’s counts'),
                ] else ...[
                  if (widget.district)
                    _choice(
                        'School',
                        {
                          '': 'All schools',
                          for (final s in _schools ?? <Json>[])
                            str(s['id']): str(s['name'])
                        },
                        _school,
                        (v) => setState(() {
                              _school = v;
                              _clearReport();
                            })),
                  TextField(
                      controller: _date,
                      enabled: !_busy,
                      decoration: InputDecoration(
                          labelText: widget.district
                              ? 'Date'
                              : 'Date (blank for today)',
                          hintText: 'YYYY-MM-DD'),
                      onChanged: (_) => setState(_clearReport)),
                ],
                OutlinedButton(
                    onPressed: _busy ? null : () => _run(_refresh),
                    child: const Text('Refresh counts')),
                if (_counts != null) ...[
                  for (final key in _services.keys) _total(key),
                  if (widget.staff)
                    Text(_meals.isEmpty
                        ? 'No meals served today. Search for a learner to record one.'
                        : 'Meals served today'),
                ],
              ]);
        });
  }
}
