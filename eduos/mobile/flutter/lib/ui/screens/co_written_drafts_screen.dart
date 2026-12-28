// TEACH-03 on the phone (APP-03): lessons, units, practice plans and
// playbooks that teachers write together, through /api/drafts
// (src/drafts-routes.js). A draft sits outside every course, so co-writers
// never share a roster. Saves carry the version the teacher started from; the
// server merges colleagues' changes or, when both changed the same part,
// returns theirs and the phone keeps the teacher's own text beside it.
// None of these writes is queued offline.

import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'course_setup.dart';

typedef _Viewer = ({String userId, String districtId, String? schoolId});

/// The server lets teachers and principals co-write (a vice principal's session
/// acts as 'principal'); on the phone this sits in the teacher's School day tab
/// and the principal's Colleagues tab, in a district and not on a TV.
_Viewer? _viewer(BuildContext context) {
  final app = AppScope.of(context);
  final me = app.me;
  if (me == null || !me.inDistrict || (me.role != 'teacher' && me.role != 'principal') || app.isTv) return null;
  return (userId: me.userId, districtId: me.districtId, schoolId: me.schoolId);
}

const _kinds = {'lesson': 'Lesson', 'unit': 'Unit', 'practice': 'Practice plan', 'playbook': 'Playbook'};
const _itemKinds = {'drill': 'Drill', 'play': 'Play', 'note': 'Note'};
bool _coaching(String kind) => kind == 'practice' || kind == 'playbook';
String _enc(Object? id) => Uri.encodeComponent(str(id));
String _words(Object? v) => str(v).replaceAll('_', ' ');

/// A write whose answer never arrived may still have been saved.
bool _unknown(ApiException e) => e.isOffline || e.status >= 500;

Json _blankLesson() => {'title': '', 'objective': '', 'content': '', 'standards': <Object?>[], 'sources': <Object?>[]};
Json _blankItem() => {'kind': 'drill', 'title': '', 'minutes': null, 'description': '', 'equipment': ''};
Json _clone(Object? v) => obj(jsonDecode(jsonEncode(v)));

bool _same(Object? a, Object? b) {
  if (a is Map && b is Map) return a.length == b.length && a.keys.every((k) => b.containsKey(k) && _same(a[k], b[k]));
  if (a is List && b is List) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (!_same(a[i], b[i])) return false;
    }
    return true;
  }
  return a == b;
}

/// The value at a server conflict path such as `lessons[1].content`.
Object? _at(Object? body, String path) {
  Object? v = body;
  for (final part in path.split(RegExp(r'[.\[\]]+')).where((p) => p.isNotEmpty)) {
    final i = int.tryParse(part);
    v = i != null && v is List ? (i < v.length ? v[i] : null) : v is Map ? v[part] : null;
  }
  return v;
}

String _level(String kind, Object? grade) => _coaching(kind) ? str(grade) : 'Grade ${str(grade)}';

/// Start a draft from a lesson, unit or shared material (POST /api/drafts) and open it.
Future<void> startDraft(BuildContext context, {required String from, required String sourceId}) async {
  final viewer = _viewer(context);
  if (viewer == null) return;
  try {
    final r = await AppScope.read(context).api.post('/api/drafts', {'from': from, 'sourceId': sourceId});
    if (!context.mounted || _viewer(context) != viewer) return;
    toast(context, 'Draft started. Add colleagues to write it together.');
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _DraftScreen(viewer: viewer, id: str(obj(r.data)['id']))));
  } on ApiException catch (e) {
    if (!context.mounted || _viewer(context) != viewer) return;
    toast(context, _unknown(e)
        ? 'We couldn\'t confirm whether the draft was started. Check your co-written drafts before trying again.'
        : e.status == 404 && from == 'lesson' ? 'This lesson is no longer available.'
        : e.status == 404 ? 'It\'s no longer shared.' : 'Couldn\'t start the draft.');
  }
}

/// Start a separate draft without changing the lesson or inviting anyone.
class CoWriteLessonButton extends StatefulWidget {
  const CoWriteLessonButton({super.key, required this.lessonId});
  final String lessonId;

  @override
  State<CoWriteLessonButton> createState() => _CoWriteLessonButtonState();
}

class _CoWriteLessonButtonState extends State<CoWriteLessonButton> {
  bool _busy = false;

