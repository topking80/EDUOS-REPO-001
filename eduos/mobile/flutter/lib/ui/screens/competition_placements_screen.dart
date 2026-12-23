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

const _types = {
  'conference': 'Conference',
  'league': 'League',
  'region': 'Region',
  'district': 'District',
  'section': 'Section',
  'division': 'Division',
  'subdivision': 'Subdivision',
};

const _basis = {
  'alignment': 'Association alignment',
  'classification': 'Classification',
  'conference_vote': 'Conference vote',
  'appeal': 'Appeal',
};

const _errors = {
  'competition_grouping_not_found': 'That grouping wasn\'t found. Pull down to refresh.',
  'competition_grouping_retired': 'That grouping is retired.',
  'placement_outside_grouping_period': 'The placement\'s dates must fall inside the grouping\'s dates.',
  'invalid_placement_activity': 'Pick a team at this school that the grouping covers.',
  'placement_expired': 'Its end date has passed, so it can\'t be approved.',
  'placement_membership_required': 'The school needs an active membership in this association for that team, covering these dates.',
  'competition_placement_overlap': 'The team already has an active placement of this kind in this association on those dates.',
  'invalid_competition_placement': 'Check the fields: the grouping, the team, the dates and the evidence.',
  'invalid_competition_grouping_transition': 'It was already retired. Pull down to refresh.',
  'invalid_competition_placement_transition': 'It was already changed. Pull down to refresh.',
  'athletic_director_only': 'Only the school\'s athletic director can ask for a placement.',
  'district_superintendent_only': 'Only the superintendent can change groupings.',
  'competition_placement_action_forbidden': 'You can\'t change this placement.',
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

String _title(Json? g) => g == null ? 'A grouping no longer listed' : '${str(g['name'])} (${_types[str(g['groupingType'])] ?? str(g['groupingType'])})';

List<String> _scope(Json g) => [for (final id in g['activityScope'] is List ? g['activityScope'] as List : const []) '$id'];

/// ATH-04: the way in to a school's conferences and leagues, for the roles the
/// API lets read them: the principal (and vice principal) and superintendent,
/// and the school's athletic director. Everyone else gets nothing.
class CompetitionPlacementsEntry extends StatefulWidget {
  const CompetitionPlacementsEntry({super.key});

  @override
  State<CompetitionPlacementsEntry> createState() => _CompetitionPlacementsEntryState();
}

class _CompetitionPlacementsEntryState extends State<CompetitionPlacementsEntry> {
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
            : SectionCard(title: 'Conferences and leagues', children: [
                const Text('Which conference, league or division each team plays in.'),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () => CompetitionPlacementsScreen.open(context),
                  icon: const Icon(Icons.account_tree_outlined),
                  label: const Text('Team placements'),
                ),
              ]),
      );
}

class _Data {
  const _Data({
    required this.schools,
    required this.schoolId,
    required this.director,
    required this.sports,
    required this.associations,
    required this.activeAssociations,
    required this.groupings,
    required this.placements,
  });
  final List<Json> schools, sports, groupings, placements;
  final Map<String, String> associations, activeAssociations;
  final String? schoolId;
  final bool director;
}

/// ATH-04: a school's team placements in its associations' conferences,
/// leagues and divisions (/api/athletics/competition-placements and
/// /api/athletics/competition-groupings). The school's athletic director asks
/// to place a team and can withdraw a placement; the superintendent picks a
/// school, approves a request (never their own), withdraws one and retires a
/// grouping; principals read. Groupings are recorded on the web. Every change
/// is audited on the server.
class CompetitionPlacementsScreen extends StatefulWidget {
  const CompetitionPlacementsScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Conferences and leagues')), body: const CompetitionPlacementsScreen()),
      ));

  @override
  State<CompetitionPlacementsScreen> createState() => _CompetitionPlacementsScreenState();
}

class _CompetitionPlacementsScreenState extends State<CompetitionPlacementsScreen> {
  Key _key = UniqueKey();
  String? _school, _grouping, _team;
  String _basisPick = 'alignment';
  bool _busy = false;
  final _from = TextEditingController(), _to = TextEditingController(), _evidence = TextEditingController();

