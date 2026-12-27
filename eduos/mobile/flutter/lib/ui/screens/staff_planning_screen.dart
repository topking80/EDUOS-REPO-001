import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

// Staff shifts and daily checklists on the phone (src/staff-management-routes.js and
// src/staff-daily-workspace-routes.js). Leaders schedule and cancel shifts and add or stop
// checklists; staff tick items off. The API decides who may; writes are never queued offline.
const _leaders = {'superintendent', 'it_admin', 'principal', 'vice_principal'};
const _staff = {..._leaders, 'counselor', 'nurse', 'maintenance', 'lunch_staff', 'librarian', 'driver', 'school_secretary'};
const _departments = {
  'instruction': 'Instruction', 'library': 'Library', 'meal_service': 'Lunchroom', 'transport': 'Transport',
  'facilities': 'Facilities', 'health_office': 'Health office', 'counseling': 'Counseling', 'administration': 'Administration', 'other': 'Other',
};
const _areas = {
  'general': 'All staff', 'library': 'Library', 'meal_service': 'Lunchroom', 'transport': 'Transport',
  'facilities': 'Facilities', 'health_office': 'Health office', 'counseling': 'Counseling',
};

/// The way in from Staffing. Teachers tick their checklists off under School day instead.
class StaffPlanningEntry extends StatelessWidget {
  const StaffPlanningEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final role = AppScope.of(context).me?.role;
    if (!_staff.contains(role)) return const SizedBox.shrink();
    return SectionCard(title: 'Shifts and daily checklists', children: [
      Text(_leaders.contains(role)
          ? 'Schedule staff shifts and keep the checklists staff tick off each day.'
          : 'Tick off the checklists your school keeps each day.'),
      const SizedBox(height: 8),
      FilledButton.tonalIcon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
          builder: (_) => Scaffold(appBar: AppBar(title: const Text('Shifts and checklists')), body: const StaffPlanningScreen()),
        )),
        icon: const Icon(Icons.checklist),
        label: const Text('Open shifts and checklists'),
      ),
    ]);
  }
}

class StaffPlanningScreen extends StatefulWidget {
  const StaffPlanningScreen({super.key});

  @override
  State<StaffPlanningScreen> createState() => _StaffPlanningScreenState();
}

class _StaffPlanningScreenState extends State<StaffPlanningScreen> {
  Key _key = UniqueKey();
  late DateTime _day = _today;
  TimeOfDay _start = const TimeOfDay(hour: 8, minute: 0), _end = const TimeOfDay(hour: 9, minute: 0);
  String _dept = 'instruction', _area = 'general';
  String? _person, _school;
  final _assignment = TextEditingController(), _title = TextEditingController(), _items = TextEditingController();
  bool _busy = false;

  DateTime get _today => DateUtils.dateOnly(DateTime.now());

  @override
  void dispose() {
    _assignment.dispose();
    _title.dispose();
    _items.dispose();
    super.dispose();
  }

