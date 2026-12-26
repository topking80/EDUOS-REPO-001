import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _changeStatus = {
  'proposed': ('expected', 'Waiting for approval'),
  'approved': ('present', 'Approved'),
  'withdrawn': ('absent', 'Withdrawn'),
};

const _errors = {
  'rulebook_not_found': 'That rulebook wasn\'t found. Pull down to refresh.',
  'rule_modification_not_found': 'That change wasn\'t found. Pull down to refresh.',
  'rulebook_retired': 'That rulebook is retired.',
  'rulebook_expired': 'That rulebook\'s season has ended.',
  'invalid_rulebook_transition': 'It was already retired. Pull down to refresh.',
  'invalid_rule_modification_transition': 'It was already changed. Pull down to refresh.',
  'invalid_rule_modification': 'Check the fields: the section, what changes and why.',
  'district_superintendent_only': 'Only the superintendent can retire a rulebook.',
  'rule_modification_action_forbidden': 'You can\'t change this.',
};

/// A date-only value ("2027-06-30") or a timestamp, as "Wed, Jun 30, 2027".
String _day(Object? v) {
  final s = str(v);
  final d = DateTime.tryParse(s.length == 10 ? '${s}T12:00:00' : s)?.toLocal();
  return d == null ? s : '${fmtDay(d)}, ${d.year}';
}

/// ATH-05: the way in to the teams' sport rulebooks, for the roles the API
/// lets read them: the principal (and vice principal), the superintendent and
/// the school's athletic director. Everyone else gets nothing.
class RulebooksEntry extends StatefulWidget {
  const RulebooksEntry({super.key});

  @override
  State<RulebooksEntry> createState() => _RulebooksEntryState();
}

class _RulebooksEntryState extends State<RulebooksEntry> {
  Future<bool>? _allowed;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _allowed ??= _check();
  }

  Future<bool> _check() async {
    final app = AppScope.read(context);
    final role = app.me?.role;
    if (role == 'principal' || role == 'superintendent') return true;
    if (role != 'teacher' || app.me?.schoolId == null) return false;
    try {
      return obj((await app.api.get('/api/sports/my-roles'))['data'])['athleticDirector'] == true;
    } on ApiException {
      return false;
    }
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<bool>(
        future: _allowed,
        builder: (context, snap) => snap.data != true
            ? const SizedBox.shrink()
            : SectionCard(title: 'Sport rulebooks', children: [
                const Text('Which rulebook edition each team plays under, and the district\'s local changes.'),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: () => RulebooksScreen.open(context),
                  icon: const Icon(Icons.menu_book_outlined),
                  label: const Text('Team rulebooks'),
                ),
              ]),
      );
}

class _Book {
  const _Book(this.book, this.changes);
  final Json book;
  final List<Json> changes;
}

class _Data {
  const _Data({required this.teams, required this.teamId, required this.director, required this.books});
  final List<Json> teams;
  final String? teamId;
  final bool director;
  final List<_Book> books;
}

/// ATH-05: a team's rulebook editions and the local changes to them
/// (/api/athletics/rulebooks and /api/athletics/rule-modifications). The
/// superintendent retires an edition and approves a change (never their own);
/// the superintendent or the school's athletic director proposes and
/// withdraws a change; principals read. Editions are recorded on the web.
/// Every change is audited on the server.
class RulebooksScreen extends StatefulWidget {
  const RulebooksScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Sport rulebooks')), body: const RulebooksScreen()),
      ));

  @override
  State<RulebooksScreen> createState() => _RulebooksScreenState();
}

class _RulebooksScreenState extends State<RulebooksScreen> {
  Key _key = UniqueKey();
  String? _team;
  bool _busy = false;

