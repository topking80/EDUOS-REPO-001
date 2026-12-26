import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _gender = {'boys': 'Boys', 'girls': 'Girls', 'coed': 'Coed'};
const _homeAway = {'home': 'We host', 'away': 'We travel', 'either': 'Either school hosts'};
const _levels = {'varsity': 'Varsity', 'junior_varsity': 'Junior varsity', 'freshman': 'Freshman', 'middle_school': 'Middle school'};
const _kinds = {'non_conference': 'Non-conference', 'conference': 'Conference', 'tournament': 'Tournament', 'scrimmage': 'Scrimmage'};
const _withdrawReasons = {
  'schedule_filled': 'Our schedule is full',
  'team_unavailable': 'The team isn\'t available',
  'posted_in_error': 'Posted by mistake',
  'other': 'Another reason',
};
const _declineReasons = {
  'date_unavailable': 'That date doesn\'t work',
  'schedule_filled': 'Our schedule is full',
  'team_unavailable': 'The team isn\'t available',
  'not_approved': 'It wasn\'t approved',
  'other': 'Another reason',
};
const _challengeStatus = {
  'open': ('expected', 'Open'),
  'matched': ('present', 'Game proposed'),
  'withdrawn': ('absent', 'Withdrawn'),
  'expired': ('absent', 'Expired'),
  'closed': ('absent', 'Closed'),
};
const _officialRoles = {'referee': 'Referee', 'umpire': 'Umpire', 'judge': 'Judge', 'line': 'Line official', 'other': 'Official'};
const _gameStatus = {'proposed': ('expected', 'Proposed'), 'declined': ('absent', 'Declined'), 'scheduled': ('present', 'Scheduled')};

const _signingMissing = 'This server has no signing key, so nothing can be sent to other districts. District IT sets it up.';
const _errors = {
  'exchange_not_enabled': 'Games with other districts are off in one of the districts. The superintendent turns them on.',
  'exchange_signing_not_configured': _signingMissing,
  'athletic_director_only': 'Only the school\'s athletic director can do this.',
  'contact_required': 'Choose at least one way for the other school to reach you.',
  'invalid_contact': 'Check the phone number.',
  'no_work_email': 'Your account has no work email. Type a phone number instead.',
  'challenge_not_found': 'That challenge isn\'t open any more. Pull down to refresh.',
  'challenge_not_open': 'It was already changed. Pull down to refresh.',
  'game_registration_not_found': 'That team registration wasn\'t found at this school.',
  'game_registration_ineligible': 'Use an approved registration at the same level, for a season that covers the date.',
  'game_outside_window': 'Pick a date inside the challenge\'s dates.',
  'game_host_mismatch': 'That doesn\'t match who hosts.',
  'host_required': 'Choose which school hosts.',
  'game_start_past': 'Pick a time in the future.',
  'invalid_acceptance': 'Check the date and time.',
  'game_not_found': 'That game wasn\'t found. Pull down to refresh.',
  'game_not_proposed': 'It was already changed. Pull down to refresh.',
  'game_not_agreed': 'Both athletic directors confirm and both superintendents approve before it\'s scheduled.',
  'already_confirmed': 'You already confirmed it.',
  'game_contest_mismatch': 'Pick this team\'s game on the agreed day.',
  'contest_event_not_found': 'That game wasn\'t found on your calendar.',
  'contest_host_ineligible': 'That game is for another team or outside its season.',
  'athletic_contest_event_current': 'That calendar game already has a contest.',
  'reason_code_required': 'Choose a reason.',
  'not_scheduled': 'Only a scheduled game can be overseen. Pull down to refresh.',
  'not_linked': 'Both districts link to that association first. Their superintendents do it.',
  'not_overseen': 'No state association oversees this game. Pull down to refresh.',
};

/// A date-only value ("2027-06-30") or a timestamp, as "Wed, Jun 30, 2027".
String _day(Object? v) {
  final s = str(v);
  final d = DateTime.tryParse(s.length == 10 ? '${s}T12:00:00' : s)?.toLocal();
  return d == null ? s : '${fmtDay(d)}, ${d.year}';
}

