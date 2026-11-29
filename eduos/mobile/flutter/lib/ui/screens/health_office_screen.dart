import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'operations_screen.dart';

/// HO-01 (docs/HEALTH-OFFICE-ARCHITECTURE.md): the nurse's Health office.
/// Visits are clinical records: nothing here is kept on the device, and a
/// save that can't reach the server says so instead of waiting in the
/// offline queue. The supplies and logistics queue (no student health
/// details) is one tap away.
class HealthOfficeScreen extends StatefulWidget {
  const HealthOfficeScreen({super.key});

  @override
  State<HealthOfficeScreen> createState() => _HealthOfficeScreenState();
}

const hoOutcomes = {'returned_to_class': 'Back to class', 'sent_home': 'Sent home', 'emergency_services': 'Emergency services', 'other': 'Other'};
String hoWords(String k) => k.isEmpty ? k : (k[0].toUpperCase() + k.substring(1)).replaceAll('_', ' ');
const _offline = 'You\'re offline, so this wasn\'t saved. Write it down and enter it when you\'re back online.';

class _HealthOfficeScreenState extends State<HealthOfficeScreen> {
  int _round = 0;
  final _q = TextEditingController();
  List<Json>? _found;
  String? _reason;

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<(Json, Json)> _load() async {
    final api = AppScope.read(context).api;
    final r = await Future.wait([api.get('/api/health/settings'), api.get('/api/health/visits')]);
    return (obj(r[0]['data']), obj(r[1]['data']));
  }

  Future<void> _find() async {
    if (_q.text.trim().length < 2) return;
    try {
      final r = await AppScope.read(context).api.get('/api/health/students?q=${Uri.encodeQueryComponent(_q.text.trim())}');
      setState(() => _found = objs(r['data']));
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? _offline : 'Couldn\'t search.');
    }
  }

  Future<void> _checkIn(Json s, String reason) async {
    try {
      await AppScope.read(context).api.post('/api/health/visits', {'studentId': s['id'], 'reasonCategory': reason});
      if (!mounted) return;
      toast(context, '${str(s['name'])} checked in.');
      setState(() { _found = null; _q.clear(); _round++; });
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? _offline : e.error == 'already_in_the_health_office' ? 'Already checked in.' : 'Couldn\'t check in.');
    }
  }

  @override
  Widget build(BuildContext context) => Loader<(Json, Json)>(
        key: ValueKey(_round),
        load: _load,
        builder: (context, d, reload) {
          final (st, day) = d;
          final cats = (st['reasonCategories'] as List? ?? const []).map((e) => '$e').toList();
          final reason = _reason != null && cats.contains(_reason) ? _reason! : (cats.isEmpty ? 'other' : cats.first);
          final visits = objs(day['visits']);
          return ListView(padding: const EdgeInsets.all(16), children: [
            if (st['retentionSet'] != true)
              const SectionCard(title: 'Health office visits', children: [
                Notice('Your district hasn\'t set how long health records are kept, so visits can\'t be recorded yet. Ask your superintendent to set it.'),
              ])
            else ...[
              SectionCard(title: 'Check a learner in', children: [
                TextField(controller: _q, decoration: const InputDecoration(labelText: 'Name or student number'), onSubmitted: (_) => _find()),
                const SizedBox(height: 8),
                Row(children: [
                  Expanded(
                    child: DropdownButtonFormField<String>(
                      value: reason,
                      decoration: const InputDecoration(labelText: 'Reason'),
                      items: [for (final c in cats) DropdownMenuItem(value: c, child: Text(hoWords(c)))],
                      onChanged: (v) => setState(() => _reason = v),
                    ),
                  ),
                  const SizedBox(width: 8),
                  OutlinedButton(onPressed: _find, child: const Text('Find')),
                ]),
                if (_found != null && _found!.isEmpty) const Padding(padding: EdgeInsets.only(top: 8), child: Text('Nobody at your school matches.')),
                for (final s in _found ?? const <Json>[])
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(str(s['name'])),
                    subtitle: Text('Grade ${str(s['grade'])} · ${str(s['studentNumber'])}'),
                    trailing: s['openVisitId'] != null
                        ? const StatusChip('expected', text: 'In the health office')
                        : FilledButton(onPressed: () => _checkIn(s, reason), child: Text('Check in', semanticsLabel: 'Check in ${str(s['name'])}')),
                  ),
              ]),
              SectionCard(title: 'Today (${visits.length})', children: [
                if (visits.isEmpty) const EmptyState('No visits yet today.'),
                for (final v in visits)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(str(v['student'])),
                    subtitle: Text('${hoWords(str(v['reasonCategory']))} · arrived ${fmtTime(date(v['arrivedAt']))}'),
                    trailing: StatusChip(v['leftAt'] != null ? 'present' : 'expected',
                        text: v['leftAt'] != null ? hoOutcomes[str(v['outcome'])] ?? 'Done' : 'In the health office'),
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => HealthVisitScreen(visitId: str(v['id']), student: str(v['student']))));
                      if (mounted) setState(() => _round++);
                    },
                  ),
              ]),
            ],
            SectionCard(title: 'Supplies and logistics', children: [
              const Text('The health office\'s work queue: supplies, screening logistics, room cover. No student health details go there.'),
              const SizedBox(height: 8),
              OutlinedButton(
                onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                    builder: (_) => Scaffold(appBar: AppBar(title: const Text('Health office queue')), body: const OperationsScreen(domain: 'health_office')))),
                child: const Text('Open the work queue'),
              ),
            ]),
          ]);
        },
      );
}

