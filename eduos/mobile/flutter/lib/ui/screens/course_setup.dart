import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'courses_screen.dart';

/// Course setup on the phone: a teacher or a principal makes a course, adds learners
/// (a teacher from their roster, a principal from the school's student directory, as
/// on the web), adds units, writes and edits lessons and curates primary sources,
/// through the existing /api/learning routes. A school leader approves lessons
/// and sources as before. Never queued: teaching writes need the server's answer.

/// Whether this person sets up courses on the phone: a teacher or a principal at a school in a
/// district, not a TV. A vice principal signs in as a principal (src/auth.js); the server's
/// learning:teach and eduos_can_manage_course decide which courses each may change.
bool canSetUpCourses(BuildContext context) {
  final app = AppScope.of(context);
  final me = app.me;
  return me != null && me.inDistrict && (me.role == 'teacher' || me.role == 'principal') && me.schoolId != null && !app.isTv;
}

/// A write whose answer never arrived (offline, timeout or a server error) may have been saved.
bool _unsure(ApiException e) => e.isOffline || e.status >= 500;

String _id(String id) => Uri.encodeComponent(id);

const _changed = 'Someone changed this at the same time. Check it, then try again.';
const _fallback = 'Couldn\'t save. Check the values.';
const _notYours = 'Only the course\'s teacher or a school leader can change it.';

/// One field of a setup form: a text box, or a list to choose from when [options] is set.
class _Field {
  const _Field(this.key, this.label, {this.max = 120, this.required = true, this.lines = 1, this.initial = '', this.options, this.hint, this.check});
  final String key, label, initial;
  final int max, lines;
  final bool required;
  final List<(String, String)>? options; // (value, text)
  final String? hint;
  final String? Function(String value, Map<String, String> all)? check;
}

/// What a form's write came to: the server's data, or a notice that the screen behind must be read again.
typedef _Outcome = ({Object? data, String? notice});

/// A full-screen form that sends one write. A refusal stays on the form with what was typed;
/// an answer that never arrives (or a clash) closes it with a notice, so nobody sends it twice.
class _SetupForm extends StatefulWidget {
  const _SetupForm({required this.title, required this.fields, required this.action, required this.submit, required this.refusal,
      required this.unsure, this.intro, this.previewOwner});
  final String title, action, unsure;
  final String? intro;
  final Me? previewOwner;
  final List<_Field> fields;
  final Future<Object?> Function(Map<String, String> values) submit;
  final String Function(ApiException e) refusal;

  @override
  State<_SetupForm> createState() => _SetupFormState();
}

