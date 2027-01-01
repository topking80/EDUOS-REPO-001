// APP-04: the records office's Student history cards on the phone, as the web's
// VIEWS.history and VIEWS.historyprivacy show them to a principal, vice
// principal or superintendent: records and privacy for one student (TC-05,
// db/182, TC-08 legal holds, HO-01 health reads), preservation (TC-08) and fund
// payments to approve (TC-12). The server decides who may see each; every read
// it logs (history-privacy, preservation, health reads) stays logged. Nothing
// here is queued offline, and no toast carries a name, a basis or a reason.
import 'package:flutter/material.dart';

import '../../../app/app_scope.dart';
import '../../../core/api_client.dart';
import '../../../core/format.dart';
import '../../../core/history_models.dart';
import '../../../core/models.dart';
import '../../widgets.dart';
import '../health_office_screen.dart' show hoWords;
import '../translation_card.dart' show translationNames;
import 'history_widgets.dart';

const _rightsBasis = {'age_18': 'turned 18', 'postsecondary': 'attends college', 'emancipated': 'emancipated', 'other': 'other'};
const _accessText = {
  'guardian': 'guardian', 'student': 'student', 'teacher': 'teacher', 'school_lead': 'school leader',
  'district': 'district office', 'grant': 'shared by the student', 'emergency': 'emergency access',
};

/// One line of a history's "Who looked" list, for the records office and families.
String accessLine(Json l) =>
    '${str(l['who'])} (${_accessText[str(l['access'])] ?? str(l['access'])})${l['action'] == 'export_history' ? ' downloaded a copy' : ''} · ${fmtDay(date(l['at']))} ${fmtTime(date(l['at']))}';

/// Sends one write. An answer that never arrives (offline, or 500 and up) may
/// still have been saved, so it says so and reads again; a 409 means someone
/// else changed it first. [errors] maps the server's codes to words; [said]
/// words the toast from the server's answer instead of [done].
Future<void> _send(BuildContext context, Future<Object?> Function(ApiClient api) call, String done, Future<void> Function() reload,
    {Map<String, String> errors = const {}, String failed = 'Couldn\'t save it. Try again.', String Function(Object? answer)? said}) async {
  final api = AppScope.read(context).api;
  try {
    final answer = await call(api);
    if (context.mounted) toast(context, said?.call(answer) ?? done);
  } on ApiException catch (e) {
    if (!context.mounted) return;
    if (e.isUnauthorized) rethrow;
    toast(context, e.isOffline || e.status >= 500
        ? 'We couldn\'t confirm whether that was saved. Check before trying again.'
        : e.status == 409
            ? 'Someone changed this at the same time. Here is the latest.'
            : errors[e.error] ?? failed);
  }
  await reload();
}

/// Reads the server may refuse for this role or school: null instead of an error.
Future<T?> _maybe<T>(Future<T> Function() call) async {
  try {
    return await call();
  } on ApiException catch (e) {
    if (e.isUnauthorized || e.isOffline) rethrow;
    return null;
  }
}

/// Finds a student and opens their records and privacy.
class RecordsPrivacyScreen extends StatefulWidget {
  const RecordsPrivacyScreen({super.key});

  @override
  State<RecordsPrivacyScreen> createState() => _RecordsPrivacyScreenState();
}

class _RecordsPrivacyScreenState extends State<RecordsPrivacyScreen> {
  final _q = TextEditingController();
  List<Json>? _found = const [];
  bool _busy = false, _searched = false;

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<void> _find() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      _found = objs((await AppScope.read(context).api.get('/api/students?q=${Uri.encodeQueryComponent(_q.text.trim())}&limit=10'))['data']);
    } on ApiException catch (e) {
      if (e.isUnauthorized) rethrow;
      _found = null;
    }
    if (mounted) {
      setState(() {
        _busy = false;
        _searched = true;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final found = _found;
    return Scaffold(
      appBar: AppBar(title: const Text('Records & privacy')),
      body: ReadableList(children: [
        SectionCard(children: [
          const Text('Custody restrictions, ending a guardian\'s app access, translation setup, a student taking over their own record rights, what they share, emergency access, and who looked.'),
          const SizedBox(height: 8),
          TextField(
            controller: _q,
            maxLength: 100,
            textInputAction: TextInputAction.search,
            onSubmitted: (_) => _find(),
            decoration: const InputDecoration(labelText: 'Find a student', hintText: 'Name or student number'),
          ),
          FilledButton.tonal(onPressed: _busy ? null : _find, child: const Text('Search')),
          if (_busy) const LinearProgressIndicator(),
          if (!_busy && found == null) const Notice('Couldn\'t load students. Try Search again.'),
          if (!_busy && _searched && found != null && found.isEmpty) const EmptyState('No students found. Try another name or number.'),
          if (!_busy && found != null)
            for (final s in found)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(s['display_name'])),
                subtitle: Text([str(s['local_student_number']), if (s['grade_level'] != null) 'Grade ${str(s['grade_level'])}'].where((x) => x.isNotEmpty).join(' · ')),
                trailing: TextButton(
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => StudentPrivacyScreen(studentId: str(s['id'])))),
                  child: Text('Open', semanticsLabel: 'Privacy: ${str(s['display_name'])}'),
                ),
              ),
        ]),
      ]),
    );
  }
}

