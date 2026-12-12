import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// SAFE-10: drill kinds, in the order the alerts use (src/safety-model.js INCIDENT_KINDS).
const drillKind = {'lockdown': 'Lockdown', 'shelter': 'Shelter in place', 'evacuate': 'Evacuate', 'hold': 'Hold in rooms'};

/// Roles that read school plans (safety:initiate in src/policy.js); only leaders
/// (canLeadSafety, safety:lead) publish and approve them or see drills.
const planReaders = {'teacher', 'principal', 'vice_principal', 'superintendent'};

String _ymd(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
String _day(Object? ymd) => fmtDay(date(ymd));
String _kind(Object? k) => drillKind[str(k)] ?? str(k);

const _drillErrors = {
  'drill_change_refused': 'That doesn\'t fit: a date from today up to 400 days ahead, or a closed drill of the same kind at this school, run after it was scheduled.',
  'incident_already_used': 'That drill run already completes another scheduled drill.',
  'school_not_found': 'That school isn\'t in your district.',
  'drill_not_found': 'That drill is already done or cancelled.',
};
const _planErrors = {
  'plan_refused': 'A plan can\'t name a student. Take the name out and publish again.',
  'plan_conflict': 'Another leader published at the same moment. Try again.',
  'invalid_plan': 'Give the plan a title and the steps.',
  'plan_author_cannot_approve': 'Another school leader has to approve a version you published.',
  'plan_superseded': 'A newer version was published. Approve that one.',
  'plan_already_approved': 'This version is already approved.',
  'plan_changed': 'Someone else changed this plan just now. Look again.',
};

typedef _Drills = ({List<Json> drills, List<Json> schools, List<Json> runs, Json? report});

/// SAFE-10 slice 1 (src/safety-drill-routes.js): school leaders schedule drills,
/// complete one with the closed drill alert that was run, cancel one, and see
/// counts. The API decides every rule; this screen only asks.
class DrillScheduleScreen extends StatefulWidget {
  const DrillScheduleScreen({super.key});

  @override
  State<DrillScheduleScreen> createState() => _DrillScheduleScreenState();
}

class _DrillScheduleScreenState extends State<DrillScheduleScreen> {
  Key _key = UniqueKey();
  bool _busy = false;
  String _newKind = 'lockdown';
  DateTime _newDay = DateTime.now();
  String? _school;
  DateTime _to = DateTime.now();
  DateTime _from = DateTime.now().subtract(const Duration(days: 364));

  Future<_Drills> _load() async {
    final app = AppScope.read(context), api = app.api;
    final sup = app.me?.role == 'superintendent';
    final results = await Future.wait([
      api.get('/api/safety/drills'),
      sup ? api.get('/api/schools') : Future.value(const <String, Object?>{}),
      api.get('/api/safety/incidents').catchError((_) => const <String, Object?>{}),
      api.get('/api/safety/drills/report?from=${_ymd(_from)}&to=${_ymd(_to)}').then<Json?>((r) => obj(r['data'])).catchError((_) => null),
    ]);
    return (
      drills: objs((results[0] as Json)['data']),
      schools: objs((results[1] as Json)['data']).where((s) => s['status'] != 'inactive').toList(),
      runs: objs((results[2] as Json)['data']),
      report: results[3] as Json?,
    );
  }

  Future<void> _run(Future<void> Function() write, String success, String fallback) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await write();
      if (!mounted) return;
      toast(context, success);
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Nothing was changed.' : _drillErrors[e.error] ?? fallback);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _range(DateTime from, DateTime to) {
    if (to.difference(from).inDays > 400) {
      toast(context, 'Pick dates at most 400 days apart.');
      return;
    }
    setState(() {
      _from = from;
      _to = to;
      _key = UniqueKey();
    });
  }

  Future<DateTime?> _pick(DateTime initial, DateTime first, DateTime last) =>
      showDatePicker(context: context, initialDate: DateUtils.dateOnly(initial), firstDate: DateUtils.dateOnly(first), lastDate: DateUtils.dateOnly(last));

  Future<void> _complete(Json d, List<Json> runs) async {
    final id = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(title: Text('Which ${_kind(d['kind']).toLowerCase()} drill was run?'), children: [
        for (final r in runs)
          SimpleDialogOption(
            onPressed: () => Navigator.of(context).pop(str(r['id'])),
            child: Text('Closed ${fmtDay(date(r['closedAt']))} ${fmtTime(date(r['closedAt']))}'),
          ),
      ]),
    );
    if (id == null || !mounted) return;
    final api = AppScope.read(context).api;
    await _run(() => api.post('/api/safety/drills/${d['id']}/complete', {'incidentId': id}), 'Drill marked done.', 'Couldn\'t mark it done.');
  }

  Future<void> _cancel(Json d) async {
    final yes = await confirm(context,
        title: 'Cancel this drill?', text: '${_kind(d['kind'])} on ${_day(d['scheduledFor'])}. It stays in the history as cancelled.', action: 'Cancel drill', danger: true);
    if (!yes || !mounted) return;
    final api = AppScope.read(context).api;
    await _run(() => api.post('/api/safety/drills/${d['id']}/cancel'), 'Drill cancelled.', 'Couldn\'t cancel it.');
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final sup = app.me?.role == 'superintendent';
    final today = DateTime.now();
    return Scaffold(
      appBar: AppBar(title: const Text('Drill schedule')),
      body: !app.canLeadSafety
          ? ListView(padding: const EdgeInsets.all(16), children: const [SectionCard(children: [Text('School leaders schedule drills and see drill counts.')])])
          : Loader<_Drills>(
              key: _key,
              load: _load,
              builder: (context, d, _) {
                String where(Object? id) => d.schools.where((s) => s['id'] == id).map((s) => ' · ${str(s['name'])}').firstOrNull ?? '';
                final used = {for (final x in d.drills) if (x['incidentId'] != null) str(x['incidentId'])};
                // A drill is done with the closed drill alert that was run for it: same school and kind, started after it was scheduled.
                List<Json> runsFor(Json x) {
                  final created = date(x['createdAt']);
                  return d.runs.where((r) {
                    final started = date(r['startedAt']);
                    return r['isDrill'] == true && r['status'] == 'closed' && r['kind'] == x['kind'] && r['schoolId'] == x['schoolId'] &&
                        !used.contains(str(r['id'])) && started != null && created != null && !started.isBefore(created);
                  }).toList();
                }

                final upcoming = d.drills.where((x) => x['status'] == 'scheduled').toList()
                  ..sort((a, b) => str(a['scheduledFor']).compareTo(str(b['scheduledFor'])));
                final ended = d.drills.where((x) => x['status'] != 'scheduled').take(10).toList();
                final school = d.schools.any((s) => s['id'] == _school) ? _school : null;
                final report = d.report;
                return ListView(padding: const EdgeInsets.all(16), children: [
                  SectionCard(title: 'Schedule a drill', children: [
                    const Text('Only school leaders see the schedule, so a drill can stay unannounced.'),
                    DropdownButtonFormField<String>(
                      value: _newKind,
                      decoration: const InputDecoration(labelText: 'Drill'),
                      items: [for (final e in drillKind.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                      onChanged: (v) => setState(() => _newKind = v ?? _newKind),
                    ),
                    if (sup)
                      DropdownButtonFormField<String?>(
                        value: school,
                        isExpanded: true,
                        decoration: const InputDecoration(labelText: 'School'),
                        items: [
                          const DropdownMenuItem<String?>(value: null, child: Text('Choose a school')),
                          for (final s in d.schools) DropdownMenuItem<String?>(value: str(s['id']), child: Text(str(s['name'], 'School'))),
                        ],
                        onChanged: (v) => setState(() => _school = v),
                      ),
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text('Date: ${fmtDay(_newDay)}'),
                      trailing: TextButton(
                        onPressed: () async {
                          final v = await _pick(_newDay, today, today.add(const Duration(days: 400)));
                          if (v != null) setState(() => _newDay = v);
                        },
                        child: const Text('Change date'),
                      ),
                    ),
                    FilledButton(
                      onPressed: _busy || (sup && school == null)
                          ? null
                          : () => _run(
                              () => app.api.post('/api/safety/drills', {'kind': _newKind, 'scheduledFor': _ymd(_newDay), if (sup) 'schoolId': school}),
                              'Drill scheduled.',
                              'Couldn\'t schedule it. Check the drill and date.'),
                      child: const Text('Schedule drill'),
                    ),
                  ]),
                  SectionCard(title: 'Scheduled drills', children: [
                    if (upcoming.isEmpty) const EmptyState('No drills scheduled. Schedule one above.'),
                    for (final x in upcoming) ...[
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text('${_kind(x['kind'])}${where(x['schoolId'])}'),
                        subtitle: Text(runsFor(x).isEmpty
                            ? '${_day(x['scheduledFor'])}. To mark it done, run it from Start an alert as a drill and close it.'
                            : _day(x['scheduledFor'])),
                        trailing: str(x['scheduledFor']).compareTo(_ymd(today)) < 0
                            ? const StatusChip('absent', text: 'Overdue')
                            : const StatusChip('pending', text: 'Scheduled'),
                      ),
                      Wrap(spacing: 8, children: [
                        if (runsFor(x).isNotEmpty)
                          Semantics(
                            label: 'Mark done: ${_kind(x['kind'])} drill',
                            excludeSemantics: true,
                            button: true,
                            child: FilledButton.tonal(onPressed: _busy ? null : () => _complete(x, runsFor(x)), child: const Text('Mark done')),
                          ),
                        Semantics(
                          label: 'Cancel: ${_kind(x['kind'])} drill on ${_day(x['scheduledFor'])}',
                          excludeSemantics: true,
                          button: true,
                          child: OutlinedButton(onPressed: _busy ? null : () => _cancel(x), child: const Text('Cancel')),
                        ),
                      ]),
                    ],
                  ]),
                  if (ended.isNotEmpty)
                    SectionCard(title: 'Done and cancelled', children: [
                      for (final x in ended)
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text('${_kind(x['kind'])}${where(x['schoolId'])}'),
                          subtitle: Text(_day(x['scheduledFor'])),
                          trailing: x['status'] == 'completed' ? const StatusChip('approved', text: 'Done') : const StatusChip('cancelled', text: 'Cancelled'),
                        ),
                    ]),
                  SectionCard(title: 'Drill counts', children: [
                    const Notice('Counts and dates of closed drills, from the drill alerts themselves. This is not a compliance certification: check your state\'s drill rules yourself.'),
                    Wrap(spacing: 8, children: [
                      TextButton(
                        onPressed: () async {
                          final v = await _pick(_from, DateTime(2000), _to);
                          if (v != null && mounted) _range(v, _to);
                        },
                        child: Text('From ${fmtDay(_from)}'),
                      ),
                      TextButton(
                        onPressed: () async {
                          final v = await _pick(_to, _from, today);
                          if (v != null && mounted) _range(_from, v);
                        },
                        child: Text('To ${fmtDay(_to)}'),
                      ),
                    ]),
                    if (report == null)
                      const Text('Couldn\'t load the counts.')
                    else ...[
                      if (objs(report['completed']).isEmpty) const EmptyState('No completed drills in these dates.'),
                      for (final c in objs(report['completed']))
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text('${str(c['schoolName'])} · ${_kind(c['kind'])}'),
                          subtitle: Text('${integer(c['completed'])} completed · last on ${_day(c['lastOn'])}'),
                        ),
                      for (final o in objs(report['overdue']))
                        Text('Overdue: ${_kind(o['kind'])}${where(o['schoolId'])}, ${integer(o['overdue'])} scheduled drill${integer(o['overdue']) == 1 ? '' : 's'} past the date'),
                    ],
                  ]),
                ]);
              },
            ),
    );
  }
}