/// One visit: the nurse's notes, what the family sees, and check-out.
class HealthVisitScreen extends StatefulWidget {
  const HealthVisitScreen({super.key, required this.visitId, required this.student});
  final String visitId, student;

  @override
  State<HealthVisitScreen> createState() => _HealthVisitScreenState();
}

class _HealthVisitScreenState extends State<HealthVisitScreen> {
  final _notes = TextEditingController(), _care = TextEditingController(), _family = TextEditingController();
  Json? _v;
  String _outcome = 'returned_to_class';
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  @override
  void dispose() {
    _notes.dispose();
    _care.dispose();
    _family.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final v = obj((await AppScope.read(context).api.get('/api/health/visits/${widget.visitId}'))['data']);
      if (!mounted) return;
      setState(() {
        _v = v;
        _notes.text = str(v['assessment']);
        _care.text = str(v['careGiven']);
        _family.text = str(v['familyNote']);
      });
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Health records need a connection.' : 'Couldn\'t open the visit.');
    }
  }

  Future<bool> _save() async {
    try {
      // IMP-05: only what changed, with the version opened; a save that crossed
      // another nurse's is refused (visit_changed_since_opened), not overwritten.
      final Json v = _v ?? const {};
      final body = <String, Object?>{'updatedAt': v['updatedAt']};
      if (_notes.text != str(v['assessment'])) body['assessment'] = _notes.text;
      if (_care.text != str(v['careGiven'])) body['careGiven'] = _care.text;
      if (_family.text != str(v['familyNote'])) body['familyNote'] = _family.text;
      if (body.length == 1) return true;
      final saved = obj((await AppScope.read(context).api.patch('/api/health/visits/${widget.visitId}', body))['data']);
      if (mounted) setState(() => _v = saved);
      return true;
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, e.isOffline ? _offline : e.error == 'visit_locked_after_24_hours' ? 'This visit is locked: it ended more than a day ago.'
            : e.error == 'visit_changed_since_opened' ? 'Another nurse saved this visit after you opened it. Reopen it to see their changes.' : 'Couldn\'t save.');
      }
      return false;
    }
  }

  Future<void> _checkOut() async {
    setState(() => _busy = true);
    try {
      if (!await _save()) return;
      if (!mounted) return;
      await AppScope.read(context).api.post('/api/health/visits/${widget.visitId}/checkout', {'outcome': _outcome});
      if (!mounted) return;
      toast(context, 'Checked out.');
      Navigator.of(context).pop();
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? _offline : 'Couldn\'t check out.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final v = _v;
    return Scaffold(
      appBar: AppBar(title: Text(widget.student)),
      body: v == null
          ? const Center(child: CircularProgressIndicator())
          : ListView(padding: const EdgeInsets.all(16), children: [
              Text('${hoWords(str(v['reasonCategory']))} · arrived ${fmtTime(date(v['arrivedAt']))}'),
              const SizedBox(height: 12),
              TextField(controller: _notes, maxLength: 4000, maxLines: 4, decoration: const InputDecoration(labelText: 'Nurse notes (only nurses see these)')),
              TextField(controller: _care, maxLength: 2000, maxLines: 3, decoration: const InputDecoration(labelText: 'Care given (the family sees this)')),
              TextField(controller: _family, maxLength: 1000, maxLines: 3, decoration: const InputDecoration(labelText: 'Note to the family')),
              OutlinedButton(
                onPressed: _busy ? null : () async { if (await _save() && context.mounted) toast(context, 'Saved.'); },
                child: const Text('Save notes'),
              ),
              const SizedBox(height: 16),
              if (v['leftAt'] != null)
                Text('${hoOutcomes[str(v['outcome'])] ?? 'Done'} at ${fmtTime(date(v['leftAt']))}')
              else ...[
                DropdownButtonFormField<String>(
                  value: _outcome,
                  decoration: const InputDecoration(labelText: 'Outcome'),
                  items: [for (final e in hoOutcomes.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                  onChanged: (o) => setState(() => _outcome = o ?? _outcome),
                ),
                const SizedBox(height: 8),
                FilledButton(onPressed: _busy ? null : _checkOut, child: const Text('Check out')),
              ],
            ]),
    );
  }
}

/// HO-01: a child's health office visits, as the nurse shares them with families.
class FamilyHealthVisits extends StatelessWidget {
  const FamilyHealthVisits({super.key, required this.studentId});
  final String studentId;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return FutureBuilder<List<Json>>(
      future: () async {
        try {
          return objs((await api.get('/api/health/family/visits?studentId=$studentId'))['data']);
        } on ApiException catch (e) {
          if (e.isUnauthorized) rethrow;
          return const <Json>[];
        }
      }(),
      builder: (context, snap) {
        final visits = snap.data ?? const <Json>[];
        if (visits.isEmpty) return const SizedBox.shrink();
        return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const SizedBox(height: 12),
          Text('Health office', style: Theme.of(context).textTheme.titleSmall),
          for (final v in visits.take(5))
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text('${fmtDay(date(v['arrivedAt']))} · ${hoWords(str(v['reasonCategory']))}'),
              subtitle: Text([
                if (str(v['careGiven']).isNotEmpty) 'Care: ${str(v['careGiven'])}',
                if (str(v['familyNote']).isNotEmpty) 'From ${str(v['nurse'])}: ${str(v['familyNote'])}',
              ].join('\n')),
              trailing: StatusChip(v['leftAt'] != null ? 'present' : 'expected',
                  text: v['leftAt'] != null ? hoOutcomes[str(v['outcome'])] ?? 'Done' : 'In the health office'),
            ),
        ]);
      },
    );
  }
}
