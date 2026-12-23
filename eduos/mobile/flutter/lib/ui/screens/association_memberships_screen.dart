import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _status = {
  'requested': ('expected', 'Waiting for approval'),
  'active': ('present', 'Active'),
  'withdrawn': ('absent', 'Withdrawn'),
};

const _errors = {
  'membership_overlap': 'An active membership with this association already covers one of these sports on those dates.',
  'membership_expired': 'Its end date has passed, so it can\'t be approved.',
  'invalid_membership_transition': 'It was already changed. Pull down to refresh.',
  'invalid_activity_scope': 'Pick sports teams at this school.',
  'invalid_membership': 'Check the fields: an id like us-tx-uil, the name, at least one sport and the dates.',
  'athletic_director_only': 'Only the school\'s athletic director can ask for a membership.',
  'membership_action_forbidden': 'You can\'t change this membership.',
};

final _refPattern = RegExp(r'^[a-z0-9][a-z0-9-]{1,79}$');

/// A date-only value ("2027-06-30") or a timestamp, as "Wed, Jun 30, 2027".
String _day(Object? v) {
  final s = str(v);
  final d = DateTime.tryParse(s.length == 10 ? '${s}T12:00:00' : s)?.toLocal();
  return d == null ? s : '${fmtDay(d)}, ${d.year}';
}

bool _validDay(String s) {
  if (!RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(s)) return false;
  final d = DateTime.tryParse(s);
  return d != null && d.toIso8601String().startsWith(s);
}

/// ATH-03: the way in to a school's athletic-association memberships, for the
/// roles the API lets read them: the principal and superintendent, and the
/// school's athletic director (a teacher, vice principal or principal named by
/// the principal). Everyone else gets nothing, not even a request.
class AssociationMembershipsEntry extends StatefulWidget {
  const AssociationMembershipsEntry({super.key});

  @override
  State<AssociationMembershipsEntry> createState() => _AssociationMembershipsEntryState();
}

class _AssociationMembershipsEntryState extends State<AssociationMembershipsEntry> {
  Future<bool>? _allowed;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _allowed ??= _check();
  }

  Future<bool> _check() async {
    final app = AppScope.read(context);
    final role = app.me?.role;
    if (role == 'principal' || role == 'superintendent') return true;
    if ((role != 'teacher' && role != 'vice_principal') || app.me?.schoolId == null) return false;
    try {
      return obj((await app.api.get('/api/sports/my-roles'))['data'])['athleticDirector'] == true;
    } on ApiException {
      return false;
    }
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<bool>(
        future: _allowed,
        builder: (context, snap) => snap.data != true
            ? const SizedBox.shrink()
            : SectionCard(title: 'Athletic associations', children: [
                const Text('Which state athletic associations the school\'s teams belong to.'),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () => AssociationMembershipsScreen.open(context),
                  icon: const Icon(Icons.verified_outlined),
                  label: const Text('Association memberships'),
                ),
              ]),
      );
}

class _Data {
  const _Data({required this.schools, required this.schoolId, required this.director, required this.sports, required this.memberships});
  final List<Json> schools, sports, memberships;
  final String? schoolId;
  final bool director;
}

/// ATH-03: a school's memberships in athletic associations
/// (/api/athletics/association-memberships). The school's athletic director
/// asks for one and can withdraw it; the superintendent picks a school,
/// approves a request with evidence (never their own) or withdraws one; the
/// principal reads. Every change is audited on the server.
class AssociationMembershipsScreen extends StatefulWidget {
  const AssociationMembershipsScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Association memberships')), body: const AssociationMembershipsScreen()),
      ));

  @override
  State<AssociationMembershipsScreen> createState() => _AssociationMembershipsScreenState();
}

class _AssociationMembershipsScreenState extends State<AssociationMembershipsScreen> {
  Key _key = UniqueKey();
  String? _school;
  bool _busy = false;
  final _ref = TextEditingController(), _name = TextEditingController(), _class = TextEditingController();
  final _from = TextEditingController(), _to = TextEditingController();
  final _picked = <String>{};

