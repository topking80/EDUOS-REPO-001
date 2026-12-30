import 'dart:async';

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _leadRoles = {
  'superintendent',
  'it_admin',
  'principal',
  'vice_principal'
};
const _coverageRoles = [
  'teacher',
  'aide',
  'nurse',
  'bus_driver',
  'office_staff'
];

class SubstituteCoverageScreen extends StatefulWidget {
  const SubstituteCoverageScreen({super.key});

  @override
  State<SubstituteCoverageScreen> createState() =>
      _SubstituteCoverageScreenState();
}

class _SubstituteCoverageScreenState extends State<SubstituteCoverageScreen> {
  int _reload = 0;
  DateTime _day =
      DateUtils.dateOnly(DateTime.now().add(const Duration(days: 1)));
  String _window = 'full_day', _role = 'teacher';
  String? _school;
  String? _absentUser;
  TimeOfDay _customStart = const TimeOfDay(hour: 8, minute: 0),
      _customEnd = const TimeOfDay(hour: 15, minute: 0);
  final _location = TextEditingController(), _notes = TextEditingController();
  bool _busy = false;
  Timer? _clock;

  @override
  void initState() {
    super.initState();
    _clock = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _clock?.cancel();
    _location.dispose();
    _notes.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    if (mounted) setState(() => _reload++);
  }

