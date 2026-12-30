import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

// APP-13 (backlog 1.3). The API owns the role and school checks; these sets only
// decide which controls to show. A vice principal signs in with the principal's
// role; the sets name vice_principal only to match the API's own lists.
const facilityPlanningRoles = {'principal', 'vice_principal', 'maintenance', 'superintendent', 'it_admin'};
const _inspectors = {'principal', 'maintenance'};
const _scheduleLeads = {'principal', 'vice_principal'};
const _district = {'superintendent', 'it_admin'};
const _priorities = <String, String>{'normal': 'Normal', 'low': 'Low', 'high': 'High', 'urgent': 'Urgent'};
const _kinds = <String, String>{
  'repair': 'Repair',
  'cleaning': 'Cleaning',
  'safety_hazard': 'Safety hazard',
  'setup': 'Setup',
  'other': 'Other',
};
const _cadences = <String, String>{'daily': 'Every day', 'weekly': 'Every week', 'monthly': 'Every month'};

/// Facilities inspections and preventive-maintenance schedules. A "needs work"
/// inspection opens a work order. Each due schedule becomes a work order when a
/// school lead creates them; nothing runs in the background.
class FacilityInspectionsScreen extends StatefulWidget {
  const FacilityInspectionsScreen({super.key});

  @override
  State<FacilityInspectionsScreen> createState() => _FacilityInspectionsScreenState();
}

class _FacilityInspectionsScreenState extends State<FacilityInspectionsScreen> {
  Key _key = UniqueKey();
  final _area = TextEditingController();
  final _note = TextEditingController();
  final _job = TextEditingController();
  String _result = 'pass';
  String _workPriority = 'normal';
  String _kind = 'repair';
  String _cadence = 'monthly';
  String _priority = 'normal';
  DateTime _first = DateTime.now();
  bool _busy = false;

  String? get _role => AppScope.read(context).me?.role;

  @override
  void dispose() {
    _area.dispose();
    _note.dispose();
    _job.dispose();
    super.dispose();
  }