class _SetupFormState extends State<_SetupForm> {
  final _form = GlobalKey<FormState>();
  late final Map<String, TextEditingController> _text = {
    for (final f in widget.fields) if (f.options == null) f.key: TextEditingController(text: f.initial),
  };
  late final Map<String, String> _choice = {for (final f in widget.fields) if (f.options != null) f.key: f.initial};
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    for (final c in _text.values) {
      c.dispose();
    }
    super.dispose();
  }

  Map<String, String> get _values => {..._choice, for (final e in _text.entries) e.key: e.value.text.trim()};

  String? _validate(_Field f, String? raw) {
    final v = (raw ?? '').trim();
    if (f.required && v.isEmpty) return f.options == null ? 'Fill this in.' : 'Choose one.';
    if (v.length > f.max) return 'Use ${f.max} characters or fewer.';
    return f.check?.call(v, _values);
  }

  bool _canPreview(BuildContext context) {
    final app = AppScope.of(context);
    final owner = widget.previewOwner;
    return owner != null && identical(app.me, owner) && owner.role == 'teacher' &&
        owner.inDistrict && owner.schoolId != null && !app.isTv && !app.readOnly;
  }

  Future<void> _preview() async {
    if (_busy || !_canPreview(context)) return;
    final values = _values;
    await showDialog<void>(
      context: context,
      builder: (dialogContext) {
        final accessible = _canPreview(dialogContext);
        return AlertDialog(
          title: const Text('Learner preview'),
          scrollable: true,
          content: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (!accessible)
              const Text('This preview is no longer available in this profile.')
            else ...[
              const Notice('Unpublished preview. Nothing has been saved or shown to learners.'),
              for (final (label, value) in [
                ('Lesson title', values['title']),
                ('Goal', values['objective']),
                ('Lesson text', values['content']),
                if ((values['sourceId'] ?? '').isNotEmpty)
                  ('Question about the source', values['prompt']),
              ]) ...[
                const SizedBox(height: 12),
                Semantics(header: true, child: Text(label, style: Theme.of(dialogContext).textTheme.titleSmall)),
                Text((value ?? '').isEmpty ? 'Not filled in yet.' : value!),
              ],
            ],
          ]),
          actions: [
            TextButton(
              style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: const Text('Close preview'),
            ),
          ],
        );
      },
    );
  }

  Future<void> _send() async {
    if (_busy || !(_form.currentState?.validate() ?? false)) return;
    FocusScope.of(context).unfocus();
    setState(() { _busy = true; _error = null; });
    try {
      final data = await widget.submit(_values);
      if (mounted) Navigator.pop<_Outcome>(context, (data: data, notice: null));
    } on ApiException catch (e) {
      if (!mounted) return;
      if (_unsure(e) || e.status == 409) return Navigator.pop<_Outcome>(context, (data: null, notice: _unsure(e) ? widget.unsure : _changed));
      setState(() { _busy = false; _error = widget.refusal(e); });
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.title)),
        body: Form(
          key: _form,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            if (widget.intro != null) Notice(widget.intro!),
            for (final f in widget.fields)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: f.options != null
                    ? DropdownButtonFormField<String>(
                        initialValue: _choice[f.key],
                        isExpanded: true,
                        decoration: InputDecoration(labelText: f.label, helperText: f.hint),
                        items: [for (final (v, t) in f.options!) DropdownMenuItem(value: v, child: Text(t, overflow: TextOverflow.ellipsis))],
                        validator: (v) => _validate(f, v),
                        onChanged: _busy ? null : (v) => setState(() => _choice[f.key] = v ?? ''),
                      )
                    : TextFormField(
                        controller: _text[f.key],
                        enabled: !_busy,
                        maxLength: f.max,
                        minLines: f.lines,
                        maxLines: f.lines == 1 ? 1 : f.lines * 3,
                        keyboardType: f.lines > 1 ? TextInputType.multiline : null,
                        decoration: InputDecoration(labelText: f.required ? f.label : '${f.label} (optional)', helperText: f.hint, helperMaxLines: 3),
                        validator: (v) => _validate(f, v),
                      ),
              ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Semantics(liveRegion: true, child: Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
              ),
            if (widget.previewOwner != null && _canPreview(context)) ...[
              OutlinedButton(
                style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                onPressed: _busy ? null : _preview,
                child: const Text('Preview for learners'),
              ),
              const SizedBox(height: 8),
            ],
            FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(56)),
              onPressed: _busy ? null : _send,
              child: Text(_busy ? 'Saving…' : widget.action),
            ),
          ]),
        ),
      );
}

Future<_Outcome?> _openForm(BuildContext context, _SetupForm form) =>
    Navigator.of(context).push<_Outcome>(MaterialPageRoute(fullscreenDialog: true, builder: (_) => form));