class _Privacy {
  const _Privacy(this.d, this.links, this.log, this.holds, this.healthReads, this.translation);
  final Json d;
  final List<Json>? links, log, healthReads;
  final Json? holds, translation;
}

/// One student's records and privacy (GET /api/students/:id/history-privacy).
class StudentPrivacyScreen extends StatelessWidget {
  const StudentPrivacyScreen({super.key, required this.studentId});
  final String studentId;

  Future<_Privacy> _load(ApiClient api, String role) async {
    final id = Uri.encodeComponent(studentId);
    final d = obj((await api.get('/api/students/$id/history-privacy'))['data']);
    final r = await Future.wait<Object?>([
      _maybe(() async => objs((await api.get('/api/students/$id/guardians'))['data'])),
      _maybe(() async => objs((await api.get('/api/students/$id/history-access-log'))['data'])),
      _maybe(() async => obj((await api.get('/api/students/$id/legal-holds'))['data'])),
      // The web shows who read health records to a principal (and a vice principal, who signs in as one).
      role == 'principal' ? _maybe(() async => objs((await api.get('/api/health/students/$id/reads'))['data'])) : Future.value(null),
      _maybe(() async => obj((await api.get('/api/students/$id/translation'))['data'])),
    ]);
    return _Privacy(d, r[0] as List<Json>?, r[1] as List<Json>?, r[2] as Json?, r[3] as List<Json>?, r[4] as Json?);
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Records & privacy')),
      body: Loader<_Privacy>(
        load: () => _load(app.api, app.me?.role ?? ''),
        builder: (context, p, reload) {
          final student = obj(p.d['student']);
          final name = str(student['name']);
          final id = Uri.encodeComponent(str(student['id']));
          return ReadableList(children: [
            Semantics(header: true, child: Padding(padding: const EdgeInsets.only(bottom: 12), child: Text('$name: records & privacy', style: Theme.of(context).textTheme.titleLarge))),
            _GuardiansCard(id: id, name: name, d: p.d, reload: reload),
            _FamilyAccessCard(id: id, name: name, links: p.links, reload: reload),
            _TranslationCard(id: id, name: name, setup: p.translation, reload: reload),
            _RightsCard(id: id, name: name, d: p.d, reload: reload),
            if (objs(p.d['emergency']).isNotEmpty)
              SectionCard(title: 'Emergency access', children: [
                for (final a in objs(p.d['emergency']))
                  Text('${str(a['person'])} (${str(a['role'])}) · ${fmtDay(date(a['openedAt']))} ${fmtTime(date(a['openedAt']))} · ${str(a['reason'])} · ${boolean(a['reviewed']) ? 'reviewed' : 'not reviewed yet'}'),
              ]),
            if (p.holds != null) _LegalHoldCard(id: id, name: name, d: p.holds!, reload: reload),
            SectionCard(title: 'Who looked', children: [
              if (p.log == null) const Notice('Couldn\'t load who looked.'),
              if (p.log != null && p.log!.isEmpty) const EmptyState('No one has opened this history yet.'),
              for (final l in (p.log ?? const <Json>[]).take(40))
                Text(accessLine(l)),
            ]),
            if (app.me?.role == 'principal')
              SectionCard(title: 'Who read $name\'s health records', children: [
                if (p.healthReads == null) const Notice('Couldn\'t load who read them.'),
                if (p.healthReads != null && p.healthReads!.isEmpty) const EmptyState('Nobody has opened them yet.'),
                for (final x in (p.healthReads ?? const <Json>[]).take(40))
                  Text('${str(x['user'])} (${hoWords(str(x['role']))}): ${hoWords(str(x['recordType']).replaceFirst(RegExp('^rtp_'), 'return_to_play_'))} · ${fmtDay(date(x['readAt']))} ${fmtTime(date(x['readAt']))}'),
                if ((p.healthReads?.length ?? 0) > 40) const Notice('Showing the 40 most recent.'),
              ]),
            const Notice('Sending a student\'s history to another district or to a family or private school is on the EduOS website.'),
          ]);
        },
      ),
    );
  }
}