  @override
  Widget build(BuildContext context) {
    final viewer = _viewer(context);
    final id = widget.lessonId;
    if (viewer == null || id.isEmpty) return const SizedBox.shrink();
    return Align(
      alignment: Alignment.centerLeft,
      child: OutlinedButton.icon(
        icon: const Icon(Icons.edit_note),
        label: Text(_busy ? 'Starting draft…' : 'Co-write with colleagues'),
        onPressed: _busy ? null : () async {
          if (_busy) return;
          setState(() => _busy = true);
          try {
            final ok = await confirm(context,
              title: 'Start a co-written draft?',
              text: 'Copy this lesson into a separate draft. The course stays unchanged. You can invite colleagues from the draft.',
              action: 'Start draft',
            );
            if (!context.mounted || !ok || widget.lessonId != id || _viewer(context) != viewer) return;
            await startDraft(context, from: 'lesson', sourceId: id);
          } finally {
            if (mounted) setState(() => _busy = false);
          }
        },
      ),
    );
  }
}

class CoWrittenDraftsEntry extends StatelessWidget {
  const CoWrittenDraftsEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final viewer = _viewer(context);
    if (viewer == null) return const SizedBox.shrink();
    return SectionCard(title: 'Co-written drafts', children: [
      const Text('Write a lesson or unit together with colleagues at any school.'),
      const SizedBox(height: 8),
      FilledButton.tonalIcon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _DraftsScreen(viewer: viewer))),
        icon: const Icon(Icons.edit_note_outlined),
        label: const Text('Open co-written drafts'),
      ),
    ]);
  }
}

class _DraftsScreen extends StatefulWidget {
  const _DraftsScreen({required this.viewer});
  final _Viewer viewer;

  @override
  State<_DraftsScreen> createState() => _DraftsScreenState();
}

class _DraftsScreenState extends State<_DraftsScreen> {
  final _title = TextEditingController(), _subject = TextEditingController(), _grade = TextEditingController();
  String _kind = 'lesson';
  bool _busy = false;
  Key _key = UniqueKey();

  @override
  void dispose() {
    _title.dispose();
    _subject.dispose();
    _grade.dispose();
    super.dispose();
  }

  void _reload() => setState(() => _key = UniqueKey());

  Future<void> _open(String id) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _DraftScreen(viewer: widget.viewer, id: id)));
    if (mounted) _reload();
  }

  Future<void> _start() async {
    final subject = _subject.text.trim(), grade = _grade.text.trim();
    if (subject.isEmpty || grade.isEmpty) {
      toast(context, 'Enter a subject and a grade.');
      return;
    }
    setState(() => _busy = true);
    try {
      final r = await AppScope.read(context).api.post('/api/drafts', {'from': 'blank', 'kind': _kind, 'title': _title.text.trim(), 'subject': subject, 'gradeLevel': grade});
      if (!mounted) return;
      _title.clear();
      toast(context, 'Draft started. Add colleagues to write it together.');
      await _open(str(obj(r.data)['id']));
    } on ApiException catch (e) {
      if (!mounted) return;
      if (_unknown(e)) {
        toast(context, 'We couldn\'t confirm whether the draft was started. Check your drafts before trying again.');
        _reload();
      } else {
        toast(context, 'Couldn\'t start the draft.');
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Co-written drafts')),
        body: _viewer(context) != widget.viewer
            ? const Center(child: Text('Co-written drafts are not available in this profile.'))
            : Loader<List<Json>>(
                key: _key,
                load: () async => objs((await AppScope.read(context).api.get('/api/drafts'))['data']),
                builder: (context, drafts, reload) => ListView(padding: const EdgeInsets.all(16), children: [
                  const Padding(
                    padding: EdgeInsets.only(bottom: 12),
                    child: Text('Write a lesson or unit together with colleagues at any school. Drafts sit outside your courses, so no students or class lists are shared. '
                        'When it\'s ready, copy it into your course or put it in the library.'),
                  ),
                  SectionCard(title: 'Your drafts', children: [
                    if (drafts.isEmpty) const EmptyState('No drafts yet. Start one below.'),
                    for (final d in drafts)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(str(d['title'])),
                        subtitle: Text([
                          _kinds[d['kind']] ?? _words(d['kind']),
                          str(d['subject']),
                          _level(str(d['kind']), d['grade_level']),
                          d['with_names'] == null ? 'just you so far' : 'with ${str(d['with_names'])}',
                          'saved by ${str(d['updated_by'])} ${ago(date(d['updated_at']))}',
                        ].join(' · ')),
                        trailing: OutlinedButton(
                          onPressed: () => _open(str(d['id'])),
                          child: Semantics(label: 'Open draft: ${str(d['title'])}', excludeSemantics: true, child: const Text('Open')),
                        ),
                      ),
                  ]),
                  SectionCard(title: 'Start a draft', children: [
                    DropdownButtonFormField<String>(
                      initialValue: _kind,
                      decoration: const InputDecoration(labelText: 'What are you writing?'),
                      items: const [DropdownMenuItem(value: 'lesson', child: Text('A lesson')), DropdownMenuItem(value: 'unit', child: Text('A unit'))],
                      onChanged: (v) => setState(() => _kind = v ?? 'lesson'),
                    ),
                    TextField(controller: _title, maxLength: 120, decoration: const InputDecoration(labelText: 'Title (optional)')),
                    TextField(controller: _subject, maxLength: 40, decoration: const InputDecoration(labelText: 'Subject', hintText: 'e.g. Math')),
                    TextField(controller: _grade, maxLength: 4, decoration: const InputDecoration(labelText: 'Grade', hintText: 'e.g. 4')),
                    FilledButton(onPressed: _busy ? null : _start, child: const Text('Start writing')),
                  ]),
                ]),
              ),
      );
}

