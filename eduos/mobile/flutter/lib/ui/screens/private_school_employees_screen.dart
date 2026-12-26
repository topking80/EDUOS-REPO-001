import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// HSP-10 slice 3: private-school employee records on the phone
/// (src/private-school-employee-routes.js). The same words, lists and role
/// rules as psEmployees() in the web app. Every write goes straight to the
/// server: none of these paths is in the offline queue's allowlist.

const _base = '/api/private-school/employees';
// The same fixed lists as CREDENTIAL_KINDS, CONTRACT_KINDS and STEPS in the route file.
const _credentialKinds = {
  'teaching_license': 'Teaching license', 'first_aid': 'First aid', 'cpr': 'CPR', 'background_check_on_file': 'Background check on file',
  'child_safety_training': 'Child safety training',
};
const _contractKinds = {'employment': 'Employment', 'fixed_term': 'Fixed term', 'contractor': 'Contractor', 'volunteer': 'Volunteer'};
const _steps = {
  'onboarding': {'contract_signed': 'Contract signed', 'credentials_on_file': 'Credentials on file', 'background_check_on_file': 'Background check on file',
    'handbook_acknowledged': 'Handbook acknowledged', 'equipment_issued': 'Equipment issued'},
  'offboarding': {'access_removed': 'Access removed', 'equipment_returned': 'Equipment returned', 'exit_conversation_held': 'Exit conversation held'},
};
const _phases = {'onboarding': 'Onboarding', 'offboarding': 'Offboarding'};
const _roleNames = {
  'school_admin': 'School administrator', 'campus_admin': 'Campus administrator', 'registrar': 'Registrar', 'finance': 'Finance', 'teacher': 'Teacher',
  'staff': 'Staff', 'guardian': 'Guardian',
};
// Only the school administrator and these office roles can be a manager (db/329); only these can be named HR representative.
const _officeRoles = {'registrar', 'finance', 'staff'};
const _errors = {
  'not_allowed': 'Your role can\'t do that.',
  'already_recorded': 'That\'s already recorded.',
  'invalid_credential': 'Check the credential: pick a kind, give an issuer of at least 2 letters, and use real dates.',
  'invalid_contract': 'Check the contract: pick a kind and a start date, and use real dates.',
  'invalid_step': 'That step isn\'t on the list.',
  'invalid_employee_record': 'Couldn\'t save it. Check that the dates are in order and the reference isn\'t the full number.',
  'no_submitted_credential': 'That credential was already decided, or you submitted it yourself. Another manager has to decide it.',
};

String _enc(Object? id) => Uri.encodeComponent(str(id));

/// The calendar day (yyyy-mm-dd) of a DATE field, or ''.
String _iso(Object? v) {
  final s = str(v);
  return s.length >= 10 ? s.substring(0, 10) : '';
}

String _day(Object? v) {
  final s = _iso(v);
  return s.isEmpty ? '' : fmtDate(s);
}

/// Sends one write, says how it went, and answers whether it was saved.
Future<bool> _write(BuildContext context, Future<Object?> call, String Function(Json data) done) async {
  try {
    final res = await call;
    final data = obj(res is WriteResult ? res.data : res is Map ? res['data'] : null);
    if (context.mounted) toast(context, done(data));
    return true;
  } on ApiException catch (e) {
    if (context.mounted) toast(context, e.isOffline ? 'You\'re offline. Nothing was changed.' : _errors[e.error] ?? 'Couldn\'t save it.');
    return false;
  }
}

/// Whether this person may see the staff list. Only the administrator and
/// office roles ask; the server answers 403 to anyone who isn't a manager.
Future<bool> _isManager(ApiClient api, String role) async {
  if (role != 'school_admin' && !_officeRoles.contains(role)) return false;
  try {
    await api.get(_base);
    return true;
  } on ApiException catch (e) {
    if (e.status == 403) return false;
    rethrow;
  }
}

/// The way in, on a staff member's private-school Home: "My record" for every
/// staff member and "Staff records" for a manager. Guardians get nothing.
class EmployeeRecordsEntry extends StatelessWidget {
  const EmployeeRecordsEntry({super.key, required this.role});

