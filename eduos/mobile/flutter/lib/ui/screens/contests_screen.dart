import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _kinds = {'conference': 'Conference', 'non_conference': 'Non-conference', 'tournament': 'Tournament', 'scrimmage': 'Scrimmage', 'championship': 'Championship'};
const _outcomes = {'final': 'Final', 'forfeit_by_host': 'Forfeit by the host team', 'forfeit_by_opponent': 'Forfeit by the opponent', 'no_contest': 'No contest'};
const _resultStatus = {'reported': ('expected', 'Reported'), 'verified': ('present', 'Verified'), 'superseded': ('absent', 'Corrected')};

const _errors = {
  'contest_not_found': 'That game wasn\'t found. Pull down to refresh.',
  'athletic_contest_result_current': 'This game already has a current result. Correct it instead.',
  'contest_not_scheduled': 'That game was cancelled.',
  'contest_verified': 'Its result is verified, so it can\'t be cancelled.',
  'contest_event_not_ended': 'Report the score once the game has ended.',
  'contest_result_not_reported': 'It was already verified or corrected. Pull down to refresh.',
  'contest_result_not_current': 'That result was already corrected. Pull down to refresh.',
  'contest_self_verification': 'Someone other than the person who reported it verifies a result.',
  'invalid_contest_result': 'Scores are whole numbers from 0 to 999.',
  'contest_action_forbidden': 'You can\'t change this game.',
};

String _when(Json? e) {
  final t = e == null ? null : DateTime.tryParse(str(e['starts_at']))?.toLocal();
  return t == null ? '' : '${fmtDay(t)} ${fmtTime(t)}';
}

/// ATH-10: the way in to games and results, for the roles the API lets read
/// them: the school's principal (and vice principal), the superintendent and
/// the school's athletic director. Everyone else gets nothing.
class ContestsEntry extends StatefulWidget {
  const ContestsEntry({super.key});

  @override
  State<ContestsEntry> createState() => _ContestsEntryState();
}

class _ContestsEntryState extends State<ContestsEntry> {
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
            : SectionCard(title: 'Games and results', children: [
                const Text('Scores for the registered teams\' games.'),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () => ContestsScreen.open(context),
                  icon: const Icon(Icons.scoreboard_outlined),
                  label: const Text('Game scores'),
                ),
              ]),
      );
}

class _Data {
  const _Data({required this.writer, required this.contests, required this.events, required this.teams});
  final bool writer;
  final List<Json> contests;
  final Map<String, Json> events;
  final Map<String, String> teams; // registration id -> team name
}

/// ATH-10: games between registered teams and their results
/// (/api/athletics/contests and /api/athletics/contest-results). The school's
/// principal or athletic director reports a score once the game has ended,
/// corrects it with a reason and cancels a game; the superintendent verifies
/// a result with evidence (never one they reported) and cancels. Games are
/// scheduled on the web. Every change is audited on the server.
class ContestsScreen extends StatefulWidget {
  const ContestsScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Games and results')), body: const ContestsScreen()),
      ));

  @override
  State<ContestsScreen> createState() => _ContestsScreenState();
}

class _ContestsScreenState extends State<ContestsScreen> {
  Key _key = UniqueKey();
  bool _busy = false;