  Future<_Data> _load() async {
    final app = AppScope.read(context);
    final supt = app.me?.role == 'superintendent';
    final director = !supt && obj((await app.api.get('/api/sports/my-roles'))['data'])['athleticDirector'] == true;
    var names = const <String, String>{};
    if (supt) {
      names = {for (final s in objs((await app.api.get('/api/schools'))['data'])) str(s['id']): str(s['name'])};
    }
    List<Json> activities;
    try {
      activities = objs((await app.api.get('/api/activities'))['data']);
    } on ApiException catch (e) {
      if (e.isUnauthorized) rethrow;
      activities = const []; // a vice principal can't list activities
    }
    final teams = [
      for (final a in activities.where((a) => str(a['kind']) == 'sport'))
        {'id': str(a['id']), 'label': supt ? '${str(a['title'])} (${names[str(a['schoolId'])] ?? 'another school'})' : str(a['title'])},
    ];
    final teamId = teams.any((t) => t['id'] == _team) ? _team : (teams.isEmpty ? null : str(teams.first['id']));
    if (teamId == null) return _Data(teams: teams, teamId: null, director: director, books: const []);
    final books = objs((await app.api.get('/api/athletics/rulebooks?activityId=$teamId'))['data']);
    return _Data(teams: teams, teamId: teamId, director: director, books: [
      for (final b in books) _Book(b, objs((await app.api.get('/api/athletics/rule-modifications?rulebookId=${str(b['id'])}'))['data'])),
    ]);
  }

  Future<void> _post(String path, Map<String, Object?> body, String done, String failed) async {
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, done);
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, _errors[e.error] ?? (e.isOffline ? 'You\'re offline. Nothing was changed.' : failed));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _withReason(String title, String path, String done, String failed) async {
    final text = await promptText(context, title: title, text: 'Say why. The athletic director, principal and superintendent see it.', label: 'Reason', action: 'Confirm');
    if (!mounted || text == null) return;
    if (text.length < 3) {
      toast(context, 'Write at least 3 characters.');
      return;
    }
    await _post(path, {'reason': text}, done, failed);
  }

  Future<void> _propose(Json book, bool supt) async {
    final fields = await showDialog<List<String>>(context: context, builder: (_) => _ProposeDialog(title: str(book['title'])));
    if (!mounted || fields == null) return;
    await _post('/api/athletics/rule-modifications', {'rulebookId': str(book['id']), 'sectionRef': fields[0], 'summary': fields[1], 'rationale': fields[2]},
        supt ? 'Proposed. Another district leader approves it.' : 'Sent to the superintendent for approval.', 'Couldn\'t propose it.');
  }

  Widget _change(Json m, String bookTitle, bool supt, bool director, String me) {
    final (chip, chipText) = _changeStatus[str(m['status'])] ?? ('expected', str(m['status']));
    final status = str(m['status']), label = '${str(m['sectionRef'])} in $bookTitle';
    final canApprove = supt && status == 'proposed' && str(m['proposedBy']) != me;
    final canWithdraw = (supt || director) && status != 'withdrawn';
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${str(m['sectionRef'])}: ${str(m['summary'])}', style: Theme.of(context).textTheme.titleSmall),
        StatusChip(chip, text: chipText),
        Text('Why: ${str(m['rationale'])}'),
        if (m['approvedAt'] != null) Text('Approved ${_day(m['approvedAt'])}', style: Theme.of(context).textTheme.bodySmall),
        if (m['withdrawnAt'] != null) Text('Withdrawn ${_day(m['withdrawnAt'])}: ${str(m['withdrawReason'])}', style: Theme.of(context).textTheme.bodySmall),
        if (canApprove || canWithdraw)
          Wrap(spacing: 8, runSpacing: 8, children: [
            if (canApprove)
              FilledButton(
                onPressed: _busy ? null : () => _post('/api/athletics/rule-modifications/${str(m['id'])}/approve', {}, 'Approved. The change applies to this team.', 'Couldn\'t approve it.'),
                child: Text('Approve', semanticsLabel: 'Approve: $label'),
              ),
            if (canWithdraw)
              OutlinedButton(
                onPressed: _busy ? null : () => _withReason('Withdraw this change?', '/api/athletics/rule-modifications/${str(m['id'])}/withdraw', 'Withdrawn.', 'Couldn\'t withdraw it.'),
                child: Text('Withdraw', semanticsLabel: 'Withdraw: $label'),
              ),
          ]),
      ]),
    );
  }

  Widget _book(_Book x, _Data d, bool supt, String me) {
    final b = x.book;
    final title = '${str(b['title'])} (${str(b['editionLabel'])})';
    final active = str(b['status']) == 'active';
    final open = active && str(b['effectiveTo']).compareTo(DateTime.now().toIso8601String().substring(0, 10)) >= 0;
    return SectionCard(title: title, children: [
      Align(alignment: Alignment.centerLeft, child: StatusChip(active ? 'present' : 'absent', text: active ? 'Active' : 'Retired')),
      const SizedBox(height: 6),
      Text([str(b['associationRef']), str(b['seasonLabel']), '${_day(b['effectiveFrom'])} to ${_day(b['effectiveTo'])}'].join(' · ')),
      if (b['retiredAt'] != null) Text('Retired ${_day(b['retiredAt'])}: ${str(b['retireReason'])}', style: Theme.of(context).textTheme.bodySmall),
      if (supt && active)
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton(
            onPressed: _busy ? null : () => _withReason('Retire $title?', '/api/athletics/rulebooks/${str(b['id'])}/retire', 'Retired.', 'Couldn\'t retire it.'),
            child: Text('Retire', semanticsLabel: 'Retire: $title'),
          ),
        ),
      const SizedBox(height: 8),
      Text('Local changes', style: Theme.of(context).textTheme.titleSmall),
      if (x.changes.isEmpty) const Text('No local changes.'),
      for (final m in x.changes) _change(m, title, supt, d.director, me),
      if ((supt || d.director) && open) ...[
        const SizedBox(height: 8),
        OutlinedButton(onPressed: _busy ? null : () => _propose(b, supt), child: Text('Propose a change', semanticsLabel: 'Propose a change to $title')),
      ],
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final me = AppScope.of(context).me;
    final supt = me?.role == 'superintendent';
    return Loader<_Data>(
      key: _key,
      load: _load,
      builder: (context, d, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(children: [
          Semantics(header: true, child: Text('Sport rulebooks', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          Text(supt
              ? 'Retire a team\'s rulebook edition with a reason, and approve or withdraw local changes. Record new editions on the web. Every change is audited.'
              : d.director
                  ? 'Which rulebook edition each team plays under, and the district\'s local changes. You can propose a change; the superintendent approves it.'
                  : 'Which rulebook edition each team plays under, and the district\'s local changes.'),
          if (d.teams.isNotEmpty) ...[
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: d.teamId,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Team'),
              items: [for (final t in d.teams) DropdownMenuItem(value: str(t['id']), child: Text(str(t['label']), overflow: TextOverflow.ellipsis))],
              onChanged: (v) => setState(() {
                _team = v;
                _key = UniqueKey();
              }),
            ),
          ],
        ]),
        if (d.teamId == null)
          const SectionCard(children: [EmptyState('There are no sports teams to show.')])
        else if (d.books.isEmpty)
          const SectionCard(children: [EmptyState('No rulebook is recorded for this team yet.')]),
        for (final x in d.books) _book(x, d, supt, me?.userId ?? ''),
      ]),
    );
  }
}