  /// The person's role in this school (GET /api/private-school/me).
  final String role;

  @override
  Widget build(BuildContext context) {
    if (role == 'guardian') return const SizedBox.shrink();
    final api = AppScope.read(context).api;
    return InlineLoader<bool>(
      load: () => _isManager(api, role),
      builder: (context, manager) => SectionCard(title: 'Employee records', children: [
        const Text('Your credentials, contracts and first and last days.'),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          FilledButton.tonalIcon(
            onPressed: () => MyRecordScreen.open(context, manager: manager),
            icon: const Icon(Icons.badge_outlined),
            label: const Text('My record'),
          ),
          if (manager)
            FilledButton.tonalIcon(
              onPressed: () => StaffRecordsScreen.open(context, admin: role == 'school_admin'),
              icon: const Icon(Icons.groups_outlined),
              label: const Text('Staff records'),
            ),
        ]),
      ]),
    );
  }
}

/// HSP-10 reminders (db/397): your own in-app notices on a staff member's
/// private-school Home, newest first, the same words as psNoticesCard() in the
/// web app. A notice says only that something needs attention; Open Employee
/// records goes to Staff records for a manager, else to My record. Hidden when
/// there are none or the server refuses. Mark read is never queued offline.
class PsNoticesEntry extends StatefulWidget {
  const PsNoticesEntry({super.key, required this.role});

  /// The person's role in this school (GET /api/private-school/me).
  final String role;

  @override
  State<PsNoticesEntry> createState() => _PsNoticesEntryState();
}

class _PsNoticesEntryState extends State<PsNoticesEntry> {
  static const _path = '/api/private-school/notices';
  List<Json> _notices = const [];
  bool _manager = false, _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_started && widget.role != 'guardian') {
      _started = true;
      _load();
    }
  }

  Future<void> _load() async {
    if (!mounted) return;
    final api = AppScope.read(context).api;
    try {
      final list = objs((await api.get(_path))['data']);
      final manager = list.isNotEmpty && await _isManager(api, widget.role);
      if (mounted) {
        setState(() {
          _notices = list;
          _manager = manager;
        });
      }
    } on ApiException {
      if (mounted) setState(() => _notices = const []); // refused, missing or offline: no card
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.role == 'guardian' || _notices.isEmpty) return const SizedBox.shrink();
    final api = AppScope.read(context).api;
    return SectionCard(title: 'Notices', children: [
      for (final n in _notices) ...[
        Builder(builder: (context) {
          final when = [fmtDate(n['createdAt']), fmtTime(date(n['createdAt']))].where((x) => x.isNotEmpty).join(' · ');
          return ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.notifications_outlined),
            title: Text(str(n['title'])),
            subtitle: Text('${str(n['body'])}\n$when'),
            trailing: n['readAt'] != null
                ? const StatusChip('present', text: 'Read')
                : TextButton(
                    onPressed: () async {
                      if (await _write(context, api.post('$_path/${_enc(n['id'])}/read'), (_) => 'Marked read.')) await _load();
                    },
                    child: Text('Mark read', semanticsLabel: 'Mark read: ${str(n['title'])}, $when'),
                  ),
          );
        }),
        if (str(n['refType']) == 'employee_credential')
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              onPressed: () => _manager
                  ? StaffRecordsScreen.open(context, admin: widget.role == 'school_admin')
                  : MyRecordScreen.open(context, manager: false),
              icon: const Icon(Icons.badge_outlined),
              label: const Text('Open Employee records'),
            ),
          ),
      ],
    ]);
  }
}

StatusChip _chip(Json c) {
  final status = str(c['status']), expires = _iso(c['expiresOn']), now = DateTime.now();
  if (status == 'submitted') return const StatusChip('submitted', text: 'Waiting for approval');
  if (status == 'rejected') return const StatusChip('rejected', text: 'Not approved');
  if (expires.isNotEmpty && expires.compareTo(isoDate(now)) < 0) return const StatusChip('absent', text: 'Expired');
  if (expires.isNotEmpty && expires.compareTo(isoDate(now.add(const Duration(days: 60)))) <= 0) return const StatusChip('tardy', text: 'Expires soon');
  return const StatusChip('approved', text: 'Approved');
}

