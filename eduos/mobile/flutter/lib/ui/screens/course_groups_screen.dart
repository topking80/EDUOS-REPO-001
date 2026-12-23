import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

// LRN-06 slice 3 (docs/LRN-06-DIFFERENTIATED-INSTRUCTION-REQUIREMENTS.md): the
// phone's Groups card on a course and Versions card on an assignment, matching
// the web's courseGroupsCard and assignmentVersionsCard (public/app/app.js).
// Groups are for staff only: these cards are drawn only for people who manage
// the course or assignment, and the server decides who reads or changes them
// (src/course-group-routes.js). Only the course's teacher places learners, by
// hand. Never queued offline: who is in a group decides what work a learner sees.

const _errors = {
  'invalid_group': 'Give the group a name of up to 60 characters.',
  'already_exists': 'This course already has a group with that name.',
  'course_teacher_only': 'Only the course\'s teacher can change its groups.',
  'group_archived': 'That group is archived.',
  'group_not_found': 'That group isn\'t there any more.',
  'student_not_enrolled': 'Only learners enrolled in this course can be in a group.',
  'invalid_student_ids': 'Choose up to 300 learners.',
  'invalid_version': 'Check the version: instructions up to 10,000 characters and a real due date.',
  'invalid_version_update': 'Check the version: instructions up to 10,000 characters and a real due date.',
  'invalid_version_items': 'A version can have up to 50 questions, and only a quiz has questions.',
  'version_not_found': 'That version isn\'t there any more.',
  'version_has_work': 'Work is already recorded on this version, so its questions can\'t be changed and it can\'t be deleted.',
  'group_not_in_course': 'Choose an active group of this course.',
  'not_course_work': 'Only course work can have versions.',
  'not_your_assignment': 'You can\'t change this assignment.',
};

String _error(ApiException e, String fallback) => e.isOffline ? 'You\'re offline. Nothing was saved; try again when you\'re online.' : _errors[e.error] ?? fallback;

/// The course's groups, or null when this person may not read them.
Future<Json?> _groups(ApiClient api, String courseId) async {
  try {
    return obj((await api.get('/api/learning/courses/$courseId/groups'))['data']);
  } on ApiException catch (e) {
    if (e.status == 403 || e.status == 404) return null;
    rethrow;
  }
}

/// Course page, for the people who manage the course: its groups. The course's
/// teacher makes, renames and archives them and chooses each learner; a
/// principal reads them. Anyone the server won't show them to sees no card.
class CourseGroupsCard extends StatefulWidget {
  const CourseGroupsCard({super.key, required this.courseId, required this.students});
  final String courseId;

  /// The course's enrolled learners (student_id, display_name).
  final List<Json> students;

  @override
  State<CourseGroupsCard> createState() => _CourseGroupsCardState();
}

class _CourseGroupsCardState extends State<CourseGroupsCard> {
  Key _key = UniqueKey();
  bool _busy = false;
  final _newName = TextEditingController();

  @override
  void dispose() {
    _newName.dispose();
    super.dispose();
  }