String _when(Object? v) {
  final d = DateTime.tryParse(str(v))?.toLocal();
  return d == null ? str(v) : '${fmtDay(d)}, ${d.year} ${fmtTime(d)}';
}

String _localDay(Object? v) {
  final d = DateTime.tryParse(str(v))?.toLocal();
  return d == null ? '' : isoDate(d);
}

String _contact(Object? c) {
  final m = obj(c);
  final parts = [str(m['email']), str(m['phone'])].where((s) => s.isNotEmpty).toList();
  return parts.isEmpty ? 'No contact shared' : parts.join(' · ');
}

bool _validDay(String s) {
  if (!RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(s)) return false;
  final d = DateTime.tryParse(s);
  return d != null && d.toIso8601String().startsWith(s);
}

/// ATH-14 part B: the way in to games with other districts, for the school's
/// principal (and vice principal) and its athletic director. Everyone else,
/// the superintendent included (they use the web), gets nothing.
class CrossDistrictGamesEntry extends StatefulWidget {
  const CrossDistrictGamesEntry({super.key});

  @override
  State<CrossDistrictGamesEntry> createState() => _CrossDistrictGamesEntryState();
}

class _CrossDistrictGamesEntryState extends State<CrossDistrictGamesEntry> {
  Future<bool>? _allowed;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _allowed ??= _check();
  }

  Future<bool> _check() async {
    final app = AppScope.read(context);
    final role = app.me?.role;
    if (app.me?.schoolId == null) return false;
    if (role == 'principal') return true;
    if (role != 'teacher') return false;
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
            : SectionCard(title: 'Games with other districts', children: [
                const Text('Open challenges and games with schools in other EduOS districts.'),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () => CrossDistrictGamesScreen.open(context),
                  icon: const Icon(Icons.sports_outlined),
                  label: const Text('Challenges and games'),
                ),
              ]),
      );
}

class _Data {
  const _Data({
    required this.director,
    required this.enabled,
    required this.signingReady,
    required this.challenges,
    required this.board,
    required this.games,
    required this.regs,
    required this.events,
    required this.teams,
    required this.rosters,
    required this.oversight,
    required this.officials,
  });
  final bool director, enabled, signingReady;
  final List<Json> challenges, board, games, regs, events;
  final Map<String, String> teams; // activity id -> team name
  final Map<String, Json> rosters; // agreed game id -> the other team's roster
  final Map<String, Json> oversight; // scheduled game id -> {overseenBy, playoff, choices}
  final Map<String, List<Json>> officials; // overseen playoff game id -> [{name, role, assignedAt}]
}

bool _agreed(Json g) =>
    str(g['status']) != 'declined' && g['confirmedAt'] != null && g['otherConfirmedAt'] != null && g['approvedAt'] != null && g['otherApprovedAt'] != null;

/// ATH-14 part B slice 1: this school's open challenges, the board of other
/// opted-in districts' open challenges and the games with other districts
/// (/api/athletics/challenges, /challenge-board, /cross-district-games). The
/// athletic director withdraws a challenge with a reason, accepts a board
/// challenge with a date and time, confirms or declines a game and schedules
/// it once both athletic directors confirmed and both superintendents
/// approved; the principal reads. Challenges are posted on the web, and the
/// superintendent's setup and approval are on the web. No student data is
/// shared; every change is signed and audited on the server. Slice 3: for an
/// agreed game the athletic director reads the other team's roster, each
/// athlete as a name and Eligible or Not eligible, when the other district
/// shares it (/cross-district-games/:id/roster); sharing is on the web.
/// ATH-14 state associations slice 2: on a scheduled game the host athletic
/// director marks a state association both districts link to as overseeing it
/// (/oversight); on an overseen game each side's athletic director sends its
/// own team's roster to that association (/send-association-roster). Slice 3:
/// the host says when marking whether it's a playoff game; on an overseen
/// playoff game the association assigns the officials, and each side reads
/// them as name and role (/association-officials). Writes are never queued
/// offline.
class CrossDistrictGamesScreen extends StatefulWidget {
  const CrossDistrictGamesScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Games with other districts')), body: const CrossDistrictGamesScreen()),
      ));

  @override
  State<CrossDistrictGamesScreen> createState() => _CrossDistrictGamesScreenState();
}

