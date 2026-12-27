import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'co_written_drafts_screen.dart';
import 'coach_plans_screen.dart';
import 'course_setup.dart';
import 'courses_screen.dart';

typedef _Viewer = ({String userId, String districtId, String? schoolId});

_Viewer? _viewer(BuildContext context) {
  final app = AppScope.of(context);
  final me = app.me;
  // The server lets teachers and principals share and copy (a vice principal's session acts as 'principal').
  if (me == null || !me.inDistrict || (me.role != 'teacher' && me.role != 'principal') || app.isTv) return null;
  return (userId: me.userId, districtId: me.districtId, schoolId: me.schoolId);
}

/// Whether this person shares and copies materials on the phone (a teacher or principal in a district, not a TV).
bool canShareMaterials(BuildContext context) => _viewer(context) != null;

/// A write whose answer never arrived (offline, timeout or a server error) may have been saved.
bool _unsure(ApiException e) => e.isOffline || e.status >= 500;

/// TEACH-02: share a lesson or unit you manage (POST /api/materials).
/// When words match students in the district, you see them and either
/// edit first or confirm they aren't students, and only then is it sent again.
Future<void> shareMaterial(BuildContext context, {required String kind, required String id, required String title}) async {
  final summary = await showDialog<String>(context: context, builder: (_) => _ShareDialog(kind: kind, title: title));
  if (summary == null || !context.mounted) return;
  final api = AppScope.read(context).api;
  Future<WriteResult> post(bool confirmed) =>
      api.post('/api/materials', {'kind': kind, 'sourceId': id, 'summary': summary.isEmpty ? null : summary, 'confirmNotStudents': confirmed});
  try {
    try {
      await post(false);
    } on ApiException catch (e) {
      if (e.error != 'may_mention_students') rethrow;
      final words = (e.body?['words'] is List ? e.body!['words'] as List : const []).map((w) => '$w').join(', ');
      if (!context.mounted) return;
      final sure = await confirm(context,
          title: 'Does this mention a student?',
          text: 'These words match students in the district: $words. Shared materials must not name students. '
              'Edit the text, or share it if these words aren\'t students (for example, a place or a historical person).',
          action: 'They aren\'t students: share',
          dismiss: 'Edit first');
      if (!sure) return;
      await post(true);
    }
    if (context.mounted) toast(context, 'Shared with colleagues.');
  } on ApiException catch (e) {
    if (!context.mounted) return;
    toast(context, _unsure(e)
        ? 'We couldn\'t confirm whether it was shared. Check Shared materials before trying again.'
        : e.error == 'unit_has_no_lessons' ? 'Add a lesson to the unit first.' : 'Couldn\'t share it.');
  }
}

class _ShareDialog extends StatefulWidget {
  const _ShareDialog({required this.kind, required this.title});
  final String kind, title;

  @override
  State<_ShareDialog> createState() => _ShareDialogState();
}

class _ShareDialogState extends State<_ShareDialog> {
  final _note = TextEditingController();

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text('Share “${widget.title}” with colleagues'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Teachers and principals at every school in the district will see this ${widget.kind == 'unit' ? 'unit and its lessons' : 'lesson'} '
              'and can copy it into their own courses. Sharing again later updates it.'),
          TextField(controller: _note, maxLength: 500, minLines: 2, maxLines: 4,
              decoration: const InputDecoration(labelText: 'A note for colleagues (optional)', hintText: 'What it\'s for, what worked')),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, _note.text.trim()), child: const Text('Share')),
        ],
      );
}

typedef _CopyTarget = ({String courseId, String courseTitle, String? unitId});

/// Pick the course (and, for a lesson, the unit) a shared material is copied into.
class _CopyDialog extends StatefulWidget {
  const _CopyDialog({required this.material, required this.courses});
  final Json material;
  final List<Json> courses;

  @override
  State<_CopyDialog> createState() => _CopyDialogState();
}

class _CopyDialogState extends State<_CopyDialog> {
  late Json _course = widget.courses.first;
  late Future<List<CourseUnit>> _units = _loadUnits();
  String? _unit;
  String? _unitError;

