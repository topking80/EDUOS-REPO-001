import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// LRN-04: a course's curriculum units. Course managers write drafts; the school's principal can
/// approve them for the district or send them back; only the district publishes or retires.
/// The server decides who may; these writes are never queued offline.
class CurriculumScreen extends StatefulWidget {
  const CurriculumScreen({super.key, required this.courseId, required this.title});
  final String courseId, title;

  @override
  State<CurriculumScreen> createState() => _CurriculumScreenState();
}

const _kinds = {'syllabus': 'Syllabus', 'outline': 'Unit outline', 'unit': 'Full curriculum unit'};
const _status = {'draft': 'Draft', 'submitted': 'Waiting for review', 'published': 'Published', 'retired': 'Retired'};
const _errors = {
  'independent_publisher_required': 'Someone other than the author has to publish this unit.',
  'independent_reviewer_required': 'Someone other than the author has to review this unit.',
  'already_school_reviewed': 'The school has already approved this unit.',
  'open_version_exists': 'This unit already has a draft in progress.',
  'author_only': 'Only the author can change this draft.',
  'full_units_required': 'Your district asks for full curriculum units.',
  'forbidden': 'You can\'t do that for this course.',
};

class _CurriculumScreenState extends State<CurriculumScreen> {
  Key _key = UniqueKey();
  bool _fullUnits = false;

  Future<void> _write(Future<void> Function() call, String done, String fallback) async {
    try {
      await call();
      if (!mounted) return;
      toast(context, done);
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, _errors[e.error] ?? fallback);
    }
  }

  Future<void> _edit([Json? unit]) async {
    final api = AppScope.read(context).api;
    final body = await Navigator.of(context).push<Json>(MaterialPageRoute(builder: (_) => _UnitEditor(unit: unit, chooseKind: unit == null && !_fullUnits)));
    if (body == null || !mounted) return;
    await _write(
        () => unit == null
            ? api.post('/api/learning/courses/${widget.courseId}/curriculum-units', body)
            : api.patch('/api/learning/curriculum-units/${unit['id']}', body),
        'Draft saved.',
        'Couldn\'t save the draft.');
  }

  /// Tags come only from the standards sets the district approved for this course (LRN-03).
  Future<void> _standards(Json unit) async {
    final api = AppScope.read(context).api;
    final List<Json> options;
    try {
      final coverage = obj((await api.get('/api/learning/courses/${widget.courseId}/curriculum-coverage'))['data']);
      options = [for (final set in objs(coverage['sets'])) ...objs(set['standards'])];
    } on ApiException {
      if (mounted) toast(context, 'Couldn\'t load the standards.');
      return;
    }
    if (!mounted) return;
    if (options.isEmpty) {
      toast(context, 'This course has no approved standards sets yet.');
      return;
    }
    final chosen = await Navigator.of(context).push<List<String>>(MaterialPageRoute(
        builder: (_) => _StandardsPicker(options: options, chosen: {for (final st in objs(unit['standards'])) str(st['id'])})));
    if (chosen == null || !mounted) return;
    await _write(() => api.put('/api/learning/curriculum-units/${unit['id']}/standards', {'state_standard_ids': chosen}), 'Standards saved.',
        'Couldn\'t save the standards.');
  }

  Future<void> _step(String path, String done, String fallback, {String? reasonKey, String? prompt}) async {
    String? reason;
    if (reasonKey != null) {
      reason = await promptText(context, title: prompt!, label: 'Reason', action: 'Confirm');
      if (reason == null || reason.trim().isEmpty) return;
    }
    if (!mounted) return;
    final api = AppScope.read(context).api;
    await _write(() => api.post(path, {if (reasonKey != null) reasonKey: reason!.trim()}), done, fallback);
  }

  Widget _card(BuildContext context, Json u, String me, String role) {
    final mine = str(u['authored_by']) == me;
    final district = role == 'superintendent', principal = role == 'principal';
    final schoolReviewed = u['school_reviewed_by'] != null;
    final status = str(u['status']);
    return SectionCard(children: [
      Text('${str(u['title'])} · version ${integer(u['version'])}', style: Theme.of(context).textTheme.titleMedium),
      Text(_kinds[str(u['kind'], 'unit')] ?? _kinds['unit']!, style: Theme.of(context).textTheme.bodySmall),
      Text([
        _status[status] ?? status,
        if (u['school_reviewed_at'] != null) 'approved by the school ${fmtDay(date(u['school_reviewed_at']))}',
        if (u['published_at'] != null) 'published ${fmtDay(date(u['published_at']))}',
        if (u['retire_reason'] != null) str(u['retire_reason']),
      ].join(' · '), style: Theme.of(context).textTheme.bodySmall),
      if (u['summary'] != null) Text(str(u['summary'])),
      if (objs(u['standards']).isNotEmpty) Text('Standards: ${objs(u['standards']).map((st) => str(st['code'])).join(', ')}'),
      if (status == 'draft' && u['return_reason'] != null) Text('Sent back: ${str(u['return_reason'])}'),
      ExpansionTile(tilePadding: EdgeInsets.zero, title: const Text('Read the unit plan'), children: [SelectableText(str(u['body']))]),
      Wrap(spacing: 8, runSpacing: 8, children: [
        if (status == 'draft' && mine) ...[
          OutlinedButton(onPressed: () => _edit(u), child: const Text('Edit')),
          OutlinedButton(onPressed: () => _standards(u), child: const Text('Standards')),
          FilledButton(onPressed: () => _step('/api/learning/curriculum-units/${u['id']}/submit', 'Sent for review.', 'Couldn\'t send it for review.'), child: const Text('Send for review')),
        ],
        if (status == 'submitted' && !mine && principal && !schoolReviewed)
          FilledButton(onPressed: () => _step('/api/learning/curriculum-units/${u['id']}/school-review', 'Approved and sent to the district.', 'Couldn\'t approve it.'), child: const Text('Approve for district')),
        if (status == 'submitted' && !mine && district)
          FilledButton(onPressed: () => _step('/api/learning/curriculum-units/${u['id']}/publish', 'Published.', 'Couldn\'t publish it.'), child: const Text('Publish')),
        if (status == 'submitted' && !mine && (district || (principal && !schoolReviewed))) ...[
          OutlinedButton(
              onPressed: () => _step('/api/learning/curriculum-units/${u['id']}/return', 'Sent back to the author.', 'Couldn\'t send it back.', reasonKey: 'return_reason', prompt: 'What needs to change?'),
              child: const Text('Send back')),
        ],
        if (status == 'published')
          OutlinedButton(onPressed: () => _step('/api/learning/curriculum-units/${u['id']}/versions', 'New draft started from this version.', 'Couldn\'t start a new version.'), child: const Text('Start new version')),
        if (status != 'retired' && district)
          TextButton(
              onPressed: () => _step('/api/learning/curriculum-units/${u['id']}/retire', 'Retired. It stays in the history.', 'Couldn\'t retire it.', reasonKey: 'retire_reason', prompt: 'Why retire this unit?'),
              child: const Text('Retire')),
      ]),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Scaffold(
      appBar: AppBar(title: Text('Curriculum · ${widget.title}')),
      floatingActionButton: FloatingActionButton.extended(onPressed: () => _edit(), icon: const Icon(Icons.add), label: const Text('Write something new')),
      body: Loader<List<Json>>(
        key: _key,
        load: () async {
          final units = objs((await app.api.get('/api/learning/courses/${widget.courseId}/curriculum-units'))['data']).reversed.toList();
          try {
            _fullUnits = obj((await app.api.get('/api/learning/curriculum-settings'))['data'])['full_units_required'] == true;
          } on ApiException {
            _fullUnits = false;
          }
          return units;
        },
        builder: (context, units, _) => ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 96), children: [
          if (app.me?.role == 'superintendent')
            SwitchListTile(
              value: _fullUnits,
              title: const Text('Ask teachers for full curriculum units, not only a syllabus or outlines'),
              onChanged: (on) => _write(() => app.api.put('/api/learning/curriculum-settings', {'full_units_required': on}),
                  on ? 'Teachers now submit full curriculum units.' : 'Teachers can submit a syllabus or unit outlines.', 'Couldn\'t change the setting.'),
            ),
          if (units.isEmpty) const EmptyState('No curriculum units yet.'),
          for (final u in units) _card(context, u, app.me?.userId ?? '', app.me?.role ?? ''),
        ]),
      ),
    );
  }
}

