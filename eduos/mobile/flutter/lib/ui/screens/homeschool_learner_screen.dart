// PARENT-08 (P8-4, P8-5): one homeschool learner: plan, progress, attendance,
// work and reading; someone who teaches them adds the daily records. The server
// decides who may see and record. Nothing here is queued offline.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _kinds = {'instruction': 'Lessons', 'field_trip': 'Field trip', 'co_op': 'Co-op', 'independent': 'Independent study', 'absent': 'Absent'};

String _count(Object? n, String one, String many) => '${integer(n)} ${integer(n) == 1 ? one : many}';

class HomeschoolLearnerScreen extends StatelessWidget {
  const HomeschoolLearnerScreen({super.key, required this.id, required this.name});
  final String id;
  final String name;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    final base = '/api/homeschool/learners/${Uri.encodeComponent(id)}';
    final from = DateTime.now().subtract(const Duration(days: 90)).toIso8601String().substring(0, 10);
    // One section failing leaves the others showing.
    Future<Object?> get(String path) async {
      try {
        return (await api.get('$base$path'))['data'];
      } on ApiException {
        return null;
      }
    }

    Widget section<T extends Object>(String title, Object? data, List<Widget> Function(T) body) =>
        SectionCard(title: title, children: data is T ? body(data) : const [Text('This couldn\'t be loaded. Pull down to try again.')]);
    // The server's own yes or no decides whether the button shows.
    Widget add(Object? data, String flag, _Record record, Future<void> Function() reload) => data is Map && data[flag] == true
        ? Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton.icon(
              icon: const Icon(Icons.add),
              label: Text(record.button),
              onPressed: () async {
                final saved = await Navigator.of(context).push(MaterialPageRoute<bool>(builder: (_) => _RecordForm(base: base, record: record)));
                if (saved == true) await reload();
              },
            ),
          )
        : const SizedBox.shrink();
    Widget line(String title, [String sub = '']) => ListTile(contentPadding: EdgeInsets.zero, title: Text(title), subtitle: sub.isEmpty ? null : Text(sub));
    String join(List<Object?> parts) => parts.map((p) => str(p)).where((p) => p.isNotEmpty).join(' · ');

    return Scaffold(
      appBar: AppBar(title: Text(name)),
      body: Loader<List<Object?>>(
        load: () => Future.wait([get('/plan'), get('/progress?from=$from'), get('/attendance?from=$from'), get('/work?from=$from'), get('/reading')]),
        builder: (context, d, reload) => RefreshIndicator(
          onRefresh: reload,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            add(d[0], 'canTeach', _Record.attendance, reload),
            add(d[0], 'canTeach', _Record.work, reload),
            add(d[4], 'canEdit', _Record.book, reload),
            section<Map>('Courses', d[1], (p) {
              final courses = objs(obj(p)['courses']);
              return [
                if (courses.isEmpty) const Text('No courses yet.'),
                for (final c in courses)
                  line(str(c['title']), join([c['subject'], c['school_year'], _count(c['work_items'], 'piece of work', 'pieces of work'), if (c['percent'] != null) '${c['percent']}%'])),
              ];
            }),
            section<Map>('Goals', d[0], (p) {
              final goals = objs(obj(p)['goals']);
              return [
                if (goals.isEmpty) const Text('No goals yet.'),
                for (final g in goals)
                  line(str(g['text']), join([statusLabel(str(g['status'])), if (g['targetOn'] != null) 'by ${fmtDay(date(g['targetOn']))}'])),
              ];
            }),
            section<Map>('Attendance, last 90 days', d[2], (a) {
              final totals = obj(obj(a)['totals']), sessions = objs(obj(a)['sessions']).where((s) => s['voided'] != true).take(10);
              return [
                Text('${_count(totals['instructionalDays'], 'school day', 'school days')} · ${totals['hours'] ?? 0} hours · ${integer(totals['absentDays'])} absent'),
                for (final s in sessions) line(fmtDay(date(s['day'])), join([_kinds[s['kind']] ?? s['kind'], if (integer(s['minutes']) > 0) '${integer(s['minutes'])} minutes', s['note']])),
              ];
            }),
            section<List>('Work, last 90 days', d[3], (w) {
              final work = objs(w).where((x) => x['voided'] != true).take(20).toList();
              return [
                if (work.isEmpty) const Text('No work recorded.'),
                for (final x in work)
                  line(str(x['title']), join([fmtDay(date(x['doneOn'])), if (x['score'] != null) '${x['score']} of ${x['maxScore']}', x['gradeLabel'], x['source']])),
              ];
            }),
            section<Map>('Reading', d[4], (r) {
              final totals = obj(obj(r)['totals']), books = objs(obj(r)['books']).take(20).toList();
              return [
                Text('${integer(totals['finishedThisSchoolYear'])} finished this school year · ${integer(totals['reading'])} reading now'),
                for (final b in books) line(str(b['title']), join([b['author'], statusLabel(str(b['status']))])),
              ];
            }),
          ]),
        ),
      ),
    );
  }
}

