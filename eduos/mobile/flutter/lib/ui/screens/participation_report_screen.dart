import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _rows = [
  ('participants', 'Students on today\'s rosters'),
  ('approvedTeamRegistrations', 'Approved team registrations'),
  ('contestsScheduled', 'Games scheduled'),
  ('contestsVerified', 'Games with a verified score'),
  ('forfeits', 'Forfeits'),
  ('contestsCancelled', 'Games cancelled'),
  ('contestsWithApprovedOfficials', 'Scheduled games with approved officials'),
  ('stateEntriesConfirmed', 'State championship entries'),
  ('statePlacements', 'State championship placings'),
  ('nationalEntriesConfirmed', 'National championship entries'),
  ('nationalPlacements', 'National championship placings'),
];

/// The school year (July to June) that holds [d], as "2026-2027".
String schoolYearOf(DateTime d) => d.month >= 7 ? '${d.year}-${d.year + 1}' : '${d.year - 1}-${d.year}';

/// ATH-15: the way in to the athletic participation report, for the roles
/// the API lets read it: the principal (and vice principal), the
/// superintendent and the school's athletic director.
class ParticipationReportEntry extends StatefulWidget {
  const ParticipationReportEntry({super.key});

  @override
  State<ParticipationReportEntry> createState() => _ParticipationReportEntryState();
}

class _ParticipationReportEntryState extends State<ParticipationReportEntry> {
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
            : SectionCard(title: 'Athletic participation', children: [
                const Text('How the season went for a school year, and how many students are on those teams\' rosters today.'),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () => ParticipationReportScreen.open(context),
                  icon: const Icon(Icons.bar_chart_outlined),
                  label: const Text('Participation report'),
                ),
              ]),
      );
}

class _Column {
  const _Column(this.label, this.row);
  final String label;
  final Json row;
}

/// ATH-15: athletic participation counts (/api/athletics/participation-report)
/// for a school year. Counts only, never a named student; the server hides a
/// participant count under 10.
class ParticipationReportScreen extends StatefulWidget {
  const ParticipationReportScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Athletic participation')), body: const ParticipationReportScreen()),
      ));

  @override
  State<ParticipationReportScreen> createState() => _ParticipationReportScreenState();
}

class _ParticipationReportScreenState extends State<ParticipationReportScreen> {
  Key _key = UniqueKey();
  late String _year = schoolYearOf(DateTime.now());

  Future<List<_Column>> _load() async {
    final app = AppScope.read(context);
    final supt = app.me?.role == 'superintendent';
    final d = obj((await app.api.get('/api/athletics/participation-report?schoolYear=$_year'))['data']);
    final names = supt ? {for (final s in objs((await app.api.get('/api/schools'))['data'])) str(s['id']): str(s['name'])} : const <String, String>{};
    return [
      for (final s in objs(d['schools'])) _Column(names[str(s['schoolId'])] ?? (supt ? 'A school' : 'This school'), s),
      if (d['districtTotal'] is Map) _Column('District total', obj(d['districtTotal'])),
    ];
  }

  String _cell(Json row, String key) {
    if (key != 'participants') return '${row[key] ?? 0}';
    final p = obj(row['participants']);
    return p['suppressed'] == true ? 'Fewer than 10' : '${p['count'] ?? 0}';
  }

  @override
  Widget build(BuildContext context) {
    final first = int.parse(schoolYearOf(DateTime.now()).substring(0, 4));
    final years = [for (var n = 0; n < 4; n++) '${first - n}-${first - n + 1}'];
    return Loader<List<_Column>>(
      key: _key,
      load: _load,
      builder: (context, cols, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(children: [
          Semantics(header: true, child: Text('Athletic participation', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          const Text('Counts only, never names. A participant count under 10 isn\'t shown, so no student can be picked out.'),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: _year,
            decoration: const InputDecoration(labelText: 'School year'),
            items: [for (final y in years) DropdownMenuItem(value: y, child: Text(y))],
            onChanged: (v) => setState(() {
              _year = v ?? _year;
              _key = UniqueKey();
            }),
          ),
        ]),
        if (cols.isEmpty) const SectionCard(children: [EmptyState('No schools to show.')]),
        for (final c in cols)
          SectionCard(title: c.label, children: [
            for (final (key, label) in _rows)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(children: [Expanded(child: Text(label)), Text(_cell(c.row, key), style: Theme.of(context).textTheme.titleSmall)]),
              ),
          ]),
      ]),
    );
  }
}