  @override
  void dispose() {
    for (final c in [_from, _to, _evidence]) {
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
    if (school == null) {
      return _Data(schools: schools, schoolId: null, director: false, sports: const [], associations: const {}, activeAssociations: const {}, groupings: const [], placements: const []);
    }
    final schoolId = school;
    final memberships = objs((await app.api.get('/api/athletics/association-memberships?schoolId=$schoolId'))['data']);
    final placements = objs((await app.api.get('/api/athletics/competition-placements?schoolId=$schoolId'))['data']);
    final associations = {for (final m in memberships) str(m['associationRef']): str(m['associationName'])};
    final active = {for (final m in memberships.where((m) => str(m['status']) == 'active')) str(m['associationRef']): str(m['associationName'])};
    final groupings = <Json>[
      for (final ref in associations.keys) ...objs((await app.api.get('/api/athletics/competition-groupings?associationRef=${Uri.encodeQueryComponent(ref)}'))['data']),
    ];
    List<Json> activities;
    try {
      activities = objs((await app.api.get('/api/activities'))['data']);
    } on ApiException catch (e) {
      if (e.isUnauthorized) rethrow;
      activities = const []; // without the list, teams show as "A team"
    }
    final sports = activities.where((a) => str(a['kind']) == 'sport' && str(a['schoolId'], schoolId) == schoolId).toList();
    return _Data(
        schools: schools,
        schoolId: schoolId,
        director: director,
        sports: sports,
        associations: associations,
        activeAssociations: active,
        groupings: groupings,
        placements: placements);
  }

  String _teamName(_Data d, String id) => d.sports.where((s) => str(s['id']) == id).map((s) => str(s['title'])).firstOrNull ?? 'A team';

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

  Future<String?> _reason(String title, String label) async {
    final text = await promptText(context, title: title, text: 'Say why. The athletic director, principal and superintendent see it.', label: label, action: 'Confirm');
    if (!mounted || text == null) return null;
    if (text.length < 3) {
      toast(context, 'Write at least 3 characters.');
      return null;
    }
    return text;
  }

  Future<void> _withdraw(Json p, String label) async {
    final text = await _reason('Withdraw $label?', 'Reason');
    if (text == null) return;
    await _post('/api/athletics/competition-placements/${str(p['id'])}/withdraw', {'reason': text}, 'Withdrawn.', 'Couldn\'t withdraw it.');
  }

  Future<void> _retire(Json g) async {
    final text = await _reason('Retire ${str(g['name'])}?', 'Reason');
    if (text == null) return;
    await _post('/api/athletics/competition-groupings/${str(g['id'])}/retire', {'reason': text}, 'Retired. Teams can\'t be placed in it any more.', 'Couldn\'t retire it.');
  }

  List<Json> _open(_Data d) {
    final today = DateTime.now().toIso8601String().substring(0, 10);
    final teams = {for (final s in d.sports) str(s['id'])};
    return d.groupings
        .where((g) =>
            str(g['status']) == 'active' &&
            str(g['effectiveTo']).compareTo(today) >= 0 &&
            d.activeAssociations.containsKey(str(g['associationRef'])) &&
            _scope(g).any(teams.contains))
        .toList();
  }

  Future<void> _request(_Data d, Json g, String team) async {
    final from = _from.text.trim(), to = _to.text.trim(), evidence = _evidence.text.trim();
    final problem = !_validDay(from) || !_validDay(to)
        ? 'Write the dates as YYYY-MM-DD.'
        : to.compareTo(from) < 0
            ? 'The end date can\'t be before the start date.'
            : evidence.length < 3
                ? 'Write the evidence: the association\'s letter, alignment list or vote.'
                : null;
    if (problem != null) {
      toast(context, problem);
      return;
    }
    final sent = await _post('/api/athletics/competition-placements', {
      'schoolId': d.schoolId,
      'groupingId': str(g['id']),
      'activityId': team,
      'effectiveFrom': from,
      'effectiveTo': to,
      'basis': _basisPick,
      'basisEvidence': evidence,
    }, 'Sent to the superintendent for approval.', 'Couldn\'t send the request.');
    if (sent && mounted) {
      for (final c in [_from, _to, _evidence]) {
        c.clear();
      }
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

  Widget _placement(Json p, _Data d, bool supt, String me) {
    final (chip, chipText) = _status[str(p['status'])] ?? ('expected', str(p['status']));
    final g = d.groupings.where((x) => str(x['id']) == str(p['groupingId'])).firstOrNull;
    final team = _teamName(d, str(p['activityId']));
    final label = '$team in ${g == null ? 'a grouping' : str(g['name'])}';
    final status = str(p['status']);
    final canApprove = supt && status == 'requested' && str(p['requestedBy']) != me;
    final canWithdraw = (supt || d.director) && status != 'withdrawn';
    return SectionCard(title: '$team · ${_title(g)}', children: [
      Align(alignment: Alignment.centerLeft, child: StatusChip(chip, text: chipText)),
      const SizedBox(height: 6),
      Text([
        if (g != null) d.associations[str(g['associationRef'])] ?? str(g['associationRef']),
        '${_day(p['effectiveFrom'])} to ${_day(p['effectiveTo'])}',
        '${_basis[str(p['basis'])] ?? str(p['basis'])}: ${str(p['basisEvidence'])}',
      ].join(' · ')),
      if (p['approvedAt'] != null) Text('Approved ${_day(p['approvedAt'])}', style: Theme.of(context).textTheme.bodySmall),
      if (p['withdrawnAt'] != null) Text('Withdrawn ${_day(p['withdrawnAt'])}: ${str(p['withdrawReason'])}', style: Theme.of(context).textTheme.bodySmall),
      if (canApprove || canWithdraw) ...[
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          if (canApprove)
            FilledButton(
              onPressed: _busy
                  ? null
                  : () => _post('/api/athletics/competition-placements/${str(p['id'])}/approve', {}, 'Approved. The placement is active.', 'Couldn\'t approve it.'),
              child: Text('Approve', semanticsLabel: 'Approve: $label'),
            ),
          if (canWithdraw) OutlinedButton(onPressed: _busy ? null : () => _withdraw(p, label), child: Text('Withdraw', semanticsLabel: 'Withdraw: $label')),
        ]),
      ],
    ]);
  }

  Widget _groupingRow(Json g, _Data d, bool supt) {
    final active = str(g['status']) == 'active';
    return ListTile(
      contentPadding: EdgeInsets.zero,
      title: Text(_title(g)),
      subtitle: Text([
        d.associations[str(g['associationRef'])] ?? str(g['associationRef']),
        '${_day(g['effectiveFrom'])} to ${_day(g['effectiveTo'])}',
        if (!active) 'Retired: ${str(g['retireReason'])}',
      ].join(' · ')),
      trailing: supt && active
          ? TextButton(onPressed: _busy ? null : () => _retire(g), child: Text('Retire', semanticsLabel: 'Retire: ${str(g['name'])}'))
          : null,
    );
  }

  Widget _requestCard(_Data d) {
    final open = _open(d);
    if (open.isEmpty) {
      return const SectionCard(title: 'Place a team', children: [
        Text('No conference or league covers this school\'s teams yet. The superintendent records them once the school has an active association membership.'),
      ]);
    }
    final g = open.firstWhere((x) => str(x['id']) == _grouping, orElse: () => open.first);
    final teams = [for (final id in _scope(g)) if (d.sports.any((s) => str(s['id']) == id)) id];
    final team = teams.contains(_team) ? _team! : teams.first;
    return SectionCard(title: 'Place a team', children: [
      DropdownButtonFormField<String>(
        initialValue: str(g['id']),
        isExpanded: true,
        decoration: const InputDecoration(labelText: 'Conference, league or other grouping'),
        items: [for (final x in open) DropdownMenuItem(value: str(x['id']), child: Text('${_title(x)} · ${d.associations[str(x['associationRef'])] ?? ''}', overflow: TextOverflow.ellipsis))],
        onChanged: (v) => setState(() {
          _grouping = v;
          _team = null;
        }),
      ),
      DropdownButtonFormField<String>(
        initialValue: team,
        isExpanded: true,
        decoration: const InputDecoration(labelText: 'Team'),
        items: [for (final id in teams) DropdownMenuItem(value: id, child: Text(_teamName(d, id)))],
        onChanged: (v) => setState(() => _team = v),
      ),
      _dateField(_from, 'Starts on', 'Pick the start date'),
      _dateField(_to, 'Ends on', 'Pick the end date'),
      DropdownButtonFormField<String>(
        initialValue: _basisPick,
        decoration: const InputDecoration(labelText: 'Why the team is placed here'),
        items: [for (final e in _basis.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
        onChanged: (v) => setState(() => _basisPick = v ?? 'alignment'),
      ),
      TextField(controller: _evidence, maxLength: 500, decoration: const InputDecoration(labelText: 'Evidence (association letter, alignment list or vote)')),
      const SizedBox(height: 8),
      FilledButton(onPressed: _busy ? null : () => _request(d, g, team), child: const Text('Ask for approval')),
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
          Semantics(header: true, child: Text('Conferences and leagues', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          Text(supt
              ? 'Each school\'s athletic director asks to place a team in a conference, league or division. Approve or withdraw a placement, or retire a grouping, with a reason. Record new groupings on the web. Every change is audited.'
              : d.director
                  ? 'Which conference, league or division each team plays in. You ask; the superintendent approves. You can withdraw a placement.'
                  : 'Which conference, league or division each team plays in. The athletic director asks and the superintendent approves.'),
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
        else if (d.placements.isEmpty)
          const SectionCard(children: [EmptyState('No team is placed in a conference or league yet.')]),
        for (final p in d.placements) _placement(p, d, supt, me?.userId ?? ''),
        if (d.director && d.schoolId != null) _requestCard(d),
        if (d.groupings.isNotEmpty)
          SectionCard(title: 'Groupings in this school\'s associations', children: [for (final g in d.groupings) _groupingRow(g, d, supt)]),
      ]),
    );
  }
}