  Future<bool> _act(Future<Object?> Function(ApiClient api) call, String done) async {
    if (_busy) return false;
    setState(() => _busy = true);
    try {
      await call(AppScope.read(context).api);
      if (!mounted) return true;
      toast(context, done);
      setState(() => _key = UniqueKey());
      return true;
    } on ApiException catch (e) {
      if (mounted) toast(context, _error(e, 'Couldn\'t save that.'));
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _make() async {
    final name = _newName.text.trim();
    if (name.isEmpty) {
      toast(context, 'Give the group a name of up to 60 characters.');
      return;
    }
    if (await _act((api) => api.post('/api/learning/courses/${widget.courseId}/groups', {'name': name}), 'Group made.')) _newName.clear();
  }

  Future<void> _rename(Json g) async {
    final old = str(g['name']);
    final next = await _nameDialog(context, old);
    if (next == null || next == old || !mounted) return;
    await _act((api) => api.patch('/api/learning/groups/${g['id']}', {'name': next}), 'Renamed.');
  }

  Future<void> _archive(Json g) async {
    final name = str(g['name']);
    final ok = await confirm(context,
        title: 'Archive $name?',
        text: 'Its learners go back to the assignment as it is. Work already handed in stays on the version it was made on.',
        action: 'Archive',
        danger: true);
    if (!ok || !mounted) return;
    await _act((api) => api.patch('/api/learning/groups/${g['id']}', {'archived': true}), 'Archived.');
  }

  // Owner's answer 6: groups are deleted when the course ends (no course-end job yet, src/course-group-routes.js).
  Future<void> _deleteAll() async {
    final ok = await confirm(context,
        title: 'Delete all of this course\'s groups?',
        text: 'Do this when the course ends or the school year closes. The groups and who was in them are deleted. Versions and the work made on them stay.',
        action: 'Delete groups',
        danger: true);
    if (!ok || !mounted) return;
    await _act((api) => api.delete('/api/learning/courses/${widget.courseId}/groups'), 'Groups deleted.');
  }

  Future<void> _choose(Json g, List<Json> all) async {
    final saved = await Navigator.of(context).push<bool>(
        MaterialPageRoute(builder: (_) => GroupMembersScreen(group: g, groups: all, students: widget.students)));
    if (saved == true && mounted) setState(() => _key = UniqueKey());
  }

  @override
  Widget build(BuildContext context) => InlineLoader<Json?>(
        key: _key,
        load: () => _groups(AppScope.read(context).api, widget.courseId),
        builder: (context, r) => r == null ? const SizedBox.shrink() : _card(context, r),
      );

  Widget _card(BuildContext context, Json r) {
    final canPlace = boolean(r['canPlace']);
    final groups = objs(r['groups']);
    final active = groups.where((g) => g['archivedAt'] == null).toList();
    final archived = groups.where((g) => g['archivedAt'] != null).toList();
    final small = Theme.of(context).textTheme.bodySmall;
    return SectionCard(title: 'Groups', children: [
      Text(
          'Groups let you give different learners different versions of the same work. Only staff see groups and their names; '
          'learners and families see only the work meant for them.${canPlace ? ' You choose every learner yourself.' : ''}',
          style: small),
      if (active.isEmpty) EmptyState(canPlace ? 'No groups yet. Make one below, then choose its learners.' : 'No groups yet.'),
      for (final g in active) _group(context, g, canPlace, groups),
      if (archived.isNotEmpty)
        ExpansionTile(
          tilePadding: EdgeInsets.zero,
          title: Text('Archived groups (${archived.length})'),
          children: [for (final g in archived) _group(context, g, false, groups)],
        ),
      if (canPlace) ...[
        const Divider(),
        TextField(
          controller: _newName,
          maxLength: 60,
          textInputAction: TextInputAction.done,
          onSubmitted: (_) => _make(),
          decoration: const InputDecoration(labelText: 'New group name'),
        ),
        FilledButton(onPressed: _busy ? null : _make, child: const Text('Make group')),
        if (groups.isNotEmpty) ...[
          const SizedBox(height: 8),
          OutlinedButton(onPressed: _busy ? null : _deleteAll, child: const Text('Course ended: delete all groups')),
        ],
      ],
    ]);
  }

  Widget _group(BuildContext context, Json g, bool canPlace, List<Json> all) {
    final name = str(g['name']);
    final names = objs(g['members']).map((m) => str(m['name'], 'A learner')).join(', ');
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const Divider(),
      Semantics(header: true, child: Text(name, style: Theme.of(context).textTheme.titleSmall)),
      Text(g['archivedAt'] != null ? 'Archived ${fmtDay(date(g['archivedAt']))}' : names.isEmpty ? 'No learners yet.' : names,
          style: Theme.of(context).textTheme.bodySmall),
      if (canPlace) ...[
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          FilledButton.tonal(onPressed: _busy ? null : () => _choose(g, all), child: Text('Choose learners', semanticsLabel: 'Choose learners for $name')),
          OutlinedButton(onPressed: _busy ? null : () => _rename(g), child: Text('Rename', semanticsLabel: 'Rename $name')),
          OutlinedButton(onPressed: _busy ? null : () => _archive(g), child: Text('Archive', semanticsLabel: 'Archive group: $name')),
        ]),
      ],
    ]);
  }
}

