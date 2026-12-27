import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'readiness_screen.dart';
import 'support_plan_measures.dart';
import 'wellbeing_screens.dart';

const _planNext = <String, List<String>>{
  'draft': ['active', 'closed'],
  'active': ['on_hold', 'completed', 'closed'],
  'on_hold': ['active', 'closed'],
  'completed': ['closed'],
};

const _referralNext = <String, List<String>>{
  'open': ['triaged', 'assigned', 'declined'],
  'triaged': ['assigned', 'declined'],
  'assigned': ['in_progress', 'declined'],
  'in_progress': ['resolved', 'closed'],
  'resolved': ['closed'],
};

class StudentSupportScreen extends StatefulWidget {
  const StudentSupportScreen({super.key});

  @override
  State<StudentSupportScreen> createState() => _StudentSupportScreenState();
}

class _StudentSupportScreenState extends State<StudentSupportScreen> {
  int _reload = 0;
  bool _busy = false;
  final _description = TextEditingController();
  final _goals = TextEditingController();
  final _sessionStart =
      TextEditingController(text: DateTime.now().toUtc().toIso8601String());
  final _sessionEnd = TextEditingController(
      text: DateTime.now()
          .toUtc()
          .add(const Duration(minutes: 30))
          .toIso8601String());
  final _sessionSummary = TextEditingController();
  final _caseNote = TextEditingController();
  final _outcome = TextEditingController();
  final _teamName = TextEditingController();
  final _nextReferralStatus = <String, String>{};
  final _assigneeIds = <String, String?>{};
  String? _caseNoteStudentId;
  String? _teamSchoolId;
  String? _studentId;
  String _teamType = 'mtss';
  String _category = 'academic';
  String _urgency = 'routine';
  String _statusFilter = '';
  final _teamNames = <String, TextEditingController>{};
  final _memberIds = <String, String?>{};
  DateTime _start = DateUtils.dateOnly(DateTime.now());
  DateTime _review =
      DateUtils.dateOnly(DateTime.now().add(const Duration(days: 30)));

