// OPS-11: today's roll on the phone. Staff use /api/activities/:id/roll; a
// certified volunteer has their own list, roll and drop-offs. Nothing here is
// ever queued offline.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'student_photo.dart' show AdultPhoto;

const _marks = {'present': 'Present', 'late': 'Late', 'excused': 'Excused', 'absent': 'Absent'};
const _weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

String _why(ApiException e) => e.isOffline
    ? 'You\'re offline. Nothing was sent.'
    : switch (e.error) {
        'roll_forbidden' => 'You\'re not assigned to this one.',
        'child_not_on_activity_today' => 'Someone isn\'t on today\'s list. Open it again.',
        'already_recorded' => 'That is already recorded.',
        'child_not_present_at_activity' => 'Mark the child present on the roll first.',
        'adult_not_authorized_for_student' => 'This adult isn\'t approved for that child.',
        'custody_order_acknowledgement_required' => 'Confirm the custody order first.',
        'release_blocked' => 'Blocked. Do not release.',
        'safety_incident_live' => 'An alert is in effect. Releases are paused.',
        'unknown_pass' => 'Pass not recognised. Do not release.',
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
                  if (!widget.volunteer && learners.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: OutlinedButton(
                        // The list uses the saved marks, so only children the server has as present can be released.
                        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                            builder: (_) => MovementsScreen(path: _path, title: widget.title, learners: learners))),
                        child: const Text('Drop-off and pick-up'),
                      ),
                    ),
                ]),
    );
  }
}

/// Staff drop-off and pick-up at a program or trip (OPS-11). The pass is checked
/// with the pick-up desk's own route, so the adult is named and a do-not-release
/// flag shows before anyone is released; the server repeats every check.
class MovementsScreen extends StatefulWidget {
  const MovementsScreen({super.key, required this.path, required this.title, required this.learners});
  final String path;
  final String title;
  final List<Json> learners;

  @override
  State<MovementsScreen> createState() => _MovementsScreenState();
}