// The controller isn't disposed: the dialog still draws it while it closes (as promptText).
Future<String?> _nameDialog(BuildContext context, String current) {
  final c = TextEditingController(text: current);
  return showDialog<String>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text('Rename $current'),
      content: TextField(controller: c, autofocus: true, maxLength: 60, decoration: const InputDecoration(labelText: 'New name')),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(
          onPressed: () {
            final v = c.text.trim();
            if (v.isNotEmpty) Navigator.pop(context, v);
          },
          child: const Text('Save name'),
        ),
      ],
    ),
  );
}

/// The course's teacher ticks who is in one group. A learner is in one group
/// per course: ticking a learner from another group moves them here. Pops true once saved.
class GroupMembersScreen extends StatefulWidget {
  const GroupMembersScreen({super.key, required this.group, required this.groups, required this.students});
  final Json group;
  final List<Json> groups, students;

  @override
  State<GroupMembersScreen> createState() => _GroupMembersScreenState();
}

class _GroupMembersScreenState extends State<GroupMembersScreen> {
  late final Set<String> _picked = {for (final m in objs(widget.group['members'])) str(m['studentId'])};
  late final Map<String, String> _otherGroup = {
    for (final g in widget.groups)
      if (g['id'] != widget.group['id'])
        for (final m in objs(g['members'])) str(m['studentId']): str(g['name']),
  };
  bool _busy = false;

  String get _name => str(widget.group['name']);

  Future<void> _save() async {
    setState(() => _busy = true);
    try {
      // Keep the course's order, so the request is the same however the boxes were ticked.
      final ids = [for (final s in widget.students) if (_picked.contains(str(s['student_id']))) str(s['student_id'])];
      await AppScope.read(context).api.put('/api/learning/groups/${widget.group['id']}/members', {'studentIds': ids});
      if (!mounted) return;
      toast(context, 'Saved who is in $_name.');
      Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (mounted) toast(context, _error(e, 'Couldn\'t save that.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text('Learners in $_name')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        const Notice('A learner is in one group in this course. Ticking a learner who is in another group moves them here.'),
        SectionCard(title: 'Learners in $_name', children: [
          if (widget.students.isEmpty) const EmptyState('No learners are enrolled in this course yet.'),
          for (final s in widget.students)
            () {
              final id = str(s['student_id']), other = _otherGroup[id];
              return CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                value: _picked.contains(id),
                title: Text(str(s['display_name'])),
                subtitle: other == null ? null : Text('Now in $other'),
                onChanged: _busy
                    ? null
                    : (v) => setState(() {
                          if (v == true) {
                            _picked.add(id);
                          } else {
                            _picked.remove(id);
                          }
                        }),
              );
            }(),
        ]),
        if (widget.students.isNotEmpty)
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(56)),
            onPressed: _busy ? null : _save,
            child: const Text('Save learners'),
          ),
      ]),
    );
  }
}

/// Assignment page, for the people who manage it: each group's version.
/// Points and grade category stay the assignment's; a version changes the
/// instructions, the due date and (for a quiz) the questions. Learners in no
/// group with a version get the assignment as it is.
class AssignmentVersionsCard extends StatelessWidget {
  const AssignmentVersionsCard(this.a, {super.key, required this.onChanged});
  final AssignmentDetail a;
  final Future<void> Function() onChanged;

  static String versionName(Json v) =>
      strOrNull(v['groupName']) ?? (v['groupId'] != null ? 'A group' : 'No group (the course\'s groups were deleted)');