class _GuardiansCard extends StatelessWidget {
  const _GuardiansCard({required this.id, required this.name, required this.d, required this.reload});
  final String id, name;
  final Json d;
  final Future<void> Function() reload;

  Future<void> _restrict(BuildContext context, Json g) async {
    final v = await showDialog<Json>(context: context, builder: (_) => _RestrictDialog(guardian: str(g['name']), student: name));
    if (v == null || !context.mounted) return;
    await _send(context, (api) => api.post('/api/students/$id/custody-restrictions', {'userId': str(g['id']), ...v}), 'Restricted.', reload,
        failed: 'Couldn\'t save it. The basis needs at least 5 characters.');
  }

  Future<void> _lift(BuildContext context, Json r) async {
    final note = await promptText(context, title: 'Lift the restriction on ${str(r['person'])}?', label: 'Why (e.g. order vacated)', action: 'Lift', maxLength: 300);
    if (note == null || !context.mounted) return;
    if (note.length < 5) return toast(context, 'Say why in at least 5 characters.');
    await _send(context, (api) => api.post('/api/custody-restrictions/${Uri.encodeComponent(str(r['id']))}/lift', {'note': note}), 'Lifted.', reload, failed: 'Couldn\'t lift it.');
  }

  @override
  Widget build(BuildContext context) {
    final guardians = objs(d['guardians']), restrictions = objs(d['restrictions']);
    final small = Theme.of(context).textTheme.bodySmall;
    return SectionCard(title: 'Guardians', children: [
      if (guardians.isEmpty) const EmptyState('No guardians linked.'),
      for (final g in guardians)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(str(g['name'])),
          trailing: boolean(g['restricted'])
              ? const StatusChip('absent', text: 'Restricted')
              : TextButton(onPressed: () => _restrict(context, g), child: Text('Restrict access', semanticsLabel: 'Restrict access: ${str(g['name'])}')),
        ),
      if (restrictions.isNotEmpty) ...[
        Text('Restrictions', style: Theme.of(context).textTheme.titleSmall),
        for (final r in restrictions)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${str(r['person'])}: ${r['kind'] == 'court_order' ? 'court order' : 'disputed'}', style: const TextStyle(fontWeight: FontWeight.w600)),
              Text([
                str(r['basis']),
                if (r['documentRef'] != null) str(r['documentRef']),
                'set by ${str(r['setBy'])}',
                if (r['endsOn'] != null) 'ends ${str(r['endsOn'])}',
                if (r['liftedAt'] != null) 'lifted: ${str(r['liftNote'])}',
              ].join(' · '), style: small),
              if (r['liftedAt'] == null)
                TextButton(onPressed: () => _lift(context, r), child: Text('Lift', semanticsLabel: 'Lift restriction: ${str(r['person'])}')),
            ]),
          ),
      ],
    ]);
  }
}

class _RestrictDialog extends StatefulWidget {
  const _RestrictDialog({required this.guardian, required this.student});
  final String guardian, student;

  @override
  State<_RestrictDialog> createState() => _RestrictDialogState();
}

class _RestrictDialogState extends State<_RestrictDialog> {
  String _kind = 'court_order';
  final _basis = TextEditingController(), _doc = TextEditingController();
  DateTime? _ends;

