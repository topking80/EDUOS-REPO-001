// APP-02: a family's enrollment applications on the phone, as on the web:
// apply for a seat, follow each step, answer an offer or withdraw. The server
// decides what each status may move to. Documents are added on the web (the
// phone has no file picker). Nothing here is queued offline.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _moves = {'applied': 'Submit application', 'accepted': 'Accept the offer', 'declined': 'Decline', 'withdrawn': 'Withdraw'};
const _errors = {'no_seats_left_use_waitlist': 'No seats left. The school can put you on the waitlist.', 'upload_a_document_first': 'Upload a document on the web first.'};
String _grade(String g) => g == 'K' ? 'Kindergarten' : g == 'PK' ? 'Pre-K' : 'Grade $g';

/// The way in, on the parent's Children tab (also before any child is linked).
class EnrollmentEntry extends StatelessWidget {
  const EnrollmentEntry({super.key});

  @override
  Widget build(BuildContext context) => SectionCard(title: 'Enrollment', children: [
        const Text('Apply for a seat for a new child and follow each step.'),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const FamilyEnrollmentScreen())),
          icon: const Icon(Icons.how_to_reg_outlined),
          label: const Text('Open enrollment'),
        ),
      ]);
}

class FamilyEnrollmentScreen extends StatefulWidget {
  const FamilyEnrollmentScreen({super.key});

  @override
  State<FamilyEnrollmentScreen> createState() => _FamilyEnrollmentScreenState();
}

class _FamilyEnrollmentScreenState extends State<FamilyEnrollmentScreen> {
  Key _key = UniqueKey();

  void _reload() => setState(() => _key = UniqueKey());

  Future<void> _move(String id, String to) async {
    if (to == 'withdrawn' || to == 'declined') {
      final sure = await confirm(context, title: '${_moves[to]}?', text: 'This can\'t be undone.', action: _moves[to]!, danger: true);
      if (!sure || !mounted) return;
    }
    try {
      await AppScope.read(context).api.post('/api/enrollment/applications/${Uri.encodeComponent(id)}/status', {'to': to});
      if (mounted) toast(context, 'Updated.');
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Nothing was sent.' : _errors[e.error] ?? 'That couldn\'t be updated.');
    }
    if (mounted) _reload();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Enrollment')),
        body: KeepDrafts(child: Loader<(Json, Json)>(
          key: _key,
          load: () async {
            final api = AppScope.read(context).api;
            final mine = obj((await api.get('/api/enrollment/mine'))['data']);
            return (mine, obj((await api.get('/api/enrollment/options'))['data']));
          },
          builder: (context, data, reload) {
            final (mine, options) = data;
            final stages = objs(mine['stages']);
            final applications = objs(mine['applications']);
            return ListView(padding: const EdgeInsets.all(16), children: [
              if (applications.isEmpty) const EmptyState('No applications yet.'),
              for (final a in applications)
                SectionCard(title: '${str(obj(a['child'])['firstName'])} ${str(obj(a['child'])['lastName'])}', children: [
                  Text('${str(a['schoolName'])} · ${_grade(str(a['grade']))} · ${str(a['schoolYear'])}'),
                  Text(str(a['statusLabel']), style: Theme.of(context).textTheme.titleMedium),
                  if (stages.any((s) => s['id'] == a['status']))
                    Text('Step ${stages.indexWhere((s) => s['id'] == a['status']) + 1} of ${stages.length}'),
                  if (a['waitlistPosition'] != null) Notice('Waitlist position ${a['waitlistPosition']}'),
                  if (a['status'] == 'offered' && a['offerExpiresOn'] != null) Notice('Please answer by ${fmtDay(date(a['offerExpiresOn']))}.'),
                  for (final f in objs(a['files'])) Text('${str(f['filename'])} · ${statusLabel(str(f['status']))}'),
                  if (const ['inquiry', 'applied', 'documents', 'review'].contains(a['status'])) const Text('Add documents on the web.'),
                  Wrap(spacing: 8, children: [
                    for (final to in (a['nextActions'] as List? ?? const []).map((v) => str(v)).where(_moves.containsKey))
                      OutlinedButton(onPressed: () => _move(str(a['id']), to), child: Text(_moves[to]!)),
                  ]),
                ]),
              _ApplyForm(options: options, onSent: _reload),
            ]);
          },
        )),
      );
}

