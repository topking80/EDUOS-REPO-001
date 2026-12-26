import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

// LIB-01: library management on the phone, beside the library desk (and, for
// teachers, the School day tab). The API decides who reads and writes what
// (src/library-routes.js, library-circulation-routes.js,
// library-intelligence-routes.js); each part shows only for the roles its
// routes allow. Writes go straight to the API and are never queued offline.
// shortcut: no catalogue import on the phone; a file and a row preview fit the web, so import there.

const _managers = {'superintendent', 'it_admin', 'principal'}; // MANAGERS in library-routes.js
const _requesters = {..._managers, 'teacher'}; // STAFF in library-routes.js
const _deciders = {..._managers, 'librarian'}; // DECIDERS in library-routes.js
const _policyEditors = {'superintendent', 'it_admin', 'principal', 'librarian'}; // MANAGERS in library-circulation-routes.js
const _insights = {'superintendent', 'it_admin', 'principal', 'librarian'}; // ALLOWED in library-intelligence-routes.js
const _districtWide = {'superintendent', 'it_admin'};

const _types = {
  'purchase': 'Purchase',
  'repair': 'Repair',
  'withdrawal': 'Withdrawal',
  'review': 'Review',
  'transfer': 'Transfer between schools',
};

const _statusWords = {
  'open': 'Open',
  'approved': 'Approved',
  'in_transit': 'In transit',
  'completed': 'Completed',
  'declined': 'Declined',
  'cancelled': 'Cancelled',
};

const _errors = {
  'invalid_library_request': 'Check the request: a title, and a quantity from 1 to 10,000.',
  'invalid_transfer_schools': 'Pick two different schools for a transfer.',
  'transfer_school_outside_district': 'Both schools must be in this district.',
  'school_outside_district': 'That school is not in this district.',
  'school_scope_denied': 'That belongs to another school.',
  'own_request': 'Someone else decides your own request.',
  'library_manager_required': 'Your role cannot do that.',
  'library_access_forbidden': 'Your role cannot do that.',
  'invalid_request_status': 'That change is not allowed. Pull down to see the latest.',
  'library_request_not_found': 'That request is gone. Pull down to see the latest.',
  'invalid_library_policy': 'Check the numbers: loan days 1 to 120, renewals 0 to 10, renewal days 1 to 120, grace days 0 to 60.',
};

String _error(ApiException e, String fallback) => e.isOffline ? 'You\'re offline. Nothing was saved.' : _errors[e.error] ?? fallback;

String _count(int n, String one, String many) => '$n ${n == 1 ? one : many}';

ChipTone _tone(String status) => switch (status) {
      'approved' || 'completed' => ChipTone.good,
      'declined' || 'cancelled' => ChipTone.bad,
      _ => ChipTone.waiting,
    };

/// The way in, from the library desk and the teacher's School day tab. Pupils,
/// families and every other role get nothing.
class LibraryManagementEntry extends StatelessWidget {
  const LibraryManagementEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final role = AppScope.of(context).me?.role;
    if (!_requesters.contains(role) && !_insights.contains(role)) return const SizedBox.shrink();
    final text = role == 'teacher'
        ? 'Ask the library to buy, repair, withdraw or review a book, and see your school\'s requests.'
        : 'Requests to decide, the circulation policy, the collection at a glance and suggestions to review.';
    return SectionCard(title: 'Library management', children: [
      Text(text),
      const SizedBox(height: 8),
      FilledButton.tonalIcon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const LibraryManagementScreen())),
        icon: const Icon(Icons.library_books_outlined),
        label: const Text('Open library management'),
      ),
    ]);
  }
}

class _Data {
  const _Data(this.requests, this.policy, this.overview, this.recs);
  // Null when the part failed to load or isn't this role's.
  final List<Json>? requests;
  final Json? policy, overview, recs;
}

/// Library requests (staff make and see them; school leaders and the librarian decide), the
/// circulation policy (leaders and librarians) and the collection overview
/// with suggestions (leaders and librarians).
class LibraryManagementScreen extends StatefulWidget {
  const LibraryManagementScreen({super.key});

  @override
  State<LibraryManagementScreen> createState() => _LibraryManagementScreenState();
}