  @override
  void dispose() {
    _basis.dispose();
    _doc.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    return AlertDialog(
      title: Text('Restrict ${widget.guardian}\'s access'),
      content: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('${widget.guardian} won\'t see ${widget.student}\'s history or Time Capsules, anywhere, until this is lifted. Nothing is deleted.'),
          DropdownButtonFormField<String>(
            initialValue: _kind,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Why'),
            items: const [
              DropdownMenuItem(value: 'court_order', child: Text('Court order')),
              DropdownMenuItem(value: 'disputed', child: Text('Disputed guardianship (until resolved)')),
            ],
            onChanged: (v) => setState(() => _kind = v ?? _kind),
          ),
          TextField(controller: _basis, maxLength: 300, decoration: const InputDecoration(labelText: 'Basis (order number, what was received)')),
          TextField(controller: _doc, maxLength: 200, decoration: const InputDecoration(labelText: 'Where the document is kept (optional)')),
          OutlinedButton(
            onPressed: () async {
              final d = await showDatePicker(context: context, initialDate: _ends ?? now, firstDate: now, lastDate: DateTime(now.year + 20));
              if (d != null) setState(() => _ends = d);
            },
            child: Text(_ends == null ? 'Ends on (optional)' : 'Ends on ${isoDate(_ends!)}'),
          ),
        ]),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(
          onPressed: () {
            if (_basis.text.trim().length < 5) return toast(context, 'The basis needs at least 5 characters.');
            Navigator.pop<Json>(context, {
              'kind': _kind,
              'basis': _basis.text.trim(),
              'documentRef': _doc.text.trim().isEmpty ? null : _doc.text.trim(),
              'endsOn': _ends == null ? null : isoDate(_ends!),
            });
          },
          child: const Text('Restrict'),
        ),
      ],
    );
  }
}

/// A guardian's link to the child (db/182): ending it stops their app access
/// to that child and cancels their pick-up passes.
class _FamilyAccessCard extends StatelessWidget {
  const _FamilyAccessCard({required this.id, required this.name, required this.links, required this.reload});
  final String id, name;
  final List<Json>? links;
  final Future<void> Function() reload;

  Future<void> _change(BuildContext context, Json g, bool end) async {
    final who = str(g['name']);
    final reason = await promptText(context,
        title: end ? 'End $who\'s access to $name?' : 'Restore $who\'s access to $name?',
        text: end
            ? '$who stops seeing $name in EduOS at once, and their pick-up passes for $name are cancelled. For a court order, also restrict access above and add a pick-up restriction.'
            : '$who sees $name in EduOS again. Pick-up passes that were cancelled stay cancelled.',
        label: 'Why',
        action: end ? 'End access' : 'Restore access');
    if (reason == null || !context.mounted) return;
    if (reason.length < 3) return toast(context, 'Say why in at least 3 characters.');
    final user = Uri.encodeComponent(str(g['userId']));
    await _send(context,
        (api) => end ? api.post('/api/students/$id/guardians/$user/disable', {'reason': reason}) : api.post('/api/students/$id/guardians/$user/enable', {'reason': reason}),
        end ? 'Access ended.' : 'Access restored.', reload,
        failed: 'Couldn\'t confirm the change. Check the list before you try again.', said: (r) {
      final n = end && r is WriteResult ? integer(obj(r.data)['passesCancelled']) : 0;
      return end ? 'Access ended.${n > 0 ? ' Pick-up passes cancelled: $n.' : ''}' : 'Access restored.';
    });
  }

  @override
  Widget build(BuildContext context) {
    final list = links;
    return SectionCard(title: 'Family app access', children: [
      Text('Who is linked to $name as a parent or guardian in EduOS. End a link when someone should no longer see this child at all.'),
      if (list == null) const Notice('Couldn\'t load the family links.'),
      if (list != null && list.isEmpty) const EmptyState('No parent or guardian is linked.'),
      for (final g in list ?? const <Json>[])
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(str(g['name'])),
          subtitle: Text([str(g['relationship']), if (g['status'] != 'active') 'ended ${fmtDay(date(g['disabledAt']))}', str(g['disabledReason'])]
              .where((x) => x.isNotEmpty)
              .join(' · ')),
          trailing: g['status'] == 'active'
              ? TextButton(onPressed: () => _change(context, g, true), child: Text('End access', semanticsLabel: 'End access: ${str(g['name'])}'))
              : TextButton(onPressed: () => _change(context, g, false), child: Text('Restore', semanticsLabel: 'Restore access: ${str(g['name'])}')),
        ),
    ]);
  }
}

