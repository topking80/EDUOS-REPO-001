import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const _planStatus = <String, (String, ChipTone)>{
  'proposed': ('Waiting for approval', ChipTone.waiting),
  'approved': ('Approved', ChipTone.good),
  'declined': ('Declined', ChipTone.bad),
  'withdrawn': ('Withdrawn', ChipTone.info),
};
const _gapText = {
  'no_driver': 'has riders and no driver',
  'no_outline': 'has riders and no approved plan for that day',
  'stop_without_time': 'has a stop with riders and no time',
};
const _errors = {
  'invalid_handoff': 'Check the assigned shift and remove any student details from notes.',
  'handoff_exists': 'This route already has a handoff for that day.',
  'handoff_not_closable': 'The handoff may have closed or a run is under way. Reload and check.',
  'run_in_progress': 'Today\'s run is under way. Change the driver after it ends.',
  'driver_change_refused': 'Today\'s run is under way. Change the driver after it ends.',
  'driver_not_in_school': 'That person isn\'t an active driver at this school.',
  'route_not_found': 'That route isn\'t active any more.',
  'driver_schedule_pending': 'That route already has a plan waiting for approval on that day.',
  'driver_schedule_conflict': 'That driver is already planned for another route at that time of day.',
  'driver_schedule_refused': 'The plan changed while you were saving. Reload and try again.',
  'invalid_driver_schedule_transition': 'That plan has already been decided.',
  'driver_schedule_not_found': 'That plan isn\'t there any more.',
  'coverage_gaps': 'Can\'t approve yet: the route has coverage gaps. Check coverage for that day.',
};

String _when(Object? direction) => direction == 'am' ? 'Morning' : 'Afternoon';
String _day(Object? weekday) {
  final i = integer(weekday);
  return i >= 1 && i <= 7 ? _days[i - 1] : 'Day';
}

class _Data {
  const _Data(this.routes, this.plans, this.drivers, this.schools, this.handoffs, this.shifts, this.allRoutes);
  final List<Json> handoffs, shifts, allRoutes;
  final List<Json> routes;
  final List<Json> plans;
  final List<Json> drivers;
  final Map<String, String> schools; // school id -> name, from today's routes
}

/// TRN-02 (0.6): who drives each route, and the weekly plans a principal
/// proposes and the superintendent approves. The API and db/229, db/239 and
/// db/277 decide every rule; this screen only asks.
class DriverAssignmentsScreen extends StatefulWidget {
  const DriverAssignmentsScreen({super.key});

  @override
  State<DriverAssignmentsScreen> createState() => _DriverAssignmentsScreenState();
}

class _DriverAssignmentsScreenState extends State<DriverAssignmentsScreen> {
  Key _key = UniqueKey();
  bool _busy = false;
  final Map<String, String?> _picked = {}; // route id -> chosen driver (null: none)
  String? _handoffRoute, _shift;
  final _notes = TextEditingController();

  String? _planRoute;
  int _planDay = 1;
  String? _planDriver;
  String? _coverageSchool;
  int _coverageDay = 1;
  Json? _coverage;
  bool _coverageFailed = false;

  @override
  void dispose() {
    _notes.dispose();
    super.dispose();
  }

  String? get _role => AppScope.read(context).me?.role;

  Future<_Data> _load() async {
    final api = AppScope.read(context).api;
    final results = await Future.wait([
      api.get('/api/transport/routes'),
      api.get('/api/transport/driver-schedules'),
      // shortcut: one page of 1,000 drivers, enough for a district; page it if a district outgrows that.
      api.get('/api/users?role=driver&limit=1000'),
      api.get('/api/transport/today'),
      api.get('/api/transport/substitute-handoffs'),
      api.get('/api/substitute-coverage/shifts?mode=all'),
    ]);
    final routes = objs(results[0]['data']);
    return _Data(
      routes.where((r) => r['status'] == 'active').toList(),
      objs(results[1]['data']),
      objs(results[2]['data']).where((u) => u['status'] == 'active').toList(),
      {for (final r in objs(obj(results[3]['data'])['routes'])) str(r['school_id']): str(r['school_name'], 'School')},
      objs(results[4]['data']),
      objs(results[5]['data']),
      routes,
    );
  }

  List<Json> _driversAt(List<Json> drivers, Object? schoolId) => drivers
      .where((u) => objs(u['memberships']).any((m) => m['role'] == 'driver' && m['status'] == 'active' && m['schoolId'] == schoolId))
      .toList();

  void _refresh() {
    if (mounted) setState(() => _key = UniqueKey());
  }

