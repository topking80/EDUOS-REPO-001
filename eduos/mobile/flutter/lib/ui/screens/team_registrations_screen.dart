import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _status = {
  'requested': ('expected', 'Waiting for approval'),
  'approved': ('present', 'Approved'),
  'withdrawn': ('absent', 'Withdrawn'),
};

const _levels = {'varsity': 'Varsity', 'junior_varsity': 'Junior varsity', 'freshman': 'Freshman', 'middle_school': 'Middle school'};

const _errors = {
  'team_registration_activity_not_found': 'That team wasn\'t found at this school.',
  'team_registration_membership_not_found': 'That membership wasn\'t found.',
  'team_registration_placement_not_found': 'That conference placement doesn\'t fit this team and association.',
  'team_registration_membership_required': 'The school needs an active membership in this association that covers this team on these dates.',
  'team_registration_expired': 'Its end date has passed, so it can\'t be approved.',
  'team_registration_overlap': 'This team already has a registration at this level with this association on those dates.',
  'invalid_team_registration': 'Check the fields: the team, the membership, the level and the dates.',
  'invalid_team_registration_transition': 'It was already changed. Pull down to refresh.',
  'team_registration_action_forbidden': 'You can\'t change this registration.',
  'team_registration_request_forbidden': 'Only the principal or the athletic director can register a team.',
};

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

/// ATH-09: the way in to team registrations, for the roles the API lets read
/// them: the principal (and vice principal), the superintendent and the
/// school's athletic director. Everyone else gets nothing.
class TeamRegistrationsEntry extends StatefulWidget {
  const TeamRegistrationsEntry({super.key});

  @override
  State<TeamRegistrationsEntry> createState() => _TeamRegistrationsEntryState();
}

class _TeamRegistrationsEntryState extends State<TeamRegistrationsEntry> {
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
    if (role != 'teacher' || app.me?.schoolId == null) return false;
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
            : SectionCard(title: 'Team registrations', children: [
                const Text('Each team\'s season registration with its athletic association.'),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () => TeamRegistrationsScreen.open(context),
                  icon: const Icon(Icons.how_to_reg_outlined),
                  label: const Text('Register teams'),
                ),
              ]),
      );
}

class _Data {
  const _Data({required this.writer, required this.teams, required this.registrations, required this.memberships, required this.placements});
  final bool writer;
  final Map<String, String> teams;
  final List<Json> registrations, memberships, placements;
}

/// ATH-09: team registrations (/api/athletics/team-registrations). The
/// school's principal or athletic director registers a team under an active
/// association membership and can withdraw one; the superintendent approves
/// with evidence (never their own request) and withdraws. Every change is
/// audited on the server.
class TeamRegistrationsScreen extends StatefulWidget {
  const TeamRegistrationsScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Team registrations')), body: const TeamRegistrationsScreen()),
      ));

  @override
  State<TeamRegistrationsScreen> createState() => _TeamRegistrationsScreenState();
}

class _TeamRegistrationsScreenState extends State<TeamRegistrationsScreen> {
  Key _key = UniqueKey();
  String? _team, _membership, _placement;
  String _level = 'varsity';
  bool _busy = false;
  final _from = TextEditingController(), _to = TextEditingController();

  @override
  void dispose() {
    _from.dispose();
    _to.dispose();
    super.dispose();
  }