/// Make a course at the teacher's school (POST /api/learning/courses), then open it.
Future<void> newCourse(BuildContext context, {Future<void> Function()? onChanged}) async {
  final api = AppScope.read(context).api;
  final out = await _openForm(context, _SetupForm(
    title: 'New course',
    action: 'Make course',
    intro: 'The course is at your school, and you teach it. Add learners, units and lessons next.',
    unsure: 'We couldn\'t confirm whether the course was made. Check your courses before trying again.',
    fields: const [
      _Field('title', 'Course title', hint: 'For example, Grade 4 Math'),
      _Field('subject', 'Subject', max: 40),
      _Field('gradeLevel', 'Grade', max: 4, hint: 'Up to 4 characters, for example 4 or K'),
      _Field('term', 'Term', max: 40, initial: 'Year'),
    ],
    submit: (v) async => obj((await api.post('/api/learning/courses', v)).data),
    refusal: (e) => switch (e.error) {
      'invalid_course' => 'Check the course: a title, a subject, a grade of up to 4 characters and a term.',
      _ when e.status == 403 => 'You can\'t make courses in this profile.',
      _ => _fallback,
    },
  ));
  if (out == null || !context.mounted) return;
  if (out.notice != null) {
    toast(context, out.notice!);
    return onChanged?.call();
  }
  final c = obj(out.data);
  toast(context, 'Course made.');
  await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => CourseScreen(courseId: str(c['id']), title: str(c['title']))));
  await onChanged?.call();
}

/// Where a screen needs a course and the teacher has none: offer to make one.
Future<void> offerNewCourse(BuildContext context, String then) async {
  if (!canSetUpCourses(context)) return toast(context, 'Make a course first, then $then.');
  if (!await confirm(context, title: 'Make a course first', text: 'You don\'t have a course yet. Make one now, then $then.', action: 'Make a course') ||
      !context.mounted) { return; }
  await newCourse(context);
}

/// Course setup for the teacher who manages the course: learners, units and primary sources.
class CourseSetupCard extends StatelessWidget {
  const CourseSetupCard({super.key, required this.course, required this.onChanged});
  final CourseDetail course;
  final Future<void> Function() onChanged;

  Future<void> _addUnit(BuildContext context) async {
    final api = AppScope.read(context).api;
    final out = await _openForm(context, _SetupForm(
      title: 'Add a unit',
      action: 'Add unit',
      unsure: 'We couldn\'t confirm whether the unit was added. Check the course before trying again.',
      fields: const [_Field('title', 'Unit title'), _Field('summary', 'Summary', max: 1000, required: false, lines: 3)],
      submit: (v) async => (await api.post('/api/learning/courses/${_id(course.id)}/units',
          {'title': v['title'], 'summary': v['summary']!.isEmpty ? null : v['summary']})).data,
      refusal: (e) => switch (e.error) {
        'invalid_unit' => 'Give the unit a title of up to 120 characters.',
        'invalid_value' => 'This course can\'t take more units.',
        'not_your_course' || 'course_not_found' => _notYours,
        _ => _fallback,
      },
    ));
    if (out == null || !context.mounted) return;
    toast(context, out.notice ?? 'Unit added.');
    await onChanged();
  }

  @override
  Widget build(BuildContext context) => SectionCard(title: 'Set up this course', children: [
        Text(course.students.isEmpty
            ? 'No learners yet.'
            : '${course.students.length} learner${course.students.length == 1 ? '' : 's'} in this course.'),
        if (course.units.isEmpty) const Text('No units yet. Add a unit, then write its lessons.'),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          FilledButton.tonalIcon(
            icon: const Icon(Icons.group_add_outlined),
            label: const Text('Add learners'),
            onPressed: () async {
              final added = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => _AddLearnersScreen(course: course)));
              if (added == true) await onChanged();
            },
          ),
          FilledButton.tonalIcon(icon: const Icon(Icons.playlist_add), label: const Text('Add a unit'), onPressed: () => _addUnit(context)),
        ]),
      ]);
}

/// "Write a lesson" for one unit of a course the teacher manages.
class WriteLessonButton extends StatelessWidget {
  const WriteLessonButton({super.key, required this.course, required this.unit, required this.onChanged});
  final CourseDetail course;
  final CourseUnit unit;
  final Future<void> Function() onChanged;

