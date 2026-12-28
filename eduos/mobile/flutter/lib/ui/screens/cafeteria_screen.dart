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
// A learner's meal category can reveal a family's income: only the district and
// the learner's principal read it (db/230), on that learner's panel only.
const _categories = {'free': 'Free', 'reduced': 'Reduced', 'paid': 'Paid'};

String _learner(Json row) {
  final name = [
    row['displayName'] ?? row['display_name'],
    row['localStudentNumber'] ?? row['school_name']
  ].whereType<String>().where((s) => s.isNotEmpty).join(' · ');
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
  bool _operations = false, _accounts = false, _claims = false;
  // Keep an unfinished work item when staff return to the register.
  OperationsScreen? _queue;
  @override
  Widget build(BuildContext context) {
    final role = AppScope.of(context).me?.role;
    final district = role == 'it_admin' || role == 'superintendent';
    final family = role == 'parent';
    if (role != 'lunch_staff' && role != 'principal' && !district && !family) {
      return const EmptyState(_refused);
    }

    // The shell keeps inactive tabs mounted. Drop learner data on every exit.
    final active = TabVisit.maybeOf(context)?.active ?? true;
    if (family) {
      return active
          ? const _Register(accounts: true, family: true)
          : const SizedBox.shrink();
    }
    final leader = role == 'principal' || district;
    return Column(children: [
      if (!_operations && !_claims)
        OutlinedButton(
            onPressed: () => setState(() => _accounts = !_accounts),
            child: Text(_accounts ? 'Back to meal service' : 'Meal accounts')),
      if (!_accounts && role == 'lunch_staff')
        OutlinedButton(
            onPressed: () => setState(() {
                  _queue ??= OperationsScreen(domain: opsTabDomains['meals']);
                  _operations = !_operations;
                }),
            child: Text(_operations ? 'Back to register' : 'Meal operations')),
      if (!_accounts && leader)
        OutlinedButton(
            onPressed: () => setState(() => _claims = !_claims),
            child: Text(_claims ? 'Back to meal counts' : 'Claim counts')),
      Expanded(
          child: Stack(fit: StackFit.expand, children: [
        if (_queue != null)
          Offstage(
              offstage: !_operations,
              child: ExcludeFocus(excluding: !_operations, child: _queue!)),
        if (active && _claims)
          _ClaimCounts(district: district)
        else if (active && !_operations)
          _Register(
              key: ValueKey(_accounts),
              staff: role == 'lunch_staff',
              principal: role == 'principal',
              district: district,
              accounts: _accounts),
      ])),
    ]);
  }
}