  Future<void> _open(BuildContext context, {Json? version, List<Json> free = const []}) async {
    final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(
        builder: (_) => VersionFormScreen(assignmentId: a.id, version: version, freeGroups: free, quiz: a.kind == 'quiz')));
    if (saved == true) await onChanged();
  }

  Future<void> _delete(BuildContext context, Json v) async {
    final name = versionName(v);
    final ok = await confirm(context, title: 'Delete the version for $name?', text: 'Its learners get the assignment as it is.', action: 'Delete', danger: true);
    if (!ok || !context.mounted) return;
    try {
      await AppScope.read(context).api.delete('/api/learning/versions/${v['id']}');
      if (!context.mounted) return;
      toast(context, 'Version deleted.');
      await onChanged();
    } on ApiException catch (e) {
      if (context.mounted) toast(context, _error(e, 'Couldn\'t delete the version.'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final courseId = a.courseId;
    return InlineLoader<List<Json>>(
      load: () async => courseId == null
          ? const <Json>[]
          : objs((await _groups(AppScope.read(context).api, courseId))?['groups']).where((g) => g['archivedAt'] == null).toList(),
      builder: (context, groups) {
        final quiz = a.kind == 'quiz';
        final taken = {for (final v in a.versions) v['groupId']};
        final free = groups.where((g) => !taken.contains(g['id'])).toList();
        final small = Theme.of(context).textTheme.bodySmall;
        return SectionCard(title: 'Versions', children: [
          Text(
              'A version gives one group its own instructions, due date${quiz ? ' or questions' : ''}. Points and grade category stay the same for everyone. '
              'Learners in no group with a version get the assignment as it is. Only staff see group names.',
              style: small),
          if (a.versions.isEmpty) const EmptyState('No versions yet: everyone gets the assignment as it is.'),
          for (final v in a.versions) ...[
            const Divider(),
            Semantics(header: true, child: Text(versionName(v), style: Theme.of(context).textTheme.titleSmall)),
            Text(strOrNull(v['instructions']) ?? 'The assignment\'s instructions'),
            Text(
                [
                  v['dueAt'] != null ? 'Due ${fmtDay(date(v['dueAt']))}' : 'The assignment\'s due date',
                  if (quiz)
                    boolean(v['ownQuestions'])
                        ? '${objs(v['items']).length} question${objs(v['items']).length == 1 ? '' : 's'} of its own'
                        : 'The quiz\'s own questions',
                ].join(' · '),
                style: small),
            const SizedBox(height: 8),
            Wrap(spacing: 8, runSpacing: 8, children: [
              OutlinedButton(onPressed: () => _open(context, version: v), child: Text('Change', semanticsLabel: 'Change the version for ${versionName(v)}')),
              OutlinedButton(onPressed: () => _delete(context, v), child: Text('Delete', semanticsLabel: 'Delete the version for ${versionName(v)}')),
            ]),
          ],
          const Divider(),
          if (free.isNotEmpty)
            FilledButton(onPressed: () => _open(context, free: free), child: const Text('Make a version for a group'))
          else
            Text(groups.isNotEmpty ? 'Every group in this course has a version.' : 'Make groups on the course page first.', style: small),
          // shortcut: a version's own quiz questions are written on the web (quizQuestionsEditor); add a phone editor when teachers ask.
          if (quiz) const Notice('Give a group its own questions on the EduOS website. Here you change its instructions and due date.'),
        ]);
      },
    );
  }
}

/// Make a version for a group, or change one: instructions and due date.
/// Empty means the assignment's own. A quiz version's questions are never sent
/// from here, so they stay as they are. Pops true once saved.
class VersionFormScreen extends StatefulWidget {
  const VersionFormScreen({super.key, required this.assignmentId, this.version, this.freeGroups = const [], this.quiz = false});
  final String assignmentId;

  /// Null to make a new version for one of [freeGroups].
  final Json? version;
  final List<Json> freeGroups;
  final bool quiz;

  @override
  State<VersionFormScreen> createState() => _VersionFormScreenState();
}

class _VersionFormScreenState extends State<VersionFormScreen> {
  late final _text = TextEditingController(text: str(widget.version?['instructions']));
  late DateTime? _due = date(widget.version?['dueAt']);
  late String? _group = widget.version == null && widget.freeGroups.isNotEmpty ? str(widget.freeGroups.first['id']) : null;
  bool _busy = false;

  bool get _editing => widget.version != null;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _pickDue() async {
    final now = DateTime.now(), first = DateTime(now.year - 1), last = DateTime(now.year + 2);
    final start = _due != null && !_due!.isBefore(first) && !_due!.isAfter(last) ? _due! : now;
    final d = await showDatePicker(context: context, initialDate: start, firstDate: first, lastDate: last, helpText: 'Due date for this group');
    if (d == null || !mounted) return;
    final t = await showTimePicker(context: context, initialTime: _due != null ? TimeOfDay.fromDateTime(_due!) : const TimeOfDay(hour: 23, minute: 59), helpText: 'Due time');
    if (t == null || !mounted) return;
    setState(() => _due = DateTime(d.year, d.month, d.day, t.hour, t.minute));
  }

  Future<void> _save() async {
    if (!_editing && _group == null) {
      toast(context, 'Choose an active group of this course.');
      return;
    }
    setState(() => _busy = true);
    final body = <String, Object?>{
      'instructions': _text.text.trim().isEmpty ? null : _text.text,
      'dueAt': _due?.toUtc().toIso8601String(),
      if (!_editing) 'groupId': _group,
    };
    try {
      final api = AppScope.read(context).api;
      if (_editing) {
        await api.patch('/api/learning/versions/${widget.version!['id']}', body);
      } else {
        await api.post('/api/learning/assignments/${widget.assignmentId}/versions', body);
      }
      if (!mounted) return;
      toast(context, _editing ? 'Version saved.' : 'Version made.');
      Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (mounted) toast(context, _error(e, 'Couldn\'t save the version.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = _editing ? AssignmentVersionsCard.versionName(widget.version!) : null;
    return Scaffold(
      appBar: AppBar(title: Text(_editing ? 'Version for $name' : 'New version')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(children: [
          if (!_editing)
            DropdownButtonFormField<String>(
              initialValue: _group,
              decoration: const InputDecoration(labelText: 'Group'),
              items: [for (final g in widget.freeGroups) DropdownMenuItem(value: str(g['id']), child: Text(str(g['name'])))],
              onChanged: _busy ? null : (v) => setState(() => _group = v),
            ),
          TextField(
            controller: _text,
            maxLength: 10000,
            minLines: 3,
            maxLines: 8,
            keyboardType: TextInputType.multiline,
            decoration: const InputDecoration(labelText: 'Instructions for this group (empty: the assignment\'s)', counterText: ''),
          ),
          const SizedBox(height: 8),
          Text(_due == null ? 'Due: the assignment\'s due date' : 'Due ${fmtDay(_due)} at ${fmtTime(_due)}'),
          Wrap(spacing: 8, runSpacing: 8, children: [
            OutlinedButton.icon(onPressed: _busy ? null : _pickDue, icon: const Icon(Icons.event), label: const Text('Pick a due date')),
            if (_due != null)
              TextButton(onPressed: _busy ? null : () => setState(() => _due = null), child: const Text('Use the assignment\'s due date')),
          ]),
          if (widget.quiz)
            Notice(_editing
                ? 'This group\'s questions stay as they are. Change them on the EduOS website.'
                : 'The group answers the quiz\'s own questions. Give it its own questions on the EduOS website.'),
          const SizedBox(height: 12),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(56)),
            onPressed: _busy ? null : _save,
            child: Text(_editing ? 'Save version' : 'Make version'),
          ),
        ]),
      ]),
    );
  }
}