/// I18N-01 (db/435): who linked to this child should get translation, and in
/// which language. Nothing is translated yet.
class _TranslationCard extends StatelessWidget {
  const _TranslationCard({required this.id, required this.name, required this.setup, required this.reload});
  final String id, name;
  final Json? setup;
  final Future<void> Function() reload;

  @override
  Widget build(BuildContext context) {
    final s = setup;
    final people = s == null ? const <Json>[] : objs(s['people']);
    final languages = [for (final tag in (s?['languages'] as List? ?? const [])) '$tag'];
    return SectionCard(title: 'Translation', children: [
      Text('Translation isn\'t available yet. You can record who should get it for $name, and in which language.'),
      if (s == null) const Notice('Couldn\'t load the translation setup.'),
      if (s != null && people.isEmpty) const EmptyState('No one is linked to this student.'),
      for (final p in people)
        _TranslationRow(key: ValueKey('${str(p['userId'])}:${integer(p['version'])}'), id: id, person: p, languages: languages, reload: reload),
    ]);
  }
}

class _TranslationRow extends StatefulWidget {
  const _TranslationRow({super.key, required this.id, required this.person, required this.languages, required this.reload});
  final String id;
  final Json person;
  final List<String> languages;
  final Future<void> Function() reload;

  @override
  State<_TranslationRow> createState() => _TranslationRowState();
}

class _TranslationRowState extends State<_TranslationRow> {
  late String _picked = _stored();
  bool _saving = false;

  static String _choice(Json p) => boolean(p['enabled']) ? str(p['language']) : '';
  String _stored() => _choice(widget.person);

  // Every rebuild brings new maps, so compare the saved choice itself and keep
  // what was picked and not yet saved.
  @override
  void didUpdateWidget(_TranslationRow old) {
    super.didUpdateWidget(old);
    if (_choice(old.person) != _stored()) _picked = _stored();
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    final user = Uri.encodeComponent(str(widget.person['userId']));
    final version = integer(widget.person['version']);
    try {
      await _send(
          context,
          (api) => api.put('/api/students/${widget.id}/translation/$user',
              _picked.isEmpty ? {'enabled': false, 'version': version} : {'enabled': true, 'language': _picked, 'version': version}),
          'Saved.',
          widget.reload,
          errors: const {'link_not_found': 'That link has ended.'},
          failed: 'Couldn\'t confirm the change. Check the list before you try again.');
    } finally {
      // A refused save never looks saved.
      if (mounted) {
        setState(() {
          _saving = false;
          _picked = _stored();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final who = str(widget.person['name']);
    final relationship = str(widget.person['relationship']);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        DropdownButtonFormField<String>(
          key: ValueKey(_picked),
          initialValue: _picked,
          isExpanded: true,
          decoration: InputDecoration(labelText: 'Translation for $who'),
          items: [
            const DropdownMenuItem(value: '', child: Text('Off')),
            for (final tag in widget.languages) DropdownMenuItem(value: tag, child: Text(translationNames[tag] ?? tag)),
          ],
          onChanged: (v) => setState(() => _picked = v ?? _picked),
        ),
        Text([relationship == 'pupil' ? 'student' : relationship, if (boolean(widget.person['turnedOffByThem'])) 'turned off by them'].join(' · '),
            style: Theme.of(context).textTheme.bodySmall),
        OutlinedButton(onPressed: _saving ? null : _save, child: Text('Save', semanticsLabel: 'Save translation: $who')),
      ]),
    );
  }
}

/// A student taking over their own record rights (TC-05).
class _RightsCard extends StatelessWidget {
  const _RightsCard({required this.id, required this.name, required this.d, required this.reload});
  final String id, name;
  final Json d;
  final Future<void> Function() reload;

  Future<void> _record(BuildContext context) async {
    final v = await showDialog<Json>(context: context, builder: (_) => const _RightsDialog());
    if (v == null || !context.mounted) return;
    await _send(context, (api) => api.post('/api/students/$id/rights-transition', v), 'Recorded.', reload, failed: 'Couldn\'t record it. Choose a date.');
  }

  Future<void> _undo(BuildContext context) async {
    final note = await promptText(context, title: 'Undo this? (recorded in error)', label: 'Why', action: 'Undo', maxLength: 300);
    if (note == null || !context.mounted) return;
    if (note.length < 5) return toast(context, 'Say why in at least 5 characters.');
    await _send(context, (api) => api.post('/api/students/$id/rights-transition/reverse', {'note': note}), 'Undone.', reload, failed: 'Couldn\'t undo it.');
  }