class _CrossDistrictGamesScreenState extends State<CrossDistrictGamesScreen> {
  Key _key = UniqueKey();
  bool _busy = false;
  final _playoff = <String, bool>{}; // scheduled game id -> the host's playoff switch

  Future<_Data> _load() async {
    final app = AppScope.read(context);
    final mine = obj((await app.api.get('/api/athletics/challenges'))['data']);
    final games = objs((await app.api.get('/api/athletics/cross-district-games'))['data']);
    final director = mine['director'] == true, enabled = mine['enabled'] == true;
    var board = const <Json>[], regs = const <Json>[], events = const <Json>[];
    var teams = const <String, String>{};
    final rosters = <String, Json>{}, oversight = <String, Json>{};
    final officials = <String, List<Json>>{};
    if (director) {
      for (final g in games.where(_agreed)) {
        try {
          rosters[str(g['id'])] = obj((await app.api.get('/api/athletics/cross-district-games/${str(g['id'])}/roster'))['data']);
        } on ApiException catch (e) {
          if (e.isUnauthorized) rethrow; // without it, the game shows no roster
        }
      }
      for (final g in games.where((g) => str(g['status']) == 'scheduled')) {
        try {
          oversight[str(g['id'])] = obj((await app.api.get('/api/athletics/cross-district-games/${str(g['id'])}/oversight'))['data']);
        } on ApiException catch (e) {
          if (e.isUnauthorized) rethrow; // without it, the game shows no oversight
        }
      }
      for (final id in oversight.keys.where((k) => oversight[k]!['overseenBy'] is Map && oversight[k]!['playoff'] == true)) {
        try {
          officials[id] = objs((await app.api.get('/api/athletics/cross-district-games/$id/association-officials'))['data']);
        } on ApiException catch (e) {
          if (e.isUnauthorized) rethrow; // without it, the game shows no officials
        }
      }
    }
    if (director && enabled) {
      board = objs(obj((await app.api.get('/api/athletics/challenge-board'))['data'])['challenges']);
      regs = objs((await app.api.get('/api/athletics/team-registrations'))['data'])
          .where((r) => str(r['status']) == 'approved' && str(r['schoolId']) == str(app.me?.schoolId))
          .toList();
      events = objs((await app.api.get('/api/events?kind=sport'))['data']);
      try {
        teams = {for (final a in objs((await app.api.get('/api/activities'))['data'])) str(a['id']): str(a['title'])};
      } on ApiException catch (e) {
        if (e.isUnauthorized) rethrow; // without the list, teams show as "A team"
      }
    }
    return _Data(
      director: director,
      enabled: enabled,
      signingReady: mine['signingReady'] == true,
      challenges: objs(mine['challenges']),
      board: board,
      games: games,
      regs: regs,
      events: events,
      teams: teams,
      rosters: rosters,
      oversight: oversight,
      officials: officials,
    );
  }

  Future<void> _post(String path, Map<String, Object?> body, String done, String failed, {String Function(Json data)? doneWith}) async {
    setState(() => _busy = true);
    try {
      final r = await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, doneWith?.call(obj(r.data)) ?? done);
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, _errors[e.error] ?? (e.isOffline ? 'You\'re offline. Nothing was changed.' : failed));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _withReason(String title, String action, Map<String, String> reasons, String path, String done, String failed) async {
    final code = await showDialog<String>(context: context, builder: (_) => _ReasonDialog(title: title, action: action, reasons: reasons));
    if (!mounted || code == null) return;
    await _post(path, {'reasonCode': code}, done, failed);
  }

  String _regLabel(Json r, _Data d) => '${d.teams[str(r['activityId'])] ?? 'A team'}, ${_levels[str(r['level'])] ?? str(r['level'])}';