  bool get _lesson => widget.material['kind'] == 'lesson';

  Future<List<CourseUnit>> _loadUnits() async {
    if (!_lesson) return const [];
    final id = Uri.encodeComponent(str(_course['id']));
    return CourseDetail.fromJson(obj((await AppScope.read(context).api.get('/api/learning/courses/$id'))['data'])).units.where((u) => u.id.isNotEmpty).toList();
  }

  void _done() {
    if (_lesson && _unit == null) return setState(() => _unitError = 'Choose a unit (or add one to the course first).');
    Navigator.pop<_CopyTarget>(context, (courseId: str(_course['id']), courseTitle: str(_course['title']), unitId: _lesson ? _unit : null));
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text('Copy “${str(widget.material['title'])}”'),
        content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('${_lesson ? 'The lesson is' : 'The unit and its lessons are'} added to your course as drafts you can change. '
              'A school leader approves lessons before Christie uses them.'),
          const SizedBox(height: 8),
          DropdownButtonFormField<Json>(
            initialValue: _course,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Into course'),
            items: [for (final c in widget.courses) DropdownMenuItem(value: c, child: Text('${str(c['title'])} · ${str(c['term'])}', overflow: TextOverflow.ellipsis))],
            onChanged: (c) {
              if (c == null || c == _course) return;
              setState(() { _course = c; _unit = null; _unitError = null; _units = _loadUnits(); });
            },
          ),
          if (_lesson)
            FutureBuilder<List<CourseUnit>>(
              future: _units,
              builder: (context, snap) {
                if (snap.connectionState != ConnectionState.done) return const Padding(padding: EdgeInsets.all(12), child: Center(child: CircularProgressIndicator()));
                if (snap.hasError) {
                  return Text(snap.error is ApiException && (snap.error as ApiException).isOffline
                      ? 'You\'re offline. EduOS needs a connection to show school data.' : 'Couldn\'t load this course\'s units.');
                }
                final units = snap.data!;
                if (units.isEmpty) return const Text('This course has no units yet. Add one to the course first.');
                return DropdownButtonFormField<String>(
                  key: ValueKey(str(_course['id'])),
                  initialValue: _unit,
                  isExpanded: true,
                  decoration: InputDecoration(labelText: 'Into unit', errorText: _unitError),
                  items: [for (final u in units) DropdownMenuItem(value: u.id, child: Text('Unit ${u.seq}: ${u.title}', overflow: TextOverflow.ellipsis))],
                  onChanged: (v) => setState(() { _unit = v; _unitError = null; }),
                );
              },
            ),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(onPressed: _done, child: const Text('Copy')),
        ],
      );
}

class SharedMaterialsEntry extends StatelessWidget {
  const SharedMaterialsEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final viewer = _viewer(context);
    if (viewer == null) return const SizedBox.shrink();
    return SectionCard(title: 'Shared materials', children: [
      const Text('Browse lessons and units shared by educators in your district, and copy one into your course.'),
      const SizedBox(height: 8),
      FilledButton.tonalIcon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _SharedMaterialsScreen(viewer: viewer))),
        icon: const Icon(Icons.menu_book_outlined),
        label: const Text('Browse shared materials'),
      ),
    ]);
  }
}

class _SharedMaterialsScreen extends StatefulWidget {
  const _SharedMaterialsScreen({required this.viewer});
  final _Viewer viewer;

  @override
  State<_SharedMaterialsScreen> createState() => _SharedMaterialsScreenState();
}

class _SharedMaterialsScreenState extends State<_SharedMaterialsScreen> {
  final _search = TextEditingController();
  String _kind = 'lesson';
  String _query = '';
  Key _loadKey = UniqueKey();
  bool _busy = false;

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  void _reload() => setState(() => _loadKey = UniqueKey());