typedef _Notice = ({String text, bool warn, bool newer});

class _DraftScreen extends StatefulWidget {
  const _DraftScreen({required this.viewer, required this.id});
  final _Viewer viewer;
  final String id;

  @override
  State<_DraftScreen> createState() => _DraftScreenState();
}

class _DraftScreenState extends State<_DraftScreen> {
  Json? _d; // the draft as last read: kind, editors, history
  Object? _loadError;
  int _version = 0;
  Json _body = {};
  bool _dirty = false, _busy = false;
  _Notice? _notice;
  Map<String, String> _theirs = {}; // conflict path → the teacher's own unsaved text
  int _gen = 0; // new keys for the fields whenever the body is replaced or reshaped
  Timer? _timer;

  String get _path => '/api/drafts/${_enc(widget.id)}';
  String get _kind => str(_d?['kind']);

  @override
  void initState() {
    super.initState();
    unawaited(_load());
    // Pick up colleagues' saves while the teacher isn't typing; while they are, a save merges.
    _timer = Timer.periodic(const Duration(seconds: 20), (_) => _poll());
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<Json> _get() async => obj((await AppScope.read(context).api.get(_path))['data']);

  void _adopt(Json d) {
    _d = d;
    _version = integer(d['version']);
    _body = _clone(d['body']);
    _dirty = false;
    _theirs = {};
    _gen++;
  }

  Future<void> _load() async {
    setState(() => _loadError = null);
    try {
      final d = await _get();
      if (mounted) setState(() => _adopt(d));
    } on Object catch (e) {
      if (mounted) setState(() => _loadError = e);
    }
  }

  Future<void> _poll() async {
    if (_d == null || _busy) return;
    final Json now;
    try {
      now = await _get();
    } on Object {
      return;
    }
    if (!mounted || _busy || integer(now['version']) == _version) return;
    final by = str(now['updatedBy'], 'A colleague');
    setState(() {
      if (!_dirty) {
        _adopt(now);
        _notice = (text: '$by saved a newer version.', warn: false, newer: false);
      } else {
        _d = now; // editors and history; the teacher's text and base version stay
        if (_notice?.newer != true) _notice = (text: '$by saved a newer version. Saving will combine your changes with theirs.', warn: false, newer: true);
      }
    });
  }

  void _edited() {
    if (!_dirty) setState(() => _dirty = true);
  }

  void _reshape(void Function() change) => setState(() {
        change();
        _dirty = true;
        _gen++;
      });

  bool _minutesOk() => objs(_body['items']).every((it) {
        final m = it['minutes'];
        return m == null || (m is int && m >= 0 && m <= 240);
      });

  Future<void> _save() async {
    if (_busy) return;
    if (!_minutesOk()) {
      toast(context, 'Minutes must be a whole number from 0 to 240.');
      return;
    }
    setState(() => _busy = true);
    final mine = _clone(_body);
    try {
      final r = obj((await AppScope.read(context).api.put(_path, {'baseVersion': _version, 'body': mine}))['data']);
      if (!mounted) return;
      final warnings = (r['warnings'] as List? ?? const []).map(str).toList();
      setState(() {
        _version = integer(r['version']);
        _body = _clone(r['body']);
        _dirty = false;
        _theirs = {};
        _gen++;
        _notice = warnings.isNotEmpty
            ? (text: 'Saved. These words match students in the district: ${warnings.join(', ')}. Shared drafts must not name students.', warn: true, newer: false)
            : (text: r['merged'] == true ? 'Saved, together with a colleague\'s changes made at the same time.' : 'Saved.', warn: false, newer: false);
      });
      await _refreshDetails();
    } on ApiException catch (e) {
      if (!mounted) return;
      final current = obj(e.body?['current']);
      if (e.status == 409 && e.error == 'edit_conflict' && current['body'] is Map) {
        final conflicts = (e.body?['conflicts'] as List? ?? const []).map(str).toList();
        setState(() {
          // Theirs goes in the editor; the teacher's text stays visible beside each part that clashed.
          _theirs = {
            for (final p in conflicts)
              if (_at(mine, p) case final v when v == null || v is String || v is num) p: str(v),
          };
          _version = integer(current['version']);
          _body = _clone(current['body']);
          _dirty = true;
          _gen++;
          _notice = (
            text: '${str(current['updatedBy'], 'A colleague')} changed the same ${conflicts.length > 1 ? 'parts' : 'part'} while you were writing. '
                'Their version is in the editor now; your text is shown below each part. Edit, then save again.',
            warn: true,
            newer: false,
          );
        });
      } else if (e.status == 409) {
        toast(context, 'Someone changed this draft at the same time. It has been read again.');
        await _load();
      } else if (_unknown(e)) {
        await _checkUnknownSave(mine);
      } else {
        toast(context, 'Couldn\'t save.');
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// After a lost answer, read the draft again: if it now holds exactly this
  /// text, the save went through. Otherwise the teacher's text stays to save again.
  Future<void> _checkUnknownSave(Json mine) async {
    try {
      final now = await _get();
      if (!mounted) return;
      if (integer(now['version']) > _version && _same(now['body'], mine)) {
        setState(() {
          _adopt(now);
          _notice = (text: 'Saved.', warn: false, newer: false);
        });
        return;
      }
      setState(() => _d = now);
    } on Object {
      // Still no answer: say so below.
    }
    if (mounted) toast(context, 'We couldn\'t confirm whether your changes were saved. Check the draft before trying again.');
  }

  Future<void> _refreshDetails() async {
    try {
      final now = await _get();
      if (mounted && integer(now['version']) == _version) setState(() => _d = now);
    } on Object {
      // The next check picks it up.
    }
  }

  /// Copying and publishing read the saved draft, so unsaved edits would be left out.
  bool _unsaved() {
    if (_dirty) toast(context, 'Save your changes first. Copying and publishing use the saved draft.');
    return _dirty;
  }

  Future<void> _invite() async {
    final api = AppScope.read(context).api;
    final List<Json> colleagues;
    try {
      colleagues = objs(obj((await api.get('/api/network/colleagues'))['data'])['colleagues']);
    } on ApiException {
      if (mounted) toast(context, 'Couldn\'t load colleagues.');
      return;
    }
    if (!mounted) return;
    final editors = objs(_d?['editors']).map((e) => str(e['user_id'])).toSet();
    final ids = await showDialog<List<String>>(
      context: context,
      builder: (_) => ColleaguePicker(
        title: 'Invite colleagues to co-write',
        action: 'Invite',
        colleagues: colleagues.where((c) => !editors.contains(str(c['user_id']))).toList(),
      ),
    );
    if (ids == null || ids.isEmpty || !mounted) return;
    try {
      final r = await api.post('$_path/editors', {'userIds': ids});
      if (!mounted) return;
      toast(context, 'Invited ${integer(obj(r.data)['added'])}');
      await _refreshDetails();
    } on ApiException catch (e) {
      if (!mounted) return;
      if (_unknown(e)) {
        toast(context, 'We couldn\'t confirm whether they were invited. Check who is writing before trying again.');
        await _refreshDetails();
      } else {
        toast(context, 'Couldn\'t invite them.');
      }
    }
  }

  Future<void> _leave() async {
    final ok = await confirm(context,
        title: 'Leave this draft?', text: 'You won\'t see it any more. Another editor can invite you back.', action: 'Leave', dismiss: 'Stay', danger: true);
    if (!ok || !mounted) return;
    try {
      await AppScope.read(context).api.post('$_path/leave', {});
      if (mounted) Navigator.of(context).pop();
    } on ApiException catch (e) {
      if (!mounted) return;
      if (_unknown(e)) {
        // The list is read again on the way back and shows whether the draft is still there.
        toast(context, 'We couldn\'t confirm whether you left. Check your drafts before trying again.');
        Navigator.of(context).pop();
      } else {
        toast(context, 'Couldn\'t leave.');
      }
    }
  }

  Future<void> _copy() async {
    if (_unsaved() || _busy) return;
    final api = AppScope.read(context).api;
    Map<String, Object?> target = const {};
    if (!_coaching(_kind)) {
      final List<Json> courses;
      try {
        courses = objs(obj((await api.get('/api/learning/courses'))['data'])['courses']);
      } on ApiException {
        if (mounted) toast(context, 'Couldn\'t load your courses.');
        return;
      }
      if (!mounted) return;
      if (courses.isEmpty) return offerNewCourse(context, 'copy into it');
      final picked = await showDialog<Map<String, Object?>>(
          context: context, builder: (_) => CopyTargetDialog(kind: _kind, title: str(_d?['title']), courses: courses));
      if (picked == null || !mounted) return;
      target = picked;
    }
    setState(() => _busy = true);
    try {
      await api.post('$_path/copy', target);
      if (mounted) toast(context, _coaching(_kind) ? 'Copied into your plans.' : 'Copied into your course as a draft.');
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, switch (e.error) {
        _ when _unknown(e) => _coaching(_kind)
            ? 'We couldn\'t confirm whether it was copied. Check your plans before trying again.'
            : 'We couldn\'t confirm whether it was copied. Check your course before trying again.',
        'draft_incomplete' => _coaching(_kind) ? 'Give it a title, a sport, and a title for every drill first.' : 'Fill in every title, goal and lesson text first.',
        _ => 'Couldn\'t copy it.',
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _publish() async {
    if (_unsaved() || _busy) return;
    final ok = await confirm(context,
        title: 'Put this in the library?',
        text: 'Teachers and principals at every school in the district will see it and can copy it. Putting it in again later updates it.',
        action: 'Put in the library',
        dismiss: 'Not yet');
    if (!ok || !mounted) return;
    final api = AppScope.read(context).api;
    Future<void> post(bool confirmNotStudents) => api.post('$_path/publish', {'confirmNotStudents': confirmNotStudents});
    setState(() => _busy = true);
    try {
      try {
        await post(false);
      } on ApiException catch (e) {
        if (e.error != 'may_mention_students' || !mounted) rethrow;
        final words = (e.body?['words'] as List? ?? const []).map(str).join(', ');
        final sure = await confirm(context,
            title: 'Does this mention a student?',
            text: 'These words match students in the district: $words. Edit the draft, or publish if they aren\'t students.',
            action: 'They aren\'t students: publish',
            dismiss: 'Edit first');
        if (!sure || !mounted) return;
        await post(true);
      }
      if (mounted) toast(context, 'In the library for every school.');
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, switch (e.error) {
        _ when _unknown(e) => 'We couldn\'t confirm whether it was put in the library. Check shared materials before trying again.',
        'draft_incomplete' => _coaching(_kind) ? 'Give it a title, a sport, and a title for every drill first.' : 'Fill in every title, goal and lesson text first.',
        'not_the_author' => 'Another editor published it; they can update it.',
        _ => 'Couldn\'t publish it.',
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _discardAndLeave() async {
    final ok = await confirm(context,
        title: 'Leave without saving?', text: 'Your changes to this draft aren\'t saved yet.', action: 'Discard changes', dismiss: 'Keep writing', danger: true);
    if (ok && mounted) Navigator.of(context).pop();
  }

  Widget _field(Json o, String key, String path, String label, int max, {bool multi = false, bool number = false}) {
    final mine = _theirs[path];
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        TextFormField(
          key: ValueKey('$_gen:$path'),
          initialValue: o[key] == null ? '' : '${o[key]}',
          maxLength: max,
          minLines: multi ? 3 : 1,
          maxLines: multi ? 10 : 1,
          keyboardType: number ? TextInputType.number : (multi ? TextInputType.multiline : TextInputType.text),
          decoration: InputDecoration(labelText: label),
          onChanged: (v) {
            final t = v.trim();
            o[key] = number ? (t.isEmpty ? null : int.tryParse(t) ?? v) : v;
            _edited();
          },
        ),
        if (mine != null)
          Card(
            margin: const EdgeInsets.only(bottom: 8),
            child: ExpansionTile(
              initiallyExpanded: true,
              title: const Text('Your text (not saved: copy what you need)'),
              childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
              expandedAlignment: Alignment.centerLeft,
              children: [SelectableText(mine.isEmpty ? '(empty)' : mine)],
            ),
          ),
      ]),
    );
  }

  List<Widget> _lessonFields(Json l, String at, {int? index}) {
    final lessons = objs(_body['lessons']).length;
    return [
      _field(l, 'title', '${at}title', 'Title', 120),
      _field(l, 'objective', '${at}objective', 'Goal (what learners will be able to do)', 300),
      _field(l, 'content', '${at}content', 'Lesson text', 8000, multi: true),
      if (objs(l['standards']).isNotEmpty) Text('Standards: ${objs(l['standards']).map((s) => str(s['code'])).join(', ')}'),
      if (index != null && lessons > 1)
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton(
            style: TextButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error),
            onPressed: () => _reshape(() => (_body['lessons'] as List).removeAt(index)),
            child: Semantics(label: 'Remove lesson ${index + 1}', excludeSemantics: true, child: const Text('Remove lesson')),
          ),
        ),
    ];
  }

  List<Widget> _itemsEditor() {
    final items = _body['items'] as List;
    return [
      Semantics(header: true, child: Text('Drills, plays and notes', style: Theme.of(context).textTheme.titleSmall)),
      for (var i = 0; i < items.length; i++)
        SectionCard(children: [
          Row(children: [
            Text('${i + 1}.', style: const TextStyle(fontWeight: FontWeight.w600)),
            const SizedBox(width: 8),
            Expanded(
              child: DropdownButtonFormField<String>(
                key: ValueKey('$_gen:items[$i].kind'),
                initialValue: _itemKinds.containsKey(items[i]['kind']) ? str(items[i]['kind']) : 'drill',
                decoration: InputDecoration(labelText: 'Kind of item ${i + 1}'),
                items: [for (final k in _itemKinds.entries) DropdownMenuItem(value: k.key, child: Text(k.value))],
                onChanged: (v) {
                  items[i]['kind'] = v ?? 'drill';
                  _edited();
                },
              ),
            ),
          ]),
          Wrap(spacing: 4, children: [
            IconButton(
                tooltip: 'Move item ${i + 1} up',
                onPressed: i == 0 ? null : () => _reshape(() => items.insert(i - 1, items.removeAt(i))),
                icon: const Icon(Icons.arrow_upward)),
            IconButton(
                tooltip: 'Move item ${i + 1} down',
                onPressed: i == items.length - 1 ? null : () => _reshape(() => items.insert(i + 1, items.removeAt(i))),
                icon: const Icon(Icons.arrow_downward)),
            if (items.length > 1)
              IconButton(tooltip: 'Remove item ${i + 1}', onPressed: () => _reshape(() => items.removeAt(i)), icon: const Icon(Icons.delete_outline)),
          ]),
          _field(items[i] as Json, 'title', 'items[$i].title', 'Title', 120),
          _field(items[i] as Json, 'minutes', 'items[$i].minutes', 'Minutes', 3, number: true),
          _field(items[i] as Json, 'description', 'items[$i].description', 'How it runs', 4000, multi: true),
          _field(items[i] as Json, 'equipment', 'items[$i].equipment', 'Equipment', 300),
        ]),
      if (items.length < 40) OutlinedButton(onPressed: () => _reshape(() => items.add(_blankItem())), child: const Text('Add an item')),
    ];
  }

  List<Widget> _editor() {
    if (_coaching(_kind)) {
      _body['items'] = _body['items'] is List ? _body['items'] : <Object?>[];
      return [
        _field(_body, 'title', 'title', 'Title', 120),
        _field(_body, 'sport', 'sport', 'Sport', 40),
        _field(_body, 'summary', 'summary', 'What it\'s for', 1000, multi: true),
        ..._itemsEditor(),
      ];
    }
    if (_kind == 'lesson') return _lessonFields(_body, '');
    final lessons = (_body['lessons'] = _body['lessons'] is List ? _body['lessons'] : <Object?>[]) as List;
    return [
      _field(_body, 'title', 'title', 'Unit title', 120),
      _field(_body, 'summary', 'summary', 'Unit summary', 1000, multi: true),
      for (var i = 0; i < lessons.length; i++) SectionCard(title: 'Lesson ${i + 1}', children: _lessonFields(lessons[i] as Json, 'lessons[$i].', index: i)),
      if (lessons.length < 30) OutlinedButton(onPressed: () => _reshape(() => lessons.add(_blankLesson())), child: const Text('Add a lesson')),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final d = _d;
    final scheme = Theme.of(context).colorScheme;
    Widget body;
    if (_viewer(context) != widget.viewer) {
      body = const Center(child: Text('Co-written drafts are not available in this profile.'));
    } else if (d == null) {
      final e = _loadError;
      body = e == null
          ? const Center(child: Padding(padding: EdgeInsets.all(32), child: CircularProgressIndicator()))
          : ListView(padding: const EdgeInsets.all(16), children: [
              SectionCard(children: [
                Text('Something went wrong', style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 8),
                Text(e is ApiException && e.isOffline ? 'You\'re offline. EduOS needs a connection to show school data.' : 'Please try again.'),
                const SizedBox(height: 12),
                FilledButton.tonal(onPressed: _load, child: const Text('Retry')),
              ]),
            ]);
    } else {
      final notice = _notice;
      final revisions = objs(d['revisions']);
      body = ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(title: str(d['title']), children: [
          Text('${_kinds[_kind] ?? _words(_kind)} draft · ${str(d['subject'])} · ${_level(_kind, d['gradeLevel'])} · version $_version',
              style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 4),
          Text('Writing together: ${objs(d['editors']).map((e) => '${str(e['name'])}${e['school'] == null ? '' : ' (${str(e['school'])})'}').join(', ')}'),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            OutlinedButton.icon(onPressed: _invite, icon: const Icon(Icons.group_add_outlined), label: const Text('Invite colleagues')),
            OutlinedButton(onPressed: _leave, child: const Text('Leave')),
          ]),
        ]),
        Semantics(
          liveRegion: true,
          container: true,
          child: notice == null
              ? const SizedBox.shrink()
              : SectionCard(color: notice.warn ? scheme.errorContainer : null, children: [Text(notice.text)]),
        ),
        SectionCard(title: 'Edit the draft', children: [
          ..._editor(),
          const SizedBox(height: 8),
          SizedBox(width: double.infinity, child: FilledButton(onPressed: _busy ? null : _save, child: const Text('Save'))),
        ]),
        SectionCard(title: 'When it\'s ready', children: [
          Wrap(spacing: 8, runSpacing: 8, children: [
            OutlinedButton(onPressed: _busy ? null : _copy, child: Text(_coaching(_kind) ? 'Copy to my plans' : 'Copy to my course')),
            OutlinedButton(onPressed: _busy ? null : _publish, child: const Text('Put in the library')),
          ]),
        ]),
        Card(
          child: ExpansionTile(
            title: Text('History (${revisions.length})'),
            children: [
              for (final r in revisions)
                ListTile(
                  title: Text([
                    'Version ${integer(r['version'])}',
                    str(r['edited_by']),
                    ago(date(r['edited_at'])),
                    if (r['merged'] == true) 'combined with a colleague\'s changes',
                  ].join(' · ')),
                  trailing: TextButton(
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                        builder: (_) => _RevisionScreen(viewer: widget.viewer, draftId: widget.id, version: integer(r['version'])))),
                    child: Semantics(label: 'View version ${integer(r['version'])}', excludeSemantics: true, child: const Text('View')),
                  ),
                ),
            ],
          ),
        ),
      ]);
    }
    return PopScope(
      canPop: !_dirty,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_discardAndLeave());
      },
      child: Scaffold(appBar: AppBar(title: Text(d == null ? 'Draft' : str(d['title'], 'Draft'))), body: body),
    );
  }
}