  Future<void> _run(Future<void> Function() write, String success, String fallback) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await write();
      if (!mounted) return;
      toast(context, success);
      _picked.clear();
      _notes.clear();
      _shift = null;
      _refresh();
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Nothing was changed.' : _errors[e.error] ?? fallback);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _saveDriver(Json route) async {
    final current = strOrNull(route['driver_user_id']);
    final next = _picked.containsKey(str(route['id'])) ? _picked[str(route['id'])] : current;
    if (next == current) {
      toast(context, 'That driver is already on this route.');
      return;
    }
    if (next == null &&
        !await confirm(context,
            title: 'Remove the driver from ${str(route['bus_label'])}?',
            text: 'The route will have no driver until you choose one.',
            action: 'Remove driver',
            danger: true)) {
      return;
    }
    if (!mounted) return;
    final api = AppScope.read(context).api;
    await _run(() => api.put('/api/transport/routes/${route['id']}/driver', {'driverUserId': next}),
        next == null ? 'Driver removed.' : 'Driver saved.', 'Couldn\'t save the driver. Try again.');
  }

  Future<void> _decide(Json plan, String decision) async {
    if (decision == 'withdrawn' &&
        !await confirm(context,
            title: 'Withdraw this plan?',
            text: 'It stays in the list as withdrawn and can\'t be used again.',
            action: 'Withdraw plan',
            danger: true)) {
      return;
    }
    if (!mounted) return;
    final api = AppScope.read(context).api;
    final done = switch (decision) { 'approved' => 'Plan approved.', 'declined' => 'Plan declined.', _ => 'Plan withdrawn.' };
    await _run(() => api.post('/api/transport/driver-schedules/${plan['id']}/decision', {'decision': decision}), done,
        'Couldn\'t save that decision. Try again.');
  }

  Future<void> _propose(String routeId) async {
    if (_planDriver == null) {
      toast(context, 'Choose a driver.');
      return;
    }
    final api = AppScope.read(context).api;
    await _run(() => api.post('/api/transport/driver-schedules', {'routeId': routeId, 'weekday': _planDay, 'driverUserId': _planDriver}),
        'Plan sent for approval.', 'Couldn\'t send the plan. Try again.');
    if (mounted) setState(() => _planDriver = null);
  }

  Future<void> _checkCoverage(String? schoolId) async {
    final api = AppScope.read(context).api;
    final school = schoolId == null ? '' : '&schoolId=$schoolId';
    try {
      final c = obj((await api.get('/api/transport/driver-schedules/coverage?weekday=$_coverageDay$school'))['data']);
      if (!mounted) return;
      setState(() {
        _coverage = c;
        _coverageFailed = false;
      });
    } on ApiException {
      if (!mounted) return;
      setState(() {
        _coverage = null;
        _coverageFailed = true;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final role = _role;
    final principal = role == 'principal';
    final superintendent = role == 'superintendent';
    return Scaffold(
      appBar: AppBar(title: const Text('Bus drivers')),
      body: Loader<_Data>(
        key: _key,
        load: _load,
        builder: (context, d, _) {
          final names = {for (final u in d.drivers) str(u['id']): str(u['displayName'])};
          final api = AppScope.read(context).api;
          String routeLabel(Json r) => [
            if (superintendent) d.schools[r['school_id']] ?? 'School',
            str(r['bus_label']), str(r['name']), _when(r['direction']),
          ].join(' · ');
          final labels = {for (final r in d.allRoutes) r['id']: routeLabel(r)};
          final route = d.routes.where((r) => r['id'] == _handoffRoute).firstOrNull;
          final shifts = d.shifts.where((s) => route != null && s['schoolId'] == route['school_id'] &&
              s['roleNeeded'] == 'bus_driver' && s['status'] == 'assigned').toList();
          final shiftId = shifts.any((s) => s['id'] == _shift) ? _shift : null;
          final schools = [for (final id in {for (final r in d.routes) str(r['school_id'])}) id];
          final planRoute = d.routes.where((r) => str(r['id']) == _planRoute).firstOrNull ?? d.routes.firstOrNull;
          final coverageSchool = schools.contains(_coverageSchool) ? _coverageSchool : schools.firstOrNull;
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: 'Bus drivers', children: [
              const Text('Choose who drives each route. The driver can\'t change while today\'s run is under way.'),
              if (d.routes.isEmpty) EmptyState(principal ? 'Add a route before choosing its driver.' : 'No routes are active yet.'),
              for (final r in d.routes) ...[
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('${str(r['bus_label'])} · ${str(r['name'])}'),
                  subtitle: Text('${_when(r['direction'])} · ${strOrNull(r['driver_name']) == null ? 'no driver' : 'driven by ${str(r['driver_name'])}'}'),
                ),
                DropdownButtonFormField<String?>(
                  initialValue: _picked.containsKey(str(r['id'])) ? _picked[str(r['id'])] : strOrNull(r['driver_user_id']),
                  decoration: InputDecoration(labelText: 'Driver for ${str(r['bus_label'])} · ${str(r['name'])}'),
                  items: [
                    const DropdownMenuItem<String?>(value: null, child: Text('No driver')),
                    for (final u in _driversAt(d.drivers, r['school_id']))
                      DropdownMenuItem<String?>(value: str(u['id']), child: Text(str(u['displayName']))),
                    // The current driver stays listed even after leaving the school, so the field can show them.
                    if (strOrNull(r['driver_user_id']) != null && !_driversAt(d.drivers, r['school_id']).any((u) => u['id'] == r['driver_user_id']))
                      DropdownMenuItem<String?>(value: str(r['driver_user_id']), child: Text(str(r['driver_name'], 'Current driver'))),
                  ],
                  onChanged: _busy ? null : (v) => setState(() => _picked[str(r['id'])] = v),
                ),
                Align(
                  alignment: Alignment.centerRight,
                  child: OutlinedButton(onPressed: _busy ? null : () => _saveDriver(r), child: const Text('Save driver')),
                ),
                const Divider(),
              ],
            ]),
            SectionCard(title: 'Weekly driver plans', children: [
              Text(principal
                  ? 'Propose who covers a route on each day. The superintendent approves it. A plan doesn\'t change today\'s driver.'
                  : 'Principals propose who covers a route on each day. Approve a plan once the route has no coverage gaps. A plan doesn\'t change today\'s driver.'),
              if (d.plans.isEmpty) EmptyState(principal ? 'No weekly plans yet. Propose one below.' : 'No weekly plans have been proposed.'),
              for (final p in d.plans) ...[
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('${_day(p['weekday'])} · ${str(p['bus_label'])} · ${str(p['route_name'])}'),
                  subtitle: Text([
                    _when(p['direction']),
                    names[str(p['driver_user_id'])] ?? 'A driver who has left',
                    if (superintendent) d.schools[str(p['school_id'])] ?? 'School',
                  ].join(' · ')),
                  trailing: StatusChip(str(p['status']),
                      text: _planStatus[str(p['status'])]?.$1 ?? str(p['status']), tone: _planStatus[str(p['status'])]?.$2 ?? ChipTone.info),
                ),
                Wrap(spacing: 8, runSpacing: 8, alignment: WrapAlignment.end, children: [
                  if (superintendent && p['status'] == 'proposed') ...[
                    FilledButton(onPressed: _busy ? null : () => _decide(p, 'approved'), child: const Text('Approve')),
                    OutlinedButton(onPressed: _busy ? null : () => _decide(p, 'declined'), child: const Text('Decline')),
                  ],
                  if ((principal || superintendent) && (p['status'] == 'proposed' || p['status'] == 'approved'))
                    OutlinedButton(onPressed: _busy ? null : () => _decide(p, 'withdrawn'), child: const Text('Withdraw')),
                ]),
                const Divider(),
              ],
            ]),
            if (principal && planRoute != null)
              SectionCard(title: 'Propose a weekly plan', children: [
                DropdownButtonFormField<String>(
                  initialValue: str(planRoute['id']),
                  decoration: const InputDecoration(labelText: 'Route'),
                  items: [
                    for (final r in d.routes)
                      DropdownMenuItem(value: str(r['id']), child: Text('${str(r['bus_label'])} · ${str(r['name'])} (${_when(r['direction']).toLowerCase()})')),
                  ],
                  onChanged: _busy ? null : (v) => setState(() => _planRoute = v),
                ),
                DropdownButtonFormField<int>(
                  initialValue: _planDay,
                  decoration: const InputDecoration(labelText: 'Day'),
                  items: [for (var i = 0; i < 7; i++) DropdownMenuItem(value: i + 1, child: Text(_days[i]))],
                  onChanged: _busy ? null : (v) => setState(() => _planDay = v ?? _planDay),
                ),
                DropdownButtonFormField<String?>(
                  initialValue: _planDriver,
                  decoration: const InputDecoration(labelText: 'Driver'),
                  items: [
                    const DropdownMenuItem<String?>(value: null, child: Text('Choose a driver')),
                    for (final u in _driversAt(d.drivers, planRoute['school_id']))
                      DropdownMenuItem<String?>(value: str(u['id']), child: Text(str(u['displayName']))),
                  ],
                  onChanged: _busy ? null : (v) => setState(() => _planDriver = v),
                ),
                const SizedBox(height: 8),
                FilledButton(onPressed: _busy ? null : () => _propose(str(planRoute['id'])), child: const Text('Send for approval')),
              ]),
            if (principal || (superintendent && coverageSchool != null))
              SectionCard(title: 'Check coverage', children: [
                const Text('Counts only. No rider is named.'),
                if (superintendent)
                  DropdownButtonFormField<String>(
                    initialValue: coverageSchool,
                    decoration: const InputDecoration(labelText: 'School'),
                    items: [for (final id in schools) DropdownMenuItem(value: id, child: Text(d.schools[id] ?? 'School'))],
                    onChanged: (v) => setState(() => _coverageSchool = v),
                  ),
                DropdownButtonFormField<int>(
                  initialValue: _coverageDay,
                  decoration: const InputDecoration(labelText: 'Day to check'),
                  items: [for (var i = 0; i < 7; i++) DropdownMenuItem(value: i + 1, child: Text(_days[i]))],
                  onChanged: (v) => setState(() => _coverageDay = v ?? _coverageDay),
                ),
                const SizedBox(height: 8),
                OutlinedButton(onPressed: () => _checkCoverage(superintendent ? coverageSchool : null), child: const Text('Check coverage')),
                if (_coverageFailed) const Text('Couldn\'t check coverage. Try again.'),
                if (_coverage != null)
                  Semantics(
                    liveRegion: true,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      if (_coverage!['covered'] == true)
                        Text('Every route with riders is covered on ${_day(_coverage!['weekday'])}.')
                      else
                        for (final g in objs(_coverage!['gaps']))
                          Text('${str(g['busLabel'])} · ${str(g['routeName'])}${strOrNull(g['stopName']) == null ? '' : ' (${str(g['stopName'])})'} '
                              '${_gapText[str(g['gap'])] ?? 'has a gap'}: ${integer(g['riders'])} rider${integer(g['riders']) == 1 ? '' : 's'}.'),
                    ]),
                  ),
              ]),
            if (principal || superintendent)
              SectionCard(title: 'Substitute drivers', children: [
                const Text('Coverage lasts for the shift’s school day. The regular driver stays assigned.'),
                if (d.routes.isNotEmpty) ...[
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    itemHeight: null,
                    initialValue: strOrNull(route?['id']),
                    decoration: const InputDecoration(labelText: 'Route to cover'),
                    items: [for (final r in d.routes) DropdownMenuItem(value: str(r['id']), child: Text(routeLabel(r)))],
                    onChanged: _busy ? null : (id) => setState(() {
                      _handoffRoute = id;
                      _shift = null;
                    }),
                  ),
                  if (route != null && shifts.isEmpty) const Text('Assign a bus driver in Staffing first.'),
                  if (shifts.isNotEmpty) ...[
                    DropdownButtonFormField<String>(
                      key: ValueKey(_handoffRoute),
                      isExpanded: true,
                      itemHeight: null,
                      initialValue: shiftId,
                      decoration: const InputDecoration(labelText: 'Assigned bus driver shift'),
                      items: [
                        for (final s in shifts)
                          DropdownMenuItem(value: str(s['id']), child: Text([
                            str(s['shiftDate']).split('T').first,
                            names[s['substituteUserId']] ?? 'Driver unavailable',
                            s['shiftWindow'] == 'custom'
                                ? '${fmtTime(wallTime(s['startsLocal']) ?? date(s['startsAt']))}–${fmtTime(wallTime(s['endsLocal']) ?? date(s['endsAt']))}'
                                : str(s['shiftWindow']).replaceAll('_', ' '),
                            if (s['locationLabel'] != null) str(s['locationLabel']),
                          ].join(' · '))),
                      ],
                      onChanged: _busy ? null : (id) => setState(() => _shift = id),
                    ),
                    TextField(controller: _notes, maxLength: 500,
                        decoration: const InputDecoration(labelText: 'Notes (optional)', helperText: 'Leave out student details.')),
                    FilledButton(
                      onPressed: _busy || shiftId == null ? null : () {
                        final notes = _notes.text.trim();
                        _run(() => api.post('/api/transport/routes/$_handoffRoute/substitute-handoff',
                            {'shiftId': shiftId, if (notes.isNotEmpty) 'notes': notes}),
                            'Handoff created.', 'Couldn’t create the handoff. Try again.');
                      },
                      child: const Text('Create handoff'),
                    ),
                  ],
                ],
                if (d.handoffs.isEmpty) const EmptyState('No handoffs yet.'),
                for (final h in d.handoffs) ...[
                  const Divider(),
                  Text(labels[h['route_id']] ?? 'Route unavailable'),
                  Text('${h['service_date']} · ${names[h['substitute_user_id']] ?? 'Driver unavailable'} · ${h['status']}'),
                  if (h['status'] == 'active')
                    Wrap(spacing: 8, children: [
                      for (final status in ['ended', 'revoked'])
                        OutlinedButton(
                          onPressed: _busy ? null : () => _run(
                              () => api.post('/api/transport/substitute-handoffs/${h['id']}/end', {'status': status}),
                              'Handoff $status.', 'Couldn’t close the handoff. Try again.'),
                          child: Text(status == 'ended' ? 'End handoff' : 'Revoke handoff'),
                        ),
                    ]),
                ],
              ]),
          ]);
        },
      ),
    );
  }
}