List<Widget> _credentialTiles(List<Json> list, {Widget Function(Json c)? decide}) => [
      if (list.isEmpty) const EmptyState('No credentials yet.'),
      for (final c in list) ...[
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(_credentialKinds[str(c['kind'])] ?? str(c['kind'])),
          subtitle: Text([
            if (str(c['issuer']).isNotEmpty) str(c['issuer']),
            if (str(c['reference']).isNotEmpty) 'ref. ${str(c['reference'])}',
            if (_iso(c['issuedOn']).isNotEmpty) 'issued ${_day(c['issuedOn'])}',
            if (_iso(c['expiresOn']).isNotEmpty) 'expires ${_day(c['expiresOn'])}' else 'no expiry date',
          ].join(' · ')),
          trailing: _chip(c),
        ),
        if (decide != null && str(c['status']) == 'submitted') decide(c),
      ],
    ];

List<Widget> _contractTiles(List<Json> list) => [
      if (list.isEmpty) const EmptyState('No contracts yet.'),
      for (final k in list)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(_contractKinds[str(k['kind'])] ?? str(k['kind'])),
          subtitle: Text([
            'from ${_day(k['startsOn'])}${_iso(k['endsOn']).isNotEmpty ? ' to ${_day(k['endsOn'])}' : ', no end date'}',
            if (_iso(k['signedOn']).isNotEmpty) 'signed ${_day(k['signedOn'])}' else 'no signed date',
          ].join(' · ')),
        ),
    ];

/// Each onboarding and offboarding step, done or not; [tick] (a manager's) marks one done.
List<Widget> _stepTiles(BuildContext context, List<Json> done, {Future<void> Function(String phase, String step, String label)? tick}) => [
      for (final p in _steps.entries) ...[
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Semantics(header: true, child: Text(_phases[p.key] ?? p.key, style: Theme.of(context).textTheme.titleSmall)),
        ),
        for (final s in p.value.entries)
          Builder(builder: (context) {
            final d = done.where((x) => str(x['phase']) == p.key && str(x['step']) == s.key).firstOrNull;
            return ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(s.value),
              trailing: d != null
                  ? StatusChip('present', text: 'Done ${fmtDate(d['doneAt'])}')
                  : tick != null
                      ? TextButton(onPressed: () => tick(p.key, s.key, s.value), child: Text('Mark done', semanticsLabel: 'Mark done: ${s.value}'))
                      : const StatusChip('expected', text: 'Not done'),
            );
          }),
      ],
    ];

/// Every staff member's own record (GET /api/private-school/employees/me),
/// and their own credential: submitted for approval, or recorded at once by a manager.
class MyRecordScreen extends StatelessWidget {
  const MyRecordScreen({super.key, required this.manager});

  /// The server records a manager's own credential as approved at once.
  final bool manager;

  static Future<void> open(BuildContext context, {required bool manager}) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('My record')), body: MyRecordScreen(manager: manager)),
      ));

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    // The person's own membership in this school, from GET /api/session/contexts (as the web does).
    final myId = app.currentContextMembershipId;
    return Loader<Json>(
      load: () async => obj((await app.api.get('$_base/me'))['data']),
      builder: (context, rec, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        const SectionCard(children: [
          Text('What the school keeps about your credentials, contracts and first and last days. Only you, the school administrator and HR representatives see it.'),
        ]),
        SectionCard(title: 'Credentials', children: [
          ..._credentialTiles(objs(rec['credentials'])),
          if (myId != null)
            FilledButton.tonalIcon(
              onPressed: () async {
                final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(
                  builder: (_) => _CredentialForm(
                    title: 'Add a credential',
                    note: manager ? 'A credential you record is approved at once.' : 'The school approves it before it counts.',
                    action: manager ? 'Record credential' : 'Submit for approval',
                    save: (body) => _write(context, app.api.post('$_base/${_enc(myId)}/credentials', body),
                        (d) => str(d['status']) == 'approved' ? 'Credential recorded.' : 'Sent. It shows as waiting for approval.'),
                  ),
                ));
                if (saved == true) await reload();
              },
              icon: const Icon(Icons.add),
              label: const Text('Add a credential'),
            ),
        ]),
        SectionCard(title: 'Contracts', children: _contractTiles(objs(rec['contracts']))),
        SectionCard(title: 'Onboarding and offboarding', children: _stepTiles(context, objs(rec['steps']))),
      ]),
    );
  }
}