  @override
  void dispose() {
    for (final c in [_ref, _name, _class, _from, _to]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<_Data> _load() async {
    final app = AppScope.read(context);
    final supt = app.me?.role == 'superintendent';
    var schools = const <Json>[];
    var school = app.me?.schoolId;
    var director = false;
    if (supt) {
      schools = objs((await app.api.get('/api/schools'))['data']);
      school = _school ?? (schools.isEmpty ? null : str(schools.first['id']));
    } else {
      director = obj((await app.api.get('/api/sports/my-roles'))['data'])['athleticDirector'] == true;
    }
    if (school == null) return _Data(schools: schools, schoolId: null, director: false, sports: const [], memberships: const []);
    final schoolId = school;
    final memberships = objs((await app.api.get('/api/athletics/association-memberships?schoolId=$schoolId'))['data']);
    List<Json> activities;
    try {
      activities = objs((await app.api.get('/api/activities'))['data']);
    } on ApiException catch (e) {
      if (e.isUnauthorized) rethrow;
      activities = const []; // a vice principal can't list activities: sports show as a count
    }
    final sports = activities.where((a) => str(a['kind']) == 'sport' && str(a['schoolId'], schoolId) == schoolId).toList();
    return _Data(schools: schools, schoolId: schoolId, director: director, sports: sports, memberships: memberships);
  }

  Future<void> _act(Json m, {required bool approve}) async {
    final name = str(m['associationName']);
    final text = await promptText(context,
        title: approve ? 'Approve $name?' : 'Withdraw $name?',
        text: approve ? 'Record the evidence: board minutes, a letter or the association\'s rule.' : 'Say why. The athletic director, principal and superintendent see it.',
        label: approve ? 'Approval evidence' : 'Reason',
        action: approve ? 'Approve' : 'Withdraw');
    if (!mounted || text == null) return;
    if (text.length < 3) {
      toast(context, 'Write at least 3 characters.');
      return;
    }
    final api = AppScope.read(context).api;
    final id = str(m['id']);
    setState(() => _busy = true);
    try {
      if (approve) {
        await api.post('/api/athletics/association-memberships/$id/approve', {'approvalEvidence': text});
      } else {
        await api.post('/api/athletics/association-memberships/$id/withdraw', {'reason': text});
      }
      if (!mounted) return;
      toast(context, approve ? 'Approved. The membership is active.' : 'Withdrawn.');
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, _errors[e.error] ?? (e.isOffline ? 'You\'re offline. Nothing was changed.' : approve ? 'Couldn\'t approve it.' : 'Couldn\'t withdraw it.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _request(_Data d) async {
    final ref = _ref.text.trim(), name = _name.text.trim(), cls = _class.text.trim(), from = _from.text.trim(), to = _to.text.trim();
    final scope = [for (final s in d.sports) if (_picked.contains(str(s['id']))) str(s['id'])];
    final problem = !_refPattern.hasMatch(ref)
        ? 'The association id is lower-case letters, digits and dashes, like us-tx-uil.'
        : name.length < 2
            ? 'Write the association\'s name.'
            : !_validDay(from) || !_validDay(to)
                ? 'Write the dates as YYYY-MM-DD.'
                : to.compareTo(from) < 0
                    ? 'The end date can\'t be before the start date.'
                    : scope.isEmpty
                        ? 'Pick at least one sport.'
                        : null;
    if (problem != null) {
      toast(context, problem);
      return;
    }
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post('/api/athletics/association-memberships', {
        'schoolId': d.schoolId,
        'associationRef': ref,
        'associationName': name,
        'activityScope': scope,
        'effectiveFrom': from,
        'effectiveTo': to,
        if (cls.isNotEmpty) 'membershipClass': cls,
      });
      if (!mounted) return;
      toast(context, 'Sent to the superintendent for approval.');
      for (final c in [_ref, _name, _class, _from, _to]) {
        c.clear();
      }
      setState(() {
        _picked.clear();
        _key = UniqueKey();
      });
    } on ApiException catch (e) {
      if (mounted) toast(context, _errors[e.error] ?? (e.isOffline ? 'You\'re offline. Nothing was sent.' : 'Couldn\'t send the request.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _dateField(TextEditingController c, String label, String pickLabel) => TextField(
        controller: c,
        keyboardType: TextInputType.datetime,
        decoration: InputDecoration(
          labelText: label,
          hintText: 'YYYY-MM-DD',
          suffixIcon: IconButton(
            tooltip: pickLabel,
            icon: const Icon(Icons.calendar_today_outlined),
            onPressed: () async {
              final now = DateTime.now(), first = DateTime(now.year - 5), last = DateTime(now.year + 10);
              final typed = DateTime.tryParse(c.text);
              final d = await showDatePicker(context: context, initialDate: typed != null && !typed.isBefore(first) && !typed.isAfter(last) ? typed : now, firstDate: first, lastDate: last);
              if (d != null) c.text = d.toIso8601String().substring(0, 10);
            },
          ),
        ),
      );

  Widget _membership(Json m, _Data d, bool supt, String me) {
    final (chip, chipText) = _status[str(m['status'])] ?? ('expected', str(m['status']));
    final known = [for (final id in m['activityScope'] is List ? m['activityScope'] as List : const []) ...d.sports.where((s) => str(s['id']) == '$id').map((s) => str(s['title']))];
    final count = m['activityScope'] is List ? (m['activityScope'] as List).length : 0;
    final name = str(m['associationName']);
    final status = str(m['status']);
    return SectionCard(title: name, children: [
      Align(alignment: Alignment.centerLeft, child: StatusChip(chip, text: chipText)),
      const SizedBox(height: 6),
      Text([
        if (str(m['membershipClass']).isNotEmpty) str(m['membershipClass']),
        '${_day(m['effectiveFrom'])} to ${_day(m['effectiveTo'])}',
        known.length == count && count > 0 ? known.join(', ') : '$count sport${count == 1 ? '' : 's'}',
      ].join(' · ')),
      if (m['approvedAt'] != null) Text('Approved ${_day(m['approvedAt'])}: ${str(m['approvalEvidence'])}', style: Theme.of(context).textTheme.bodySmall),
      if (m['withdrawnAt'] != null) Text('Withdrawn ${_day(m['withdrawnAt'])}: ${str(m['withdrawReason'])}', style: Theme.of(context).textTheme.bodySmall),
      if ((supt && status == 'requested' && str(m['requestedBy']) != me) || ((supt || d.director) && status != 'withdrawn')) ...[
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          if (supt && status == 'requested' && str(m['requestedBy']) != me)
            FilledButton(onPressed: _busy ? null : () => _act(m, approve: true), child: Text('Approve', semanticsLabel: 'Approve: $name')),
          if ((supt || d.director) && status != 'withdrawn')
            OutlinedButton(onPressed: _busy ? null : () => _act(m, approve: false), child: Text('Withdraw', semanticsLabel: 'Withdraw: $name')),
        ]),
      ],
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final me = AppScope.of(context).me;
    final supt = me?.role == 'superintendent';
    return Loader<_Data>(
      key: _key,
      load: _load,
      builder: (context, d, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(children: [
          Semantics(header: true, child: Text('Athletic association memberships', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          Text(supt
              ? 'Each school\'s athletic director asks for a membership for its teams. Approve it with evidence (board minutes, a letter or a rule), or withdraw one with a reason. Every change is audited.'
              : d.director
                  ? 'Which athletic associations this school\'s teams belong to. You ask; the superintendent approves with evidence. You can withdraw a membership.'
                  : 'Which athletic associations this school\'s teams belong to. The athletic director asks and the superintendent approves.'),
          if (supt && d.schools.isNotEmpty) ...[
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: d.schoolId,
              decoration: const InputDecoration(labelText: 'School'),
              items: [for (final s in d.schools) DropdownMenuItem(value: str(s['id']), child: Text(str(s['name'])))],
              onChanged: (v) => setState(() {
                _school = v;
                _key = UniqueKey();
              }),
            ),
          ],
        ]),
        if (d.schoolId == null)
          const SectionCard(children: [EmptyState('There\'s no school to show.')])
        else if (d.memberships.isEmpty)
          const SectionCard(children: [EmptyState('No association memberships yet.')]),
        for (final m in d.memberships) _membership(m, d, supt, me?.userId ?? ''),
        if (d.director && d.schoolId != null)
          SectionCard(title: 'Ask for a membership', children: [
            if (d.sports.isEmpty)
              const Text('Add a sports team at this school first, then ask for a membership for it.')
            else ...[
              TextField(controller: _ref, decoration: const InputDecoration(labelText: 'Association id', hintText: 'e.g. us-tx-uil')),
              TextField(controller: _name, maxLength: 200, decoration: const InputDecoration(labelText: 'Association name')),
              TextField(controller: _class, maxLength: 100, decoration: const InputDecoration(labelText: 'Class or division (optional)')),
              _dateField(_from, 'Starts on', 'Pick the start date'),
              _dateField(_to, 'Ends on', 'Pick the end date'),
              const SizedBox(height: 12),
              Text('Sports it covers', style: Theme.of(context).textTheme.titleSmall),
              for (final s in d.sports)
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  value: _picked.contains(str(s['id'])),
                  title: Text(str(s['title'])),
                  onChanged: (v) => setState(() {
                    if (v == true) {
                      _picked.add(str(s['id']));
                    } else {
                      _picked.remove(str(s['id']));
                    }
                  }),
                ),
              const SizedBox(height: 8),
              FilledButton(onPressed: _busy ? null : () => _request(d), child: const Text('Ask for approval')),
            ],
          ]),
      ]),
    );
  }
}