  /// With no answer, or a server error, it may have been saved: say so and reload.
  /// [onUnconfirmed] empties a form that would add a second record if sent again.
  Future<WriteResult?> _send(String path, Map<String, Object?> body, String failure, {VoidCallback? onUnconfirmed}) async {
    if (_busy) return null;
    setState(() => _busy = true);
    try {
      final res = await AppScope.read(context).api.post(path, body);
      if (mounted) setState(() => _key = UniqueKey());
      return res;
    } on ApiException catch (e) {
      if (!mounted) return null;
      if (e.isOffline || e.status >= 500) {
        toast(context, 'We couldn\'t confirm that was saved. Check the list before trying again.');
        onUnconfirmed?.call();
        setState(() => _key = UniqueKey());
      } else {
        toast(context, failure);
      }
      return null;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _record() async {
    final area = _area.text.trim(), note = _note.text.trim(), work = _result == 'needs_work';
    if (area.isEmpty) {
      toast(context, 'Add the area you checked.');
      return;
    }
    final res = await _send('/api/facilities/inspections', {
      'area': area,
      'result': _result,
      if (note.isNotEmpty) 'note': note,
      if (work) 'priority': _workPriority,
    }, 'Couldn\'t record that inspection.', onUnconfirmed: () {
      _area.clear();
      _note.clear();
    });
    if (res == null || !mounted) return;
    toast(context, work ? 'Inspection recorded. A work order is open for it.' : 'Inspection recorded.');
    _area.clear();
    _note.clear();
    setState(() => _result = 'pass');
  }

  Future<void> _addSchedule() async {
    final job = _job.text.trim();
    if (job.isEmpty) {
      toast(context, 'Add the job.');
      return;
    }
    final res = await _send('/api/school-operations/schedules', {
      'domain': 'facilities',
      'kind': _kind,
      'summary': job,
      'cadence': _cadence,
      'priority': _priority,
      'nextRunAt': DateTime(_first.year, _first.month, _first.day, 7).toUtc().toIso8601String(),
    }, 'Couldn\'t add that schedule.', onUnconfirmed: _job.clear);
    if (res == null || !mounted) return;
    toast(context, 'Schedule added.');
    _job.clear();
  }

  Future<void> _setActive(Json schedule, bool active) async {
    final res = await _send('/api/school-operations/schedules/${schedule['id']}/active', {'active': active},
        'Couldn\'t change that schedule.');
    if (res != null && mounted) toast(context, active ? 'Schedule resumed.' : 'Schedule paused.');
  }

  Future<void> _runDue() async {
    final ok = await confirm(context,
        title: 'Create the work orders that are due?',
        text: 'Every schedule at your school that\'s due, in every area, becomes an open work order.',
        action: 'Create work orders');
    if (!ok || !mounted) return;
    final res = await _send('/api/school-operations/schedules/run-due', {}, 'Couldn\'t create the work orders.');
    if (res == null || !mounted) return;
    final n = integer(obj(res.data)['generatedCount']);
    toast(context, n == 0 ? 'Nothing is due yet.' : '$n ${n == 1 ? 'work order' : 'work orders'} created.');
  }

  Future<void> _pickFirst() async {
    final now = DateTime.now();
    final d = await showDatePicker(context: context, initialDate: _first, firstDate: now.subtract(const Duration(days: 1)), lastDate: now.add(const Duration(days: 366)));
    if (d != null && mounted) setState(() => _first = d);
  }

  Future<_Data> _load() async {
    final api = AppScope.read(context).api, role = _role;
    final district = _district.contains(role);
    final none = Future<Json?>.value(null);
    final reads = await Future.wait(<Future<Json?>>[
      district || _inspectors.contains(role) ? api.get('/api/facilities/inspections') : none,
      district || _scheduleLeads.contains(role) ? api.get('/api/school-operations/schedules') : none,
      district ? api.get('/api/schools') : none,
    ]);
    return _Data(
      reads[0] == null ? null : objs(reads[0]!['data']),
      reads[1] == null ? null : objs(reads[1]!['data']).where((x) => x['domain'] == 'facilities').toList(),
      {for (final s in objs(reads[2]?['data'])) str(s['id']): str(s['name'])},
    );
  }

  @override
  Widget build(BuildContext context) {
    final role = AppScope.of(context).me?.role;
    final district = _district.contains(role);
    return Scaffold(
      appBar: AppBar(title: const Text('Inspections and maintenance')),
      body: Loader<_Data>(
        key: _key,
        load: _load,
        builder: (context, d, _) => ListView(padding: const EdgeInsets.all(16), children: [
          if (d.inspections != null) ..._inspectionCards(d, role, district),
          if (d.schedules != null) ..._scheduleCards(d, role, district),
        ]),
      ),
    );
  }

  List<Widget> _inspectionCards(_Data d, String? role, bool district) => [
        if (_inspectors.contains(role))
          SectionCard(title: 'Record an inspection', children: [
            const Text('Record a check of an area. Needs work opens a facilities work order.'),
            TextField(controller: _area, maxLength: 120, decoration: const InputDecoration(labelText: 'Area checked, like Gym or Room 12')),
            DropdownButtonFormField<String>(
              initialValue: _result,
              decoration: const InputDecoration(labelText: 'Result'),
              items: const [DropdownMenuItem(value: 'pass', child: Text('Pass')), DropdownMenuItem(value: 'needs_work', child: Text('Needs work'))],
              onChanged: _busy ? null : (v) => setState(() => _result = v ?? _result),
            ),
            if (_result == 'needs_work')
              DropdownButtonFormField<String>(
                initialValue: _workPriority,
                decoration: const InputDecoration(labelText: 'Work order priority'),
                items: [for (final e in _priorities.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                onChanged: _busy ? null : (v) => setState(() => _workPriority = v ?? _workPriority),
              ),
            TextField(controller: _note, maxLength: 500, maxLines: 2, decoration: const InputDecoration(labelText: 'Note (optional)')),
            FilledButton(onPressed: _busy ? null : _record, child: const Text('Record inspection')),
          ]),
        SectionCard(title: 'Facilities inspections', children: [
          if (district) const Text('Every school\'s recent checks. School staff record them.'),
          if (d.inspections!.isEmpty) const EmptyState('No inspections recorded yet.'),
          for (final i in d.inspections!)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(str(i['area'])),
              subtitle: Text([
                fmtDay(DateTime.tryParse(str(i['inspected_on']))),
                if (district && d.schools[str(i['school_id'])] != null) d.schools[str(i['school_id'])]!,
                if (strOrNull(i['work_id']) != null) 'Work order opened',
                if (strOrNull(i['note']) != null) str(i['note']),
              ].join(' · ')),
              trailing: StatusChip(str(i['result']),
                  text: i['result'] == 'pass' ? 'Pass' : 'Needs work', tone: i['result'] == 'pass' ? ChipTone.good : ChipTone.bad),
            ),
        ]),
      ];

  List<Widget> _scheduleCards(_Data d, String? role, bool district) {
    final lead = _scheduleLeads.contains(role);
    return [
      if (lead)
        SectionCard(title: 'Add a maintenance schedule', children: [
          const Text('Repeating facilities jobs. When one is due, its work order opens within the hour, or now with Create due work orders.'),
          TextField(controller: _job, maxLength: 300, decoration: const InputDecoration(labelText: 'Job, like Change HVAC filters')),
          DropdownButtonFormField<String>(
            initialValue: _kind,
            decoration: const InputDecoration(labelText: 'Kind'),
            items: [for (final e in _kinds.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
            onChanged: _busy ? null : (v) => setState(() => _kind = v ?? _kind),
          ),
          DropdownButtonFormField<String>(
            initialValue: _cadence,
            decoration: const InputDecoration(labelText: 'How often'),
            items: [for (final e in _cadences.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
            onChanged: _busy ? null : (v) => setState(() => _cadence = v ?? _cadence),
          ),
          DropdownButtonFormField<String>(
            initialValue: _priority,
            decoration: const InputDecoration(labelText: 'Priority'),
            items: [for (final e in _priorities.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
            onChanged: _busy ? null : (v) => setState(() => _priority = v ?? _priority),
          ),
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('First due'),
            subtitle: Text(fmtDay(_first)),
            trailing: const Icon(Icons.calendar_today_outlined),
            onTap: _busy ? null : _pickFirst,
          ),
          FilledButton(onPressed: _busy ? null : _addSchedule, child: const Text('Add schedule')),
        ]),
      SectionCard(title: 'Preventive maintenance', children: [
        if (district) const Text('Every school\'s repeating facilities jobs. School leads keep them.'),
        if (lead) OutlinedButton(onPressed: _busy ? null : _runDue, child: const Text('Create due work orders')),
        if (d.schedules!.isEmpty) const EmptyState('No maintenance schedules yet.'),
        for (final x in d.schedules!) ...[
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(str(x['summary'])),
            subtitle: Text([
              _cadences[str(x['cadence'])] ?? str(x['cadence']),
              _kinds[str(x['kind'])] ?? str(x['kind']),
              _priorities[str(x['priority'])] ?? str(x['priority']),
              if (x['active'] == true) 'next ${fmtDay(DateTime.tryParse(str(x['next_run_at']))?.toLocal())}',
              if (district && d.schools[str(x['school_id'])] != null) d.schools[str(x['school_id'])]!,
            ].join(' · ')),
            trailing: StatusChip(x['active'] == true ? 'active' : 'paused',
                text: x['active'] == true ? 'Active' : 'Paused', tone: x['active'] == true ? ChipTone.good : ChipTone.waiting),
          ),
          if (lead)
            Align(
              alignment: Alignment.centerRight,
              child: OutlinedButton(
                onPressed: _busy ? null : () => _setActive(x, x['active'] != true),
                child: Text(x['active'] == true ? 'Pause' : 'Resume'),
              ),
            ),
        ],
      ]),
    ];
  }
}

class _Data {
  const _Data(this.inspections, this.schedules, this.schools);
  final List<Json>? inspections;
  final List<Json>? schedules;
  final Map<String, String> schools;
}