class _MovementsScreenState extends State<MovementsScreen> {
  final _code = TextEditingController();
  List<Json>? _moves;
  Json? _pass;
  String _checked = '';
  String? _problem;
  final Set<String> _going = {};
  bool _idOk = false, _custodyOk = false, _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final res = obj((await AppScope.read(context).api.get('${widget.path}/movements'))['data']);
      if (mounted) setState(() => _moves = objs(res['movements']));
    } on ApiException catch (e) {
      if (mounted) setState(() => _problem = _why(e));
    }
  }

  Future<void> _run(Future<void> Function() send) async {
    setState(() => _busy = true);
    try {
      await send();
    } on ApiException catch (e) {
      if (mounted) toast(context, _why(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _clearPass() => setState(() {
        _pass = null;
        _problem = null;
        _going.clear();
        _idOk = _custodyOk = false;
      });

  Set<String> _done(String kind) => {
        for (final m in _moves ?? const <Json>[])
          if (m['kind'] == kind) str(m['studentId'])
      };

  Set<String> get _here {
    final picked = _done('pick_up');
    return {
      for (final k in widget.learners)
        if ((k['status'] == 'present' || k['status'] == 'late') && !picked.contains(str(k['studentId']))) str(k['studentId'])
    };
  }

  Future<void> _check() async {
    final code = _code.text.trim();
    if (code.isEmpty) return;
    _clearPass();
    setState(() => _busy = true);
    try {
      final v = obj((await AppScope.read(context).api.post('/api/pickup/verify', {'code': code})).data);
      if (!mounted) return;
      setState(() {
        _pass = v;
        _checked = code;
        _going.addAll([
          for (final s in objs(v['students']))
            if (s['eligible'] == true && _here.contains(str(s['studentId']))) str(s['studentId'])
        ]);
      });
    } on ApiException catch (e) {
      if (mounted) {
        setState(() => _problem = e.isOffline
            ? _why(e)
            : switch (e.status) {
                404 => 'Pass not recognised. Do not release.',
                403 => 'Your role can\'t check passes. Ask the office to release.',
                _ => 'Couldn\'t check the pass. Do not release.',
              });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _release(bool custody) {
    if (_going.isEmpty) return Future.sync(() => toast(context, 'Choose who is going home.'));
    if (custody && !_custodyOk) return Future.sync(() => toast(context, 'Confirm the custody order first.'));
    if (!_idOk) return Future.sync(() => toast(context, 'Check the photo ID first.'));
    return _run(() async {
      await AppScope.read(context).api.post('${widget.path}/pickups',
          {'code': _checked, 'studentIds': _going.toList(), 'idChecked': true, if (custody) 'custodyAcknowledged': true});
      if (!mounted) return;
      toast(context, 'Pick-up recorded.');
      _code.clear();
      _clearPass();
      await _load();
    });
  }

  List<Widget> _result() {
    final v = _pass;
    if (v == null) return const [];
    if (v['blocked'] == true) {
      return [SectionCard(title: 'DO NOT RELEASE', children: [Text(str(v['instructions']))])];
    }
    final adult = obj(v['adult']), here = _here;
    final theirs = [
      for (final s in objs(v['students']))
        if (s['eligible'] == true && here.contains(str(s['studentId']))) s
    ];
    if (theirs.isEmpty) return [Text('${str(adult['name'])}: nobody here can be released on this pass.')];
    final orders = theirs.where((s) => s['custodyOrder'] == true).toList();
    return [
      SectionCard(title: str(adult['name']), children: [
        AdultPhoto(adult['photo'] is Map ? obj(adult['photo']) : null, label: 'Photo of ${str(adult['name'])}'),
        Text(str(adult['relationship'])),
        for (final s in theirs)
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(str(s['name'])),
            value: _going.contains(str(s['studentId'])),
            onChanged: (on) => setState(() => on! ? _going.add(str(s['studentId'])) : _going.remove(str(s['studentId']))),
          ),
        for (final s in orders)
          Text('Custody order for ${str(s['name'])}: ${s['flagDetail'] ?? 'check the documents on file'}'),
        if (orders.isNotEmpty)
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('I checked the custody order allows this release'),
            value: _custodyOk,
            onChanged: (on) => setState(() => _custodyOk = on!),
          ),
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          title: Text('I checked a photo ID and it matches ${str(adult['name'])}'),
          value: _idOk,
          onChanged: (on) => setState(() => _idOk = on!),
        ),
        FilledButton(onPressed: _busy ? null : () => _release(orders.isNotEmpty), child: const Text('Release')),
      ]),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final moves = _moves;
    final dropped = _done('drop_off'), picked = _done('pick_up');
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: moves == null
          ? Center(child: _problem != null ? Text(_problem!) : const CircularProgressIndicator())
          : ListView(padding: const EdgeInsets.all(16), children: [
              if (moves.isNotEmpty)
                SectionCard(title: 'Recorded today', children: [
                  for (final m in moves) Text('${str(m['name'])}: ${m['kind'] == 'drop_off' ? 'dropped off' : 'picked up'}'),
                ]),
              for (final k in widget.learners)
                if (!dropped.contains(str(k['studentId'])) && !picked.contains(str(k['studentId'])))
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(str(k['name'])),
                    trailing: OutlinedButton(
                      onPressed: _busy
                          ? null
                          : () => _run(() async {
                                await AppScope.read(context).api.post('${widget.path}/drop-offs', {'studentIds': [str(k['studentId'])]});
                                if (context.mounted) toast(context, 'Drop-off recorded.');
                                await _load();
                              }),
                      child: const Text('Dropped off'),
                    ),
                  ),
              if (_here.isNotEmpty) ...[
                TextField(
                  controller: _code,
                  autocorrect: false,
                  decoration: const InputDecoration(labelText: 'Pick-up pass code'),
                  onChanged: (_) => _clearPass(),
                  onSubmitted: (_) => _check(),
                ),
                const SizedBox(height: 8),
                OutlinedButton(onPressed: _busy ? null : _check, child: const Text('Check pass')),
                if (_problem != null) Text(_problem!),
                ..._result(),
              ],
            ]),
    );
  }
}