/// SAFE-10 slices 2 and 3 (src/safety-plan-routes.js): each school's emergency
/// plan per alert kind, versioned. Leaders and teachers read; leaders publish a
/// new version and a second leader, not its author, approves it.
class SchoolPlansScreen extends StatefulWidget {
  const SchoolPlansScreen({super.key});

  @override
  State<SchoolPlansScreen> createState() => _SchoolPlansScreenState();
}

class _SchoolPlansScreenState extends State<SchoolPlansScreen> {
  Key _key = UniqueKey();
  String? _school; // superintendent: the school being looked at
  bool _busy = false;

  String get _q => _school == null ? '' : 'schoolId=${Uri.encodeQueryComponent(_school!)}';

  Future<(List<Json>, List<Json>)> _load() async {
    final app = AppScope.read(context);
    if (app.me?.role != 'superintendent') return (<Json>[], objs((await app.api.get('/api/safety/plans'))['data']));
    final schools = objs((await app.api.get('/api/schools'))['data']).where((s) => s['status'] != 'inactive').toList();
    if (!schools.any((s) => s['id'] == _school)) _school = schools.isEmpty ? null : str(schools.first['id']);
    if (_school == null) return (schools, <Json>[]);
    return (schools, objs((await app.api.get('/api/safety/plans?$_q'))['data']));
  }