class _LibraryManagementScreenState extends State<LibraryManagementScreen> {
  final _title = TextEditingController(), _qty = TextEditingController(text: '1'), _note = TextEditingController();
  final _loan = TextEditingController(), _renewals = TextEditingController(), _renewDays = TextEditingController(), _grace = TextEditingController();
  String _type = 'purchase';
  // The school the policy and new requests are for; a district role with no school of its own picks one.
  String? _school, _from, _to, _filledFor;
  List<Json> _schools = const [];
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_title, _qty, _note, _loan, _renewals, _renewDays, _grace]) {
      c.dispose();
    }
    super.dispose();
  }

  /// One part's failure leaves the others showing.
  Future<Object?> _get(ApiClient api, String path) async {
    try {
      return (await api.get(path))['data'];
    } on ApiException catch (e) {
      if (e.isUnauthorized) rethrow;
      return null;
    }
  }

  Future<_Data> _load() async {
    final app = AppScope.read(context);
    final me = app.me;
    final role = me?.role;
    final insights = _insights.contains(role);
    final r = await Future.wait([
      _requesters.contains(role) || _deciders.contains(role) ? _get(app.api, '/api/library/requests') : Future<Object?>.value(),
      insights ? _get(app.api, '/api/library/intelligence/overview') : Future<Object?>.value(),
      insights ? _get(app.api, '/api/library/intelligence/recommendations') : Future<Object?>.value(),
    ]);
    final overview = r[1] == null ? null : obj(r[1]);
    // District roles see every school here; a school role sees its own.
    _schools = objs(overview?['schools']);
    _school = me?.schoolId ?? _school ?? (_schools.isEmpty ? null : str(_schools.first['id']));
    Json? policy;
    final school = _school;
    if (_policyEditors.contains(role) && school != null) {
      final p = await _get(app.api, me?.schoolId == null ? '/api/library/policy?schoolId=${Uri.encodeQueryComponent(school)}' : '/api/library/policy');
      if (p != null) {
        policy = obj(p);
        if (_filledFor != school) {
          _filledFor = school;
          _loan.text = '${integer(policy['loan_days'])}';
          _renewals.text = '${integer(policy['max_renewals'])}';
          _renewDays.text = '${integer(policy['renewal_days'])}';
          _grace.text = '${integer(policy['overdue_grace_days'])}';
        }
      }
    }
    return _Data(r[0] == null ? null : objs(r[0]), policy, overview, r[2] == null ? null : obj(r[2]));
  }

  /// Sends one write, then reloads. Never queued: a failure says nothing was saved.
  Future<bool> _send(Future<Object?> Function(ApiClient api) call, String done, String fallback, Future<void> Function() reload) async {
    if (_busy) return false;
    final api = AppScope.read(context).api;
    setState(() {
      _busy = true;
    });
    var ok = false;
    try {
      await call(api);
      ok = true;
      if (mounted) toast(context, done);
    } on ApiException catch (e) {
      if (mounted) toast(context, _error(e, fallback));
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
        });
      }
    }
    if (ok && mounted) await reload();
    return ok;
  }

  Future<void> _ask(bool transfers, Future<void> Function() reload) async {
    final title = _title.text.trim(), qty = int.tryParse(_qty.text.trim());
    if (title.isEmpty || qty == null || qty < 1 || qty > 10000) return toast(context, _errors['invalid_library_request']!);
    final transfer = _type == 'transfer' && transfers;
    if (transfer && (_from == null || _to == null || _from == _to)) return toast(context, _errors['invalid_transfer_schools']!);
    final me = AppScope.read(context).me;
    final note = _note.text.trim();
    final body = <String, Object?>{
      'requestType': transfer || _type != 'transfer' ? _type : 'purchase',
      'title': title,
      'quantity': qty,
      if (note.isNotEmpty) 'note': note,
      if (me?.schoolId == null) 'schoolId': _school,
      if (transfer) 'fromSchoolId': _from,
      if (transfer) 'toSchoolId': _to,
    };
    final ok = await _send((api) => api.post('/api/library/requests', body), 'Request sent.', 'Couldn\'t send the request.', reload);
    if (!ok || !mounted) return;
    _title.clear();
    _qty.text = '1';
    _note.clear();
  }

  Future<void> _decide(Json r, String status, String done, Future<void> Function() reload) async {
    final title = str(r['title']);
    final ask = switch (status) {
      'declined' => ('Decline the request for $title?', 'Decline'),
      'cancelled' => ('Cancel the request for $title?', 'Cancel request'),
      _ => null,
    };
    if (ask != null && !await confirm(context, title: ask.$1, text: 'It stays on the list, marked ${_statusWords[status]!.toLowerCase()}.', action: ask.$2, danger: true)) return;
    if (!mounted) return;
    await _send((api) => api.post('/api/library/requests/${r['id']}/status', {'status': status}), done, 'Couldn\'t change the request.', reload);
  }

  // A manager asks for a suggested move as a library request; a librarian or leader at either school decides it.
  // shortcut: asks for one copy, the fewest that fills the empty shelf; add a quantity field if schools ask.
  Future<void> _askMove(Json m, Future<void> Function() reload) async {
    final title = str(m['title']);
    if (!await confirm(context,
        title: 'Ask to move a copy of $title?',
        text: 'From ${str(m['from_school'])} to ${str(m['to_school'])}. A librarian or school leader at either school decides.',
        action: 'Send request')) {
      return;
    }
    if (!mounted) return;
    await _send(
        (api) => api.post('/api/library/requests', {
              'requestType': 'transfer',
              'title': title,
              'quantity': 1,
              'schoolId': str(m['to_school_id']),
              'fromSchoolId': str(m['from_school_id']),
              'toSchoolId': str(m['to_school_id']),
            }),
        'Request sent.',
        'Couldn\'t send the request.',
        reload);
  }

  Future<void> _savePolicy(Future<void> Function() reload) async {
    final v = [_loan, _renewals, _renewDays, _grace].map((c) => int.tryParse(c.text.trim())).toList();
    const low = [1, 0, 1, 0], high = [120, 10, 120, 60];
    for (var i = 0; i < v.length; i++) {
      final x = v[i];
      if (x == null || x < low[i] || x > high[i]) return toast(context, _errors['invalid_library_policy']!);
    }
    await _send(
        (api) => api.put('/api/library/policy', {'schoolId': _school, 'loanDays': v[0], 'maxRenewals': v[1], 'renewalDays': v[2], 'overdueGraceDays': v[3]}),
        'Saved.',
        'Couldn\'t save. Check the values.',
        reload);
  }

  Map<String, String> get _names => {for (final s in _schools) str(s['id']): str(s['name'])};

  Widget _schoolPicker(BuildContext context, Future<void> Function() reload) => SectionCard(children: [
        DropdownButtonFormField<String>(
          initialValue: _school,
          decoration: const InputDecoration(labelText: 'School'),
          items: [for (final s in _schools) DropdownMenuItem(value: str(s['id']), child: Text(str(s['name'])))],
          onChanged: (v) {
            setState(() {
              _school = v;
            });
            reload();
          },
        ),
        const SizedBox(height: 4),
        Text('The circulation policy and new requests are for this school.', style: Theme.of(context).textTheme.bodySmall),
      ]);

  Widget _schoolField(String label, String? value, void Function(String?) onPick) => DropdownButtonFormField<String>(
        initialValue: value,
        decoration: InputDecoration(labelText: label),
        items: [for (final s in _schools) DropdownMenuItem(value: str(s['id']), child: Text(str(s['name'])))],
        onChanged: (v) => setState(() {
          onPick(v);
        }),
      );

  Widget _requestTile(Json r, bool decide, String me, Future<void> Function() reload) {
    final status = str(r['status'], 'open'), title = str(r['title']), type = str(r['request_type']);
    final qty = integer(r['quantity']);
    final meta = [
      _types[type] ?? type,
      _count(qty, 'copy', 'copies'),
      if (type == 'transfer') 'from ${str(r['from_school_name'], 'a school')} to ${str(r['to_school_name'], 'a school')}' else str(r['school_name']),
      fmtDay(date(r['created_at'])),
    ].where((m) => m.isNotEmpty).join(' · ');
    // The API takes any of these at any time; the phone offers the next sensible steps.
    final actions = !decide
        ? const <(String, String, String)>[]
        : switch (status) {
            // Nobody approves or declines their own request (the API refuses it).
            'open' when str(r['requested_by']) != me => const [('approved', 'Approve', 'Approved.'), ('declined', 'Decline', 'Declined.')],
            'approved' => [
                if (type == 'transfer') ('in_transit', 'Mark in transit', 'Marked in transit.'),
                ('completed', 'Mark completed', 'Marked completed.'),
                ('cancelled', 'Cancel', 'Cancelled.'),
              ],
            'in_transit' => const [('completed', 'Mark completed', 'Marked completed.')],
            _ => const <(String, String, String)>[],
          };
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(title, style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text([meta, if (r['note'] != null) 'Note: ${str(r['note'])}'].join('\n')),
        trailing: StatusChip(status, text: _statusWords[status] ?? statusLabel(status), tone: _tone(status)),
      ),
      if (actions.isNotEmpty)
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final a in actions)
            a.$1 == 'declined' || a.$1 == 'cancelled'
                ? OutlinedButton(
                    onPressed: _busy ? null : () => _decide(r, a.$1, a.$3, reload),
                    child: Text(a.$2, semanticsLabel: '${a.$2}: $title'),
                  )
                : FilledButton.tonal(
                    onPressed: _busy ? null : () => _decide(r, a.$1, a.$3, reload),
                    child: Text(a.$2, semanticsLabel: '${a.$2}: $title'),
                  ),
        ]),
    ]);
  }

  // A librarian decides requests and doesn't make them (asks is false: STAFF in library-routes.js).
  Widget _requestsCard(BuildContext context, List<Json>? list, bool decide, bool asks, bool transfers, String me, Future<void> Function() reload) {
    final text = Theme.of(context).textTheme;
    return SectionCard(title: 'Library requests', children: [
      Text(
          decide
              ? 'Staff ask the library to buy, repair, withdraw, review or move books. Approve or decline each one you didn\'t ask for.'
              : 'Ask the library to buy, repair, withdraw or review a book. The librarian or a school leader decides.',
          style: text.bodySmall),
      if (list == null)
        const EmptyState('Couldn\'t load the requests. Pull down to try again.')
      else if (list.isEmpty)
        EmptyState(asks ? 'No library requests yet. Make one below.' : 'No library requests yet.')
      else
        for (final r in list) _requestTile(r, decide, me, reload),
      if (asks) ..._requestForm(context, transfers, reload),
    ]);
  }

  List<Widget> _requestForm(BuildContext context, bool transfers, Future<void> Function() reload) {
    final text = Theme.of(context).textTheme;
    return [
      const Divider(),
      Semantics(header: true, child: Text('New request', style: text.titleSmall)),
      DropdownButtonFormField<String>(
        initialValue: _types.containsKey(_type) && (_type != 'transfer' || transfers) ? _type : 'purchase',
        decoration: const InputDecoration(labelText: 'What the library should do'),
        items: [
          for (final t in _types.entries)
            if (t.key != 'transfer' || transfers) DropdownMenuItem(value: t.key, child: Text(t.value)),
        ],
        onChanged: (v) => setState(() {
          _type = v ?? 'purchase';
        }),
      ),
      TextField(controller: _title, maxLength: 300, decoration: const InputDecoration(labelText: 'Book title')),
      TextField(
        controller: _qty,
        keyboardType: TextInputType.number,
        inputFormatters: [FilteringTextInputFormatter.digitsOnly],
        decoration: const InputDecoration(labelText: 'How many copies'),
      ),
      if (_type == 'transfer' && transfers) ...[
        _schoolField('From school', _from, (v) => _from = v),
        _schoolField('To school', _to, (v) => _to = v),
      ],
      TextField(controller: _note, maxLength: 1000, minLines: 1, maxLines: 4, decoration: const InputDecoration(labelText: 'Note for the library (optional)')),
      const SizedBox(height: 8),
      FilledButton(onPressed: _busy ? null : () => _ask(transfers, reload), child: const Text('Send request')),
    ];
  }

  Widget _policyCard(BuildContext context, Json? p, Future<void> Function() reload) {
    if (p == null) {
      return const SectionCard(title: 'Circulation policy', children: [EmptyState('Couldn\'t load the policy. Pull down to try again.')]);
    }
    final name = _names[_school];
    TextField field(TextEditingController c, String label) => TextField(
          controller: c,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: InputDecoration(labelText: label),
        );
    return SectionCard(title: 'Circulation policy', children: [
      Text('Loan length, renewals and grace days${name == null || _schools.length < 2 ? '' : ' at $name'}.', style: Theme.of(context).textTheme.bodySmall),
      if (boolean(p['defaults'])) const Notice('Not set yet: these are the EduOS defaults until you save.'),
      field(_loan, 'Loan days (1 to 120)'),
      field(_renewals, 'Renewals allowed (0 to 10)'),
      field(_renewDays, 'Days each renewal adds (1 to 120)'),
      field(_grace, 'Grace days before a book is overdue (0 to 60)'),
      const SizedBox(height: 8),
      FilledButton(onPressed: _busy ? null : () => _savePolicy(reload), child: const Text('Save policy')),
    ]);
  }

  Widget _overviewCard(Json? o) {
    const title = 'Collection at a glance';
    if (o == null) return const SectionCard(title: title, children: [EmptyState('Couldn\'t load the overview. Pull down to try again.')]);
    final t = obj(o['totals']), schools = objs(o['schools']);
    return SectionCard(title: title, children: [
      Row(children: [
        Expanded(child: StatTile(integer(t['title_records']), 'titles')),
        Expanded(child: StatTile(integer(t['physical_copies']), 'copies')),
        Expanded(child: StatTile(integer(t['available_copies']), 'on the shelf')),
      ]),
      const SizedBox(height: 8),
      Row(children: [
        Expanded(child: StatTile(integer(t['out_of_stock_titles']), 'titles with none on the shelf', warnWhenPositive: true)),
        Expanded(child: StatTile(integer(t['high_demand_titles']), 'titles half or more out')),
        Expanded(child: StatTile(integer(obj(o['overdue'])['overdue_loans']), 'overdue', warnWhenPositive: true)),
        Expanded(child: StatTile(integer(obj(o['losses'])['lost_loans']), 'lost')),
      ]),
      if (schools.length > 1)
        for (final s in schools)
          ListTile(
            dense: true,
            contentPadding: EdgeInsets.zero,
            title: Text(str(s['name'])),
            subtitle: Text('${_count(integer(s['title_records']), 'title', 'titles')} · ${_count(integer(s['copies']), 'copy', 'copies')} · ${integer(s['available_copies'])} on the shelf'),
          ),
    ]);
  }

  Widget _recsCard(BuildContext context, Json? r, bool canMove, Future<void> Function() reload) {
    const title = 'Suggestions to review';
    if (r == null) return const SectionCard(title: title, children: [EmptyState('Couldn\'t load the suggestions. Pull down to try again.')]);
    final names = _names, many = _schools.length > 1;
    final moves = objs(r['transferCandidates']), gaps = objs(r['collectionGaps']), buys = objs(r['purchaseReview']);
    final small = Theme.of(context).textTheme.titleSmall;
    return SectionCard(title: title, children: [
      const Notice('A suggestion to review. Nothing moves until a librarian approves.'),
      if (moves.isEmpty && gaps.isEmpty && buys.isEmpty) const EmptyState('No suggestions right now.'),
      if (moves.isNotEmpty) Semantics(header: true, child: Text('Copies another school has spare', style: small)),
      for (final m in moves) ...[
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(str(m['title'])),
          subtitle: Text('${str(m['from_school'])} has ${integer(m['available_copies'])} on the shelf. ${str(m['to_school'])} has none on the shelf.'),
        ),
        if (canMove)
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton(
              onPressed: _busy ? null : () => _askMove(m, reload),
              child: Text('Ask to move a copy', semanticsLabel: 'Ask to move a copy: ${str(m['title'])}'),
            ),
          ),
      ],
      if (gaps.isNotEmpty) Semantics(header: true, child: Text('Subjects with titles all out', style: small)),
      for (final g in gaps)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(str(g['subject'])),
          subtitle: Text([
            if (many && names[str(g['school_id'])] != null) names[str(g['school_id'])]!,
            '${_count(integer(g['out_of_stock_titles']), 'title', 'titles')} with none on the shelf',
          ].join(' · ')),
        ),
      if (buys.isNotEmpty) Semantics(header: true, child: Text('Books overdue or lost', style: small)),
      for (final b in buys)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(str(b['title'])),
          subtitle: Text('${integer(b['active_overdue_or_lost'])} overdue or lost. Check the shelves before buying more.'),
        ),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final me = AppScope.of(context).me;
    final role = me?.role;
    return Scaffold(
      appBar: AppBar(title: const Text('Library management')),
      body: Loader<_Data>(
        load: _load,
        builder: (context, d, reload) => ListView(padding: const EdgeInsets.all(16), children: [
          if (me?.schoolId == null && _schools.isNotEmpty) _schoolPicker(context, reload),
          // A school role's API lists only its own school, so only district roles pick both schools here; a manager asks for a suggested move below.
          if (_requesters.contains(role) || _deciders.contains(role))
            _requestsCard(context, d.requests, _deciders.contains(role), _requesters.contains(role), _districtWide.contains(role) && _schools.length > 1, me?.userId ?? '', reload),
          if (_policyEditors.contains(role)) _policyCard(context, d.policy, reload),
          if (_insights.contains(role)) ...[_overviewCard(d.overview), _recsCard(context, d.recs, _managers.contains(role), reload)],
          if (_managers.contains(role)) const Notice('Import a catalogue on the web.'),
        ]),
      ),
    );
  }
}