  Future<void> _accept(Json c, _Data d) async {
    final fit = d.regs.where((r) => str(r['level']) == str(c['level'])).toList();
    if (fit.isEmpty) {
      toast(context, 'Accept with an approved registration at the same level.');
      return;
    }
    final body = await showDialog<Map<String, Object?>>(
      context: context,
      builder: (_) => _AcceptDialog(challenge: c, teams: {for (final r in fit) str(r['id']): _regLabel(r, d)}),
    );
    if (!mounted || body == null) return;
    await _post('/api/athletics/challenge-board/${str(c['id'])}/accept', body,
        'Proposed to the other school. Both athletic directors confirm and both superintendents approve.', 'Couldn\'t accept it.');
  }

  Future<void> _schedule(Json g, _Data d) async {
    final day = _localDay(g['proposedStartsAt']);
    final sameDay = d.events.where((e) => str(e['activity_id']) == str(g['activityId']) && _localDay(e['starts_at']) == day).toList();
    if (sameDay.isEmpty) {
      toast(context, 'Add this game to your team\'s calendar on the agreed day first, then schedule it here.');
      return;
    }
    final body = await showDialog<Map<String, Object?>>(context: context, builder: (_) => _ScheduleDialog(events: sameDay));
    if (!mounted || body == null) return;
    await _post('/api/athletics/cross-district-games/${str(g['id'])}/schedule', body, 'Scheduled. It\'s on your sanctioned schedule.', 'Couldn\'t schedule it.');
  }

  static String _assoc(Json a) => [str(a['name']), if (str(a['shortName']).isNotEmpty) '(${str(a['shortName'])})'].join(' ');
  static String _short(Json a) => str(a['shortName']).isEmpty ? str(a['name']) : str(a['shortName']);

  Future<void> _mark(String id, Json a) async {
    final playoff = _playoff[id] ?? false;
    final ok = await confirm(context,
        title: 'Mark as overseen by ${_short(a)}?',
        text: '${_assoc(a)} oversees this game. Each district then chooses whether to send it the team\'s roster. '
            '${playoff ? 'As a playoff game, ${_short(a)} assigns the officials, not your school. ' : ''}This can\'t be undone here.',
        action: 'Mark');
    if (!ok || !mounted) return;
    await _post('/api/athletics/cross-district-games/$id/oversight', {'associationId': str(a['associationId']), 'playoff': playoff},
        'Marked. ${_short(a)} oversees this ${playoff ? 'playoff game' : 'game'}.', 'Couldn\'t mark it.');
  }

  Future<void> _sendRoster(String id, Json a) async {
    final ok = await confirm(context,
        title: 'Send your roster to ${_short(a)}?',
        text: 'Sends each athlete\'s name, school, grade and whether they\'re eligible, only for athletes whose guardian signed the district sports slip. '
            'It never says why an athlete isn\'t eligible, and it\'s deleted the day after the game.',
        action: 'Send roster');
    if (!ok || !mounted) return;
    await _post('/api/athletics/cross-district-games/$id/send-association-roster', {}, 'Sent.', 'Couldn\'t send the roster.', doneWith: (r) {
      final n = integer(r['sent']);
      return 'Sent $n ${n == 1 ? 'athlete' : 'athletes'} to ${_short(a)}.';
    });
  }