  Future<_Data> _load() async {
    final app = AppScope.read(context);
    final supt = app.me?.role == 'superintendent';
    final school = app.me?.schoolId;
    // The API lets the school's principal register teams, and its athletic director.
    final writer = !supt && school != null &&
        (app.me?.role == 'principal' || obj((await app.api.get('/api/sports/my-roles'))['data'])['athleticDirector'] == true);
    var names = const <String, String>{};
    if (supt) names = {for (final s in objs((await app.api.get('/api/schools'))['data'])) str(s['id']): str(s['name'])};
    List<Json> activities;
    try {
      activities = objs((await app.api.get('/api/activities'))['data']);
    } on ApiException catch (e) {
      if (e.isUnauthorized) rethrow;
      activities = const []; // without the list, teams show as "A team"
    }
    final teams = {
      for (final a in activities.where((a) => str(a['kind']) == 'sport'))
        str(a['id']): supt ? '${str(a['title'])} (${names[str(a['schoolId'])] ?? 'another school'})' : str(a['title']),
    };
    final registrations = objs((await app.api.get('/api/athletics/team-registrations'))['data']);
    var memberships = const <Json>[], placements = const <Json>[];
    if (writer) {
      memberships = objs((await app.api.get('/api/athletics/association-memberships?schoolId=$school'))['data']).where((m) => str(m['status']) == 'active').toList();
      placements = objs((await app.api.get('/api/athletics/competition-placements?schoolId=$school'))['data']).where((p) => str(p['status']) == 'active').toList();
    }
    return _Data(writer: writer, teams: teams, registrations: registrations, memberships: memberships, placements: placements);
  }

  Future<bool> _post(String path, Map<String, Object?> body, String done, String failed) async {
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return true;
      toast(context, done);
      setState(() => _key = UniqueKey());
      return true;
    } on ApiException catch (e) {
      if (mounted) toast(context, _errors[e.error] ?? (e.isOffline ? 'You\'re offline. Nothing was changed.' : failed));
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _ask(Json r, {required bool approve}) async {
    final text = await promptText(context,
        title: approve ? 'Approve this registration?' : 'Withdraw this registration?',
        text: approve ? 'Record the association\'s confirmation.' : 'Say why. The school and the superintendent see it.',
        label: approve ? 'Approval evidence' : 'Reason',
        action: approve ? 'Approve' : 'Withdraw');
    if (!mounted || text == null) return;
    if (text.length < 3) {
      toast(context, 'Write at least 3 characters.');
      return;
    }
    final id = str(r['id']);
    await (approve
        ? _post('/api/athletics/team-registrations/$id/approve', {'approvalEvidence': text}, 'Approved. The team is registered.', 'Couldn\'t approve it.')
        : _post('/api/athletics/team-registrations/$id/withdraw', {'reason': text}, 'Withdrawn.', 'Couldn\'t withdraw it.'));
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

  Widget _registration(Json r, _Data d, bool supt, String me) {
    final (chip, chipText) = _status[str(r['status'])] ?? ('expected', str(r['status']));
    final label = '${d.teams[str(r['activityId'])] ?? 'A team'}, ${_levels[str(r['level'])] ?? str(r['level'])}';
    final status = str(r['status']);
    final canApprove = supt && status == 'requested' && str(r['requestedBy']) != me;
    final canWithdraw = (supt || d.writer) && status != 'withdrawn';
    return SectionCard(title: label, children: [
      Align(alignment: Alignment.centerLeft, child: StatusChip(chip, text: chipText)),
      const SizedBox(height: 6),
      Text('${str(r['associationRef'])} · ${_day(r['effectiveFrom'])} to ${_day(r['effectiveTo'])}'),
      if (r['approvedAt'] != null) Text('Approved ${_day(r['approvedAt'])}: ${str(r['approvalEvidence'])}', style: Theme.of(context).textTheme.bodySmall),
      if (r['withdrawnAt'] != null) Text('Withdrawn ${_day(r['withdrawnAt'])}: ${str(r['withdrawReason'])}', style: Theme.of(context).textTheme.bodySmall),
      if (canApprove || canWithdraw) ...[
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          if (canApprove) FilledButton(onPressed: _busy ? null : () => _ask(r, approve: true), child: Text('Approve', semanticsLabel: 'Approve: $label')),
          if (canWithdraw) OutlinedButton(onPressed: _busy ? null : () => _ask(r, approve: false), child: Text('Withdraw', semanticsLabel: 'Withdraw: $label')),
        ]),
      ],
    ]);
  }