enum _Record {
  attendance('Log attendance', 'attendance'),
  work('Add work', 'work'),
  book('Add a book', 'reading');

  const _Record(this.button, this.path);
  final String button;
  final String path;
}

const _workKinds = {'assignment': 'Assignment', 'project': 'Project', 'test': 'Test', 'reading': 'Reading', 'activity': 'Activity', 'certificate': 'Certificate'};
const _bookStatus = {'to_read': 'To read', 'reading': 'Reading', 'finished': 'Finished', 'set_aside': 'Set aside'};

class _RecordForm extends StatefulWidget {
  const _RecordForm({required this.base, required this.record});
  final String base;
  final _Record record;

  @override
  State<_RecordForm> createState() => _RecordFormState();
}

class _RecordFormState extends State<_RecordForm> {
  final _title = TextEditingController(), _author = TextEditingController(), _minutes = TextEditingController(), _score = TextEditingController(), _max = TextEditingController();
  late String _kind = switch (widget.record) { _Record.attendance => 'instruction', _Record.work => 'assignment', _Record.book => 'reading' };
  DateTime _day = DateTime.now();
  String? _error;
  bool _saving = false;

  @override
  void dispose() {
    for (final c in [_title, _author, _minutes, _score, _max]) {
      c.dispose();
    }
    super.dispose();
  }

  /// The request body, or null when something needed is missing.
  Map<String, Object?>? _body() {
    final day = _day.toIso8601String().substring(0, 10);
    final title = _title.text.trim();
    switch (widget.record) {
      case _Record.attendance:
        final minutes = _kind == 'absent' ? 0 : int.tryParse(_minutes.text.trim());
        if (minutes == null || minutes < 0 || minutes > 1440) return null;
        return {'day': day, 'kind': _kind, 'minutes': minutes};
      case _Record.work:
        final score = num.tryParse(_score.text.trim()), max = num.tryParse(_max.text.trim());
        final typed = _score.text.trim().isNotEmpty || _max.text.trim().isNotEmpty;
        if (title.isEmpty || (typed && (max == null || max <= 0 || (_score.text.trim().isNotEmpty && score == null)))) return null;
        return {'title': title, 'kind': _kind, 'doneOn': day, if (score != null) 'score': score, if (max != null) 'maxScore': max};
      case _Record.book:
        if (title.isEmpty) return null;
        return {'title': title, 'status': _kind, if (_author.text.trim().isNotEmpty) 'author': _author.text.trim()};
    }
  }

  Future<void> _save() async {
    final body = _body();
    if (body == null) {
      return setState(() => _error = switch (widget.record) {
            _Record.attendance => 'Enter the minutes, from 0 to 1440.',
            _Record.work => 'Add a title. A score also needs what it was out of.',
            _Record.book => 'Add a title.',
          });
    }
    setState(() => _saving = true);
    try {
      await AppScope.read(context).api.post('${widget.base}/${widget.record.path}', body);
      if (!mounted) return;
      toast(context, 'Saved.');
      Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e.isOffline
            ? 'You\'re offline. Nothing was sent; your entry is still here.'
            : e.error == 'not_allowed_for_this_learner'
                ? 'You can\'t record for this learner.'
                : 'That couldn\'t be saved. Check the date and try again.';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final kinds = switch (widget.record) { _Record.attendance => _kinds, _Record.work => _workKinds, _Record.book => _bookStatus };
    Widget field(TextEditingController c, String label, {TextInputType? type, int? max}) =>
        TextField(controller: c, keyboardType: type, maxLength: max, decoration: InputDecoration(labelText: label, counterText: ''));
    return Scaffold(
      appBar: AppBar(title: Text(widget.record.button)),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (widget.record != _Record.attendance) field(_title, 'Title', max: 200),
        if (widget.record == _Record.book) field(_author, 'Author (optional)', max: 120),
        DropdownButtonFormField<String>(
          initialValue: _kind,
          decoration: InputDecoration(labelText: widget.record == _Record.book ? 'Status' : 'Kind'),
          items: [for (final k in kinds.entries) DropdownMenuItem(value: k.key, child: Text(k.value))],
          onChanged: (v) => setState(() => _kind = v!),
        ),
        if (widget.record == _Record.attendance && _kind != 'absent') field(_minutes, 'Minutes', type: TextInputType.number),
        if (widget.record == _Record.work) ...[
          field(_score, 'Score (optional)', type: TextInputType.number),
          field(_max, 'Out of (optional)', type: TextInputType.number),
        ],
        if (widget.record != _Record.book)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text('Date: ${fmtDay(_day)}'),
            trailing: const Icon(Icons.edit_calendar_outlined),
            onTap: () async {
              final now = DateTime.now();
              final picked = await showDatePicker(context: context, initialDate: _day, firstDate: now.subtract(const Duration(days: 730)), lastDate: now);
              if (picked != null && mounted) setState(() => _day = picked);
            },
          ),
        if (_error != null) Notice(_error!),
        const SizedBox(height: 12),
        FilledButton(onPressed: _saving ? null : _save, child: const Text('Save')),
      ]),
    );
  }
}