  /// Runs one write at a time; the list is read again whenever the outcome may have changed it.
  Future<void> _act(Future<void> Function() write) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await write();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _copy(Json m) => _act(() async {
    final api = AppScope.read(context).api;
    final List<Json> courses;
    try {
      courses = objs(obj((await api.get('/api/learning/courses'))['data'])['courses']).where((c) => _materialId.hasMatch(str(c['id']))).toList();
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. EduOS needs a connection to show school data.' : 'Couldn\'t load your courses.');
      return;
    }
    if (!mounted) return;
    if (courses.isEmpty) return offerNewCourse(context, 'copy into it');
    final target = await showDialog<_CopyTarget>(context: context, builder: (_) => _CopyDialog(material: m, courses: courses));
    if (target == null || !mounted) return;
    try {
      final r = obj((await api.post('/api/materials/${Uri.encodeComponent(str(m['id']))}/copy', {
        'courseId': target.courseId,
        if (target.unitId != null) 'unitId': target.unitId,
      })).data);
      if (!mounted) return;
      toast(context, 'Copied into your course as a draft.');
      _reload();
      final lessonId = str(r['id']);
      await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => r['kind'] == 'lesson' && _materialId.hasMatch(lessonId)
          ? LessonScreen(lessonId: lessonId)
          : CourseScreen(courseId: target.courseId, title: target.courseTitle)));
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, switch (e.error) {
        _ when _unsure(e) => 'We couldn\'t confirm whether it was copied. Check your course before trying again.',
        'material_not_found' => 'It\'s no longer shared.',
        'course_not_found' => 'You can copy only into a course you teach.',
        'unit_full' => 'That unit is full. Choose another unit.',
        'course_full' => 'That course is full.',
        _ => 'Couldn\'t copy it.',
      });
      if (_unsure(e) || e.error == 'material_not_found') _reload();
    }
  });

  Future<void> _withdraw(Json m) => _act(() async {
    if (!await confirm(context, title: 'Stop sharing?', text: 'Colleagues won\'t see it any more. Copies they already made stay theirs.', action: 'Stop sharing', danger: true) || !mounted) return;
    try {
      await AppScope.read(context).api.post('/api/materials/${Uri.encodeComponent(str(m['id']))}/withdraw');
      if (mounted) toast(context, 'No longer shared.');
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, _unsure(e)
          ? 'We couldn\'t confirm whether it stopped being shared. Check the list before trying again.'
          : e.status == 404 ? 'It\'s no longer shared.' : 'Couldn\'t change it.');
      if (!_unsure(e) && e.status != 404) return;
    }
    if (mounted) _reload();
  });

  Future<List<Json>> _load() async {
    final kind = _kind;
    final path = Uri(path: '/api/materials', queryParameters: {
      'kind': kind,
      if (_query.isNotEmpty) 'q': _query,
    }).toString();
    final data = (await AppScope.read(context).api.get(path))['data'];
    return objs(data).where((m) => m['status'] == 'shared' && m['kind'] == kind && _materialId.hasMatch(str(m['id']))).toList();
  }

  void _submit() => setState(() {
    _query = _search.text.trim();
    _loadKey = UniqueKey();
  });

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Shared materials')),
    body: _viewer(context) != widget.viewer
        ? const Center(child: Text('Shared materials are not available in this profile.'))
        : Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                DropdownButtonFormField<String>(
                  initialValue: _kind,
                  decoration: const InputDecoration(labelText: 'Material type'),
                  items: const [DropdownMenuItem(value: 'lesson', child: Text('Lessons')), DropdownMenuItem(value: 'unit', child: Text('Units'))],
                  onChanged: (value) {
                    if (value == null) return;
                    setState(() { _kind = value; _query = _search.text.trim(); _loadKey = UniqueKey(); });
                  },
                ),
                const SizedBox(height: 8),
                TextField(controller: _search, maxLength: 80, textInputAction: TextInputAction.search,
                  decoration: const InputDecoration(labelText: 'Title, subject or note'), onSubmitted: (_) => _submit()),
                FilledButton.tonal(onPressed: _submit, child: const Text('Search')),
              ]),
            ),
            Expanded(child: Loader<List<Json>>(key: _loadKey, load: _load, builder: (context, materials, reload) => ListView(
              padding: const EdgeInsets.all(16),
              children: [
                const Notice('To share your own, open a lesson or a unit in Courses and choose Share with colleagues.'),
                if (materials.isEmpty) const SectionCard(children: [EmptyState('No shared materials match. Try another search or material type.')]),
                for (final m in materials) SectionCard(title: str(m['title']), children: [
                  Text(_metadata(m)),
                  if (str(m['summary']).isNotEmpty) Text(str(m['summary'])),
                  Wrap(spacing: 8, runSpacing: 4, children: [
                    TextButton(onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _MaterialPreview(viewer: widget.viewer, id: str(m['id'])))),
                      child: Text('Preview ${str(m['title'])}')),
                    FilledButton.tonal(onPressed: _busy ? null : () => _copy(m),
                      child: Text('Copy to my course', semanticsLabel: 'Copy to my course: ${str(m['title'])}')),
                    OutlinedButton(onPressed: _busy ? null : () => _act(() => startDraft(context, from: 'material', sourceId: str(m['id']))),
                      child: Text('Co-write from', semanticsLabel: 'Co-write from: ${str(m['title'])}')),
                    if (m['mine'] == true)
                      OutlinedButton(onPressed: _busy ? null : () => _withdraw(m),
                        child: Text('Stop sharing', semanticsLabel: 'Stop sharing ${str(m['title'])}')),
                  ]),
                ]),
                SectionCard(title: 'Practice plans and playbooks', children: [
                  const Text('Coaches share these in the coaching library. Copy one into your plans from there.'),
                  OutlinedButton.icon(
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const CoachPlansScreen())),
                    icon: const Icon(Icons.sports_outlined),
                    label: const Text('Open the coaching library'),
                  ),
                ]),
              ],
            ))),
          ]),
  );
}