/// Choose up to 20 colleagues from the district network (GET /api/network/colleagues).
/// Resolves to the chosen user ids. Also used by Colleagues › Message several colleagues.
class ColleaguePicker extends StatefulWidget {
  const ColleaguePicker({super.key, required this.colleagues, required this.title, required this.action});
  final List<Json> colleagues;
  final String title, action;

  @override
  State<ColleaguePicker> createState() => _ColleaguePickerState();
}

class _ColleaguePickerState extends State<ColleaguePicker> {
  final _picked = <String>{};
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final term = _q.trim().toLowerCase();
    final people = widget.colleagues
        .where((c) => term.isEmpty || str(c['name']).toLowerCase().contains(term) || objs(c['schools']).any((s) => str(s['name']).toLowerCase().contains(term)))
        .take(60)
        .toList();
    return AlertDialog(
      title: Text(widget.title),
      content: SizedBox(
        width: 460,
        height: 420,
        child: Column(children: [
          TextField(
            decoration: const InputDecoration(prefixIcon: Icon(Icons.search), labelText: 'Search colleagues across the district'),
            onChanged: (v) => setState(() => _q = v),
          ),
          Expanded(
            child: people.isEmpty
                ? const EmptyState('Nobody matches.')
                : ListView(children: [
                    for (final c in people)
                      CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        value: _picked.contains(str(c['user_id'])),
                        onChanged: (v) => setState(() => v == true ? _picked.add(str(c['user_id'])) : _picked.remove(str(c['user_id']))),
                        title: Text(str(c['name'])),
                        subtitle: Text([
                          ((c['roles'] as List?) ?? const []).map(_words).join(', '),
                          objs(c['schools']).map((s) => str(s['name'])).join(', '),
                        ].where((x) => x.isNotEmpty).join(' · ')),
                      ),
                  ]),
          ),
        ]),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(
          onPressed: () {
            if (_picked.length > 20) {
              toast(context, 'Choose up to 20 colleagues at a time.'); // the server's limit
              return;
            }
            if (_picked.isNotEmpty) Navigator.pop(context, _picked.toList());
          },
          child: Text(widget.action),
        ),
      ],
    );
  }
}