  /// Sends one write; true only when the server accepted it. One at a time.
  Future<bool> _post(String path, Map<String, Object?> body, String done, String failed) async {
    if (_busy) return false;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return true;
      toast(context, done);
      setState(() => _key = UniqueKey());
      return true;
    } on ApiException catch (e) {
      if (mounted) {
        toast(
            context,
            switch (e.error) {
              _ when e.isOffline => 'You\'re offline. This needs a connection.',
              'staff_member_not_active_in_school' => 'That person isn\'t active staff at this school.',
              'shift_not_found' => 'That shift was already cancelled or finished.',
              _ => failed,
            });
      }
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pickTime(TimeOfDay current, ValueChanged<TimeOfDay> set) async {
    final t = await showTimePicker(context: context, initialTime: current);
    if (t != null && mounted) setState(() => set(t));
  }

  Future<void> _addShift() async {
    if (_assignment.text.trim().isEmpty) return toast(context, 'Say what the shift is for.');
    if (_end.hour * 60 + _end.minute <= _start.hour * 60 + _start.minute) return toast(context, 'The end time must be after the start time.');
    String iso(TimeOfDay t) => DateTime(_day.year, _day.month, _day.day, t.hour, t.minute).toUtc().toIso8601String();
    final day = '${_day.year}-${'${_day.month}'.padLeft(2, '0')}-${'${_day.day}'.padLeft(2, '0')}';
    final ok = await _post(
        '/api/staff-management/shifts',
        {
          'staffUserId': _person, 'shiftDate': day, 'startsAt': iso(_start), 'endsAt': iso(_end),
          'department': _dept, 'assignment': _assignment.text.trim(), if (_school != null) 'schoolId': _school,
        },
        'Shift scheduled.',
        'Couldn\'t schedule the shift.');
    if (ok) _assignment.clear();
  }

  Future<void> _addChecklist() async {
    final lines = _items.text.split('\n').map((x) => x.trim()).where((x) => x.isNotEmpty).toList();
    if (_title.text.trim().isEmpty || lines.isEmpty) return toast(context, 'Give the checklist a name and at least one item.');
    if (lines.length > 50 || lines.any((x) => x.length > 240)) return toast(context, 'Use up to 50 items of up to 240 characters each.');
    final ok = await _post('/api/staff-workspace/checklists', {'title': _title.text.trim(), 'domain': _area, 'cadence': 'daily', 'items': lines},
        'Daily checklist added.', 'Couldn\'t add the checklist.');
    if (ok) {
      _title.clear();
      _items.clear();
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final lead = _leaders.contains(app.me?.role), district = lead && app.me?.schoolId == null;
    return Loader<(Json, Json, List<Json>)>(
      key: _key,
      load: () async => (
        obj((await app.api.get('/api/staff-management'))['data']),
        obj((await app.api.get('/api/staff-workspace'))['data']),
        district ? objs((await app.api.get('/api/schools'))['data']).where((x) => x['status'] != 'inactive').toList() : const <Json>[],
      ),
      builder: (context, loaded, _) {
        final (staffing, workspace, schools) = loaded;
        final people = objs(staffing['people']).where((p) => !district || p['school_id'] == _school).toList();
        final shifts = objs(staffing['shifts']);
        final lists = <String, List<Json>>{};
        for (final x in objs(workspace['checklists'])) {
          lists.putIfAbsent(str(x['id']), () => []).add(x);
        }
        return ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(title: 'Upcoming shifts', children: [
            if (shifts.isEmpty) const EmptyState('No shifts scheduled in the next 30 days.'),
            for (final x in shifts) ...[
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(x['display_name'], 'Staff member'), style: const TextStyle(fontWeight: FontWeight.w600)),
                subtitle: Text('${fmtDay(date(x['shift_date']))} · ${fmtTime(date(x['starts_at']))}–${fmtTime(date(x['ends_at']))}\n${str(x['assignment'])}'),
                isThreeLine: true,
                trailing: StatusChip(str(x['status'])),
              ),
              if (lead && const {'scheduled', 'confirmed'}.contains(x['status']))
                Align(
                  alignment: Alignment.centerLeft,
                  child: OutlinedButton(
                    onPressed: _busy ? null : () => _post('/api/staff-management/shifts/${x['id']}/cancel', const {}, 'Shift cancelled.', 'Couldn\'t cancel the shift.'),
                    child: Text('Cancel shift', semanticsLabel: 'Cancel shift for ${str(x['display_name'], 'staff member')}, ${str(x['assignment'])}'),
                  ),
                ),
            ],
          ]),
          if (lead)
            SectionCard(title: 'Schedule a shift', children: [
              if (district)
                DropdownButtonFormField<String>(
                  initialValue: _school,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'School'),
                  items: [for (final x in schools) DropdownMenuItem(value: str(x['id']), child: Text(str(x['name'])))],
                  onChanged: (v) => setState(() {
                    _school = v;
                    _person = null;
                  }),
                ),
              DropdownButtonFormField<String>(
                key: ValueKey('staff-$_school'), // a new school starts with nobody chosen
                initialValue: people.any((p) => p['user_id'] == _person) ? _person : null,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'Staff member'),
                items: [
                  for (final p in people)
                    DropdownMenuItem(value: str(p['user_id']), child: Text('${str(p['display_name'], 'Staff member')} · ${str(p['role']).replaceAll('_', ' ')}')),
                ],
                onChanged: (v) => setState(() => _person = v),
              ),
              Wrap(spacing: 8, runSpacing: 8, children: [
                OutlinedButton.icon(
                  icon: const Icon(Icons.event),
                  label: Text('Date: ${fmtDay(_day)}'),
                  onPressed: () async {
                    final d = await showDatePicker(context: context, initialDate: _day, firstDate: _today, lastDate: _today.add(const Duration(days: 365)));
                    if (d != null && mounted) setState(() => _day = d);
                  },
                ),
                OutlinedButton(onPressed: () => _pickTime(_start, (v) => _start = v), child: Text('From ${_start.format(context)}')),
                OutlinedButton(onPressed: () => _pickTime(_end, (v) => _end = v), child: Text('To ${_end.format(context)}')),
              ]),
              DropdownButtonFormField<String>(
                initialValue: _dept,
                decoration: const InputDecoration(labelText: 'Department'),
                items: [for (final e in _departments.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                onChanged: (v) => setState(() => _dept = v ?? _dept),
              ),
              TextField(controller: _assignment, maxLength: 240, decoration: const InputDecoration(labelText: 'Assignment (e.g. Morning library duty)', counterText: '')),
              const Text('The staff member sees it on Staffing. EduOS doesn\'t send them a notice.'),
              FilledButton(onPressed: _busy || _person == null ? null : _addShift, child: const Text('Schedule shift')),
            ]),
          SectionCard(title: 'Daily checklists', children: [
            if (lists.isEmpty) const EmptyState('No daily checklists.'),
            for (final rows in lists.values) ...[
              Semantics(header: true, child: Text(str(rows.first['title']), style: Theme.of(context).textTheme.titleMedium)),
              for (final x in rows)
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(x['label'])),
                  value: x['completed_at'] != null,
                  onChanged: _busy || x['completed_at'] != null
                      ? null
                      : (_) => _post('/api/staff-workspace/checklists/${x['item_id']}/complete', const {}, 'Checklist item completed.', 'Couldn\'t complete that item.'),
                ),
              if (lead)
                Align(
                  alignment: Alignment.centerLeft,
                  child: OutlinedButton(
                    onPressed: _busy
                        ? null
                        : () => _post('/api/staff-workspace/checklists/${rows.first['id']}/retire', const {}, 'Checklist stopped.', 'Couldn\'t stop the checklist.'),
                    child: Text('Stop using', semanticsLabel: 'Stop using ${str(rows.first['title'])}'),
                  ),
                ),
            ],
          ]),
          // A checklist belongs to one school, so a district-level leader has no form here.
          if (lead && !district)
            SectionCard(title: 'Add a daily checklist', children: [
              TextField(controller: _title, maxLength: 180, decoration: const InputDecoration(labelText: 'Checklist name', counterText: '')),
              DropdownButtonFormField<String>(
                initialValue: _area,
                decoration: const InputDecoration(labelText: 'Area'),
                items: [for (final e in _areas.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                onChanged: (v) => setState(() => _area = v ?? _area),
              ),
              TextField(controller: _items, minLines: 3, maxLines: 8, decoration: const InputDecoration(labelText: 'Items, one on each line')),
              const Text('Everyone on staff at your school can see it, and it starts fresh each day. Don\'t name students.'),
              FilledButton(onPressed: _busy ? null : _addChecklist, child: const Text('Add checklist')),
            ]),
        ]);
      },
    );
  }
}