  @override
  void dispose() {
    _description.dispose();
    _goals.dispose();
    _sessionStart.dispose();
    _sessionEnd.dispose();
    _sessionSummary.dispose();
    _caseNote.dispose();
    _outcome.dispose();
    _teamName.dispose();
    for (final controller in _teamNames.values) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _write(
      String method, String path, Map<String, Object?> values) async {
    if (_busy) return;
    final body = Map<String, Object?>.fromEntries(
        values.entries.where((e) => e.value != null && e.value != ''));
    setState(() => _busy = true);
    try {
      final api = AppScope.read(context).api;
      if (method == 'POST') {
        await api.post(path, body);
      } else {
        await api.patch(path, body);
      }
      if (!mounted) return;
      toast(context, 'Saved.');
      setState(() => _reload++);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(
          context,
          switch (e.error) {
            'invalid_review_date' =>
              'Review date must be on or after the start date.',
            'outcome_required' => 'Add an outcome before this change.',
            'plan_not_active' => 'Sessions can be logged only on active plans.',
            _ when e.isOffline => 'You\'re offline. This needs a connection.',
            _ => 'Could not save student support changes.',
          });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final counselor = app.me?.role == 'counselor';
    final manager =
        {'superintendent', 'principal', 'counselor'}.contains(app.me?.role);
    return Scaffold(
      appBar: AppBar(title: const Text('Student support')),
      body: Column(children: [
        if (counselor) const WellbeingEntry(),
        Expanded(child: Loader<
          (
            List<Json>,
            List<Json>,
            List<Json>,
            List<Json>,
            List<Json>,
            List<Json>,
            List<Json>,
            Map<String, List<Json>>
          )>(
        key: ValueKey(_reload),
        load: () async {
          final api = app.api;
          final teams =
              objs((await api.get('/api/interventions/teams'))['data']);
          final referralsPath = _statusFilter.isEmpty
              ? '/api/interventions/referrals'
              : '/api/interventions/referrals?status=$_statusFilter';
          final referrals = objs((await api.get(referralsPath))['data']);
          final plans =
              objs((await api.get('/api/interventions/plans'))['data']);
          final sessions = <String, List<Json>>{};
          for (final plan in plans) {
            sessions[str(plan['id'])] = objs((await api.get(
              '/api/interventions/plans/${plan['id']}/sessions',
            ))['data']);
          }
          final people =
              obj((await api.get('/api/interventions/people'))['data']);
          final schools = app.me?.role == 'superintendent'
              ? objs((await api.get('/api/schools'))['data'])
                  .where((school) => school['status'] != 'inactive')
                  .toList()
              : <Json>[];
          var notes = <Json>[];
          if (counselor && objs(people['students']).isNotEmpty) {
            final students = objs(people['students']);
            final noteStudentId = students.any((student) =>
                    student['id'] == _caseNoteStudentId)
                ? _caseNoteStudentId
                : str(students.first['id']);
            notes = objs((await api.get(
                    '/api/interventions/case-notes?studentId=$noteStudentId'))[
                'data']);
          }
          return (
            teams,
            referrals,
            plans,
            objs(people['students']),
            objs(people['staff']),
            notes,
            schools,
            sessions
          );
        },
        builder: (context, data, _) {
          final (
            teams,
            referrals,
            plans,
            students,
            staff,
            notes,
            schools,
            sessions
          ) = data;
          final selected =
              students.any((x) => x['id'] == _studentId) ? _studentId : null;
          final noteStudentId = students.any((x) => x['id'] == _caseNoteStudentId)
              ? _caseNoteStudentId
              : students.isEmpty ? null : str(students.first['id']);
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: 'Support teams', children: [
              if (teams.isEmpty) const EmptyState('No support teams.'),
              for (final team in teams)
                Builder(builder: (context) {
                  final id = str(team['id']);
                  final name = _teamNames.putIfAbsent(
                    id,
                    () => TextEditingController(text: str(team['name'])),
                  );
                  final activeMembers = objs(team['members'])
                      .where((member) => member['status'] == 'active');
                  return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        ListTile(
                            title: Text(str(team['name'])),
                            subtitle: Text(str(team['teamType']))),
                        for (final member in activeMembers)
                          ListTile(
                            title: Text(str(member['teamRole'])),
                            trailing: manager
                                ? TextButton(
                                    onPressed: _busy
                                        ? null
                                        : () => _write(
                                              'PATCH',
                                              '/api/interventions/teams/$id/members/${member['userId']}',
                                              {'status': 'inactive'},
                                            ),
                                    child: const Text('Remove'),
                                  )
                                : null,
                          ),
                        if (manager) ...[
                          TextField(
                              controller: name,
                              decoration: const InputDecoration(
                                  labelText: 'Team name')),
                          FilledButton(
                              onPressed: _busy
                                  ? null
                                  : () => _write(
                                        'PATCH',
                                        '/api/interventions/teams/$id',
                                        {'name': name.text.trim()},
                                      ),
                              child: const Text('Rename team')),
                          DropdownButtonFormField<String>(
                            initialValue: _memberIds[id],
                            decoration: const InputDecoration(
                                labelText: 'Add staff member'),
                            items: [
                              for (final person in staff)
                                DropdownMenuItem(
                                    value: str(person['id']),
                                    child: Text(str(person['displayName'])))
                            ],
                            onChanged: (value) =>
                                setState(() => _memberIds[id] = value),
                          ),
                          FilledButton(
                              onPressed: _busy || _memberIds[id] == null
                                  ? null
                                  : () => _write(
                                        'POST',
                                        '/api/interventions/teams/$id/members',
                                        {
                                          'userId': _memberIds[id],
                                          'teamRole': 'member'
                                        },
                                      ),
                              child: const Text('Add member')),
                          OutlinedButton(
                              onPressed: _busy
                                  ? null
                                  : () => _write(
                                        'PATCH',
                                        '/api/interventions/teams/$id',
                                        {'status': 'inactive'},
                                      ),
                              child: const Text('Archive team')),
                        ],
                      ]);
                }),
            ]),
            if (manager)
              SectionCard(title: 'Create support team', children: [
                TextField(
                    key: const Key('create-team-name'),
                    controller: _teamName,
                    onChanged: (_) => setState(() {}),
                    maxLength: 120,
                    decoration: const InputDecoration(labelText: 'Team name')),
                DropdownButtonFormField<String>(
                  initialValue: _teamType,
                  decoration: const InputDecoration(labelText: 'Team type'),
                  items: [
                    for (final value in [
                      'mtss',
                      'rti',
                      'student_support',
                      'other'
                    ])
                      DropdownMenuItem(
                          value: value, child: Text(value.replaceAll('_', ' ')))
                  ],
                  onChanged: (value) =>
                      setState(() => _teamType = value ?? _teamType),
                ),
                if (app.me?.role == 'superintendent')
                  DropdownButtonFormField<String>(
                    initialValue: _teamSchoolId,
                    decoration: const InputDecoration(labelText: 'School'),
                    items: [
                      for (final school in schools)
                        DropdownMenuItem(
                            value: str(school['id']),
                            child: Text(str(school['name'])))
                    ],
                    onChanged: (value) => setState(() => _teamSchoolId = value),
                  ),
                FilledButton(
                  onPressed: _busy ||
                          (app.me?.role == 'superintendent' &&
                              _teamSchoolId == null)
                      ? null
                      : () {
                          if (_teamName.text.trim().isEmpty) {
                            return toast(context, 'Add a team name.');
                          }
                          _write('POST', '/api/interventions/teams', {
                            'name': _teamName.text.trim(),
                            'teamType': _teamType,
                            if (_teamSchoolId != null)
                              'schoolId': _teamSchoolId,
                          });
                        },
                  child: const Text('Create team'),
                ),
              ]),
            SectionCard(title: 'Submit referral', children: [
              DropdownButtonFormField<String>(
                key: const Key('referral-student-picker'),
                initialValue: selected,
                decoration: const InputDecoration(labelText: 'Student'),
                items: [
                  for (final student in students)
                    DropdownMenuItem(
                        value: str(student['id']),
                        child: Text(str(student['displayName'])))
                ],
                onChanged: (value) => setState(() => _studentId = value),
              ),
              DropdownButtonFormField<String>(
                  initialValue: _category,
                  decoration: const InputDecoration(labelText: 'Category'),
                  items: [
                    for (final value in [
                      'academic',
                      'attendance',
                      'behavior',
                      'social_emotional',
                      'family',
                      'health',
                      'other'
                    ])
                      DropdownMenuItem(
                          value: value, child: Text(value.replaceAll('_', ' ')))
                  ],
                  onChanged: (value) =>
                      setState(() => _category = value ?? _category)),
              DropdownButtonFormField<String>(
                  initialValue: _urgency,
                  decoration: const InputDecoration(labelText: 'Urgency'),
                  items: [
                    for (final value in ['routine', 'priority', 'urgent'])
                      DropdownMenuItem(value: value, child: Text(value))
                  ],
                  onChanged: (value) =>
                      setState(() => _urgency = value ?? _urgency)),
              TextField(
                  key: const Key('referral-description'),
                  controller: _description,
                  onChanged: (_) => setState(() {}),
                  maxLength: 2000,
                  minLines: 2,
                  maxLines: 4,
                  decoration: const InputDecoration(labelText: 'Description')),
              FilledButton(
                  key: const Key('submit-referral'),
                  onPressed: _busy
                      ? null
                      : () {
                          if (selected == null) {
                            return toast(context, 'Choose a student.');
                          }
                          if (_description.text.trim().isEmpty) {
                            return toast(context, 'Add a description.');
                          }
                          _write('POST', '/api/interventions/referrals', {
                            'studentId': selected,
                            'category': _category,
                            'urgency': _urgency,
                            'description': _description.text.trim()
                          });
                        },
                  child: const Text('Submit referral')),
            ]),
            SectionCard(title: 'Referrals', children: [
              DropdownButtonFormField<String>(
                key: const Key('referral-status-filter'),
                initialValue: _statusFilter,
                decoration:
                    const InputDecoration(labelText: 'Filter by status'),
                items: [
                  const DropdownMenuItem(
                      value: '', child: Text('All statuses')),
                  for (final status in [
                    'open',
                    'triaged',
                    'assigned',
                    'in_progress',
                    'resolved',
                    'closed',
                    'declined'
                  ])
                    DropdownMenuItem(
                        value: status,
                        child: Text(status.replaceAll('_', ' '))),
                ],
                onChanged: (value) => setState(() {
                  _statusFilter = value ?? '';
                  _reload++;
                }),
              ),
              if (referrals.isEmpty) const EmptyState('No referrals.'),
              for (final referral in referrals) ...[
                ListTile(
                  title: Text(
                      '${str(referral['studentName'], 'Student')} · ${str(referral['category'])} · ${str(referral['urgency'])}'),
                  subtitle: Text(
                      '${str(referral['description'])}\n${str(referral['status'])}'),
                ),
                if (_referralNext[str(referral['status'])]?.isNotEmpty ??
                    false) ...[
                  DropdownButtonFormField<String>(
                    key: ValueKey('referral-next-${referral['id']}'),
                    initialValue: _nextReferralStatus[str(referral['id'])] ??
                        _referralNext[str(referral['status'])]!.first,
                    decoration: const InputDecoration(
                        labelText: 'Next referral status'),
                    items: [
                      for (final value
                          in _referralNext[str(referral['status'])]!
                              .where((value) => manager || value != 'assigned'))
                        DropdownMenuItem(
                            value: value,
                            child: Text(value.replaceAll('_', ' '))),
                    ],
                    onChanged: (value) => setState(() =>
                        _nextReferralStatus[str(referral['id'])] = value ?? ''),
                  ),
                  if (manager &&
                      (_nextReferralStatus[str(referral['id'])] ??
                              _referralNext[str(referral['status'])]!.first) ==
                          'assigned')
                    DropdownButtonFormField<String>(
                      key: ValueKey('referral-assignee-${referral['id']}'),
                      initialValue: _assigneeIds[str(referral['id'])],
                      decoration: const InputDecoration(labelText: 'Assignee'),
                      items: [
                        const DropdownMenuItem(
                            value: null, child: Text('Choose assignee')),
                        for (final person in staff)
                          DropdownMenuItem(
                              value: str(person['id']),
                              child: Text(str(person['displayName']))),
                      ],
                      onChanged: (value) => setState(() =>
                          _assigneeIds[str(referral['id'])] = value),
                    ),
                  if (['resolved', 'closed', 'declined'].contains(
                      _nextReferralStatus[str(referral['id'])] ??
                          _referralNext[str(referral['status'])]!.first))
                    TextField(
                        key: ValueKey('referral-outcome-${referral['id']}'),
                        controller: _outcome,
                        maxLength: 1000,
                        decoration:
                            const InputDecoration(labelText: 'Outcome')),
                  FilledButton(
                    onPressed: _busy
                        ? null
                        : () {
                            final nextStatus =
                                _nextReferralStatus[str(referral['id'])] ??
                                    _referralNext[str(referral['status'])]!
                                        .first;
                            if (nextStatus == 'assigned' &&
                                (!manager ||
                                    _assigneeIds[str(referral['id'])] == null)) {
                              return toast(context, 'Choose an assignee.');
                            }
                            if (['resolved', 'closed', 'declined']
                                    .contains(nextStatus) &&
                                _outcome.text.trim().isEmpty) {
                              return toast(context,
                                  'Add an outcome before this change.');
                            }
                            _write(
                                'PATCH',
                                '/api/interventions/referrals/${referral['id']}',
                                {
                                  'status': nextStatus,
                                  if (nextStatus == 'assigned')
                                    'assignedTo':
                                        _assigneeIds[str(referral['id'])],
                                  if (_outcome.text.trim().isNotEmpty)
                                    'outcomeNote': _outcome.text.trim(),
                                });
                          },
                    child: const Text('Update referral'),
                  ),
                ],
              ],
            ]),
            if (manager)
              SectionCard(title: 'Create support plan', children: [
                DropdownButtonFormField<String>(
                    key: const Key('plan-student-picker'),
                    initialValue: selected,
                    decoration: const InputDecoration(labelText: 'Student'),
                    items: [
                      for (final student in students)
                        DropdownMenuItem(
                            value: str(student['id']),
                            child: Text(str(student['displayName'])))
                    ],
                    onChanged: (value) => setState(() => _studentId = value)),
                TextField(
                    controller: _goals,
                    onChanged: (_) => setState(() {}),
                    maxLength: 2000,
                    decoration: const InputDecoration(labelText: 'Goals')),
                ListTile(
                    key: const Key('plan-start-date'),
                    title: const Text('Start date'),
                    subtitle: Text(_start.toIso8601String().substring(0, 10)),
                    onTap: () async {
                      final value = await showDatePicker(
                          context: context,
                          initialDate: _start,
                          firstDate: DateTime(2000),
                          lastDate: DateTime(2100));
                      if (value != null && mounted) {
                        setState(() => _start = value);
                      }
                    }),
                ListTile(
                    key: const Key('plan-review-date'),
                    title: const Text('Review date'),
                    subtitle: Text(_review.toIso8601String().substring(0, 10)),
                    onTap: () async {
                      final value = await showDatePicker(
                          context: context,
                          initialDate: _review,
                          firstDate: DateTime(2000),
                          lastDate: DateTime(2100));
                      if (value != null && mounted) {
                        setState(() => _review = value);
                      }
                    }),
                FilledButton(
                    key: const Key('create-support-plan'),
                    onPressed: _busy
                        ? null
                        : () {
                            if (selected == null) {
                              return toast(context, 'Choose a student.');
                            }
                            if (_goals.text.trim().isEmpty) {
                              return toast(context, 'Add plan goals.');
                            }
                            if (_review.isBefore(_start)) {
                              return toast(context,
                                  'Review date must be on or after the start date.');
                            }
                            _write('POST', '/api/interventions/plans', {
                              'studentId': selected,
                              'tier': 1,
                              'focusArea': 'academic',
                              'goals': _goals.text.trim(),
                              'startDate':
                                  _start.toIso8601String().substring(0, 10),
                              'reviewDate':
                                  _review.toIso8601String().substring(0, 10),
                              'leadUserId': app.me?.userId
                            });
                          },
                    child: const Text('Create plan')),
              ]),
            SectionCard(title: 'Support plans', children: [
              if (plans.isEmpty) const EmptyState('No support plans.'),
              for (final plan in plans) ...[
                ListTile(
                    title: Text(
                        '${str(plan['studentName'], 'Student')} · Tier ${plan['tier']} · ${str(plan['status'])}'),
                    subtitle: Text(str(plan['goals']))),
                for (final session in sessions[str(plan['id'])] ?? [])
                  ListTile(
                    title:
                        Text(str(session['sessionKind']).replaceAll('_', ' ')),
                    subtitle: Text(DateTime.tryParse(str(session['startedAt']))
                            ?.toLocal()
                            .toIso8601String()
                            .substring(0, 10) ??
                        ''),
                  ),
                for (final nextStatus in _planNext[str(plan['status'])] ?? [])
                  OutlinedButton(
                    onPressed: _busy
                        ? null
                        : () => _write(
                              'PATCH',
                              '/api/interventions/plans/${plan['id']}',
                              {'status': nextStatus},
                            ),
                    child: Text(nextStatus.replaceAll('_', ' ')),
                  ),
                if (plan['status'] == 'active') ...[
                  TextField(
                      key: const Key('session-start'),
                      controller: _sessionStart,
                      decoration: const InputDecoration(
                          labelText:
                              'Session start (ISO timestamp with offset)')),
                  TextField(
                      key: const Key('session-end'),
                      controller: _sessionEnd,
                      decoration: const InputDecoration(
                          labelText:
                              'Session end (ISO timestamp with offset)')),
                  TextField(
                      controller: _sessionSummary,
                      maxLength: 1000,
                      decoration: const InputDecoration(
                          labelText: 'Session summary (optional)')),
                  FilledButton(
                      onPressed: _busy
                          ? null
                          : () {
                              final started =
                                  DateTime.tryParse(_sessionStart.text);
                              final ended = DateTime.tryParse(_sessionEnd.text);
                              if (started == null ||
                                  ended == null ||
                                  !ended.isAfter(started)) {
                                return toast(context,
                                    'Session end must be after the start.');
                              }
                              _write(
                                  'POST',
                                  '/api/interventions/plans/${plan['id']}/sessions',
                                  {
                                    'sessionKind': 'session',
                                    'startedAt':
                                        started.toUtc().toIso8601String(),
                                    'endedAt': ended.toUtc().toIso8601String(),
                                    'summary': _sessionSummary.text.trim(),
                                  });
                            },
                      child: const Text('Log session')),
                ],
                SupportPlanMeasures(
                    key: ValueKey('measures-${plan['id']}-$_reload'),
                    planId: str(plan['id']),
                    planActive: plan['status'] == 'active',
                    planStart: str(plan['startDate'])),
              ],
            ]),
            if (counselor)
              SectionCard(
                title: 'Confidential counselor case notes',
                children: [
                  DropdownButtonFormField<String>(
                    key: const Key('case-note-student-picker'),
                    initialValue: noteStudentId,
                    decoration: const InputDecoration(labelText: 'Student'),
                    items: [
                      for (final student in students)
                        DropdownMenuItem(
                          value: str(student['id']),
                          child: Text(str(student['displayName'])),
                        ),
                    ],
                    onChanged: (value) => setState(() {
                      _caseNoteStudentId = value;
                      _reload++;
                    }),
                  ),
                  TextField(
                    key: const Key('case-note-text'),
                    controller: _caseNote,
                    onChanged: (_) => setState(() {}),
                    maxLength: 4000,
                    minLines: 3,
                    maxLines: 6,
                    decoration:
                        const InputDecoration(labelText: 'Confidential note'),
                  ),
                  FilledButton(
                    onPressed: _busy ||
                            noteStudentId == null ||
                            _caseNote.text.trim().isEmpty
                        ? null
                        : () =>
                            _write('POST', '/api/interventions/case-notes', {
                              'studentId': noteStudentId,
                              'note': _caseNote.text.trim(),
                            }),
                    child: const Text('Save confidential note'),
                  ),
                  if (notes.isEmpty) const EmptyState('No case notes.'),
                  for (final note in notes)
                    ListTile(title: Text(str(note['note']))),
                ],
              ),
            const ReadinessEntry(),
          ]);
        },
      )),
      ]),
    );
  }
}