  Future<void> _write(
      String path, Map<String, Object?> body, String success) async {
    if (_busy) return;
    setState(() => _busy = true);
    final api = AppScope.read(context).api;
    const shifts = '/api/substitute-coverage/shifts';
    final request = path == shifts;
    try {
      // A request whose reply was lost keeps its key, so sending it again opens one shift.
      final r = await api.post(path, body, request ? api.keyFor(path, body) : null);
      if (request) api.answered(path, body);
      // After a cancel, the same request is a new one.
      if (path.endsWith('/cancel')) api.forget(shifts);
      if (!mounted) return;
      toast(
          context,
          request && obj(r.data)['duplicate'] == true
              ? 'That request had already been received. Check the list, and send it again if you still need it.'
              : success);
      await _refresh();
    } on ApiException catch (e) {
      if (!mounted) return;
      // No answer, or a server error, can come after the change was saved.
      toast(
          context,
          e.isOffline || e.status >= 500
              ? 'We couldn\'t confirm that change. Check the list before trying again.'
              : switch (e.error) {
            'shift_not_open' => 'Someone already took this shift.',
            'substitute_double_booked' =>
              'You already have a shift at that time.',
            'shift_not_completable' => 'This shift is not ready to complete.',
            'shift_not_submittable' => 'This shift was already sent or closed.',
            _ => 'Could not update coverage.',
          });
      await _refresh();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context),
        me = app.me!,
        lead = _leadRoles.contains(me.role);
    final district =
        {'superintendent', 'it_admin'}.contains(me.role) && me.schoolId == null;
    return Scaffold(
      appBar: AppBar(title: const Text('Substitute coverage')),
      body: Loader<
          (
            List<Json>,
            List<Json>,
            List<Json>,
            List<Json>,
            List<Json>,
            List<Json>
          )>(
        key: ValueKey(_reload),
        load: () async {
          final api = app.api;
          final mine = objs((await api
              .get('/api/substitute-coverage/shifts?mode=all'))['data']);
          final open = objs((await api
              .get('/api/substitute-coverage/shifts?mode=open'))['data']);
          final assigned = objs((await api
              .get('/api/substitute-coverage/shifts?mode=mine'))['data']);
          final pool = lead
              ? objs((await api.get('/api/substitute-coverage/pool'))['data'])
              : <Json>[];
          final staff = lead
              ? objs((await api.get('/api/substitute-coverage/staff'))['data'])
              : <Json>[];
          final schools = district
              ? objs((await api.get('/api/schools'))['data'])
                  .where((x) => x['status'] != 'inactive')
                  .toList()
              : <Json>[];
          return (mine, open, assigned, pool, staff, schools);
        },
        builder: (context, data, _) {
          final (mine, open, assigned, pool, staff, schools) = data;
          final requests = mine
              .where((x) =>
                  x['absentUserId'] == me.userId ||
                  x['requestedBy'] == me.userId)
              .toList();
          final requestIds = requests.map((x) => x['id']).toSet();
          final assignedOnly =
              assigned.where((x) => !requestIds.contains(x['id'])).toList();
          final requestAndAssignedIds = {
            ...requestIds,
            ...assignedOnly.map((x) => x['id'])
          };
          final openOnly = open
              .where((x) => !requestAndAssignedIds.contains(x['id']))
              .toList();
          final schoolOptions = schools;
          final schoolId = district ? _school : me.schoolId;
          List<Json> eligible(Json shift) => pool
              .where((p) =>
                  p['status'] == 'active' &&
                  p['clearanceVerified'] == true &&
                  (p['coverageRoles'] as List? ?? const [])
                      .contains(shift['roleNeeded']) &&
                  (p['schoolIds'] == null ||
                      (p['schoolIds'] as List).contains(shift['schoolId'])) &&
                  p['userId'] != shift['absentUserId'])
              .toList();
          Widget shiftCard(Json x,
              {bool isOpen = false,
              bool isMine = false,
              bool isRequest = false}) {
            final ends = date(x['endsAt']), starts = date(x['startsAt']);
            final available = ends != null && !ends.isAfter(DateTime.now());
            final canRelease = starts != null &&
                starts.isAfter(DateTime.now()) &&
                ['claimed', 'assigned'].contains(x['status']);
            final options = eligible(x);
            return Card(
                key: ValueKey('coverage-${x['id']}'),
                child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                              '${str(x['roleNeeded']).replaceAll('_', ' ')} · ${str(x['shiftWindow']).replaceAll('_', ' ')}',
                              style: Theme.of(context).textTheme.titleMedium),
                          Text(
                              '${fmtDay(date(x['shiftDate']))} · ${fmtTime(wallTime(x['startsLocal']) ?? starts)}–${fmtTime(wallTime(x['endsLocal']) ?? ends)}${strOrNull(x['locationLabel']) != null ? ' · ${str(x['locationLabel'])}' : ''}'),
                          if (strOrNull(x['handoffNotes']) != null)
                            Text(str(x['handoffNotes'])),
                          if (x['status'] != null) StatusChip(str(x['status'])),
                          if (!lead && x['status'] == 'submitted')
                            const Text(
                                'Awaiting completion by the school office'),
                          Wrap(spacing: 8, children: [
                            if (isOpen)
                              FilledButton(
                                  onPressed: _busy
                                      ? null
                                      : () => _write(
                                          '/api/substitute-coverage/shifts/${x['id']}/claim',
                                          const {},
                                          'Shift claimed.'),
                                  child: const Text('Claim')),
                            if (isMine && canRelease)
                              OutlinedButton(
                                  onPressed: _busy
                                      ? null
                                      : () => _write(
                                          '/api/substitute-coverage/shifts/${x['id']}/release',
                                          const {},
                                          'Shift released.'),
                                  child: const Text('Release')),
                            if (isMine &&
                                available &&
                                ['claimed', 'assigned'].contains(x['status']))
                              FilledButton(
                                  onPressed: _busy
                                      ? null
                                      : () => _write(
                                          '/api/substitute-coverage/shifts/${x['id']}/submit',
                                          const {},
                                          'Shift sent to the school office to confirm.'),
                                  child: const Text('Mark as done')),
                            if (isRequest && x['status'] == 'open')
                              OutlinedButton(
                                  onPressed: _busy
                                      ? null
                                      : () => _write(
                                          '/api/substitute-coverage/shifts/${x['id']}/cancel',
                                          const {},
                                          'Request cancelled.'),
                                  child: const Text('Cancel')),
                            if (lead && x['status'] == 'open')
                              DropdownButton<String>(
                                  hint: const Text('Assign substitute'),
                                  items: [
                                    for (final p in options)
                                      DropdownMenuItem(
                                          value: str(p['userId']),
                                          child: Text(str(
                                              staff
                                                  .where((member) =>
                                                      member['userId'] ==
                                                      p['userId'])
                                                  .firstOrNull?['displayName'],
                                              'Staff member')))
                                  ],
                                  onChanged: _busy
                                      ? null
                                      : (id) {
                                          if (id != null) {
                                            _write(
                                                '/api/substitute-coverage/shifts/${x['id']}/assign',
                                                {'substituteUserId': id},
                                                'Shift assigned.');
                                          }
                                        }),
                            if (lead &&
                                !['submitted', 'cancelled', 'completed']
                                    .contains(x['status']))
                              OutlinedButton(
                                  onPressed: _busy
                                      ? null
                                      : () => _write(
                                          '/api/substitute-coverage/shifts/${x['id']}/cancel',
                                          const {},
                                          'Shift cancelled.'),
                                  child: const Text('Cancel')),
                            if (lead &&
                                ['claimed', 'assigned', 'submitted']
                                    .contains(x['status']))
                              FilledButton.tonal(
                                  onPressed: _busy || !available
                                      ? null
                                      : () => _write(
                                          '/api/substitute-coverage/shifts/${x['id']}/complete',
                                          const {},
                                          'Shift completed.'),
                                  child: const Text('Complete')),
                            if (lead &&
                                ['claimed', 'assigned'].contains(x['status']) &&
                                !available)
                              const Text('Complete after the shift ends.'),
                          ]),
                        ])));
          }

          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(
                title: lead
                    ? 'Request coverage for staff'
                    : 'Request coverage for myself',
                children: [
                  if (district)
                    DropdownButtonFormField<String>(
                        initialValue: _school,
                        decoration: const InputDecoration(labelText: 'School'),
                        items: [
                          for (final s in schoolOptions)
                            DropdownMenuItem(
                                value: str(s['id']),
                                child: Text(str(s['name'])))
                        ],
                        onChanged: (v) => setState(() {
                              _school = v;
                              _absentUser = null;
                            })),
                  if (lead)
                    DropdownButtonFormField<String>(
                        initialValue: _absentUser,
                        decoration:
                            const InputDecoration(labelText: 'Staff member'),
                        items: [
                          for (final p
                              in staff.where((p) => p['schoolId'] == schoolId))
                            DropdownMenuItem(
                                value: str(p['userId']),
                                child: Text(
                                    '${str(p['displayName'])} · ${str(p['role']).replaceAll('_', ' ')}'))
                        ],
                        onChanged: (v) => setState(() => _absentUser = v)),
                  OutlinedButton.icon(
                      onPressed: () async {
                        final v = await showDatePicker(
                            context: context,
                            initialDate: _day,
                            firstDate: DateUtils.dateOnly(DateTime.now()),
                            lastDate:
                                DateTime.now().add(const Duration(days: 180)));
                        if (v != null) setState(() => _day = v);
                      },
                      icon: const Icon(Icons.event),
                      label: Text('Date: ${fmtDay(_day)}')),
                  DropdownButtonFormField<String>(
                      initialValue: _window,
                      decoration:
                          const InputDecoration(labelText: 'Shift window'),
                      items: [
                        for (final v in [
                          'full_day',
                          'morning',
                          'afternoon',
                          'custom'
                        ])
                          DropdownMenuItem(
                              value: v, child: Text(v.replaceAll('_', ' ')))
                      ],
                      onChanged: (v) => setState(() => _window = v ?? _window)),
                  if (_window == 'custom')
                    Wrap(spacing: 8, children: [
                      OutlinedButton(
                          onPressed: () async {
                            final v = await showTimePicker(
                                context: context, initialTime: _customStart);
                            if (v != null) setState(() => _customStart = v);
                          },
                          child:
                              Text('Start: ${_customStart.format(context)}')),
                      OutlinedButton(
                          onPressed: () async {
                            final v = await showTimePicker(
                                context: context, initialTime: _customEnd);
                            if (v != null) setState(() => _customEnd = v);
                          },
                          child: Text('End: ${_customEnd.format(context)}')),
                    ]),
                  DropdownButtonFormField<String>(
                      initialValue: _role,
                      decoration:
                          const InputDecoration(labelText: 'Role needed'),
                      items: [
                        for (final v in _coverageRoles)
                          DropdownMenuItem(
                              value: v, child: Text(v.replaceAll('_', ' ')))
                      ],
                      onChanged: (v) => setState(() => _role = v ?? _role)),
                  TextField(
                      controller: _location,
                      decoration: const InputDecoration(
                          labelText: 'Location (optional)')),
                  TextField(
                      controller: _notes,
                      maxLines: 3,
                      decoration: const InputDecoration(
                          labelText:
                              'Handoff notes (no student health, IEP, or discipline details)')),
                  FilledButton(
                      onPressed: _busy || (district && schoolId == null)
                          ? null
                          : () {
                              if (lead && _absentUser == null) {
                                toast(context, 'Choose a staff member.');
                                return;
                              }
                              _write(
                                  '/api/substitute-coverage/shifts',
                                  {
                                    if (schoolId != null) 'schoolId': schoolId,
                                    'absentUserId':
                                        lead ? _absentUser! : me.userId,
                                    'shiftDate': isoDate(_day),
                                    'shiftWindow': _window,
                                    if (_window == 'custom')
                                      'startTime':
                                          '${_customStart.hour.toString().padLeft(2, '0')}:${_customStart.minute.toString().padLeft(2, '0')}',
                                    if (_window == 'custom')
                                      'endTime':
                                          '${_customEnd.hour.toString().padLeft(2, '0')}:${_customEnd.minute.toString().padLeft(2, '0')}',
                                    'roleNeeded': _role,
                                    if (_location.text.trim().isNotEmpty)
                                      'locationLabel': _location.text.trim(),
                                    if (_notes.text.trim().isNotEmpty)
                                      'handoffNotes': _notes.text.trim()
                                  },
                                  'Coverage requested.');
                            },
                      child: const Text('Request coverage')),
                ]),
            if (lead)
              SectionCard(title: 'All shifts', children: [
                if (mine.isEmpty) const EmptyState('No shifts.'),
                for (final x in mine) shiftCard(x)
              ]),
            if (!lead && openOnly.isNotEmpty)
              SectionCard(title: 'Open shifts', children: [
                for (final x in openOnly) shiftCard(x, isOpen: true)
              ]),
            if (!lead)
              SectionCard(title: 'My coverage requests', children: [
                if (requests.isEmpty) const EmptyState('No coverage requests.'),
                for (final x in requests) shiftCard(x, isRequest: true)
              ]),
            if (!lead)
              SectionCard(title: 'My assigned shifts', children: [
                if (assignedOnly.isEmpty)
                  const EmptyState('No assigned shifts.'),
                for (final x in assignedOnly) shiftCard(x, isMine: true)
              ]),
            if (lead)
              SectionCard(title: 'Substitute pool', children: [
                if (pool.isEmpty)
                  const EmptyState('Manage pool membership on the web.'),
                for (final p in pool)
                  ListTile(
                      title: Text(str(
                          staff
                              .where((s) => s['userId'] == p['userId'])
                              .firstOrNull?['displayName'],
                          'Staff member')),
                      subtitle: Text(
                          '${(p['coverageRoles'] as List? ?? const []).join(', ')} · ${str(p['status'])} · ${p['clearanceVerified'] == true ? 'clearance verified' : 'clearance not verified'}'))
              ]),
          ]);
        },
      ),
    );
  }
}