  @override
  Widget build(BuildContext context) {
    final t = d['transition'] == null ? null : obj(d['transition']);
    final shared = objs(d['grants']).where((g) => !boolean(g['revoked']))
        .map((g) => '${str(g['grantee'])} (${(g['classifications'] as List? ?? const []).map((c) => shareClassText[c] ?? '$c').join(', ')})')
        .join('; ');
    return SectionCard(title: 'Record rights', children: [
      if (t != null) ...[
        Text('$name holds their own record rights (${_rightsBasis[str(t['basis'])] ?? str(t['basis'])}, from ${str(t['effectiveOn'])}, recorded by ${str(t['recordedBy'])}). '
            'Guardians see only what they wrote and what ${firstName(name)} shares.'),
        OutlinedButton(onPressed: () => _undo(context), child: const Text('Recorded in error')),
      ] else ...[
        const Text('When the student turns 18 or otherwise takes over their own record rights, record it here. Guardians then see only what the student shares with them.'),
        OutlinedButton(onPressed: () => _record(context), child: const Text('Record')),
      ],
      if (objs(d['grants']).isNotEmpty) Text('Shared: ${shared.isEmpty ? 'nothing now' : shared}', style: Theme.of(context).textTheme.bodySmall),
    ]);
  }
}

class _RightsDialog extends StatefulWidget {
  const _RightsDialog();

  @override
  State<_RightsDialog> createState() => _RightsDialogState();
}

class _RightsDialogState extends State<_RightsDialog> {
  String _basis = 'age_18';
  DateTime? _from;

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    return AlertDialog(
      title: const Text('Record rights taken over'),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        DropdownButtonFormField<String>(
          initialValue: _basis,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Because'),
          items: [for (final e in _rightsBasis.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
          onChanged: (v) => setState(() => _basis = v ?? _basis),
        ),
        OutlinedButton(
          onPressed: () async {
            final d = await showDatePicker(context: context, initialDate: _from ?? now, firstDate: DateTime(now.year - 10), lastDate: DateTime(now.year + 5));
            if (d != null) setState(() => _from = d);
          },
          child: Text(_from == null ? 'From (choose a date)' : 'From ${isoDate(_from!)}'),
        ),
      ]),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(
          onPressed: () => _from == null ? toast(context, 'Choose a date.') : Navigator.pop<Json>(context, {'basis': _basis, 'effectiveOn': isoDate(_from!)}),
          child: const Text('Record'),
        ),
      ],
    );
  }
}

/// TC-08: a legal hold keeps everything about the student until the superintendent lifts it.
class _LegalHoldCard extends StatelessWidget {
  const _LegalHoldCard({required this.id, required this.name, required this.d, required this.reload});
  final String id, name;
  final Json d;
  final Future<void> Function() reload;

  Future<void> _place(BuildContext context) async {
    final v = await showDialog<Json>(context: context, builder: (_) => _HoldDialog(name: name));
    if (v == null || !context.mounted) return;
    await _send(context, (api) => api.post('/api/students/$id/legal-holds', v), 'On hold.', reload, failed: 'Couldn\'t place it. The reason needs at least 5 characters.');
  }

  Future<void> _lift(BuildContext context, Json x) async {
    final note = await promptText(context, title: 'Lift this legal hold?', label: 'Why (e.g. matter closed)', action: 'Lift');
    if (note == null || !context.mounted) return;
    if (note.length < 5) return toast(context, 'The note needs at least 5 characters.');
    await _send(context, (api) => api.post('/api/legal-holds/${Uri.encodeComponent(str(x['id']))}/release', {'note': note}), 'Lifted.', reload,
        failed: 'Couldn\'t lift it. The note needs at least 5 characters.');
  }