/// A manager's view: the school's staff, what expires in the next 60 days,
/// and each person's record. Only the school administrator names or removes
/// an HR representative.
class StaffRecordsScreen extends StatelessWidget {
  const StaffRecordsScreen({super.key, required this.admin});

  /// The school administrator (the server refuses anyone else the HR switch).
  final bool admin;

  static Future<void> open(BuildContext context, {required bool admin}) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Staff records')), body: StaffRecordsScreen(admin: admin)),
      ));

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Loader<(List<Json>, List<Json>?)>(
      load: () async {
        final staff = objs((await api.get(_base))['data']);
        List<Json>? soon;
        try {
          soon = objs((await api.get('$_base/expiring?days=60'))['data']);
        } on ApiException {
          soon = null; // the list still shows; the expiry section says it couldn't load
        }
        return (staff, soon);
      },
      builder: (context, d, reload) {
        final (staff, soon) = d;
        String name(Object? id) => str(staff.where((m) => str(m['membershipId']) == str(id)).firstOrNull?['name'], 'Someone no longer listed');
        return ListView(padding: const EdgeInsets.all(16), children: [
          const SectionCard(children: [Text('Only the school administrator and HR representatives see these. Opening someone else\'s record is logged.')]),
          SectionCard(title: 'Staff', children: [
            if (staff.isEmpty) const EmptyState('No staff yet.'),
            for (final m in staff) ...[
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(m['name'])),
                subtitle: Text([
                  _roleNames[str(m['role'])] ?? str(m['role']),
                  if (boolean(m['hrRepresentative'])) 'HR representative',
                  if (str(m['status']) != 'active') 'no longer active',
                ].join(' · ')),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
                  builder: (_) => Scaffold(appBar: AppBar(title: Text('${str(m['name'])}\'s record')), body: _PersonRecord(id: str(m['membershipId']))),
                )),
              ),
              if (admin && str(m['status']) == 'active' && _officeRoles.contains(str(m['role'])))
                Builder(builder: (context) {
                  final on = boolean(m['hrRepresentative']), who = str(m['name']);
                  final label = on ? 'Remove as HR representative' : 'Make HR representative';
                  return Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton(
                      onPressed: () async {
                        final ok = await _write(context, api.put('$_base/${_enc(m['membershipId'])}/hr', {'on': !on}),
                            (_) => on ? '$who is no longer an HR representative.' : '$who is now an HR representative.');
                        if (ok) await reload();
                      },
                      child: Text(label, semanticsLabel: '$label: $who'),
                    ),
                  );
                }),
            ],
          ]),
          SectionCard(title: 'Expiring in the next 60 days, or expired', children: [
            if (soon == null) const EmptyState('Couldn\'t load the expiry list.') else if (soon.isEmpty) const EmptyState('Nothing expires in the next 60 days.'),
            for (final x in soon ?? const <Json>[])
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('${name(x['membershipId'])} · ${_credentialKinds[str(x['kind'])] ?? str(x['kind'])} · ${boolean(x['expired']) ? 'expired' : 'expires'} ${_day(x['expiresOn'])}'),
                trailing: boolean(x['expired']) ? const StatusChip('absent', text: 'Expired') : const StatusChip('tardy', text: 'Expires soon'),
              ),
          ]),
        ]);
      },
    );
  }
}