/// Which of the writer's courses (and, for a lesson, which unit) a draft is copied into.
/// Which course (and, for a lesson, which unit) to copy into. Pops {courseId, unitId}.
/// My work (TEACH-05) copies library items with it too.
class CopyTargetDialog extends StatefulWidget {
  const CopyTargetDialog({super.key, required this.kind, required this.title, required this.courses});
  final String kind, title;
  final List<Json> courses;

  @override
  State<CopyTargetDialog> createState() => _CopyTargetDialogState();
}

class _CopyTargetDialogState extends State<CopyTargetDialog> {
  late String _course = str(widget.courses.first['id']);
  String? _unit;
  List<Json>? _units; // null while loading a lesson's units
  bool _unitsFailed = false;

  bool get _lesson => widget.kind == 'lesson';

  @override
  void initState() {
    super.initState();
    if (_lesson) unawaited(_loadUnits());
  }

  Future<void> _loadUnits() async {
    final course = _course;
    setState(() {
      _units = null;
      _unit = null;
      _unitsFailed = false;
    });
    try {
      final units = objs(obj((await AppScope.read(context).api.get('/api/learning/courses/${_enc(course)}'))['data'])['units']);
      if (!mounted || course != _course) return;
      setState(() {
        _units = units;
        _unit = units.isEmpty ? null : str(units.first['id']);
      });
    } on ApiException {
      if (mounted && course == _course) {
        setState(() {
          _units = const [];
          _unitsFailed = true;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final units = _units;
    return AlertDialog(
      title: Text('Copy “${widget.title}”'),
      content: SizedBox(
        width: 460,
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('${_lesson ? 'The lesson is' : 'The unit and its lessons are'} added to your course as drafts you can change. '
                'A school leader approves lessons before Christie uses them.'),
            const SizedBox(height: 8),
            DropdownButtonFormField<String>(
              initialValue: _course,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Into course'),
              items: [
                for (final c in widget.courses)
                  DropdownMenuItem(value: str(c['id']), child: Text('${str(c['title'])} · Grade ${str(c['grade_level'])}', overflow: TextOverflow.ellipsis)),
              ],
              onChanged: (v) {
                if (v == null || v == _course) return;
                setState(() => _course = v);
                if (_lesson) unawaited(_loadUnits());
              },
            ),
            if (_lesson) ...[
              const SizedBox(height: 8),
              if (units == null)
                const Padding(padding: EdgeInsets.all(8), child: Center(child: CircularProgressIndicator()))
              else if (units.isEmpty)
                Text(_unitsFailed ? 'Couldn\'t load this course\'s units.' : 'This course has no units yet.')
              else
                DropdownButtonFormField<String>(
                  key: ValueKey(_course),
                  initialValue: _unit,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Into unit'),
                  items: [
                    for (final u in units)
                      DropdownMenuItem(value: str(u['id']), child: Text('Unit ${str(u['seq'])}: ${str(u['title'])}', overflow: TextOverflow.ellipsis)),
                  ],
                  onChanged: (v) => setState(() => _unit = v),
                ),
            ],
          ]),
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(
          onPressed: () {
            if (_lesson && _unit == null) {
              toast(context, 'Choose a unit (or add one to the course first).');
              return;
            }
            Navigator.pop(context, {'courseId': _course, 'unitId': _lesson ? _unit : null});
          },
          child: const Text('Copy'),
        ),
      ],
    );
  }
}

class _RevisionScreen extends StatelessWidget {
  const _RevisionScreen({required this.viewer, required this.draftId, required this.version});
  final _Viewer viewer;
  final String draftId;
  final int version;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text('Version $version')),
        body: _viewer(context) != viewer
            ? const Center(child: Text('Co-written drafts are not available in this profile.'))
            : Loader<Json>(
                load: () async => obj((await AppScope.read(context).api.get('/api/drafts/${_enc(draftId)}/revisions/$version'))['data']),
                builder: (context, v, reload) {
                  final b = obj(v['body']);
                  final items = objs(b['items']);
                  final lessons = b['lessons'] is List ? objs(b['lessons']) : [b];
                  return ListView(padding: const EdgeInsets.all(16), children: [
                    Text('Version ${integer(v['version'])} · ${str(v['edited_by'])}', style: Theme.of(context).textTheme.bodySmall),
                    const SizedBox(height: 8),
                    if (str(b['summary']).isNotEmpty) Padding(padding: const EdgeInsets.only(bottom: 12), child: Text(str(b['summary']))),
                    if (b['items'] is List)
                      for (final (i, it) in items.indexed)
                        SectionCard(title: '${i + 1}. ${str(it['title'], '(untitled)')}', children: [
                          Text([_itemKinds[it['kind']] ?? _words(it['kind']), if (integer(it['minutes']) > 0) '${integer(it['minutes'])} min'].join(' · ')),
                          if (str(it['description']).isNotEmpty) Text(str(it['description'])),
                          if (str(it['equipment']).isNotEmpty) Text('Equipment: ${str(it['equipment'])}'),
                        ])
                    else
                      for (final l in lessons)
                        SectionCard(title: str(l['title']).isEmpty ? '(untitled)' : str(l['title']), children: [
                          Text('Goal: ${str(l['objective']).isEmpty ? '–' : str(l['objective'])}'),
                          const SizedBox(height: 8),
                          Text(str(l['content']).isEmpty ? '–' : str(l['content'])),
                        ]),
                  ]);
                },
              ),
      );
}