  /// State oversight on a scheduled game: the host marks it (playoff or not),
  /// either side sends its roster and reads the association's officials.
  List<Widget> _oversight(Json g, Json o, List<Json>? officials) {
    final id = str(g['id']);
    final by = o['overseenBy'] is Map ? obj(o['overseenBy']) : null;
    final playoff = o['playoff'] == true;
    final choices = objs(o['choices']);
    return [
      const SizedBox(height: 8),
      Semantics(header: true, child: Text('State oversight', style: Theme.of(context).textTheme.titleSmall)),
      if (by != null) ...[
        Text('Overseen by ${_assoc(by)}.'),
        if (playoff) ...[
          const Align(alignment: Alignment.centerLeft, child: StatusChip('expected', text: 'Playoff')),
          Text('${_short(by)} assigns the officials for this playoff game.'),
          const SizedBox(height: 8),
          Semantics(header: true, child: Text('Officials from the association', style: Theme.of(context).textTheme.titleSmall)),
          if (officials == null)
            const Text('Couldn\'t load the officials. Pull down to refresh.')
          else if (officials.isEmpty)
            const Text('None assigned yet.')
          else
            for (final f in officials) Text('${str(f['name'])}: ${_officialRoles[str(f['role'])] ?? str(f['role'])}'),
          const SizedBox(height: 8),
        ],
        const Text('Send it your team\'s roster: name, school, grade and eligible, only for athletes whose guardian signed the district sports slip.'),
        const SizedBox(height: 8),
        OutlinedButton(
          onPressed: _busy ? null : () => _sendRoster(id, by),
          child: Text('Send roster to the association', semanticsLabel: 'Send roster to ${_assoc(by)}: ${str(g['sport'])} with ${str(g['otherSchoolName'])}'),
        ),
      ] else if (g['isHost'] != true)
        const Text('Not overseen. The host school\'s athletic director marks it.')
      else if (choices.isEmpty)
        const Text('Not overseen. Both districts\' superintendents link to the same state association first.')
      else ...[
        const Text('Not overseen. Mark the state association that oversees it:'),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: _playoff[id] ?? false,
          onChanged: _busy ? null : (v) => setState(() => _playoff[id] = v),
          title: const Text('This is a playoff game'),
          subtitle: const Text('The state association then assigns the officials, not your school.'),
        ),
        for (final c in choices)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Row(children: [
              Expanded(child: Text(_assoc(c))),
              const SizedBox(width: 8),
              OutlinedButton(
                onPressed: _busy ? null : () => _mark(id, c),
                child: Text('Mark', semanticsLabel: 'Mark as overseen by ${str(c['name'])}'),
              ),
            ]),
          ),
      ],
    ];
  }

  Widget _challenge(Json c, _Data d) {
    final label = '${str(c['sport'])}, ${_levels[str(c['level'])] ?? str(c['level'])}, ${_gender[str(c['genderDivision'])] ?? str(c['genderDivision'])}';
    final (chip, chipText) = _challengeStatus[str(c['status'])] ?? ('expected', str(c['status']));
    return SectionCard(title: label, children: [
      Align(alignment: Alignment.centerLeft, child: StatusChip(chip, text: chipText)),
      const SizedBox(height: 6),
      Text([
        '${_day(c['windowFrom'])} to ${_day(c['windowTo'])}',
        _homeAway[str(c['homeAway'])] ?? str(c['homeAway']),
        if (str(c['groupingName']).isNotEmpty) str(c['groupingName']),
        'Contact shared: ${_contact(c['contact'])}',
      ].join(' · ')),
      if (str(c['note']).isNotEmpty) Text(str(c['note'])),
      if (str(c['reasonCode']).isNotEmpty)
        Text('Withdrawn: ${_withdrawReasons[str(c['reasonCode'])] ?? str(c['reasonCode'])}', style: Theme.of(context).textTheme.bodySmall),
      if (d.director && d.enabled && str(c['status']) == 'open') ...[
        const SizedBox(height: 8),
        OutlinedButton(
          onPressed: _busy
              ? null
              : () => _withReason('Why withdraw this challenge?', 'Withdraw', _withdrawReasons, '/api/athletics/challenges/${str(c['id'])}/withdraw', 'Withdrawn. It\'s off the board.',
                  'Couldn\'t withdraw it.'),
          child: Text('Withdraw', semanticsLabel: 'Withdraw: $label'),
        ),
      ],
    ]);
  }

  Widget _boardItem(Json c, _Data d) {
    final label = '${str(c['schoolName'])} (${str(c['districtName'])}), ${str(c['sport'])}';
    final hosts = switch (str(c['homeAway'])) { 'home' => 'They host', 'away' => 'You host', _ => 'Either school hosts' };
    return SectionCard(title: label, children: [
      Align(alignment: Alignment.centerLeft, child: StatusChip('expected', text: _levels[str(c['level'])] ?? str(c['level']))),
      const SizedBox(height: 6),
      Text([
        _gender[str(c['genderDivision'])] ?? str(c['genderDivision']),
        '${_day(c['windowFrom'])} to ${_day(c['windowTo'])}',
        hosts,
        if (str(c['groupingName']).isNotEmpty) str(c['groupingName']),
        if (str(c['associationRef']).isNotEmpty) str(c['associationRef']),
      ].join(' · ')),
      if (str(c['note']).isNotEmpty) Text(str(c['note'])),
      Text('Contact: ${_contact(c['contact'])}'),
      const SizedBox(height: 8),
      FilledButton(
        onPressed: _busy ? null : () => _accept(c, d),
        child: Text('Accept', semanticsLabel: 'Accept: $label'),
      ),
    ]);
  }

  Widget _game(Json g, _Data d) {
    final label = '${str(g['sport'])} with ${str(g['otherSchoolName'])} (${str(g['otherDistrictName'])})';
    final (chip, chipText) = _gameStatus[str(g['status'])] ?? ('expected', str(g['status']));
    final proposed = str(g['status']) == 'proposed';
    final confirmed = g['confirmedAt'] != null, theyConfirmed = g['otherConfirmedAt'] != null;
    final approved = g['approvedAt'] != null, theyApproved = g['otherApprovedAt'] != null;
    final agreed = confirmed && theyConfirmed && approved && theyApproved;
    final id = str(g['id']);
    return SectionCard(title: label, children: [
      Align(alignment: Alignment.centerLeft, child: StatusChip(chip, text: chipText)),
      const SizedBox(height: 6),
      Text([_when(g['proposedStartsAt']), g['isHost'] == true ? 'We host' : 'They host'].join(' · ')),
      Text('Their contact: ${_contact(g['otherContact'])}'),
      if (proposed)
        Text(
          'Our athletic director ${confirmed ? 'confirmed' : 'hasn\'t confirmed'}, theirs ${theyConfirmed ? 'confirmed' : 'hasn\'t confirmed'}, '
          'our superintendent ${approved ? 'approved' : 'hasn\'t approved'}, theirs ${theyApproved ? 'approved' : 'hasn\'t approved'}.',
          style: Theme.of(context).textTheme.bodySmall,
        ),
      if (str(g['reasonCode']).isNotEmpty)
        Text('Declined: ${_declineReasons[str(g['reasonCode'])] ?? str(g['reasonCode'])}', style: Theme.of(context).textTheme.bodySmall),
      if (d.rosters[id] case final r?) ..._roster(r),
      if (d.director && proposed) ...[
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          if (!confirmed)
            FilledButton(
              onPressed: _busy ? null : () => _post('/api/athletics/cross-district-games/$id/confirm', {}, 'Confirmed. The other school is told.', 'Couldn\'t confirm it.'),
              child: Text('Confirm', semanticsLabel: 'Confirm: $label'),
            ),
          if (agreed)
            FilledButton(
              onPressed: _busy ? null : () => _schedule(g, d),
              child: Text('Schedule', semanticsLabel: 'Schedule: $label'),
            ),
          OutlinedButton(
            onPressed: _busy
                ? null
                : () => _withReason('Why decline this game?', 'Decline', _declineReasons, '/api/athletics/cross-district-games/$id/decline', 'Declined. The other school is told.',
                    'Couldn\'t decline it.'),
            child: Text('Decline', semanticsLabel: 'Decline: $label'),
          ),
        ]),
      ],
      if (d.director && str(g['status']) == 'scheduled' && d.oversight[id] != null) ..._oversight(g, d.oversight[id]!, d.officials[id]),
    ]);
  }

  List<Widget> _roster(Json r) => [
        const SizedBox(height: 8),
        Semantics(header: true, child: Text('Their roster', style: Theme.of(context).textTheme.titleSmall)),
        if (r['shared'] != true)
          const Text('Not shared. Their district decides whether to share eligibility.')
        else ...[
          Text('Eligibility as of ${_when(r['asOf'])}, by their district\'s rules.', style: Theme.of(context).textTheme.bodySmall),
          if (objs(r['athletes']).isEmpty) const Text('No athletes listed.'),
          for (final a in objs(r['athletes'])) Text('${str(a['name'])}: ${a['eligible'] == true ? 'Eligible' : 'Not eligible'}'),
        ],
      ];

  @override
  Widget build(BuildContext context) => Loader<_Data>(
        key: _key,
        load: _load,
        builder: (context, d, reload) => ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(children: [
            Semantics(header: true, child: Text('Games with other districts', style: Theme.of(context).textTheme.titleLarge)),
            const SizedBox(height: 4),
            Text(d.director
                ? 'Accept another EduOS district\'s open challenge, then confirm or decline each game. Schedule it once both athletic directors have confirmed and both superintendents have approved. Post new challenges on the web. No student details are shared.'
                : 'Open challenges and games with other EduOS districts. The athletic director posts and accepts them; both districts\' superintendents approve each game.'),
            if (!d.enabled) const Notice('Games with other districts are off. The superintendent turns them on.'),
            if (d.enabled && d.director && !d.signingReady) const Notice(_signingMissing),
          ]),
          SectionCard(children: [Semantics(header: true, child: Text('Our open challenges', style: Theme.of(context).textTheme.titleMedium))]),
          if (d.challenges.isEmpty) const SectionCard(children: [EmptyState('No challenges posted yet.')]),
          for (final c in d.challenges) _challenge(c, d),
          if (d.director && d.enabled) ...[
            SectionCard(children: [Semantics(header: true, child: Text('Challenges from other districts', style: Theme.of(context).textTheme.titleMedium))]),
            if (d.board.isEmpty) const SectionCard(children: [EmptyState('No open challenges from other districts.')]),
            for (final c in d.board) _boardItem(c, d),
          ],
          SectionCard(children: [Semantics(header: true, child: Text('Games with other districts', style: Theme.of(context).textTheme.titleMedium))]),
          if (d.games.isEmpty) const SectionCard(children: [EmptyState('No games with other districts yet.')]),
          for (final g in d.games) _game(g, d),
        ]),
      );
}

