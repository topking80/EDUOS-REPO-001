import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'class_planner_screen.dart';
import 'courses_screen.dart';

/// ROOM-02: the signed-in teacher's or learner's remote lessons, today and the
/// next week. Returns null on load failure; the caller shows the error.
Future<List<Json>?> loadRemoteLessons(ApiClient api) async {
  try {
    return objs((await api.get('/api/my/remote-lessons'))['data']);
  } on ApiException catch (e) {
    if (e.status == 403 || e.status == 404) return const [];
    return null;
  }
}

Future<bool> _openCall(String? url) async {
  final uri = Uri.tryParse(url ?? '');
  try {
    return uri != null && uri.scheme == 'https' && await RemoteLessonsCard.opener(uri);
  } catch (_) {
    return false;
  }
}

/// The remote lessons card on a learner's Home and a teacher's Dashboard.
class RemoteLessonsCard extends StatefulWidget {
  const RemoteLessonsCard(this.lessons, {super.key, required this.learner, required this.onChanged});
  final List<Json>? lessons;
  final bool learner;
  final Future<void> Function() onChanged;

  /// Opens the video call outside the app (tests replace this).
  static Future<bool> Function(Uri) opener = (uri) => launchUrl(uri, mode: LaunchMode.externalApplication);

  @override
  State<RemoteLessonsCard> createState() => _RemoteLessonsCardState();
}

class _RemoteLessonsCardState extends State<RemoteLessonsCard> {
  bool _busy = false;

  // The server checks the learner in as remote and only then gives the link.
  Future<void> _join(Json x) async {
    setState(() => _busy = true);
    try {
      final r = obj((await AppScope.read(context).api.post('/api/remote-lessons/${x['id']}/join')).data);
      final opened = await _openCall(str(r['joinUrl']));
      if (mounted) toast(context, opened ? 'You\'re checked in as remote.' : 'You\'re checked in, but the call didn\'t open. Try again.');
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, switch (e) {
          ApiException(isOffline: true) => 'You\'re offline. Joining needs a connection.',
          ApiException(error: 'not_now') => 'You can join from ten minutes before the start until the end.',
          ApiException(error: 'not_found') => 'This remote lesson isn\'t on any more.',
          _ => 'Couldn\'t join. Try again.',
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (mounted) await widget.onChanged();
  }

  Future<void> _openPlan(Json x) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Lesson planner')), body: ClassPlannerScreen(today: date(x['date']), courseId: str(x['courseId'])))));
    if (mounted) await widget.onChanged();
  }

  @override
  Widget build(BuildContext context) => SectionCard(title: 'Remote lessons', children: [
        if (widget.lessons == null)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(children: [
              const Expanded(child: Text('Couldn\'t load remote lessons.')),
              TextButton(onPressed: widget.onChanged, child: const Text('Retry')),
            ]),
          )
        else
          for (final x in widget.lessons!)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                  Text(str(x['course']), style: const TextStyle(fontWeight: FontWeight.w600)),
                  StatusChip(x['open'] == true ? 'present' : 'expected',
                      text: '${x['today'] == true ? 'Today' : fmtDay(date(x['date']))} ${str(x['starts'])}–${str(x['ends'])}'),
                ]),
                Text([str(x['provider']), if (x['lesson'] != null) 'Lesson: ${str(x['lesson'])}', str(x['note'])].where((s) => s.isNotEmpty).join(' · '),
                    style: Theme.of(context).textTheme.bodySmall),
                if (widget.learner && x['open'] != true) Text(x['joined'] == true ? 'You joined.' : 'You can join from ten minutes before the start until the end.'),
                Wrap(spacing: 8, runSpacing: 4, children: [
                  if (widget.learner && x['open'] == true)
                    FilledButton(
                      onPressed: _busy ? null : () => _join(x),
                      child: Text(x['joined'] == true ? 'Join again' : 'Join', semanticsLabel: '${x['joined'] == true ? 'Join again' : 'Join'}: ${str(x['course'])}'),
                    ),
                  if (widget.learner && x['lessonId'] != null)
                    OutlinedButton(
                      onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => LessonScreen(lessonId: str(x['lessonId'])))),
                      child: Text('Open lesson', semanticsLabel: 'Open lesson: ${str(x['lesson'])}'),
                    ),
                  if (!widget.learner)
                    OutlinedButton(
                      onPressed: () => _openPlan(x),
                      child: Text('Open plan', semanticsLabel: 'Open plan: ${str(x['course'])}, ${fmtDay(date(x['date']))}'),
                    ),
                ]),
              ]),
            ),
      ]);
}

