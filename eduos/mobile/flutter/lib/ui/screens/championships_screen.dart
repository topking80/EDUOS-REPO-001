import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _levels = {'varsity': 'Varsity', 'junior_varsity': 'Junior varsity', 'freshman': 'Freshman', 'middle_school': 'Middle school'};
const _formats = {'single_elimination': 'Single elimination', 'double_elimination': 'Double elimination', 'round_robin': 'Round robin', 'meet': 'Meet'};
const _bases = {
  'grouping_finish': 'Finish in a conference or league',
  'automatic_bid': 'Automatic bid',
  'state_finish': 'State championship finish',
  'at_large': 'At-large pick',
  'appeal_decision': 'Appeal decision',
};
const _entryStatus = {'entered': ('expected', 'Waiting for confirmation'), 'confirmed': ('present', 'Confirmed'), 'withdrawn': ('absent', 'Withdrawn')};

const _errors = {
  'championship_not_found': 'That championship wasn\'t found. Pull down to refresh.',
  'championship_self_confirmation': 'Someone other than the person who entered the team confirms it.',
  'championship_rank_out_of_range': 'The placing is outside the number of entries.',
  'championship_not_published': 'That championship was cancelled.',
  'championship_not_ended': 'Record placings once the championship has ended.',
  'championship_has_contests': 'It has games scheduled, so it can\'t be cancelled.',
  'championship_entry_has_contests': 'The team has championship games, so the entry can\'t be withdrawn.',
  'championship_entry_transition': 'It was already changed. Pull down to refresh.',
  'championship_entry_final_placement': 'It already has a final placing.',
  'invalid_championship_placement': 'Write a whole number from 1 to 512.',
  'championship_action_forbidden': 'You can\'t change this championship.',
};

/// A date-only value ("2027-06-30") or a timestamp, as "Wed, Jun 30, 2027".
String _day(Object? v) {
  final s = str(v);
  final d = DateTime.tryParse(s.length == 10 ? '${s}T12:00:00' : s)?.toLocal();
  return d == null ? s : '${fmtDay(d)}, ${d.year}';
}

String _today() {
  final n = DateTime.now();
  return '${n.year}-${n.month.toString().padLeft(2, '0')}-${n.day.toString().padLeft(2, '0')}';
}

/// ATH-11: the way in to state championships, for the roles the API lets
/// read them: the school's principal (and vice principal), the superintendent
/// and the school's athletic director. Everyone else gets nothing.
class ChampionshipsEntry extends StatefulWidget {
  const ChampionshipsEntry({super.key});

  @override
  State<ChampionshipsEntry> createState() => _ChampionshipsEntryState();
}

class _ChampionshipsEntryState extends State<ChampionshipsEntry> {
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
            : SectionCard(title: 'State championships', children: [
                const Text('Which teams are entered in each state championship, and how they placed.'),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () => ChampionshipsScreen.open(context),
                  icon: const Icon(Icons.emoji_events_outlined),
                  label: const Text('Championship entries'),
                ),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () => ChampionshipsScreen.open(context, national: true),
                  icon: const Icon(Icons.public_outlined),
                  label: const Text('National championship entries'),
                ),
              ]),
      );
}

class _Data {
  const _Data({required this.writer, required this.championships, required this.picked, required this.entries, required this.teams});
  final bool writer;
  final List<Json> championships, entries;
  final Json? picked;
  final Map<String, String> teams; // registration id (state) or state entry id (national) -> team name
}

/// ATH-11: state championships and their entries
/// (/api/athletics/championships and /api/athletics/championship-entries).
/// The superintendent confirms an entry with evidence (never one they made),
/// records final placings once it has ended and cancels a championship; the
/// school's principal or athletic director withdraws an entry. Championships
/// are recorded and teams entered on the web. Every change is audited.
///
/// ATH-12: with [national], the same screen for national championships
/// (/api/athletics/national-championships), whose entries come from the
/// school's confirmed state entries and can't be withdrawn.
class ChampionshipsScreen extends StatefulWidget {
  const ChampionshipsScreen({super.key, this.national = false});
  final bool national;