/// A fixed list of reasons; returns the chosen reason code.
class _ReasonDialog extends StatefulWidget {
  const _ReasonDialog({required this.title, required this.action, required this.reasons});
  final String title, action;
  final Map<String, String> reasons;

  @override
  State<_ReasonDialog> createState() => _ReasonDialogState();
}

class _ReasonDialogState extends State<_ReasonDialog> {
  late String _code = widget.reasons.keys.first;

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text(widget.title),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('The other school sees the reason.'),
          DropdownButtonFormField<String>(
            initialValue: _code,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Reason'),
            items: [for (final e in widget.reasons.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
            onChanged: (v) => setState(() => _code = v ?? _code),
          ),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, _code), child: Text(widget.action)),
        ],
      );
}

/// Our team, the proposed start, who hosts (when either school may) and the
/// contact details the athletic director chooses to share.
class _AcceptDialog extends StatefulWidget {
  const _AcceptDialog({required this.challenge, required this.teams});
  final Json challenge;
  final Map<String, String> teams; // registration id -> label

  @override
  State<_AcceptDialog> createState() => _AcceptDialogState();
}

class _AcceptDialogState extends State<_AcceptDialog> {
  late String _team = widget.teams.keys.first;
  final _date = TextEditingController(), _time = TextEditingController(text: '18:00'), _phone = TextEditingController();
  bool _weHost = true, _shareEmail = true;
  String? _problem;