/// The day's remote lesson for one class, inside the lesson planner.
class RemoteLessonPlan extends StatefulWidget {
  const RemoteLessonPlan({super.key, required this.courseId, required this.day, required this.lessons});
  final String courseId, day;
  final List<Json> lessons;

  @override
  State<RemoteLessonPlan> createState() => _RemoteLessonPlanState();
}

class _RemoteLessonPlanState extends State<RemoteLessonPlan> {
  int _round = 0;

  Future<Json> _load() async =>
      objs((await AppScope.read(context).api.get('/api/courses/${widget.courseId}/remote-lessons?from=${widget.day}&to=${widget.day}'))['data']).firstOrNull ?? const {};

  Future<void> _edit(Json now) async {
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _RemoteLessonForm(courseId: widget.courseId, day: widget.day, lessons: widget.lessons, now: now),
    );
    if (saved != true || !mounted) return;
    toast(context, now.isEmpty ? 'Remote lesson added. Learners in this class will see it.' : 'Remote lesson updated.');
    setState(() => _round++);
  }

  Future<void> _cancel(Json now) async {
    if (!await confirm(context, title: 'Cancel the remote lesson?', text: 'It comes off learners\' schedules.', action: 'Cancel it', dismiss: 'Keep it', danger: true) || !mounted) return;
    try {
      await AppScope.read(context).api.post('/api/remote-lessons/${now['id']}/cancel');
      if (mounted) toast(context, 'Remote lesson cancelled.');
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. This needs a connection.' : 'Couldn\'t cancel it. Try again.');
    }
    if (mounted) setState(() => _round++);
  }

  @override
  Widget build(BuildContext context) => InlineLoader<Json>(
        key: ValueKey(_round),
        load: _load,
        builder: (context, now) {
          final joined = objs(now['joined']);
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Divider(),
            Semantics(header: true, child: Text('Remote lesson', style: Theme.of(context).textTheme.titleSmall)),
            Text('Learners at home join from EduOS, which checks them in as remote on your roll. You still confirm attendance.', style: Theme.of(context).textTheme.bodySmall),
            if (now.isNotEmpty) ...[
              Text([
                '${str(now['provider'])} ${str(now['starts'])}–${str(now['ends'])}',
                if (now['lesson'] != null) 'Lesson: ${str(now['lesson'])}',
                if (now['note'] != null) str(now['note']),
              ].join(' · ')),
              if (joined.isNotEmpty) Text('Joined: ${joined.map((j) => '${str(j['name'])} (${j.containsKey('localAt') ? str(j['localAt']) : fmtTime(date(j['at']))})').join(', ')}'),
            ],
            Wrap(spacing: 8, runSpacing: 4, children: [
              OutlinedButton(onPressed: () => _edit(now), child: Text(now.isEmpty ? 'Add remote lesson' : 'Change remote lesson')),
              if (now.isNotEmpty) ...[
                OutlinedButton(
                  onPressed: () async {
                    if (!await _openCall(str(now['joinUrl'])) && context.mounted) toast(context, 'Couldn\'t open the call. Check the link.');
                  },
                  child: Text('Open ${str(now['provider'])}'),
                ),
                TextButton(onPressed: () => _cancel(now), child: const Text('Cancel remote lesson')),
              ],
            ]),
          ]);
        },
      );
}

class _RemoteLessonForm extends StatefulWidget {
  const _RemoteLessonForm({required this.courseId, required this.day, required this.lessons, required this.now});
  final String courseId, day;
  final List<Json> lessons;
  final Json now;

