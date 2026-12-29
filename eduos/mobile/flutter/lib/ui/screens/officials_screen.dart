import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _assignStatus = {
  'requested': ('expected', 'Waiting for approval'),
  'approved': ('present', 'Approved'),
  'withdrawn': ('absent', 'Withdrawn'),
};

const _roles = {'referee': 'Referee', 'umpire': 'Umpire', 'judge': 'Judge', 'line': 'Line judge', 'other': 'Other'};

const _errors = {
  'official_not_found': 'That official wasn\'t found. Pull down to refresh.',
  'official_contest_not_found': 'That game wasn\'t found.',
  'official_assignment_not_found': 'That assignment wasn\'t found. Pull down to refresh.',
  'official_retired': 'That official is retired.',
  'official_activity_uncertified': 'That official isn\'t certified for this sport.',
  'official_certification_outside_period': 'The official\'s certification doesn\'t cover the game\'s date.',
  'official_contest_past': 'That game has already been played.',
  'official_staff_conflict': 'That official works at this school, so they can\'t officiate its game.',
  'official_assignment_overlap': 'That official already has a game at that time.',
  'invalid_official_transition': 'It was already retired. Pull down to refresh.',
  'invalid_official_assignment_transition': 'It was already changed. Pull down to refresh.',
  'athletic_director_only': 'Only the school\'s athletic director can ask for an official.',
  'district_superintendent_only': 'Only the superintendent can retire an official.',
  'official_assignment_action_forbidden': 'You can\'t change this assignment.',
};

/// A date-only value ("2027-06-30") or a timestamp, as "Wed, Jun 30, 2027".
String _day(Object? v) {
  final s = str(v);
  final d = DateTime.tryParse(s.length == 10 ? '${s}T12:00:00' : s)?.toLocal();
  return d == null ? s : '${fmtDay(d)}, ${d.year}';
}

String _game(Json e) {
  final t = DateTime.tryParse(str(e['starts_at']))?.toLocal();
  return [str(e['title']), if (t != null) '${fmtDay(t)} ${fmtTime(t)}', if (str(e['school_name']).isNotEmpty) str(e['school_name'])].join(' · ');
}

/// ATH-08: the way in to game officials, for the roles the API lets read
/// them: the principal (and vice principal), the superintendent and the
/// school's athletic director. Everyone else gets nothing.
class OfficialsEntry extends StatefulWidget {
  const OfficialsEntry({super.key});

  @override
  State<OfficialsEntry> createState() => _OfficialsEntryState();
}

class _OfficialsEntryState extends State<OfficialsEntry> {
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
            : SectionCard(title: 'Sports officials', children: [
                const Text('Who officiates each game.'),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () => OfficialsScreen.open(context),
                  icon: const Icon(Icons.sports_outlined),
                  label: const Text('Game officials'),
                ),
              ]),
      );
}

class _Data {
  const _Data({required this.director, required this.officials, required this.games, required this.gameId, required this.assignments});
  final bool director;
  final List<Json> officials, games, assignments;
  final String? gameId;
}

/// ATH-08: registered sports officials and who officiates each upcoming game
/// (/api/athletics/officials and /api/athletics/official-assignments). The
/// school's athletic director asks for an official and can withdraw one; the
/// superintendent approves (never their own request), withdraws and retires
/// an official; principals read. Officials are recorded on the web. Every
/// change is audited on the server.
class OfficialsScreen extends StatefulWidget {
  const OfficialsScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Sports officials')), body: const OfficialsScreen()),
      ));

  @override
  State<OfficialsScreen> createState() => _OfficialsScreenState();
}

class _OfficialsScreenState extends State<OfficialsScreen> {
  Key _key = UniqueKey();
  String? _gamePick, _officialPick;
  String _rolePick = 'referee';
  bool _busy = false;

  Future<_Data> _load() async {
    final app = AppScope.read(context);
    final supt = app.me?.role == 'superintendent';
    final director = !supt && obj((await app.api.get('/api/sports/my-roles'))['data'])['athleticDirector'] == true;
    final officials = objs((await app.api.get('/api/athletics/officials'))['data']);
    final now = DateTime.now();
    final games = objs((await app.api.get('/api/events?kind=sport&upcoming=true'))['data'])
        .where((e) => str(e['activity_id']).isNotEmpty && (DateTime.tryParse(str(e['starts_at']))?.isAfter(now) ?? false))
        .take(50)
        .toList();
    final gameId = games.any((g) => str(g['id']) == _gamePick) ? _gamePick : (games.isEmpty ? null : str(games.first['id']));
    final assignments = gameId == null ? const <Json>[] : objs((await app.api.get('/api/athletics/official-assignments?contestId=$gameId'))['data']);
    return _Data(director: director, officials: officials, games: games, gameId: gameId, assignments: assignments);
  }