  @override
  void initState() {
    super.initState();
    final tomorrow = isoDate(DateTime.now().add(const Duration(days: 1)));
    final from = str(widget.challenge['windowFrom']);
    _date.text = from.compareTo(tomorrow) > 0 ? from : tomorrow;
  }

  @override
  void dispose() {
    for (final c in [_date, _time, _phone]) {
      c.dispose();
    }
    super.dispose();
  }

  void _send() {
    final day = _date.text.trim(), time = _time.text.trim(), phone = _phone.text.trim();
    final from = str(widget.challenge['windowFrom']), to = str(widget.challenge['windowTo']);
    final m = RegExp(r'^([01]\d|2[0-3]):([0-5]\d)$').firstMatch(time);
    String? problem;
    if (!_validDay(day) || m == null) {
      problem = 'Write the date as YYYY-MM-DD and the time as HH:MM (24-hour).';
    } else if (day.compareTo(from) < 0 || day.compareTo(to) > 0) {
      problem = 'Pick a date from ${_day(from)} to ${_day(to)}.';
    } else if (phone.isNotEmpty && !RegExp(r'^\+?[0-9 ().-]{7,30}$').hasMatch(phone)) {
      problem = 'Check the phone number.';
    } else if (!_shareEmail && phone.isEmpty) {
      problem = 'Choose at least one way for the other school to reach you.';
    }
    if (problem != null) {
      setState(() => _problem = problem);
      return;
    }
    final d = DateTime.parse(day);
    final at = DateTime(d.year, d.month, d.day, int.parse(m!.group(1)!), int.parse(m.group(2)!));
    Navigator.pop(context, <String, Object?>{
      'registrationId': _team,
      'startsAt': at.toUtc().toIso8601String(),
      if (str(widget.challenge['homeAway']) == 'either') 'weHost': _weHost,
      'shareEmail': _shareEmail,
      if (phone.isNotEmpty) 'phone': phone,
    });
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('Propose this game'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            DropdownButtonFormField<String>(
              initialValue: _team,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Our team'),
              items: [for (final e in widget.teams.entries) DropdownMenuItem(value: e.key, child: Text(e.value, overflow: TextOverflow.ellipsis))],
              onChanged: (v) => setState(() => _team = v ?? _team),
            ),
            TextField(controller: _date, keyboardType: TextInputType.datetime, decoration: const InputDecoration(labelText: 'Game day', hintText: 'YYYY-MM-DD')),
            TextField(controller: _time, keyboardType: TextInputType.datetime, decoration: const InputDecoration(labelText: 'Start time', hintText: 'HH:MM, 24-hour')),
            if (str(widget.challenge['homeAway']) == 'either')
              DropdownButtonFormField<bool>(
                initialValue: _weHost,
                decoration: const InputDecoration(labelText: 'Who hosts'),
                items: const [DropdownMenuItem(value: true, child: Text('We host')), DropdownMenuItem(value: false, child: Text('They host'))],
                onChanged: (v) => setState(() => _weHost = v ?? true),
              ),
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              value: _shareEmail,
              onChanged: (v) => setState(() => _shareEmail = v ?? false),
              title: const Text('Share my work email'),
            ),
            TextField(controller: _phone, keyboardType: TextInputType.phone, maxLength: 30, decoration: const InputDecoration(labelText: 'Work phone to share (optional)')),
            const Text('The other school sees only what you choose here. Nothing personal is shared.'),
            if (_problem != null) Text(_problem!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(onPressed: _send, child: const Text('Propose')),
        ],
      );
}

/// The team's calendar game on the agreed day and the kind of game.
class _ScheduleDialog extends StatefulWidget {
  const _ScheduleDialog({required this.events});
  final List<Json> events;

  @override
  State<_ScheduleDialog> createState() => _ScheduleDialogState();
}

class _ScheduleDialogState extends State<_ScheduleDialog> {
  late String _event = str(widget.events.first['id']);
  String _kind = 'non_conference';

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('Schedule this game'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          DropdownButtonFormField<String>(
            initialValue: _event,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Calendar game'),
            items: [
              for (final e in widget.events)
                DropdownMenuItem(value: str(e['id']), child: Text('${str(e['title'])} · ${_when(e['starts_at'])}', overflow: TextOverflow.ellipsis)),
            ],
            onChanged: (v) => setState(() => _event = v ?? _event),
          ),
          DropdownButtonFormField<String>(
            initialValue: _kind,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Kind of game'),
            items: [for (final e in _kinds.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
            onChanged: (v) => setState(() => _kind = v ?? _kind),
          ),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, <String, Object?>{'eventId': _event, 'contestKind': _kind}), child: const Text('Schedule game')),
        ],
      );
}
