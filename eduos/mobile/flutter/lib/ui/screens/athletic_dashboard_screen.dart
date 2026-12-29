import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'attestations_screen.dart';

const _eligibility = {'eligible': ('present', 'Eligible'), 'not_eligible': ('absent', 'Not eligible'), 'not_enough_records': ('expected', 'Not enough records')};

String _when(Json e) {
  final t = DateTime.tryParse(str(e['starts_at']))?.toLocal();
  return t == null ? '' : '${fmtDay(t)} ${fmtTime(t)}';
}

/// ATH-14 part A: the way in to the athletic director dashboard, for the
/// school's principal and its athletic director.
class AthleticDashboardEntry extends StatefulWidget {
  const AthleticDashboardEntry({super.key});

  @override
  State<AthleticDashboardEntry> createState() => _AthleticDashboardEntryState();
}

class _AthleticDashboardEntryState extends State<AthleticDashboardEntry> {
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
            : SectionCard(title: 'Athletic director dashboard', children: [
                const Text('Every sport, the game schedule with officials, and team eligibility.'),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () => AthleticDashboardScreen.open(context),
                  icon: const Icon(Icons.dashboard_outlined),
                  label: const Text('Open the athletics dashboard'),
                ),
              ]),
      );
}

class _Data {
  const _Data({required this.sports, required this.games, required this.officials, required this.director});
  final bool director;
  final List<Json> sports, games;
  final Map<String, List<Json>?> officials; // game id -> assignments, for the next games only
}

/// ATH-14 part A, from merged APIs only (/api/activities, /api/events,
/// /api/athletics/official-assignments, /api/activities/:id/eligibility).
/// Read only on the phone; games are added on the web. Eligibility is
/// computed when asked for, as the server does it.
class AthleticDashboardScreen extends StatefulWidget {
  const AthleticDashboardScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Athletics dashboard')), body: const AthleticDashboardScreen()),
      ));

  @override
  State<AthleticDashboardScreen> createState() => _AthleticDashboardScreenState();
}

class _AthleticDashboardScreenState extends State<AthleticDashboardScreen> {
  final Map<String, Json?> _eligible = {};

  Future<_Data> _load() async {
    final api = AppScope.read(context).api;
    final sports = objs((await api.get('/api/activities'))['data']).where((a) => str(a['kind']) == 'sport').toList();
    final now = DateTime.now();
    final games = objs((await api.get('/api/events?kind=sport&upcoming=true'))['data'])
        .where((e) => str(e['activity_id']).isNotEmpty && (DateTime.tryParse(str(e['ends_at']))?.isAfter(now) ?? false))
        .toList();
    final officials = <String, List<Json>?>{};
    // shortcut: officials for the next 8 games only (30 reads a minute); page later if directors ask.
    for (final g in games.take(8)) {
      try {
        officials[str(g['id'])] = objs((await api.get('/api/athletics/official-assignments?contestId=${str(g['id'])}'))['data']);
      } on ApiException {
        officials[str(g['id'])] = null;
      }
    }
    // Certifying is the athletic director's alone; a principal reads this page too.
    var director = false;
    try {
      director = obj((await api.get('/api/sports/my-roles'))['data'])['athleticDirector'] == true;
    } on ApiException {
      director = false;
    }
    return _Data(sports: sports, games: games, officials: officials, director: director);
  }

  Future<void> _loadEligibility(String id) async {
    try {
      final d = obj((await AppScope.read(context).api.get('/api/activities/$id/eligibility'))['data']);
      if (mounted) setState(() => _eligible[id] = d);
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline.' : 'You can\'t see this team\'s eligibility.');
    }
  }

  Widget? _officials(List<Json>? list) {
    if (list == null) return null;
    final ok = list.where((a) => str(a['status']) == 'approved').length;
    final wait = list.where((a) => str(a['status']) == 'requested').length;
    if (ok > 0) return StatusChip('present', text: '$ok official${ok == 1 ? '' : 's'} approved${wait > 0 ? ', $wait waiting' : ''}');
    if (wait > 0) return StatusChip('expected', text: '$wait official${wait == 1 ? '' : 's'} waiting for approval');
    return const StatusChip('absent', text: 'No officials yet');
  }

  @override
  Widget build(BuildContext context) {
    return Loader<_Data>(
      load: _load,
      builder: (context, d, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(children: [
          Semantics(header: true, child: Text('Athletics dashboard', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          const Text('Add games and events on the web.'),
        ]),
        SectionCard(title: 'Sports', children: [
          if (d.sports.isEmpty) const EmptyState('No sports at this school yet.'),
          for (final a in d.sports)
            Builder(builder: (context) {
              final id = str(a['id']);
              final upcoming = d.games.where((g) => str(g['activity_id']) == id).length;
              final e = _eligible[id];
              final students = e == null ? const <Json>[] : objs(e['students']);
              int count(String s) => students.where((x) => str(x['status']) == s).length;
              return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(a['title'])),
                  subtitle: Text('${integer(a['member_count'])} on the roster · $upcoming upcoming'),
                  trailing: TextButton(onPressed: () => _loadEligibility(id), child: Text('Eligibility', semanticsLabel: 'Eligibility for ${str(a['title'])}')),
                ),
                if (d.director)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton(
                      onPressed: () => Navigator.of(context)
                          .push(MaterialPageRoute<void>(builder: (_) => AttestationsScreen(activityId: id, title: str(a['title'])))),
                      child: Text('Certify to the association', semanticsLabel: 'Certify ${str(a['title'])} to the association'),
                    ),
                  ),
                if (e != null) ...[
                  Text('${count('eligible')} eligible · ${count('not_eligible')} not eligible · ${count('not_enough_records')} not enough records'),
                  for (final s in students)
                    Builder(builder: (context) {
                      final (chip, label) = _eligibility[str(s['status'])] ?? ('expected', str(s['status']));
                      // ATH-07: physical warnings ("Physical expires on 3 Mar 2027") follow the reasons.
                      final reasons = [...objs(s['reasons']), ...objs(s['warnings'])].map((r) => str(r['text'])).where((t) => t.isNotEmpty).join(' · ');
                      return ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        title: Text(str(s['name'])),
                        subtitle: reasons.isEmpty ? null : Text(reasons),
                        trailing: StatusChip(chip, text: label),
                      );
                    }),
                ],
              ]);
            }),
        ]),
        SectionCard(title: 'Schedule', children: [
          if (d.games.isEmpty) const EmptyState('No upcoming games.'),
          for (final g in d.games.take(20))
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(str(g['title'])),
              subtitle: Text([_when(g), if (str(g['venue']).isNotEmpty) str(g['venue']), if (str(g['status']) != 'published') 'draft'].join(' · ')),
              trailing: _officials(d.officials[str(g['id'])]),
            ),
        ]),
      ]),
    );
  }
}