/// One person's record for a manager (the server audits the read), with the
/// forms: record a credential, approve or reject a submitted one, record a
/// contract, tick a step.
class _PersonRecord extends StatelessWidget {
  const _PersonRecord({required this.id});
  final String id;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Loader<Json>(
      load: () async => obj((await api.get('$_base/${_enc(id)}'))['data']),
      builder: (context, rec, reload) {
        Future<void> post(String to, Map<String, Object?> body, String done) async {
          if (await _write(context, api.post(to, body), (_) => done)) await reload();
        }

        Future<void> form(Widget page) async {
          final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => page));
          if (saved == true) await reload();
        }

        return ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(title: 'Credentials', children: [
            ..._credentialTiles(objs(rec['credentials']), decide: (c) {
              final kind = _credentialKinds[str(c['kind'])] ?? str(c['kind']);
              return Wrap(spacing: 8, children: [
                for (final d in ['Approve', 'Reject'])
                  OutlinedButton(
                    onPressed: () => post('$_base/credentials/${_enc(c['id'])}/decision', {'decision': d.toLowerCase()}, d == 'Approve' ? 'Approved.' : 'Not approved.'),
                    child: Text(d, semanticsLabel: '$d: $kind'),
                  ),
              ]);
            }),
            FilledButton.tonalIcon(
              onPressed: () => form(_CredentialForm(
                title: 'Record a credential',
                note: 'A credential you record is approved at once.',
                action: 'Record credential',
                save: (body) => _write(context, api.post('$_base/${_enc(id)}/credentials', body), (_) => 'Credential recorded.'),
              )),
              icon: const Icon(Icons.add),
              label: const Text('Record a credential'),
            ),
          ]),
          SectionCard(title: 'Contracts', children: [
            ..._contractTiles(objs(rec['contracts'])),
            FilledButton.tonalIcon(
              onPressed: () => form(_ContractForm(save: (body) => _write(context, api.post('$_base/${_enc(id)}/contracts', body), (_) => 'Contract recorded.'))),
              icon: const Icon(Icons.add),
              label: const Text('Record a contract'),
            ),
          ]),
          SectionCard(
            title: 'Onboarding and offboarding',
            children: _stepTiles(context, objs(rec['steps']), tick: (phase, step, label) => post('$_base/${_enc(id)}/steps', {'phase': phase, 'step': step}, '$label: done.')),
          ),
        ]);
      },
    );
  }
}

/// An optional or required day, picked with the date picker.
class _DateTile extends StatelessWidget {
  const _DateTile({required this.label, required this.value, required this.onChanged, this.error});
  final String label;
  final DateTime? value;
  final ValueChanged<DateTime?> onChanged;
  final String? error;

  @override
  Widget build(BuildContext context) {
    final picked = value;
    return ListTile(
      contentPadding: EdgeInsets.zero,
      title: Text(label),
      subtitle: Text(error ?? (picked == null ? 'Not set' : fmtDate(isoDate(picked))),
          style: error == null ? null : TextStyle(color: Theme.of(context).colorScheme.error)),
      trailing: picked == null
          ? const Icon(Icons.event)
          : IconButton(tooltip: 'Clear: $label', icon: const Icon(Icons.clear), onPressed: () => onChanged(null)),
      onTap: () async {
        final now = DateTime.now();
        final d = await showDatePicker(context: context, initialDate: picked ?? now, firstDate: DateTime(now.year - 60), lastDate: DateTime(now.year + 20));
        if (d != null) onChanged(d);
      },
    );
  }
}

/// The credential form: a fixed kind, an optional issuer, a short reference
/// (never the full number) and optional dates. [save] answers whether it was saved.
class _CredentialForm extends StatefulWidget {
  const _CredentialForm({required this.title, required this.note, required this.action, required this.save});
  final String title, note, action;
  final Future<bool> Function(Map<String, Object?> body) save;

  @override
  State<_CredentialForm> createState() => _CredentialFormState();
}

class _CredentialFormState extends State<_CredentialForm> {
  final _form = GlobalKey<FormState>();
  final _issuer = TextEditingController(), _reference = TextEditingController();
  String _kind = _credentialKinds.keys.first;
  DateTime? _issued, _expires;
  bool _busy = false;