  @override
  Widget build(BuildContext context) {
    return SectionCard(title: 'Legal hold', children: [
      Text(boolean(d['onHold'])
          ? '$name\'s history is on hold: nothing can be deleted and no Time Capsule opens until the superintendent lifts it.'
          : 'Put a hold on this student\'s history when it may be needed for a legal matter or records request. Nothing can be deleted while it\'s on.'),
      for (final x in objs(d['holds']))
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text([
              x['releasedAt'] != null ? 'Lifted' : 'On hold',
              '${str(x['reason'])}${x['matterRef'] != null ? ' (${str(x['matterRef'])})' : ''}',
              'placed by ${str(x['placedBy'])} ${fmtDay(date(x['placedAt']))}',
              if (x['releasedAt'] != null) 'lifted by ${str(x['releasedBy'])}: ${str(x['releaseNote'])}',
            ].join(' · ')),
            if (x['releasedAt'] == null && boolean(d['canRelease']))
              TextButton(onPressed: () => _lift(context, x), child: const Text('Lift', semanticsLabel: 'Lift the legal hold')),
          ]),
        ),
      OutlinedButton(onPressed: () => _place(context), child: const Text('Place a legal hold')),
    ]);
  }
}

class _HoldDialog extends StatefulWidget {
  const _HoldDialog({required this.name});
  final String name;

  @override
  State<_HoldDialog> createState() => _HoldDialogState();
}

class _HoldDialogState extends State<_HoldDialog> {
  final _reason = TextEditingController(), _matter = TextEditingController();

  @override
  void dispose() {
    _reason.dispose();
    _matter.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text('Put ${widget.name}\'s history on hold'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: _reason, maxLength: 500, decoration: const InputDecoration(labelText: 'Why')),
          TextField(controller: _matter, maxLength: 120, decoration: const InputDecoration(labelText: 'Matter or case number (optional)')),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
            onPressed: () => _reason.text.trim().length < 5
                ? toast(context, 'The reason needs at least 5 characters.')
                : Navigator.pop<Json>(context, {'reason': _reason.text.trim(), 'matterRef': _matter.text.trim().isEmpty ? null : _matter.text.trim()}),
            child: const Text('Place hold'),
          ),
        ],
      );
}

/// TC-08: photo storage and integrity checks by school (counts, no names).
class PreservationScreen extends StatelessWidget {
  const PreservationScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Scaffold(
      appBar: AppBar(title: const Text('Preservation')),
      body: Loader<Json>(
        load: () async => obj((await api.get('/api/history/preservation'))['data']),
        builder: (context, d, reload) {
          final p = obj(d['policy']);
          final alert = integer(p['capacityAlertPercent']);
          return ReadableList(children: [
            SectionCard(title: 'Preservation', children: [
              Text('Photos are checked against their checksums every ${integer(p['verifyEveryDays'])} days'
                  '${d['lastCheckedAt'] != null ? ' (last check ${fmtDay(date(d['lastCheckedAt']))})' : ''}. Limits are the district\'s; donations never change them.'),
              if (!boolean(d['storageReady'])) const Notice('Private photo storage isn\'t connected yet, so there\'s nothing to check.'),
              for (final x in objs(d['problems']))
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: StatusChip('absent', text: x['kind'] == 'archive_failed' ? 'Archive' : 'Check'),
                  title: Text('${str(x['text'])} · ${fmtDay(date(x['at']))}'),
                ),
            ]),
            for (final s in objs(d['schools']))
              SectionCard(title: str(s['school']), children: [
                Text('Students with photos: ${integer(s['studentsWithMedia'])}'),
                Text('Used: ${fmtBytes(integer(s['usedBytes']))} · in archive: ${fmtBytes(integer(s['archiveBytes']))}'),
                Text('Over $alert%: ${integer(s['nearLimit'])} · full: ${integer(s['atLimit'])}'),
                Text('Checked OK: ${integer(obj(s['integrity'])['ok'])} · problems: ${integer(obj(s['integrity'])['mismatch']) + integer(obj(s['integrity'])['missing'])}'),
                Text('Legal holds: ${integer(s['activeHolds'])}'),
              ]),
            if (boolean(d['canEdit'])) const Notice('Preservation settings and the district\'s legal holds are on the EduOS website.'),
          ]);
        },
      ),
    );
  }
}

/// TC-12: preservation fund payments waiting on this person's approval seat
/// (the school's principal, or a district administrator). Sandbox only.
class FundApprovalsScreen extends StatelessWidget {
  const FundApprovalsScreen({super.key});