class _ApplyForm extends StatefulWidget {
  const _ApplyForm({required this.options, required this.onSent});
  final Json options;
  final VoidCallback onSent;

  @override
  State<_ApplyForm> createState() => _ApplyFormState();
}

class _ApplyFormState extends State<_ApplyForm> {
  late final _draft = Draft.of(context, 'apply');
  TextEditingController get _first => _draft.text('first');
  TextEditingController get _last => _draft.text('last');
  // A choice the office no longer offers is no longer picked.
  String? _kept(String field, Iterable<String> offered) => offered.contains(_draft.values[field]) ? _draft.values[field] as String? : null;
  String? get _school => _kept('school', [for (final s in objs(widget.options['schools'])) str(s['id'])]);
  String? get _year => _kept('year', [for (final y in (widget.options['schoolYears'] as List? ?? const [])) str(y)]);
  String? get _gradeLevel => _kept('grade', [for (final g in (widget.options['grades'] as List? ?? const [])) str(g)]);
  DateTime? get _born => _draft.values['born'] as DateTime?;
  String? _error;
  bool _sending = false;

  Future<void> _send() async {
    final first = _first.text.trim(), last = _last.text.trim();
    if (first.isEmpty || last.isEmpty || _school == null || _year == null || _gradeLevel == null) {
      return setState(() => _error = 'Add the child\'s name, the school, the year and the grade.');
    }
    final draft = _draft;
    if (draft.sending) return;
    draft.sending = true;
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      await AppScope.read(context).api.post('/api/enrollment/applications', {
        'schoolId': _school,
        'schoolYear': _year,
        'gradeLevel': _gradeLevel,
        'childFirstName': first,
        'childLastName': last,
        'childBirthDate': _born?.toIso8601String().substring(0, 10),
      });
      draft.clear();
      if (!mounted) return;
      toast(context, 'Application sent.');
      widget.onSent();
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _sending = false;
        _error = e.isOffline ? 'You\'re offline. Nothing was sent; your entry is still here.' : 'The application couldn\'t be sent.';
      });
    } finally {
      draft.sending = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    Widget pick(String label, String? value, List<(String, String)> items, ValueChanged<String?> set) => DropdownButtonFormField<String>(
          initialValue: value,
          isExpanded: true,
          decoration: InputDecoration(labelText: label),
          items: [for (final (id, name) in items) DropdownMenuItem(value: id, child: Text(name))],
          onChanged: (v) => setState(() => set(v)),
        );
    List<(String, String)> plain(Object? list, String Function(String) name) => [for (final v in (list as List? ?? const [])) (str(v), name(str(v)))];
    return SectionCard(title: 'Apply for a seat', children: [
      TextField(controller: _first, maxLength: 80, autocorrect: false, decoration: const InputDecoration(labelText: 'Child\'s first name', counterText: '')),
      TextField(controller: _last, maxLength: 80, autocorrect: false, decoration: const InputDecoration(labelText: 'Child\'s last name', counterText: '')),
      ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(_born == null ? 'Date of birth (optional)' : 'Born ${fmtDate(_born)}'),
        trailing: const Icon(Icons.edit_calendar_outlined),
        onTap: () async {
          final now = DateTime.now();
          final picked = await showDatePicker(context: context, initialDate: _born ?? DateTime(now.year - 6, now.month, 1), firstDate: DateTime(now.year - 22), lastDate: now);
          if (picked != null && mounted) setState(() => _draft.values['born'] = picked);
        },
      ),
      pick('School', _school, [for (final s in objs(widget.options['schools'])) (str(s['id']), str(s['name']))], (v) => _draft.values['school'] = v),
      pick('School year', _year, plain(widget.options['schoolYears'], (y) => y), (v) => _draft.values['year'] = v),
      pick('Grade', _gradeLevel, plain(widget.options['grades'], _grade), (v) => _draft.values['grade'] = v),
      if (_error != null) Notice(_error!),
      const SizedBox(height: 8),
      FilledButton(onPressed: _sending ? null : _send, child: const Text('Send application')),
      const Text('Only you and the school\'s leaders see this application. Documents are deleted after the decision on the district\'s schedule.'),
    ]);
  }
}