  @override
  void dispose() {
    _issuer.dispose();
    _reference.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy || !(_form.currentState?.validate() ?? false)) return;
    final issued = _issued, expires = _expires;
    setState(() {
      _busy = true;
    });
    final ok = await widget.save({
      'kind': _kind,
      if (_issuer.text.trim().isNotEmpty) 'issuer': _issuer.text.trim(),
      if (_reference.text.trim().isNotEmpty) 'reference': _reference.text.trim(),
      if (issued != null) 'issuedOn': isoDate(issued),
      if (expires != null) 'expiresOn': isoDate(expires),
    });
    if (!mounted) return;
    if (ok) {
      Navigator.of(context).pop(true);
    } else {
      setState(() {
        _busy = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.title)),
        body: Form(
          key: _form,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            Text(widget.note),
            const SizedBox(height: 8),
            DropdownButtonFormField<String>(
              initialValue: _kind,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Kind'),
              items: [for (final e in _credentialKinds.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
              onChanged: _busy ? null : (v) => setState(() => _kind = v ?? _kind),
            ),
            TextFormField(
              controller: _issuer,
              maxLength: 120,
              decoration: const InputDecoration(labelText: 'Issued by (optional)'),
              validator: (v) => (v ?? '').trim().isEmpty || (v ?? '').trim().length >= 2 ? null : 'Use at least 2 letters, or leave it empty.',
            ),
            TextFormField(
              controller: _reference,
              maxLength: 40,
              autocorrect: false,
              enableSuggestions: false,
              decoration: const InputDecoration(labelText: 'Reference (optional, not the full number)'),
            ),
            _DateTile(label: 'Issued on (optional)', value: _issued, onChanged: (d) => setState(() => _issued = d)),
            _DateTile(label: 'Expires on (optional)', value: _expires, onChanged: (d) => setState(() => _expires = d)),
            const SizedBox(height: 12),
            FilledButton(onPressed: _busy ? null : _submit, child: Text(widget.action)),
          ]),
        ),
      );
}

/// A manager's contract form: a fixed kind, a start day and optional end and signed days.
class _ContractForm extends StatefulWidget {
  const _ContractForm({required this.save});
  final Future<bool> Function(Map<String, Object?> body) save;

  @override
  State<_ContractForm> createState() => _ContractFormState();
}

class _ContractFormState extends State<_ContractForm> {
  String _kind = _contractKinds.keys.first;
  DateTime? _starts, _ends, _signed;
  bool _busy = false, _missingStart = false;

  Future<void> _submit() async {
    final starts = _starts, ends = _ends, signed = _signed;
    if (_busy) return;
    if (starts == null) {
      setState(() {
        _missingStart = true;
      });
      return;
    }
    setState(() {
      _busy = true;
    });
    final ok = await widget.save({
      'kind': _kind,
      'startsOn': isoDate(starts),
      if (ends != null) 'endsOn': isoDate(ends),
      if (signed != null) 'signedOn': isoDate(signed),
    });
    if (!mounted) return;
    if (ok) {
      Navigator.of(context).pop(true);
    } else {
      setState(() {
        _busy = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Record a contract')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          DropdownButtonFormField<String>(
            initialValue: _kind,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Kind'),
            items: [for (final e in _contractKinds.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
            onChanged: _busy ? null : (v) => setState(() => _kind = v ?? _kind),
          ),
          _DateTile(
            label: 'Starts on',
            value: _starts,
            error: _missingStart && _starts == null ? 'Pick a start date.' : null,
            onChanged: (d) => setState(() => _starts = d),
          ),
          _DateTile(label: 'Ends on (optional)', value: _ends, onChanged: (d) => setState(() => _ends = d)),
          _DateTile(label: 'Signed on (optional)', value: _signed, onChanged: (d) => setState(() => _signed = d)),
          const SizedBox(height: 12),
          FilledButton(onPressed: _busy ? null : _submit, child: const Text('Record contract')),
        ]),
      );
}