  static const _errors = {
    'seat_filled': 'That approval is already in.',
    'conflict_declared': 'Approvals need a no-conflict confirmation.',
    'disbursement_paused': 'Disbursements are paused.',
    'not_on_approval_panel': 'Only the school\'s principal and district administrators approve.',
    'insufficient_funds': 'Not enough in that source.',
    'reason_required': 'Add a reason (at least 5 characters).',
  };

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Scaffold(
      appBar: AppBar(title: const Text('Fund payments to approve')),
      body: Loader<Json?>(
        load: () => _maybe(() async => obj((await api.get('/api/preservation-fund/approvals'))['data'])),
        builder: (context, r, reload) {
          final me = str(r?['me']);
          final mine = objs(r?['waiting'])
              .where((x) => x['mySeat'] != null && str(x['requestedById']) != me && !objs(x['votes']).any((v) => str(v['voterId']) == me))
              .toList();
          Future<void> vote(Json x, bool approve) async {
            final v = await showDialog<Json>(context: context, builder: (_) => _VoteDialog(x: x, approve: approve));
            if (v == null || !context.mounted) return;
            await _send(context, (api) => api.post('/api/preservation-fund/disbursements/${Uri.encodeComponent(str(x['id']))}/vote', v), approve ? 'Approved.' : 'Rejected.', reload,
                errors: _errors, failed: 'Couldn\'t do that.');
          }

          return ReadableList(children: [
            SectionCard(children: [
              if (r != null) Text('${str(r['rule'])} Sandbox only: no money moves.'),
              if (mine.isEmpty) const EmptyState('No fund payments are waiting for your approval.'),
              for (final x in mine)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${money(x['amountCents'])} · ${str(x['categoryLabel'])} · ${str(x['payee'])} · ${str(obj(x['school'])['name'])}', style: const TextStyle(fontWeight: FontWeight.w600)),
                    Text('${str(x['description'])} · asked by ${str(x['requestedBy'])} · ${_panelText(obj(x['panel']))} · '
                        'you approve as ${x['mySeat'] == 'school_principal' ? 'the principal' : 'a district administrator'}', style: Theme.of(context).textTheme.bodySmall),
                    Wrap(spacing: 8, children: [
                      FilledButton.tonal(onPressed: () => vote(x, true), child: Text('Approve', semanticsLabel: 'Approve ${money(x['amountCents'])} to ${str(x['payee'])}')),
                      TextButton(onPressed: () => vote(x, false), child: Text('Reject', semanticsLabel: 'Reject ${money(x['amountCents'])} to ${str(x['payee'])}')),
                    ]),
                  ]),
                ),
            ]),
          ]);
        },
      ),
    );
  }
}

String _panelText(Json p) =>
    'principal ${integer(p['principal'])}/${integer(p['principalNeeded'])} · district administrators ${integer(p['districtAdmins'])}/${integer(p['districtAdminsNeeded'])}';

class _VoteDialog extends StatefulWidget {
  const _VoteDialog({required this.x, required this.approve});
  final Json x;
  final bool approve;

  @override
  State<_VoteDialog> createState() => _VoteDialogState();
}

class _VoteDialogState extends State<_VoteDialog> {
  bool _noConflict = false;
  final _why = TextEditingController();

  @override
  void dispose() {
    _why.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final x = widget.x;
    return AlertDialog(
      title: Text(widget.approve ? 'Approve ${money(x['amountCents'])} to ${str(x['payee'])}?' : 'Reject this request'),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (widget.approve) Text('${str(obj(x['school'])['name'])}: ${str(x['description'])}'),
        if (!widget.approve) TextField(controller: _why, maxLength: 500, decoration: const InputDecoration(labelText: 'Reason')),
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          controlAffinity: ListTileControlAffinity.leading,
          value: _noConflict,
          onChanged: (v) => setState(() => _noConflict = v ?? false),
          title: const Text('I have no personal or financial interest in this payment'),
        ),
      ]),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(
          style: widget.approve ? null : FilledButton.styleFrom(backgroundColor: Theme.of(context).colorScheme.error),
          onPressed: () {
            if (!_noConflict) return toast(context, 'Approvals need a no-conflict confirmation.');
            if (!widget.approve && _why.text.trim().length < 5) return toast(context, 'Add a reason (at least 5 characters).');
            Navigator.pop<Json>(context, {'decision': widget.approve ? 'approve' : 'reject', 'noConflict': true, if (!widget.approve) 'note': _why.text.trim()});
          },
          child: Text(widget.approve ? 'Approve' : 'Reject'),
        ),
      ],
    );
  }
}