  @override
  State<_RemoteLessonForm> createState() => _RemoteLessonFormState();
}

class _RemoteLessonFormState extends State<_RemoteLessonForm> {
  late String _starts = str(widget.now['starts'], '08:00'), _ends = str(widget.now['ends'], '09:00'), _lesson = str(widget.now['lessonId']);
  late final _url = TextEditingController(text: str(widget.now['joinUrl'])), _note = TextEditingController(text: str(widget.now['note']));
  bool _busy = false;
  String? _problem;

  @override
  void dispose() {
    _url.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _pick(bool start) async {
    final [h, m] = (start ? _starts : _ends).split(':').map(int.parse).toList();
    final t = await showTimePicker(context: context, initialTime: TimeOfDay(hour: h, minute: m), helpText: start ? 'Starts' : 'Ends');
    if (t == null || !mounted) return;
    final v = '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
    setState(() => start ? _starts = v : _ends = v);
  }

  // Problems show in the sheet: a toast would sit behind it, and what was typed stays.
  Future<void> _save() async {
    setState(() {
      _busy = true;
      _problem = null;
    });
    try {
      await AppScope.read(context).api.put('/api/courses/${widget.courseId}/remote-lessons/${widget.day}', {
        'starts': _starts,
        'ends': _ends,
        'joinUrl': _url.text.trim(),
        'lessonId': _lesson.isEmpty ? null : _lesson,
        'note': _note.text.trim().isEmpty ? null : _note.text.trim(),
      });
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _problem = switch (e) {
          ApiException(isOffline: true) => 'You\'re offline. This needs a connection.',
          ApiException(error: 'meeting_link_not_allowed') => 'Use a Google Meet, Zoom, Microsoft Teams or Webex link.',
          ApiException(error: 'lesson_must_be_published_in_this_course') => 'Publish that lesson first so learners at home can open it.',
          ApiException(error: 'course_not_found') => 'Only this class\'s own teacher can set up its remote lesson.',
          ApiException(error: 'invalid_times') => 'The end has to be after the start.',
          _ => 'Couldn\'t save it. Try again.',
        };
      });
    }
  }

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.viewInsetsOf(context).bottom + 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Semantics(header: true, child: Text('Remote lesson, ${fmtDay(date(widget.day))}', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 4, children: [
            OutlinedButton.icon(icon: const Icon(Icons.schedule), onPressed: () => _pick(true), label: Text('Starts $_starts')),
            OutlinedButton.icon(icon: const Icon(Icons.schedule), onPressed: () => _pick(false), label: Text('Ends $_ends')),
          ]),
          TextField(
            controller: _url,
            maxLength: 500,
            keyboardType: TextInputType.url,
            autocorrect: false,
            decoration: const InputDecoration(labelText: 'Video call link', helperText: 'Google Meet, Zoom, Microsoft Teams or Webex', helperMaxLines: 2),
          ),
          DropdownButtonFormField<String>(
            initialValue: _lesson,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Lesson for learners at home'),
            items: [
              const DropdownMenuItem(value: '', child: Text('No lesson')),
              // The planner's list can be older than the saved choice, and a missing value would crash the menu.
              if (_lesson.isNotEmpty && !widget.lessons.any((l) => str(l['id']) == _lesson)) DropdownMenuItem(value: _lesson, child: Text(str(widget.now['lesson'], 'Chosen lesson'))),
              for (final l in widget.lessons) DropdownMenuItem(value: str(l['id']), child: Text(str(l['title']))),
            ],
            onChanged: (v) => setState(() => _lesson = v ?? ''),
          ),
          TextField(controller: _note, maxLength: 500, decoration: const InputDecoration(labelText: 'Note for learners (optional)')),
          if (_problem != null) Semantics(liveRegion: true, child: Text(_problem!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
          const SizedBox(height: 8),
          FilledButton(onPressed: _busy ? null : _save, child: const Text('Save remote lesson')),
        ]),
      );
}