/// The three fields of a proposed local change, all required.
class _ProposeDialog extends StatefulWidget {
  const _ProposeDialog({required this.title});
  final String title;

  @override
  State<_ProposeDialog> createState() => _ProposeDialogState();
}

class _ProposeDialogState extends State<_ProposeDialog> {
  final _section = TextEditingController(), _summary = TextEditingController(), _why = TextEditingController();
  String? _problem;

  @override
  void dispose() {
    for (final c in [_section, _summary, _why]) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text('Propose a change to ${widget.title}'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            TextField(controller: _section, maxLength: 100, decoration: const InputDecoration(labelText: 'Rule or section', hintText: 'e.g. Rule 4-2')),
            TextField(controller: _summary, maxLength: 500, decoration: const InputDecoration(labelText: 'What changes')),
            TextField(controller: _why, maxLength: 500, decoration: const InputDecoration(labelText: 'Why')),
            if (_problem != null) Text(_problem!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
            onPressed: () {
              final v = [_section.text.trim(), _summary.text.trim(), _why.text.trim()];
              if (v.any((s) => s.isEmpty)) {
                setState(() => _problem = 'Fill in all three.');
                return;
              }
              Navigator.pop(context, v);
            },
            child: const Text('Propose'),
          ),
        ],
      );
}