  Future<void> _approve(Json p) async {
    final yes = await confirm(context,
        title: 'Approve version ${integer(p['version'])}?', text: '${str(p['title'])}. Approve only if you have read it and it\'s right for this school.', action: 'Approve');
    if (!yes || !mounted) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post('/api/safety/plans/${p['id']}/approve');
      if (!mounted) return;
      toast(context, 'Approved.');
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Nothing was changed.' : _planErrors[e.error] ?? 'Couldn\'t approve it.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _versions(String kind) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (context) => Scaffold(
          appBar: AppBar(title: Text('${_kind(kind)}: all versions')),
          body: Loader<List<Json>>(
            load: () async => objs((await AppScope.read(context).api.get('/api/safety/plans?kind=$kind${_q.isEmpty ? '' : '&$_q'}'))['data']),
            builder: (context, all, _) => ListView(padding: const EdgeInsets.all(16), children: [
              for (final v in all)
                SectionCard(title: 'Version ${integer(v['version'])}: ${str(v['title'])}', children: [
                  Text('${fmtDay(date(v['createdAt']))} · ${v['approved'] == true ? 'approved' : 'not approved'}'),
                  Text(str(v['body'])),
                ]),
            ]),
          ),
        ),
      ));

  Future<void> _edit(String kind, Json? p) async {
    final published = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (_) => _PlanEditor(kind: kind, current: p, schoolId: _school),
    ));
    if (published == true && mounted) setState(() => _key = UniqueKey());
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final lead = app.canLeadSafety;
    return Scaffold(
      appBar: AppBar(title: const Text('School plans')),
      body: !planReaders.contains(app.me?.role)
          ? ListView(padding: const EdgeInsets.all(16), children: const [SectionCard(children: [Text('School leaders and teachers see the school\'s emergency plans.')])])
          : Loader<(List<Json>, List<Json>)>(
              key: _key,
              load: _load,
              builder: (context, data, _) {
                final (schools, plans) = data;
                return ListView(padding: const EdgeInsets.all(16), children: [
                  Text(lead
                      ? 'Each kind of alert has one plan in force: its newest version. A version is approved when a second school leader, not its author, approves it.'
                      : 'What to do in each kind of alert at your school. School leaders write and approve these.'),
                  if (app.me?.role == 'superintendent')
                    DropdownButtonFormField<String>(
                      value: _school,
                      isExpanded: true,
                      decoration: const InputDecoration(labelText: 'School'),
                      items: [for (final s in schools) DropdownMenuItem(value: str(s['id']), child: Text(str(s['name'], 'School')))],
                      onChanged: (v) => setState(() {
                        _school = v;
                        _key = UniqueKey();
                      }),
                    ),
                  for (final k in drillKind.keys)
                    Builder(builder: (context) {
                      final p = plans.where((x) => x['kind'] == k).firstOrNull;
                      final approved = p?['approved'] == true;
                      return SectionCard(title: drillKind[k], children: [
                        if (p == null)
                          const EmptyState('No plan yet.')
                        else ...[
                          Text(str(p['title']), style: const TextStyle(fontWeight: FontWeight.w700)),
                          Row(children: [
                            Expanded(child: Text('Version ${integer(p['version'])} · published ${fmtDay(date(p['createdAt']))}')),
                            approved ? const StatusChip('approved', text: 'Approved') : const StatusChip('pending', text: 'Awaiting approval'),
                          ]),
                          Text(str(p['body'])),
                        ],
                        Wrap(spacing: 8, children: [
                          if (lead && p != null && !approved)
                            Semantics(
                              label: 'Approve version ${integer(p['version'])} of the ${drillKind[k]} plan',
                              excludeSemantics: true,
                              button: true,
                              child: FilledButton.tonal(onPressed: _busy ? null : () => _approve(p), child: const Text('Approve')),
                            ),
                          if (p != null && integer(p['version']) > 1) TextButton(onPressed: () => _versions(k), child: const Text('All versions')),
                          if (lead && (app.me?.role != 'superintendent' || _school != null))
                            OutlinedButton(onPressed: () => _edit(k, p), child: Text(p == null ? 'Write plan' : 'New version')),
                        ]),
                      ]);
                    }),
                ]);
              },
            ),
    );
  }
}