  Future<void> _write(BuildContext context) async {
    final app = AppScope.read(context);
    final owner = app.me;
    final api = app.api;
    final List<Json> approved;
    try {
      approved = objs((await api.get('/api/learning/sources'))['data']).where((s) => s['status'] == 'approved').toList();
    } on ApiException catch (e) {
      if (context.mounted) toast(context, e.isOffline ? 'You\'re offline. EduOS needs a connection to show school data.' : 'Couldn\'t load the primary sources.');
      return;
    }
    if (!context.mounted) return;
    final out = await _openForm(context, _SetupForm(
      title: 'Write a lesson',
      previewOwner: owner?.role == 'teacher' ? owner : null,
      action: 'Save lesson',
      intro: 'Unit ${unit.seq}: ${unit.title}. The lesson is saved as a draft, and a school leader approves its text before Christie uses it.',
      unsure: 'We couldn\'t confirm whether the lesson was saved. Check the unit before trying again.',
      fields: [
        const _Field('title', 'Lesson title'),
        const _Field('objective', 'Goal', max: 300, lines: 2, hint: 'What learners will be able to do'),
        const _Field('content', 'Lesson text', max: 8000, lines: 6),
        // shortcut: one primary source per lesson from the phone (the API takes up to 6), upgrade if teachers ask for more.
        if (approved.isNotEmpty)
          _Field('sourceId', 'Primary source', required: false, options: [('', 'None'), for (final s in approved) (str(s['id']), str(s['title']))],
              hint: 'Only sources a school leader has approved'),
        if (approved.isNotEmpty)
          _Field('prompt', 'Question about the source', max: 300, required: false, lines: 2,
              check: (v, all) => (all['sourceId'] ?? '').isNotEmpty && v.isEmpty ? 'Ask learners one question about the source.' : null),
      ],
      submit: (v) async => (await api.post('/api/learning/lessons', {
        'courseId': course.id,
        'unitId': unit.id,
        'title': v['title'],
        'objective': v['objective'],
        'content': v['content'],
        if ((v['sourceId'] ?? '').isNotEmpty) 'sources': [{'sourceId': v['sourceId'], 'prompts': [v['prompt']]}],
      })).data,
      refusal: (e) => switch (e.error) {
        'invalid_lesson' => 'Fill in the title, goal and lesson text.',
        'unit_not_in_course' => 'That unit isn\'t in this course any more.',
        'source_not_approved' => 'That primary source isn\'t approved. Choose another, or none.',
        'invalid_value' => 'This unit can\'t take more lessons.',
        'not_your_course' || 'course_not_found' => _notYours,
        _ => _fallback,
      },
    ));
    if (out == null || !context.mounted) return;
    if (out.notice != null) {
      toast(context, out.notice!);
      return onChanged();
    }
    toast(context, 'Lesson saved as a draft. It waits for a school leader\'s approval.');
    final id = str(obj(out.data)['id']);
    if (id.isNotEmpty) await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => LessonScreen(lessonId: id)));
    await onChanged();
  }

  @override
  Widget build(BuildContext context) => Align(
        alignment: Alignment.centerLeft,
        child: OutlinedButton.icon(
          icon: const Icon(Icons.edit_note),
          label: Text('Write a lesson', semanticsLabel: 'Write a lesson: unit ${unit.seq}, ${unit.title}'),
          onPressed: () => _write(context),
        ),
      );
}

/// Learners who aren't in the course yet, then POST /api/learning/courses/:id/enrollments. A teacher
/// picks from their roster (GET /api/rosters); a principal searches the school's student directory
/// (GET /api/students), as the web does. Names show here only.
class _AddLearnersScreen extends StatefulWidget {
  const _AddLearnersScreen({required this.course});
  final CourseDetail course;

  @override
  State<_AddLearnersScreen> createState() => _AddLearnersScreenState();
}

typedef _Learner = ({String id, String name, String? grade});

class _AddLearnersScreenState extends State<_AddLearnersScreen> {
  static const _max = 60; // the API takes up to 60 learners a time
  final Set<String> _picked = {};
  final _query = TextEditingController();
  String _term = '';
  bool _busy = false;