  Future<void> _post(String path, Map<String, Object?> body, String done, String failed) async {
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, done);
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, _errors[e.error] ?? (e.isOffline ? 'You\'re offline. Nothing was changed.' : failed));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _withReason(String title, String path, String done, String failed) async {
    final text = await promptText(context, title: title, text: 'Say why. The athletic director, principal and superintendent see it.', label: 'Reason', action: 'Confirm');
    if (!mounted || text == null) return;
    if (text.length < 3) {
      toast(context, 'Write at least 3 characters.');
      return;
    }
    await _post(path, {'reason': text}, done, failed);
  }

  Widget _assignment(Json a, _Data d, bool supt, String me) {
    final (chip, chipText) = _assignStatus[str(a['status'])] ?? ('expected', str(a['status']));
    final o = d.officials.where((x) => str(x['id']) == str(a['officialId'])).firstOrNull;
    final label = '${o == null ? 'An official' : str(o['displayName'])} as ${_roles[str(a['role'])] ?? str(a['role'])}';
    final status = str(a['status']);
    final canApprove = supt && status == 'requested' && str(a['requestedBy']) != me;
    final canWithdraw = (supt || d.director) && status != 'withdrawn';
    return SectionCard(title: label, children: [
      Align(alignment: Alignment.centerLeft, child: StatusChip(chip, text: chipText)),
      if (o != null) Text('Registration ${str(o['registrationRef'])} · ${str(o['associationRef'])}'),
      if (a['approvedAt'] != null) Text('Approved ${_day(a['approvedAt'])}', style: Theme.of(context).textTheme.bodySmall),
      if (a['withdrawnAt'] != null) Text('Withdrawn ${_day(a['withdrawnAt'])}: ${str(a['withdrawReason'])}', style: Theme.of(context).textTheme.bodySmall),
      if (canApprove || canWithdraw) ...[
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          if (canApprove)
            FilledButton(
              onPressed: _busy ? null : () => _post('/api/athletics/official-assignments/${str(a['id'])}/approve', {}, 'Approved. The official is on this game.', 'Couldn\'t approve it.'),
              child: Text('Approve', semanticsLabel: 'Approve: $label'),
            ),
          if (canWithdraw)
            OutlinedButton(
              onPressed: _busy ? null : () => _withReason('Withdraw $label?', '/api/athletics/official-assignments/${str(a['id'])}/withdraw', 'Withdrawn.', 'Couldn\'t withdraw it.'),
              child: Text('Withdraw', semanticsLabel: 'Withdraw: $label'),
            ),
        ]),
      ],
    ]);
  }

  Widget _requestCard(_Data d) {
    final game = d.games.firstWhere((g) => str(g['id']) == d.gameId);
    final fit = d.officials.where((o) => str(o['status']) == 'active' && (o['activityScope'] is List && (o['activityScope'] as List).contains(game['activity_id']))).toList();
    if (fit.isEmpty) {
      return const SectionCard(title: 'Ask for an official', children: [Text('No active official is certified for this team. The superintendent records officials.')]);
    }
    final official = fit.any((o) => str(o['id']) == _officialPick) ? _officialPick! : str(fit.first['id']);
    return SectionCard(title: 'Ask for an official', children: [
      DropdownButtonFormField<String>(
        initialValue: official,
        isExpanded: true,
        decoration: const InputDecoration(labelText: 'Official'),
        items: [for (final o in fit) DropdownMenuItem(value: str(o['id']), child: Text('${str(o['displayName'])} (${str(o['registrationRef'])})', overflow: TextOverflow.ellipsis))],
        onChanged: (v) => setState(() => _officialPick = v),
      ),
      DropdownButtonFormField<String>(
        initialValue: _rolePick,
        decoration: const InputDecoration(labelText: 'Role'),
        items: [for (final e in _roles.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
        onChanged: (v) => setState(() => _rolePick = v ?? 'referee'),
      ),
      const SizedBox(height: 8),
      FilledButton(
        onPressed: _busy
            ? null
            : () => _post('/api/athletics/official-assignments', {'contestId': d.gameId, 'officialId': official, 'role': _rolePick},
                'Sent to the superintendent for approval.', 'Couldn\'t send the request.'),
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
          Semantics(header: true, child: Text('Game officials', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          Text(supt
              ? 'Approve or withdraw the officials athletic directors ask for, and retire an official with a reason. Record new officials on the web. Every change is audited.'
              : d.director
                  ? 'Who officiates each home game. You ask for a registered official; the superintendent approves. You can withdraw one.'
                  : 'Who officiates each home game. The athletic director asks and the superintendent approves.'),
          if (d.games.isNotEmpty) ...[
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: d.gameId,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Game'),
              items: [for (final g in d.games) DropdownMenuItem(value: str(g['id']), child: Text(_game(g), overflow: TextOverflow.ellipsis))],
              onChanged: (v) => setState(() {
                _gamePick = v;
                _officialPick = null;
                _key = UniqueKey();
              }),
            ),
          ],
        ]),
        if (d.gameId == null)
          const SectionCard(children: [EmptyState('No upcoming games.')])
        else if (d.assignments.isEmpty)
          const SectionCard(children: [EmptyState('No official is on this game yet.')]),
        for (final a in d.assignments) _assignment(a, d, supt, me?.userId ?? ''),
        if (d.director && d.gameId != null) _requestCard(d),
        if (supt)
          SectionCard(title: 'Registered officials', children: [
            if (d.officials.isEmpty) const Text('No officials are recorded yet.'),
            for (final o in d.officials)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('${str(o['displayName'])} (${str(o['registrationRef'])})'),
                subtitle: Text([
                  str(o['associationRef']),
                  'Certified ${_day(o['certifiedFrom'])} to ${_day(o['certifiedTo'])}',
                  if (str(o['status']) != 'active') 'Retired: ${str(o['retireReason'])}',
                ].join(' · ')),
                trailing: str(o['status']) == 'active'
                    ? TextButton(
                        onPressed: _busy ? null : () => _withReason('Retire ${str(o['displayName'])}?', '/api/athletics/officials/${str(o['id'])}/retire', 'Retired. They can\'t be put on new games.', 'Couldn\'t retire it.'),
                        child: Text('Retire', semanticsLabel: 'Retire: ${str(o['displayName'])}'),
                      )
                    : null,
              ),
          ]),
      ]),
    );
  }
}