final _materialId = RegExp(r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$');

String _metadata(Json m) => '${m['kind'] == 'unit' ? 'Unit' : 'Lesson'} · ${str(m['subject'])} · Grade ${str(m['grade_level'])} · '
    '${m['mine'] == true ? 'You' : str(m['author'])}, ${str(m['school'])} · Version ${integer(m['version'])}${integer(m['copies']) > 0 ? ' · copied ${integer(m['copies'])}×' : ''}';

class _MaterialPreview extends StatelessWidget {
  const _MaterialPreview({required this.viewer, required this.id});
  final _Viewer viewer;
  final String id;

  Future<Json> _load(BuildContext context) async {
    final m = obj((await AppScope.read(context).api.get('/api/materials/$id'))['data']);
    if (m['id'] != id || m['status'] != 'shared' || !const ['lesson', 'unit'].contains(m['kind']) || m['body'] is! Map) {
      throw const ApiException(404, 'material_not_found');
    }
    return m;
  }

  Widget _lesson(Json l, {bool hideTitle = false}) => SectionCard(title: hideTitle ? null : str(l['title']), children: [
    Text('Goal: ${str(l['objective'])}'),
    const SizedBox(height: 8),
    Text(str(l['content'])),
    if (objs(l['standards']).isNotEmpty) Text('Standards: ${objs(l['standards']).map((s) => str(s['code'])).join(', ')}'),
    if (objs(l['sources']).isNotEmpty) Text('Primary sources: ${objs(l['sources']).map((s) => str(s['title'])).join('; ')}'),
  ]);

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Material preview')),
    body: _viewer(context) != viewer
        ? const Center(child: Text('Shared materials are not available in this profile.'))
        : Loader<Json>(load: () => _load(context), builder: (context, m, reload) {
            final body = obj(m['body']);
            return ListView(padding: const EdgeInsets.all(16), children: [
              SectionCard(title: str(m['title']), children: [
                Text(_metadata(m)),
                if (str(m['summary']).isNotEmpty) Text(str(m['summary'])),
                if (m['kind'] == 'unit' && str(body['summary']).isNotEmpty) Text(str(body['summary'])),
              ]),
              if (m['kind'] == 'unit') ...objs(body['lessons']).map(_lesson) else _lesson(body, hideTitle: true),
            ]);
          }),
  );
}