  bool get _directory => AppScope.read(context).me?.role != 'teacher';

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  Future<(List<_Learner>, bool)> _load() async {
    final api = AppScope.read(context).api;
    final enrolled = {for (final s in widget.course.students) str(s['student_id'])};
    final byId = <String, _Learner>{};
    final Json page;
    if (_directory) {
      page = await api.get('/api/students?limit=50${_term.isEmpty ? '' : '&q=${Uri.encodeQueryComponent(_term)}'}');
      for (final s in objs(page['data'])) {
        byId[str(s['id'])] = (id: str(s['id']), name: str(s['display_name']), grade: strOrNull(s['grade_level']));
      }
    } else {
      page = await api.get('/api/rosters?limit=1000');
      for (final r in objs(page['data'])) {
        byId[str(r['student_id'])] = (id: str(r['student_id']), name: str(r['student_name']), grade: null);
      }
    }
    byId.removeWhere((id, _) => enrolled.contains(id));
    return (byId.values.toList(), obj(page['page'])['nextOffset'] != null);
  }

  Future<void> _find(Future<void> Function() reload) async {
    if (_busy) return;
    setState(() {
      _term = _query.text.trim();
      _picked.clear(); // a new search shows other learners; nobody hidden stays chosen
    });
    await reload();
  }

  Future<void> _add() async {
    if (_busy || _picked.isEmpty) return;
    setState(() => _busy = true);
    try {
      final r = obj((await AppScope.read(context).api.post('/api/learning/courses/${_id(widget.course.id)}/enrollments', {'studentIds': _picked.toList()})).data);
      if (!mounted) return;
      final n = integer(r['enrolled']);
      toast(context, 'Added $n learner${n == 1 ? '' : 's'}.');
      Navigator.pop(context, true);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      toast(context, switch (e.error) {
        _ when _unsure(e) => 'We couldn\'t confirm whether the learners were added. Check the course before trying again.',
        _ when e.status == 409 => _changed,
        'student_not_at_school' => 'Some of those learners aren\'t at this course\'s school.',
        'not_your_course' || 'course_not_found' => _notYours,
        _ => 'Couldn\'t add them.',
      });
      if (_unsure(e) || e.status == 409) Navigator.pop(context, true); // the course is read again
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Add learners')),
        body: Loader<(List<_Learner>, bool)>(
          load: _load,
          builder: (context, d, reload) {
            final (learners, more) = d;
            final directory = _directory;
            return ListView(padding: const EdgeInsets.all(16), children: [
              SectionCard(title: widget.course.title, children: [
                Text(directory ? 'Learners at your school who aren\'t in this course yet.' : 'Learners on your roster who aren\'t in this course yet.'),
                if (directory) ...[
                  TextField(
                    controller: _query,
                    enabled: !_busy,
                    maxLength: 100,
                    textInputAction: TextInputAction.search,
                    decoration: const InputDecoration(labelText: 'Find a learner by name or student number', counterText: ''),
                    onSubmitted: (_) => _find(reload),
                  ),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: OutlinedButton.icon(icon: const Icon(Icons.search), label: const Text('Find'), onPressed: _busy ? null : () => _find(reload)),
                  ),
                ],
                if (more)
                  Notice(directory
                      ? 'Showing the first 50. Search by name or student number to find others.'
                      : 'Your roster is long, so only its first 1,000 learners are listed.'),
                if (_picked.length >= _max) const Notice('You can add up to 60 learners at a time.'),
                if (learners.isEmpty)
                  EmptyState(directory
                      ? 'No one else at your school matches. Try another name or number.'
                      : 'Everyone on your roster is in this course. Learners join your roster through the school office.'),
                for (final r in learners)
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    value: _picked.contains(r.id),
                    title: Text(r.name),
                    subtitle: r.grade == null ? null : Text('Grade ${r.grade}'),
                    onChanged: _busy || (!_picked.contains(r.id) && _picked.length >= _max)
                        ? null
                        : (v) => setState(() => v == true ? _picked.add(r.id) : _picked.remove(r.id)),
                  ),
              ]),
              FilledButton(
                style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(56)),
                onPressed: _busy || _picked.isEmpty ? null : _add,
                child: Text(_picked.isEmpty ? 'Choose learners to add' : 'Add ${_picked.length} learner${_picked.length == 1 ? '' : 's'}'),
              ),
            ]);
          },
        ),
      );
}

