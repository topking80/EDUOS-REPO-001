// OPS-11: today's roll on the phone. Staff use /api/activities/:id/roll; a
// certified volunteer has their own list, roll and drop-offs. Nothing here is
// ever queued offline.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _marks = {'present': 'Present', 'late': 'Late', 'excused': 'Excused', 'absent': 'Absent'};
const _weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

String _why(ApiException e) => e.isOffline
    ? 'You\'re offline. Nothing was sent.'
    : switch (e.error) {
        'roll_forbidden' => 'You\'re not assigned to this one.',
        'child_not_on_activity_today' => 'Someone isn\'t on today\'s list. Open it again.',
        'already_recorded' => 'That drop-off is already recorded.',
        _ => 'That didn\'t work. Please try again.',
      };

/// The volunteer's home: the activities they're assigned to.
class VolunteeringScreen extends StatelessWidget {
  const VolunteeringScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Loader<List<Json>>(
      load: () async => objs((await api.get('/api/volunteers/my-activities'))['data']),
      builder: (context, mine, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        if (mine.isEmpty)
          const EmptyState('You aren\'t assigned to anything yet. The school office certifies and assigns volunteers.')
        else
          for (final a in mine)
            SectionCard(title: str(a['title']), children: [
              Text(a['meetsToday'] == true ? 'Meets today' : 'Not today'),
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: FilledButton(
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                      builder: (_) => RollScreen(
                          activityId: str(a['activityId']),
                          title: str(a['title']),
                          volunteer: true,
                          trip: a['kind'] == 'field_trip',
                          meetsToday: a['meetsToday'] == true))),
                  child: const Text('Open list'),
                ),
              ),
            ]),
      ]),
    );
  }
}

/// What runs today, for staff; the server lets only an activity's own staff
/// and school leads open a roll. Hidden when nothing runs.
class StaffRolls extends StatefulWidget {
  const StaffRolls({super.key});

  @override
  State<StaffRolls> createState() => _StaffRollsState();
}

class _StaffRollsState extends State<StaffRolls> {
  List<Json> _today = const [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<List<Json>> _get(String path) async {
    try {
      return objs((await AppScope.read(context).api.get(path))['data']);
    } on ApiException {
      return const [];
    }
  }

  Future<void> _load() async {
    final got = await Future.wait([_get('/api/programs'), _get('/api/field-trips')]);
    final now = DateTime.now(), day = now.toIso8601String().substring(0, 10);
    final today = [
      ...got[0].where((p) => p['days'] is List && (p['days'] as List).contains(_weekdays[now.weekday - 1])),
      ...got[1].where((t) => t['status'] == 'approved' && t['trip_date'] == day),
    ];
    if (mounted) setState(() => _today = today);
  }

  @override
  Widget build(BuildContext context) {
    if (_today.isEmpty) return const SizedBox.shrink();
    return SectionCard(title: 'Today\'s rolls', children: [
      for (final a in _today)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(str(a['title'])),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
              builder: (_) => RollScreen(activityId: str(a['id']), title: str(a['title'])))),
        ),
    ]);
  }
}

class RollScreen extends StatefulWidget {
  const RollScreen({super.key, required this.activityId, required this.title, this.volunteer = false, this.trip = false, this.meetsToday = true});
  final String activityId;
  final String title;
  final bool volunteer;
  final bool trip;
  final bool meetsToday;

  @override
  State<RollScreen> createState() => _RollScreenState();
}

class _RollScreenState extends State<RollScreen> {
  List<Json>? _learners;
  List<Json> _missing = const [];
  String? _error;
  bool _saving = false;
  final Map<String, String> _picked = {};

  String get _path => '/api/activities/${Uri.encodeComponent(widget.activityId)}';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final api = AppScope.read(context).api;
    try {
      final res = (await api.get(widget.volunteer ? '$_path/volunteer-roster' : '$_path/roll'))['data'];
      var missing = const <Json>[];
      if (!widget.volunteer) {
        try {
          final alerts = (await api.get('$_path/missing-alerts'))['data'];
          missing = objs(alerts is Map ? obj(alerts)['alerts'] : null);
        } on ApiException {
          // The roll still opens.
        }
      }
      if (!mounted) return;
      setState(() {
        _learners = objs(widget.volunteer ? res : (res is Map ? obj(res)['learners'] : null));
        _missing = missing;
        _picked.clear();
        _error = null;
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = _why(e));
    }
  }