  Widget _requestCard(_Data d) {
    if (d.memberships.isEmpty || d.teams.isEmpty) {
      return const SectionCard(title: 'Register a team', children: [Text('Register a team once the school has an active athletic association membership for it.')]);
    }
    final team = d.teams.containsKey(_team) ? _team! : d.teams.keys.first;
    final membership = d.memberships.any((m) => str(m['id']) == _membership) ? _membership! : str(d.memberships.first['id']);
    final placements = d.placements.where((p) => str(p['activityId']) == team).toList();
    final placement = placements.any((p) => str(p['id']) == _placement) ? _placement : null;
    return SectionCard(title: 'Register a team', children: [
      DropdownButtonFormField<String>(
        initialValue: team,
        isExpanded: true,
        decoration: const InputDecoration(labelText: 'Team'),
        items: [for (final e in d.teams.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
        onChanged: (v) => setState(() {
          _team = v;
          _placement = null;
        }),
      ),
      DropdownButtonFormField<String>(
        initialValue: membership,
        isExpanded: true,
        decoration: const InputDecoration(labelText: 'Association membership'),
        items: [for (final m in d.memberships) DropdownMenuItem(value: str(m['id']), child: Text(str(m['associationName']), overflow: TextOverflow.ellipsis))],
        onChanged: (v) => setState(() => _membership = v),
      ),
      DropdownButtonFormField<String?>(
        initialValue: placement,
        isExpanded: true,
        decoration: const InputDecoration(labelText: 'Conference or league placement (optional)'),
        items: [
          const DropdownMenuItem<String?>(value: null, child: Text('None')),
          for (final p in placements) DropdownMenuItem<String?>(value: str(p['id']), child: Text('${_day(p['effectiveFrom'])} to ${_day(p['effectiveTo'])}')),
        ],
        onChanged: (v) => setState(() => _placement = v),
      ),
      DropdownButtonFormField<String>(
        initialValue: _level,
        decoration: const InputDecoration(labelText: 'Level'),
        items: [for (final e in _levels.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
        onChanged: (v) => setState(() => _level = v ?? 'varsity'),
      ),
      _dateField(_from, 'Season starts on', 'Pick the start date'),
      _dateField(_to, 'Season ends on', 'Pick the end date'),
      const SizedBox(height: 8),
      FilledButton(
        onPressed: _busy
            ? null
            : () async {
                final from = _from.text.trim(), to = _to.text.trim();
                final problem = !_validDay(from) || !_validDay(to)
                    ? 'Write the dates as YYYY-MM-DD.'
                    : to.compareTo(from) < 0
                        ? 'The end date can\'t be before the start date.'
                        : null;
                if (problem != null) {
                  toast(context, problem);
                  return;
                }
                final m = d.memberships.firstWhere((x) => str(x['id']) == membership);
                final sent = await _post('/api/athletics/team-registrations', {
                  'activityId': team,
                  'associationRef': str(m['associationRef']),
                  'membershipId': membership,
                  if (placement != null) 'placementId': placement,
                  'level': _level,
                  'effectiveFrom': from,
                  'effectiveTo': to,
                }, 'Sent to the superintendent for approval.', 'Couldn\'t send the registration.');
                if (sent && mounted) {
                  _from.clear();
                  _to.clear();
                }
              },
        child: const Text('Ask for approval'),
      ),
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
          Semantics(header: true, child: Text('Team registrations', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          Text(supt
              ? 'Each school registers its teams with an athletic association for a season. Approve one with the association\'s confirmation, or withdraw one with a reason. Every change is audited.'
              : d.writer
                  ? 'Register each team with its athletic association for a season. The superintendent approves with the association\'s confirmation. You can withdraw a registration.'
                  : 'Each team\'s season registration with its athletic association.'),
        ]),
        if (d.registrations.isEmpty) const SectionCard(children: [EmptyState('No team registrations yet.')]),
        for (final r in d.registrations) _registration(r, d, supt, me?.userId ?? ''),
        if (d.writer) _requestCard(d),
      ]),
    );
  }
}