/// Primary sources waiting for a school leader, and "Add a primary source" (POST /api/learning/sources).
class PrimarySourcesCard extends StatefulWidget {
  const PrimarySourcesCard({super.key});

  @override
  State<PrimarySourcesCard> createState() => _PrimarySourcesCardState();
}

class _PrimarySourcesCardState extends State<PrimarySourcesCard> {
  Key _loadKey = UniqueKey();
  static final _url = RegExp(r'^https://(www\.)?(loc\.gov|archives\.gov)/\S{1,255}$');

  Future<void> _add() async {
    final api = AppScope.read(context).api;
    final out = await _openForm(context, _SetupForm(
      title: 'Add a primary source',
      action: 'Send for approval',
      intro: 'Link an item at the Library of Congress or the National Archives. EduOS keeps the link and these details only. '
          'A school leader approves it before it can go in a lesson.',
      unsure: 'We couldn\'t confirm whether the source was saved. Check Primary sources before trying again.',
      fields: [
        const _Field('title', 'Title', max: 200),
        const _Field('archive', 'Archive', initial: 'Library of Congress',
            options: [('Library of Congress', 'Library of Congress'), ('National Archives', 'National Archives')]),
        _Field('url', 'Link to the item', max: 280, hint: 'Starts with https://www.loc.gov/ or https://www.archives.gov/',
            check: (v, _) => _url.hasMatch(v) ? null : 'Use a link to the item at loc.gov or archives.gov.'),
        const _Field('kind', 'Kind', initial: 'document', options: [
          ('document', 'Document'), ('photograph', 'Photograph'), ('letter', 'Letter'), ('telegram', 'Telegram'),
          ('map', 'Map'), ('speech', 'Speech'), ('other', 'Other'),
        ]),
        const _Field('rights', 'Rights', max: 300, lines: 2, hint: 'As the archive states them, for example "No known restrictions"'),
        const _Field('description', 'Description', max: 1000, lines: 3),
        const _Field('creator', 'Creator', max: 200, required: false),
        const _Field('date', 'Date', max: 60, required: false),
        const _Field('excerpt', 'Excerpt', max: 6000, required: false, lines: 4),
      ],
      submit: (v) async => (await api.post('/api/learning/sources', {
        for (final k in const ['title', 'archive', 'url', 'kind', 'rights', 'description']) k: v[k],
        for (final k in const ['creator', 'date', 'excerpt']) if (v[k]!.isNotEmpty) k: v[k],
      })).data,
      refusal: (e) => e.error == 'invalid_source' ? 'Link a real item at loc.gov or archives.gov and state its rights.' : _fallback,
    ));
    if (out == null || !mounted) return;
    toast(context, out.notice ?? 'Sent to a school leader for approval.');
    setState(() => _loadKey = UniqueKey());
  }

  /// Sources still waiting for a leader; null when they couldn't be read (offline shows InlineLoader's notice).
  Future<List<Json>?> _drafts() async {
    try {
      return objs((await AppScope.read(context).api.get('/api/learning/sources'))['data']).where((s) => s['status'] == 'draft').toList();
    } on ApiException catch (e) {
      if (e.isOffline) rethrow;
      return null;
    }
  }

  @override
  Widget build(BuildContext context) => SectionCard(title: 'Primary sources', children: [
        // Inside the course's list: InlineLoader, since a Loader's error view is a list of its own.
        InlineLoader<List<Json>?>(
          key: _loadKey,
          load: _drafts,
          builder: (context, drafts) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(drafts == null
                ? 'Couldn\'t load the sources waiting for approval.'
                : drafts.isEmpty ? 'No sources are waiting for approval.' : 'Waiting for a school leader\'s approval:'),
            for (final s in drafts ?? const <Json>[]) Text('• ${str(s['title'])}'),
          ]),
        ),
        const SizedBox(height: 8),
        FilledButton.tonalIcon(icon: const Icon(Icons.library_add_outlined), label: const Text('Add a primary source'), onPressed: _add),
      ]);
}