  Future<_Data> _load() async {
    final app = AppScope.read(context);
    final supt = app.me?.role == 'superintendent';
    final writer = !supt && app.me?.schoolId != null &&
        (app.me?.role == 'principal' || obj((await app.api.get('/api/sports/my-roles'))['data'])['athleticDirector'] == true);
    final contests = objs((await app.api.get('/api/athletics/contests'))['data']);
    final events = {for (final e in objs((await app.api.get('/api/events?kind=sport'))['data'])) str(e['id']): e};
    List<Json> activities;
    try {
      activities = objs((await app.api.get('/api/activities'))['data']);
    } on ApiException catch (e) {
      if (e.isUnauthorized) rethrow;
      activities = const [];
    }
    final titles = {for (final a in activities) str(a['id']): str(a['title'])};
    final regs = objs((await app.api.get('/api/athletics/team-registrations'))['data']);
    final teams = {for (final r in regs) str(r['id']): titles[str(r['activityId'])] ?? 'A team'};
    return _Data(writer: writer, contests: contests, events: events, teams: teams);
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

  Future<void> _withText(String title, String label, String key, String path, String done, String failed) async {
    final text = await promptText(context, title: title, label: label, action: 'Confirm');
    if (!mounted || text == null) return;
    if (text.length < 3) {
      toast(context, 'Write at least 3 characters.');
      return;
    }
    await _post(path, {key: text}, done, failed);
  }

  Future<void> _score(String title, String path, {required bool correction}) async {
    final v = await showDialog<Map<String, Object?>>(context: context, builder: (_) => _ScoreDialog(title: title, correction: correction));
    if (!mounted || v == null) return;
    await _post(path, v, correction ? 'Corrected.' : 'Reported. The superintendent verifies it.', correction ? 'Couldn\'t correct it.' : 'Couldn\'t report it.');
  }

  Widget _contest(Json g, _Data d, bool supt, String me) {
    final ev = d.events[str(g['eventId'])];
    final title = '${d.teams[str(g['hostRegistrationId'])] ?? 'The host team'} vs ${str(g['opponentName'], 'a registered team')}';
    final scheduled = str(g['status']) == 'scheduled';
    final results = objs(g['results']);
    final current = results.where((r) => str(r['status']) != 'superseded').firstOrNull;
    final ended = ev != null && (DateTime.tryParse(str(ev['ends_at']))?.isBefore(DateTime.now()) ?? false);
    return SectionCard(title: title, children: [
      Align(alignment: Alignment.centerLeft, child: StatusChip(scheduled ? 'present' : 'absent', text: scheduled ? 'Scheduled' : 'Cancelled')),
      Text([if (ev != null) '${str(ev['title'])} · ${_when(ev)}', _kinds[str(g['contestKind'])] ?? str(g['contestKind'])].join(' · ')),
      if (g['cancelledAt'] != null) Text('Cancelled: ${str(g['cancelReason'])}', style: Theme.of(context).textTheme.bodySmall),
      for (final r in results)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text('${r['homeScore']}–${r['awayScore']} · ${_outcomes[str(r['outcome'])] ?? str(r['outcome'])}'),
          subtitle: Text([
            (_resultStatus[str(r['status'])] ?? ('expected', str(r['status']))).$2,
            if (str(r['correctionReason']).isNotEmpty) 'Corrected: ${str(r['correctionReason'])}',
            if (str(r['verificationEvidence']).isNotEmpty) str(r['verificationEvidence']),
          ].join(' · ')),
          trailing: supt && scheduled && str(r['status']) == 'reported' && str(r['reportedBy']) != me
              ? TextButton(
                  onPressed: _busy
                      ? null
                      : () => _withText('Verify $title?', 'Verification evidence', 'verificationEvidence', '/api/athletics/contest-results/${str(r['id'])}/verify', 'Verified.', 'Couldn\'t verify it.'),
                  child: Text('Verify', semanticsLabel: 'Verify: $title'),
                )
              : null,
        ),
      if (scheduled)
        Wrap(spacing: 8, runSpacing: 8, children: [
          if (d.writer && current != null)
            OutlinedButton(
              onPressed: _busy ? null : () => _score('Correct the score', '/api/athletics/contest-results/${str(current['id'])}/correct', correction: true),
              child: Text('Correct score', semanticsLabel: 'Correct the score: $title'),
            ),
          if (d.writer && current == null && ended)
            FilledButton(
              onPressed: _busy ? null : () => _score('Report the score', '/api/athletics/contests/${str(g['id'])}/results', correction: false),
              child: Text('Report score', semanticsLabel: 'Report the score: $title'),
            ),
          if ((supt || d.writer) && str(current?['status']) != 'verified')
            OutlinedButton(
              onPressed: _busy ? null : () => _withText('Cancel $title?', 'Reason', 'reason', '/api/athletics/contests/${str(g['id'])}/cancel', 'Cancelled.', 'Couldn\'t cancel it.'),
              child: Text('Cancel game', semanticsLabel: 'Cancel: $title'),
            ),
        ]),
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
          Semantics(header: true, child: Text('Games and results', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          Text(supt
              ? 'Verify each reported score with evidence, or cancel a game that hasn\'t been verified. Every change is audited.'
              : d.writer
                  ? 'Report each score once the game has ended, and correct it with a reason. The superintendent verifies results. Schedule games on the web.'
                  : 'Scores for the registered teams\' games.'),
        ]),
        if (d.contests.isEmpty) const SectionCard(children: [EmptyState('No games scheduled yet.')]),
        for (final g in d.contests) _contest(g, d, supt, me?.userId ?? ''),
      ]),
    );
  }
}

/// Both scores and the outcome, and a reason when it corrects a result.
class _ScoreDialog extends StatefulWidget {
  const _ScoreDialog({required this.title, required this.correction});
  final String title;
  final bool correction;

  @override
  State<_ScoreDialog> createState() => _ScoreDialogState();
}

class _ScoreDialogState extends State<_ScoreDialog> {
  final _home = TextEditingController(), _away = TextEditingController(), _reason = TextEditingController();
  String _outcome = 'final';
  String? _problem;

  @override
  void dispose() {
    for (final c in [_home, _away, _reason]) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text(widget.title),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            TextField(controller: _home, keyboardType: TextInputType.number, inputFormatters: [FilteringTextInputFormatter.digitsOnly], decoration: const InputDecoration(labelText: 'Host team\'s score')),
            TextField(controller: _away, keyboardType: TextInputType.number, inputFormatters: [FilteringTextInputFormatter.digitsOnly], decoration: const InputDecoration(labelText: 'Opponent\'s score')),
            DropdownButtonFormField<String>(
              initialValue: _outcome,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Outcome'),
              items: [for (final e in _outcomes.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
              onChanged: (v) => setState(() => _outcome = v ?? 'final'),
            ),
            if (widget.correction) TextField(controller: _reason, maxLength: 500, decoration: const InputDecoration(labelText: 'Why correct it')),
            if (_problem != null) Text(_problem!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
            onPressed: () {
              final home = int.tryParse(_home.text), away = int.tryParse(_away.text), reason = _reason.text.trim();
              if (home == null || away == null || home > 999 || away > 999) {
                setState(() => _problem = 'Scores are whole numbers from 0 to 999.');
                return;
              }
              if (widget.correction && reason.length < 3) {
                setState(() => _problem = 'Say why, in at least 3 characters.');
                return;
              }
              Navigator.pop(context, {'homeScore': home, 'awayScore': away, 'outcome': _outcome, if (widget.correction) 'reason': reason});
            },
            child: const Text('Send'),
          ),
        ],
      );
}