  static Future<void> open(BuildContext context, {bool national = false}) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(
            appBar: AppBar(title: Text(national ? 'National championships' : 'State championships')), body: ChampionshipsScreen(national: national)),
      ));

  @override
  State<ChampionshipsScreen> createState() => _ChampionshipsScreenState();
}

class _ChampionshipsScreenState extends State<ChampionshipsScreen> {
  Key _key = UniqueKey();
  String? _pick;
  bool _busy = false;

  String get _kind => widget.national ? 'national' : 'state';
  String get _path => widget.national ? '/api/athletics/national-championships' : '/api/athletics/championships';
  String _entryPath(Json x, String action) => '${widget.national ? '/api/athletics/national-championship-entries' : '/api/athletics/championship-entries'}/${str(x['id'])}/$action';

  Future<_Data> _load() async {
    final app = AppScope.read(context);
    final supt = app.me?.role == 'superintendent';
    final writer = !supt && app.me?.schoolId != null &&
        (app.me?.role == 'principal' || obj((await app.api.get('/api/sports/my-roles'))['data'])['athleticDirector'] == true);
    final championships = objs((await app.api.get(_path))['data']);
    final picked = championships.where((c) => str(c['id']) == _pick).firstOrNull ?? championships.firstOrNull;
    final entries = picked == null ? const <Json>[] : objs((await app.api.get('$_path/${str(picked['id'])}/entries'))['data']);
    List<Json> activities;
    try {
      activities = objs((await app.api.get('/api/activities'))['data']);
    } on ApiException catch (e) {
      if (e.isUnauthorized) rethrow;
      activities = const [];
    }
    final titles = {for (final a in activities) str(a['id']): str(a['title'])};
    final regs = objs((await app.api.get('/api/athletics/team-registrations'))['data']);
    var teams = {for (final r in regs) str(r['id']): titles[str(r['activityId'])] ?? 'A team'};
    if (widget.national) {
      // A national entry names its state entry; the state entry names the registration.
      final byState = <String, String>{};
      for (final sc in objs((await app.api.get('/api/athletics/championships'))['data'])) {
        for (final x in objs((await app.api.get('/api/athletics/championships/${str(sc['id'])}/entries'))['data'])) {
          byState[str(x['id'])] = teams[str(x['registrationId'])] ?? 'A team';
        }
      }
      teams = byState;
    }
    return _Data(writer: writer, championships: championships, picked: picked, entries: entries, teams: teams);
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

  Future<void> _placing(Json entry, String label) async {
    final text = await promptText(context, title: 'Final placing for $label', text: '1 is the winner.', label: 'Final placing', action: 'Record', maxLength: 3);
    if (!mounted || text == null) return;
    final rank = int.tryParse(text);
    if (rank == null || rank < 1 || rank > 512) {
      toast(context, 'Write a whole number from 1 to 512.');
      return;
    }
    await _post(_entryPath(entry, 'placement'), {'finalPlacement': rank}, 'Placing recorded.', 'Couldn\'t record the placing.');
  }

  Widget _entry(Json x, Json ch, _Data d, bool supt, String me) {
    final (chip, chipText) = _entryStatus[str(x['status'])] ?? ('expected', str(x['status']));
    final team = d.teams[str(x[widget.national ? 'stateEntryId' : 'registrationId'])] ?? 'A school\'s team';
    final label = '$team in ${str(ch['name'])}';
    final status = str(x['status']);
    final placed = x['finalPlacement'] != null;
    final ended = str(ch['endsOn']).compareTo(_today()) < 0;
    final canConfirm = supt && status == 'entered' && str(x['enteredBy']) != me;
    final canWithdraw = !widget.national && (supt || d.writer) && status != 'withdrawn' && !placed;
    final canPlace = supt && status == 'confirmed' && ended && !placed;
    return SectionCard(title: '${x['seed'] != null ? '#${x['seed']} ' : ''}$team', children: [
      Align(alignment: Alignment.centerLeft, child: StatusChip(chip, text: chipText)),
      Text([_bases[str(x['qualificationBasis'])] ?? str(x['qualificationBasis']), if (str(x['qualificationEvidence']).isNotEmpty) str(x['qualificationEvidence'])].join(': ')),
      if (x['confirmedAt'] != null) Text('Confirmed ${_day(x['confirmedAt'])}: ${str(x['confirmationEvidence'])}', style: Theme.of(context).textTheme.bodySmall),
      if (x['withdrawnAt'] != null) Text('Withdrawn ${_day(x['withdrawnAt'])}: ${str(x['withdrawReason'])}', style: Theme.of(context).textTheme.bodySmall),
      if (placed) Text('Final placing: ${x['finalPlacement']}'),
      if (canConfirm || canWithdraw || canPlace) ...[
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          if (canConfirm)
            FilledButton(
              onPressed: _busy
                  ? null
                  : () => _withText('Confirm $label?', 'Confirmation evidence', 'confirmationEvidence', _entryPath(x, 'confirm'), 'Confirmed.', 'Couldn\'t confirm it.'),
              child: Text('Confirm', semanticsLabel: 'Confirm: $label'),
            ),
          if (canPlace) FilledButton(onPressed: _busy ? null : () => _placing(x, label), child: Text('Record placing', semanticsLabel: 'Record placing: $label')),
          if (canWithdraw)
            OutlinedButton(
              onPressed: _busy ? null : () => _withText('Withdraw $label?', 'Reason', 'reason', _entryPath(x, 'withdraw'), 'Withdrawn.', 'Couldn\'t withdraw it.'),
              child: Text('Withdraw', semanticsLabel: 'Withdraw: $label'),
            ),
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
      builder: (context, d, reload) {
        final ch = d.picked;
        return ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(children: [
            Semantics(header: true, child: Text(widget.national ? 'National championships' : 'State championships', style: Theme.of(context).textTheme.titleLarge)),
            const SizedBox(height: 4),
            Text(supt
                ? 'Confirm school entries with evidence and record final placings once a championship ends. Record championships on the web. Every change is audited.'
                : d.writer
                    ? widget.national
                        ? 'Your teams\' national championship entries. Enter a team on the web.'
                        : 'Your teams\' state championship entries. Enter a team on the web; you can withdraw an entry here.'
                    : 'Which teams are entered in each $_kind championship, and how they placed.'),
            if (d.championships.isNotEmpty) ...[
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                initialValue: ch == null ? null : str(ch['id']),
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'Championship'),
                items: [
                  for (final c in d.championships)
                    DropdownMenuItem(
                        value: str(c['id']),
                        child: Text('${str(c['name'])} · ${str(c['activityTitle'])}, ${_levels[str(c['level'])] ?? str(c['level'])}${str(c['status']) == 'cancelled' ? ' (cancelled)' : ''}',
                            overflow: TextOverflow.ellipsis)),
                ],
                onChanged: (v) => setState(() {
                  _pick = v;
                  _key = UniqueKey();
                }),
              ),
            ],
          ]),
          if (ch == null)
            SectionCard(children: [EmptyState('No $_kind championships are recorded yet.')])
          else ...[
            SectionCard(title: str(ch['name']), children: [
              Text([
                str(ch['associationRef']),
                if (str(ch['classification']).isNotEmpty) str(ch['classification']),
                _formats[str(ch['format'])] ?? str(ch['format']),
                '${_day(ch['startsOn'])} to ${_day(ch['endsOn'])}',
                'up to ${ch['entryLimit']} teams',
              ].join(' · ')),
              Text('Evidence: ${str(ch['sourceEvidence'])}', style: Theme.of(context).textTheme.bodySmall),
              if (ch['cancelledAt'] != null) Text('Cancelled: ${str(ch['cancelReason'])}', style: Theme.of(context).textTheme.bodySmall),
              if (supt && str(ch['status']) == 'published')
                Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton(
                    onPressed: _busy
                        ? null
                        : () => _withText('Cancel ${str(ch['name'])}?', 'Reason', 'reason', '$_path/${str(ch['id'])}/cancel', 'Cancelled.', 'Couldn\'t cancel it.'),
                    child: Text('Cancel championship', semanticsLabel: 'Cancel: ${str(ch['name'])}'),
                  ),
                ),
            ]),
            if (d.entries.isEmpty) const SectionCard(children: [EmptyState('No teams entered yet.')]),
            for (final x in d.entries) _entry(x, ch, d, supt, me?.userId ?? ''),
          ],
        ]);
      },
    );
  }
}