/// On a lesson the teacher manages: its approval and who sees it, Edit, and Show to / Hide from learners.
class LessonSetupActions extends StatefulWidget {
  const LessonSetupActions({super.key, required this.lesson, required this.onChanged});
  final LessonDetail lesson;
  final Future<void> Function() onChanged;

  @override
  State<LessonSetupActions> createState() => _LessonSetupActionsState();
}

class _LessonSetupActionsState extends State<LessonSetupActions> {
  bool _busy = false;
  String get _path => '/api/learning/lessons/${_id(widget.lesson.id)}';

  String _refusal(ApiException e) => switch (e.error) {
        'invalid_lesson_update' => 'Fill in the title, goal and lesson text.',
        'lesson_not_found' => _notYours,
        _ => _fallback,
      };

  Future<void> _edit() async {
    final l = widget.lesson;
    final api = AppScope.read(context).api;
    final out = await _openForm(context, _SetupForm(
      title: 'Edit lesson',
      action: 'Save changes',
      intro: l.approved ? 'Changing the text sends it to a school leader for approval again.' : null,
      unsure: 'We couldn\'t confirm whether the lesson was saved. Check it before trying again.',
      fields: [
        _Field('title', 'Lesson title', initial: l.title),
        _Field('objective', 'Goal', max: 300, lines: 2, initial: l.objective),
        _Field('content', 'Lesson text', max: 8000, lines: 6, initial: l.content),
      ],
      submit: (v) async {
        final changes = {
          if (v['title'] != l.title) 'title': v['title'],
          if (v['objective'] != l.objective) 'objective': v['objective'],
          if (v['content'] != l.content) 'content': v['content'],
        };
        if (changes.isEmpty) return const {'unchanged': true};
        return obj((await api.patch(_path, changes))['data']);
      },
      refusal: _refusal,
    ));
    if (out == null || !mounted) return;
    final r = obj(out.data);
    toast(context, out.notice ?? (r['unchanged'] == true ? 'Nothing changed.' : r['approved'] == true ? 'Saved.' : 'Saved. It waits for a school leader\'s approval.'));
    if (r['unchanged'] != true) await widget.onChanged();
  }

  Future<void> _show(bool show) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.patch(_path, {'status': show ? 'published' : 'draft'});
      if (mounted) toast(context, show ? 'Learners in the course can see this lesson now.' : 'Hidden from learners.');
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, switch (e.error) {
        _ when _unsure(e) => 'We couldn\'t confirm whether that changed. Check the lesson before trying again.',
        'leo_draft_needs_approval' => 'A school leader approves this draft before learners see it.',
        _ when e.status == 409 => _changed,
        _ => _refusal(e),
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (mounted) await widget.onChanged();
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.lesson;
    final shown = l.status == 'published';
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Wrap(spacing: 8, runSpacing: 4, children: [
        StatusChip(l.approved ? 'present' : 'expected', text: l.approved ? 'Approved' : 'Needs approval'),
        StatusChip(shown ? 'current' : 'expected', text: shown ? 'Learners can see it' : 'Draft: learners can\'t see it'),
      ]),
      const SizedBox(height: 8),
      Wrap(spacing: 8, runSpacing: 8, children: [
        OutlinedButton.icon(icon: const Icon(Icons.edit_outlined), label: const Text('Edit lesson'), onPressed: _busy ? null : _edit),
        OutlinedButton.icon(
          icon: Icon(shown ? Icons.visibility_off_outlined : Icons.visibility_outlined),
          label: Text(shown ? 'Hide from learners' : 'Show to learners'),
          onPressed: _busy ? null : () => _show(!shown),
        ),
      ]),
    ]);
  }
}