class _UnitEditor extends StatefulWidget {
  const _UnitEditor({this.unit, this.chooseKind = false});
  final Json? unit;
  final bool chooseKind;

  @override
  State<_UnitEditor> createState() => _UnitEditorState();
}

class _UnitEditorState extends State<_UnitEditor> {
  late final _title = TextEditingController(text: str(widget.unit?['title']));
  late final _summary = TextEditingController(text: str(widget.unit?['summary']));
  late final _body = TextEditingController(text: str(widget.unit?['body']));
  String _kind = 'syllabus';

  @override
  void dispose() {
    _title.dispose();
    _summary.dispose();
    _body.dispose();
    super.dispose();
  }

  void _save() {
    if (_title.text.trim().isEmpty || _body.text.trim().isEmpty) {
      toast(context, 'A unit needs a title and its content.');
      return;
    }
    Navigator.of(context).pop(<String, Object?>{
      'title': _title.text.trim(),
      if (_summary.text.trim().isNotEmpty) 'summary': _summary.text.trim(),
      'body': _body.text,
      if (widget.chooseKind) 'kind': _kind,
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.unit == null ? 'New' : 'Edit draft')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          if (widget.chooseKind)
            DropdownButtonFormField<String>(
              initialValue: _kind,
              decoration: const InputDecoration(labelText: 'What are you submitting?'),
              items: [for (final e in _kinds.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
              onChanged: (k) => setState(() => _kind = k ?? _kind),
            ),
          TextField(controller: _title, maxLength: 200, decoration: const InputDecoration(labelText: 'Title')),
          TextField(controller: _summary, maxLength: 2000, decoration: const InputDecoration(labelText: 'Summary (optional)')),
          TextField(controller: _body, maxLength: 50000, minLines: 8, maxLines: null, decoration: const InputDecoration(labelText: 'Plan or outline', alignLabelWithHint: true)),
          const SizedBox(height: 12),
          FilledButton(onPressed: _save, child: const Text('Save draft')),
        ]),
      );
}

class _StandardsPicker extends StatefulWidget {
  const _StandardsPicker({required this.options, required this.chosen});
  final List<Json> options;
  final Set<String> chosen;

  @override
  State<_StandardsPicker> createState() => _StandardsPickerState();
}

class _StandardsPickerState extends State<_StandardsPicker> {
  late final Set<String> _chosen = {...widget.chosen};

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Standards this unit covers')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          for (final st in widget.options)
            CheckboxListTile(
              value: _chosen.contains(str(st['id'])),
              title: Text(str(st['code'])),
              subtitle: Text(str(st['description'])),
              onChanged: (on) => setState(() {
                if (on == true) {
                  _chosen.add(str(st['id']));
                } else {
                  _chosen.remove(str(st['id']));
                }
              }),
            ),
          const SizedBox(height: 12),
          FilledButton(onPressed: () => Navigator.of(context).pop(_chosen.toList()), child: const Text('Save standards')),
        ]),
      );
}