/// Publish a new version of one kind's plan (POST /api/safety/plans).
class _PlanEditor extends StatefulWidget {
  const _PlanEditor({required this.kind, this.current, this.schoolId});
  final String kind;
  final Json? current;
  final String? schoolId;

  @override
  State<_PlanEditor> createState() => _PlanEditorState();
}

class _PlanEditorState extends State<_PlanEditor> {
  late final _title = TextEditingController(text: str(widget.current?['title'], '${_kind(widget.kind)} plan'));
  late final _body = TextEditingController(text: str(widget.current?['body']));
  bool _busy = false;

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    super.dispose();
  }

  Future<void> _publish() async {
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post('/api/safety/plans', {
        'kind': widget.kind,
        'title': _title.text.trim(),
        'body': _body.text.trim(),
        if (widget.schoolId != null) 'schoolId': widget.schoolId,
      });
      if (!mounted) return;
      toast(context, 'Published. Another leader approves it next.');
      Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Nothing was published.' : _planErrors[e.error] ?? 'Couldn\'t publish it.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final next = integer(widget.current?['version']) + 1;
    return Scaffold(
      appBar: AppBar(title: Text('${_kind(widget.kind)} plan')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        TextField(controller: _title, maxLength: 120, decoration: const InputDecoration(labelText: 'Title')),
        TextField(controller: _body, maxLength: 8000, minLines: 6, maxLines: 16, decoration: const InputDecoration(labelText: 'Steps (procedure only, no student names)')),
        FilledButton(onPressed: _busy ? null : _publish, child: Text('Publish version $next')),
      ]),
    );
  }
}