  Future<void> _send(Future<void> Function() send, String done) async {
    setState(() => _saving = true);
    try {
      await send();
      if (mounted) toast(context, done);
      // A volunteer's marks aren't sent back, so keep what's picked on screen.
      if (!widget.volunteer) await _load();
    } on ApiException catch (e) {
      if (mounted) toast(context, _why(e));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  void _save() {
    final marks = [
      for (final k in _learners!)
        if (_picked[str(k['studentId'])] case final s? when s != k['status']) {'studentId': str(k['studentId']), 'status': s},
    ];
    if (marks.isEmpty) return toast(context, 'Nothing new to save.');
    _send(() => AppScope.read(context).api.put(widget.volunteer ? '$_path/volunteer-roll' : '$_path/roll', {'marks': marks.take(200).toList()}), 'Roll saved.');
  }

  String _about(Json k) {
    final slips = k['slips'] is Map ? obj(k['slips']) : const <String, Object?>{};
    return [
      if (k['gradeLevel'] != null) 'Grade ${k['gradeLevel']}',
      if (widget.trip) k['enrollment'] == 'granted' ? 'Permission given' : 'No permission yet',
      k['physicalOnFile'] == true ? 'Sports physical on file' : 'No sports physical on file',
      if ((slips['total'] as num? ?? 0) > 0) '${slips['granted']} of ${slips['total']} slips signed',
    ].join(' · ');
  }

  @override
  Widget build(BuildContext context) {
    final learners = _learners, canMark = widget.meetsToday;
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: _error != null
          ? Center(child: Padding(padding: const EdgeInsets.all(16), child: Text(_error!)))
          : learners == null
              ? const Center(child: CircularProgressIndicator())
              : ListView(padding: const EdgeInsets.all(16), children: [
                  if (_missing.isNotEmpty)
                    SectionCard(title: 'Missing today', children: [
                      for (final a in _missing)
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text(str(a['name'])),
                          subtitle: Text(a['parentStatus'] != null
                              ? 'Parent answered: ${str(a['parentStatus']).replaceAll('_', ' ')}'
                              : a['escalatedAt'] != null
                                  ? 'No answer, school told'
                                  : a['notifiedAt'] != null
                                      ? 'Parent told'
                                      : 'Not checked in'),
                        ),
                    ]),
                  if (learners.isEmpty) EmptyState(widget.volunteer ? 'Nobody is on this list yet.' : 'Nobody is expected today.'),
                  for (final k in learners)
                    SectionCard(title: str(k['name']), children: [
                      if (widget.volunteer) Text(_about(k)),
                      if (canMark)
                        Wrap(spacing: 12, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
                          Semantics(
                            label: '${str(k['name'])}: today\'s mark',
                            child: DropdownButton<String>(
                              hint: const Text('Not marked'),
                              value: _picked[str(k['studentId'])] ?? (_marks.containsKey(k['status']) ? str(k['status']) : null),
                              items: [for (final m in _marks.entries) DropdownMenuItem(value: m.key, child: Text(m.value))],
                              onChanged: (v) => setState(() => _picked[str(k['studentId'])] = v!),
                            ),
                          ),
                          if (widget.volunteer)
                            OutlinedButton(
                              onPressed: _saving
                                  ? null
                                  : () => _send(
                                      () => AppScope.read(context).api.post('$_path/volunteer-drop-offs', {'studentIds': [str(k['studentId'])]}),
                                      'Drop-off recorded.'),
                              child: const Text('Dropped off'),
                            ),
                        ]),
                    ]),
                  if (canMark && learners.isNotEmpty) FilledButton(onPressed: _saving ? null : _save, child: const Text('Save roll')),
                ]),
    );
  }
}