class _Register extends StatefulWidget {
  const _Register(
      {super.key,
      this.staff = false,
      this.principal = false,
      this.district = false,
      this.accounts = false,
      this.family = false});
  final bool staff, principal, district, accounts, family;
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
    _run(widget.accounts ? _loadChoices : _refresh);
  }

  @override
  void dispose() {
    _scroll.dispose();
    _search.dispose();
    _amount.dispose();
    _note.dispose();
    _price.dispose();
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
      _status = widget.accounts && (e.status == 0 || e.status >= 500)
          ? 'Could not verify the account. Check the latest entries before trying again.'
          : _message(e);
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
        if (widget.accounts) {
          _clearAccount();
          if (widget.district && _school.isEmpty) {
            _status = 'Choose a school.';
            return;
          }
        }
        final q = _search.text.trim();
        if (q.isEmpty) {
          _status = 'Enter a learner name or school number.';
          return;
        }
        final path = Uri(
            path: widget.accounts
                ? '/api/meal-service/account-learners'
                : '/api/meal-service/learners',
            queryParameters: {
              'q': q,
              if (widget.district) 'schoolId': _school
            }).toString();
        _results = objs((await AppScope.read(context).api.get(path))['data']);
        _status = _results.isEmpty
            ? 'No match. Try another name or number.'
            : widget.accounts
                ? 'Choose a learner.'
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
        initialValue: value,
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

  final _amount = TextEditingController();
  final _note = TextEditingController();
  final _price = TextEditingController();
  Json? _selected, _account, _category;
  List<Json>? _prices;
  bool _correction = false;
  String _priceService = 'lunch', _priceCategory = 'reduced';
  String? _newCategory;

  void _clearAccount() {
    _selected = _account = _category = _newCategory = null;
    _amount.clear();
    _note.clear();
    _correction = false;
  }

  Future<void> _loadChoices() async {
    final api = AppScope.read(context).api;
    if (widget.family) {
      _results = objs((await api.get('/api/family/children'))['data']);
      if (_results.isEmpty) {
        _status = 'No linked learners. Contact your school for help.';
      }
    } else if (widget.district) {
      _schools = objs((await api.get('/api/schools'))['data']);
    }
  }

  String get _studentId => Uri.encodeComponent(str(_selected!['id']));
  String get _path => '/api/meal-service/accounts/$_studentId';

  Future<void> _loadAccount() async {
    _account = null;
    final api = AppScope.read(context).api;
    _account = obj((await api.get(_path))['data']);
    if (widget.district || widget.principal) await _loadCategory();
  }

  Future<void> _loadCategory() async {
    _category = _newCategory = null;
    try {
      _category = obj((await AppScope.read(context)
          .api
          .get('/api/meal-service/eligibility/$_studentId'))['data']);
    } on ApiException {
      _category = const {};
    }
  }

  Future<void> _loadPrices() async {
    final path = Uri(
        path: '/api/meal-service/prices',
        queryParameters: widget.district ? {'schoolId': _school} : null);
    final data =
        obj((await AppScope.read(context).api.get(path.toString()))['data']);
    _prices = objs(data['current']);
  }

  // Status 0 or a gateway's 5xx can come after the server saved the change: say the
  // outcome is unknown and read it again, so nobody saves it twice on a guess.
  Future<void> _saved(String what, Future<void> Function() write,
      Future<void> Function() reload, String done) async {
    try {
      await write();
    } on ApiException catch (e) {
      final unknown = e.isOffline || e.status >= 500;
      if (!unknown && e.status != 409) rethrow;
      try {
        await reload();
      } on ApiException {
        // The message below already says to check before trying again.
      }
      _status = unknown
          ? 'We couldn\'t confirm whether the $what was saved. Check it before trying again.'
          : 'Someone changed the $what at the same time. It now shows where it stands.';
      return;
    }
    await reload();
    _status = done;
  }

  void _savePrice() => _run(() async {
        final input = _price.text.trim();
        final cents = RegExp(r'^[0-9]{1,3}(\.[0-9]{1,2})?$').hasMatch(input)
            ? (double.parse(input) * 100).round()
            : -1;
        if (cents < 0 || cents > 10000) {
          _status = 'Enter a price from 0 to 100 dollars.';
          return;
        }
        await _saved(
            'price',
            () => AppScope.read(context).api.put(
                    '/api/meal-service/prices/${Uri.encodeComponent(_school)}',
                    {
                      'service': _priceService,
                      'category': _priceCategory,
                      'priceCents': cents
                    }),
            _loadPrices,
            'Price saved. It applies from today.');
        if (_status.startsWith('Price saved')) _price.clear();
      });

  void _saveCategory() => _run(() async {
        final pick = _newCategory;
        if (pick == null || pick == _category?['category']) {
          _status = 'Choose a different meal category first.';
          return;
        }
        await _saved(
            'meal category',
            () => AppScope.read(context).api.put(
                '/api/meal-service/eligibility/$_studentId',
                {'category': pick}),
            _loadCategory,
            'Meal category saved. It applies from today.');
      });

  List<Widget> _categoryPanel() {
    final c = _category;
    if (c == null || !(widget.district || widget.principal)) return const [];
    if (c.isEmpty) {
      return const [
        Text('Meal category unavailable. Choose the learner again.')
      ];
    }
    final current = str(c['category']);
    return [
      Text(c['recorded'] == true
          ? 'Meal category: ${_categories[current]} · since ${str(c['startsOn']).split('T').first}'
          : 'Meal category: ${_categories[current]} · none recorded, so meals use the paid price'),
      if (widget.district) ...[
        // Keyed on the saved value, so the picker shows it again after a reload.
        KeyedSubtree(
            key: ValueKey('category-$current'),
            child: _choice(
                'Meal category',
                _categories,
                _newCategory ?? current,
                (v) => setState(() => _newCategory = v))),
        OutlinedButton(
            onPressed: _busy ? null : _saveCategory,
            child: const Text('Save category')),
      ],
    ];
  }

  void _recordEntry() => _run(() async {
        final input = _amount.text.trim();
        final note = _note.text.trim();
        final cents = RegExp(r'^-?[0-9]{1,4}(\.[0-9]{1,2})?$').hasMatch(input)
            ? (double.parse(input) * 100).round()
            : 0;
        if (cents == 0 || cents.abs() > 100000 || (!_correction && cents < 0)) {
          _status = _correction
              ? 'Enter a nonzero amount from −1000 to 1000 dollars.'
              : 'Enter a deposit from 0.01 to 1000 dollars.';
          return;
        }
        if (_correction && note.isEmpty) {
          _status = 'Enter a reason for the correction.';
          return;
        }
        await AppScope.read(context)
            .api
            .post(_correction ? '$_path/corrections' : '$_path/deposits', {
          'amountCents': cents,
          if (_correction)
            'reason': note
          else if (note.isNotEmpty)
            'note': note,
        });
        if (!mounted) return;
        _amount.clear();
        _note.clear();
        _status = _correction ? 'Correction recorded.' : 'Deposit recorded.';
        try {
          await _loadAccount();
        } on ApiException {
          _status += ' Select the learner again to refresh the balance.';
        }
      });

  Widget _accounts() {
    const kinds = {
      'charge': 'Meal charge',
      'charge_void': 'Meal void',
      'deposit': 'Deposit',
      'correction': 'Correction'
    };
    final account = _account;
    final entries = objs(account?['entries']);
    return ListView(
        controller: _scroll,
        padding: const EdgeInsets.all(16),
        children: [
          SectionCard(title: 'Meal accounts', children: [
            const Text('Meals are served regardless of the account balance.'),
            if (_busy) const LinearProgressIndicator(),
            if (_status.isNotEmpty)
              Semantics(liveRegion: true, child: Text(_status)),
            if (widget.district)
              _choice(
                  'School',
                  {
                    '': 'Choose a school',
                    for (final s in _schools ?? <Json>[])
                      str(s['id']): str(s['name'])
                  },
                  _school,
                  (v) => setState(() {
                        _school = v;
                        _prices = null;
                        _results = [];
                        _status = '';
                        _clearAccount();
                      })),
            if (!widget.family) ...[
              TextField(
                  controller: _search,
                  enabled: !_busy,
                  maxLength: 64,
                  autocorrect: false,
                  enableSuggestions: false,
                  decoration: const InputDecoration(
                      label:
                          Text('Learner name or school number', maxLines: 2)),
                  onChanged: (_) => setState(() {
                        _results = [];
                        _status = '';
                        _clearAccount();
                      }),
                  onSubmitted: (_) => _find()),
              OutlinedButton(
                  onPressed: _busy ? null : _find,
                  child: const Text('Find account')),
              OutlinedButton(
                  onPressed: _busy
                      ? null
                      : () => _run(() async {
                            if (widget.district && _school.isEmpty) {
                              _status = 'Choose a school.';
                              return;
                            }
                            await _loadPrices();
                          }),
                  child: const Text('School meal prices')),
              if (_prices?.isEmpty == true)
                const Text('No prices set for this school.'),
              for (final p in _prices ?? <Json>[])
                Text(
                    '${_services[p['service']]} · ${p['category']} · ${money(p['priceCents'])}'),
              if (widget.district && _prices != null) ...[
                const Text('Free meals always cost \$0.00.'),
                _choice('Meal', _services, _priceService,
                    (v) => setState(() => _priceService = v)),
                _choice(
                    'Category',
                    const {'reduced': 'Reduced', 'paid': 'Paid'},
                    _priceCategory,
                    (v) => setState(() => _priceCategory = v)),
                TextField(
                    controller: _price,
                    enabled: !_busy,
                    keyboardType:
                        const TextInputType.numberWithOptions(decimal: true),
                    decoration:
                        const InputDecoration(labelText: 'Price in dollars')),
                FilledButton(
                    onPressed: _busy ? null : _savePrice,
                    child: const Text('Save price')),
              ],
            ],
            if (account != null)
              TextButton(
                  onPressed: _busy
                      ? null
                      : () => setState(() {
                            _clearAccount();
                            _status = '';
                          }),
                  child: const Text('Choose another learner'))
            else
              for (final s in _results)
                OutlinedButton(
                    onPressed: _busy
                        ? null
                        : () => _run(() async {
                              _clearAccount();
                              _prices = null;
                              _selected = s;
                              await _loadAccount();
                              if (_scroll.hasClients) _scroll.jumpTo(0);
                            }),
                    child: Text(_learner(s))),
          ]),
          if (account != null)
            SectionCard(
                title:
                    '${_learner(_selected!)} · Balance ${money(account['balanceCents'])}',
                children: [
                  ..._categoryPanel(),
                  if (widget.staff || widget.district) ...[
                    if (widget.district)
                      _choice(
                          'Entry type',
                          const {
                            'deposit': 'Deposit',
                            'correction': 'Correction'
                          },
                          _correction ? 'correction' : 'deposit',
                          (v) => setState(() {
                                _correction = v == 'correction';
                                _amount.clear();
                                _note.clear();
                              })),
                    TextField(
                        controller: _amount,
                        enabled: !_busy,
                        keyboardType: TextInputType.numberWithOptions(
                            signed: _correction, decimal: true),
                        decoration: InputDecoration(
                            labelText: 'Amount in dollars',
                            helperText:
                                _correction ? 'Use − to subtract.' : null)),
                    TextField(
                        controller: _note,
                        enabled: !_busy,
                        maxLength: 200,
                        autocorrect: false,
                        enableSuggestions: false,
                        decoration: InputDecoration(
                            labelText:
                                _correction ? 'Reason' : 'Note (optional)')),
                    FilledButton(
                        onPressed: _busy ? null : _recordEntry,
                        child: Text(_correction
                            ? 'Record correction'
                            : 'Record deposit')),
                  ],
                  Semantics(
                      header: true, child: const Text('Account activity')),
                  if (entries.isEmpty)
                    const Text(
                        'No entries yet. Meals and payments will appear here.'),
                  for (final e in entries)
                    Text(
                        '${kinds[e['kind']]} · ${money(e['amountCents'])} · ${fmtDay(date(e['recordedAt']))} ${fmtTime(date(e['recordedAt']))}'),
                ]),
        ]);
  }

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
    if (widget.accounts) return _accounts();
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

// OPS-10 claim counts: served meals by category per school and meal, for a date
// range. Counts only; how a learner's category was decided is never shown.
class _ClaimCounts extends StatefulWidget {
  const _ClaimCounts({required this.district});
  final bool district;
  @override
  State<_ClaimCounts> createState() => _ClaimCountsState();
}

class _ClaimCountsState extends State<_ClaimCounts> {
  final _from = TextEditingController(
      text: isoDate(DateTime(DateTime.now().year, DateTime.now().month)));
  final _to = TextEditingController(text: isoDate(DateTime.now()));
  String _school = '', _status = '';
  List<Json>? _schools;
  Json? _data;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    if (widget.district) {
      _run(() async {
        _schools = objs(
            (await AppScope.read(context).api.get('/api/schools'))['data']);
      });
    }
  }

  @override
  void dispose() {
    _from.dispose();
    _to.dispose();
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
      _status = switch (e.error) {
        'invalid_range' =>
          'Choose dates at most 366 days apart, From on or before To.',
        'invalid_date' => 'Enter valid dates (YYYY-MM-DD).',
        _ => switch (e.status) {
            403 => _refused,
            429 => 'Too many requests. Try again in a minute.',
            _ => 'Couldn’t load the claim counts. Try again.',
          }
      };
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  bool _valid(String day) {
    final parsed = DateTime.tryParse(day);
    return parsed != null && isoDate(parsed) == day;
  }

  void _show() => _run(() async {
        _data = null;
        final from = _from.text.trim(), to = _to.text.trim();
        if (!_valid(from) || !_valid(to)) {
          throw const ApiException(400, 'invalid_date');
        }
        if (from.compareTo(to) > 0) {
          _status = 'Choose a From date on or before the To date.';
          return;
        }
        final path =
            Uri(path: '/api/meal-service/claim-counts', queryParameters: {
          'from': from,
          'to': to,
          if (_school.isNotEmpty) 'schoolId': _school
        }).toString();
        _data = obj((await AppScope.read(context).api.get(path))['data']);
        _status = 'Claim counts loaded.';
      });

  String _line(String label, Map<String, int> n) =>
      '$label · ${n['free']} free · ${n['reduced']} reduced · ${n['paid']} paid · ${n['total']} total';

  List<Widget> _schoolCards() {
    final data = _data;
    if (data == null) return const [];
    final bySchool = <String, List<Json>>{};
    for (final r in objs(data['counts'])) {
      bySchool.putIfAbsent(str(r['schoolId']), () => []).add(r);
    }
    if (bySchool.isEmpty) {
      return const [
        EmptyState('No served meals in these dates. Try a wider range.')
      ];
    }
    const keys = ['free', 'reduced', 'paid', 'total'];
    return [
      for (final list in bySchool.values)
        SectionCard(
            title:
                '${str(list.first['schoolName'])} · ${str(data['from'])} to ${str(data['to'])}',
            children: [
              for (final r in list)
                Text(_line(_services[r['service']] ?? str(r['service']),
                    {for (final k in keys) k: integer(r[k])})),
              Text(_line('All meals', {
                for (final k in keys)
                  k: list.fold(0, (n, r) => n + integer(r[k]))
              })),
            ]),
    ];
  }

  Widget _date(TextEditingController c, String label) => TextField(
      controller: c,
      enabled: !_busy,
      decoration: InputDecoration(labelText: label, hintText: 'YYYY-MM-DD'),
      onChanged: (_) => setState(() {
            _data = null;
            _status = '';
          }));

  @override
  Widget build(BuildContext context) =>
      ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(title: 'Meal claim counts', children: [
          const Text(
              'Served meals by category, per school and meal. Counts only: no learner is named.'),
          if (_busy) const LinearProgressIndicator(),
          if (_status.isNotEmpty)
            Semantics(liveRegion: true, child: Text(_status)),
          if (widget.district)
            DropdownButtonFormField<String>(
              isExpanded: true,
              initialValue: _school,
              decoration: const InputDecoration(labelText: 'School'),
              items: [
                const DropdownMenuItem(value: '', child: Text('All schools')),
                for (final s in _schools ?? <Json>[])
                  DropdownMenuItem(
                      value: str(s['id']),
                      child: Text(str(s['name']),
                          overflow: TextOverflow.ellipsis, maxLines: 1)),
              ],
              onChanged: _busy
                  ? null
                  : (v) => setState(() {
                        _school = v!;
                        _data = null;
                        _status = '';
                      }),
            ),
          _date(_from, 'From'),
          _date(_to, 'To'),
          OutlinedButton(
              onPressed: _busy ? null : _show,
              child: const Text('Show claim counts')),
        ]),
        ..._schoolCards(),
      ]);
}
