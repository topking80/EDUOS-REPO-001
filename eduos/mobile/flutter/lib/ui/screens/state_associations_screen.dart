import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _status = {'pending': ('expected', 'Waiting for vouches'), 'active': ('present', 'Active')};
const _errors = {
  'already_vouched': 'Your district already vouched for it.',
  'not_pending': 'It is already active, so it needs no more vouches.',
  'association_not_found': 'That association wasn\'t found. Pull down to refresh.',
  'already_linked': 'Your district is already linked to it.',
};
const _onlyLeads = 'Only the superintendent or district IT can do this.';
const _onlySuperintendent = 'Only the superintendent can link or unlink the district.';

/// ATH-14 state association accounts, slice 1: the way in for the
/// superintendent and district IT. Everyone else gets nothing; association
/// staff use the web.
class StateAssociationsEntry extends StatelessWidget {
  const StateAssociationsEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final me = AppScope.of(context).me;
    if (me == null || !me.inDistrict || !const {'superintendent', 'it_admin'}.contains(me.role)) return const SizedBox.shrink();
    return SectionCard(title: 'State associations', children: [
      const Text('Vouch for a state athletic association, or propose one, so its office can run its page on EduOS.'),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        onPressed: () => StateAssociationsScreen.open(context),
        icon: const Icon(Icons.verified_outlined),
        label: const Text('Associations and vouching'),
      ),
    ]);
  }
}

/// ATH-14 slice 1 (/api/district/associations): pending and active state
/// associations with how many districts vouched. An association goes live once
/// the superintendent or district IT of three different districts vouch, one
/// vouch per district. Proposing one invites its first admin. No student data
/// is involved; the association's own page and staff are on the web.
/// Slice 2 (/api/district/association-links): the superintendent alone links
/// the district to active associations and unlinks one with a reason, which
/// deletes that association's copies of the district's rosters at once.
class StateAssociationsScreen extends StatefulWidget {
  const StateAssociationsScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('State associations')), body: const StateAssociationsScreen()),
      ));

  @override
  State<StateAssociationsScreen> createState() => _StateAssociationsScreenState();
}

class _StateAssociationsScreenState extends State<StateAssociationsScreen> {
  Key _key = UniqueKey();
  bool _busy = false;

  Future<(List<Json>, List<Json>?)> _load() async {
    final app = AppScope.read(context);
    final list = objs((await app.api.get('/api/district/associations'))['data']);
    if (app.me?.role != 'superintendent') return (list, null);
    return (list, objs((await app.api.get('/api/district/association-links'))['data']));
  }

  Future<Json?> _post(String path, Map<String, Object?> body, String failed, {String forbidden = _onlyLeads}) async {
    setState(() => _busy = true);
    try {
      final r = await AppScope.read(context).api.post(path, body);
      if (!mounted) return null;
      setState(() => _key = UniqueKey());
      return obj(r.data);
    } on ApiException catch (e) {
      if (mounted) toast(context, _errors[e.error] ?? (e.isOffline ? 'You\'re offline. Nothing was changed.' : e.status == 403 ? forbidden : failed));
      return null;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _vouch(Json a) async {
    final ok = await confirm(context,
        title: 'Vouch for ${str(a['name'])}?',
        text: 'You confirm for your district that this is the real association. It goes live once three different districts vouch.',
        action: 'Vouch');
    if (!ok || !mounted) return;
    final r = await _post('/api/district/associations/${str(a['id'])}/vouch', {}, 'Couldn\'t vouch for it.');
    if (r == null || !mounted) return;
    toast(context, str(r['status']) == 'active' ? 'Vouched. It\'s active now.' : 'Vouched. ${integer(r['vouches'])} of 3 districts.');
  }

  Future<void> _propose() async {
    final body = await showDialog<Map<String, Object?>>(context: context, builder: (_) => const _ProposeDialog());
    if (body == null || !mounted) return;
    final r = await _post('/api/district/associations', body, 'Couldn\'t propose it. Check the values.');
    if (r == null || !mounted) return;
    toast(context, 'Proposed. It goes live once three districts vouch, yours included if you vouch.');
  }

  String _label(Json a) => [str(a['name']), if (str(a['shortName']).isNotEmpty) '(${str(a['shortName'])})'].join(' ');

  Future<void> _link(Json a) async {
    final ok = await confirm(context,
        title: 'Link your district to ${str(a['name'])}?',
        text: 'For a game it oversees, your athletic directors can then send it that team\'s roster: each athlete\'s name, school, grade and '
            'whether they\'re eligible, only for athletes whose guardian signed the district sports slip.',
        action: 'Link');
    if (!ok || !mounted) return;
    final r = await _post('/api/district/association-links', {'associationId': str(a['id'])}, 'Couldn\'t link it.', forbidden: _onlySuperintendent);
    if (r == null || !mounted) return;
    toast(context, 'Linked to ${str(a['shortName']).isEmpty ? str(a['name']) : str(a['shortName'])}.');
  }

  Future<void> _unlink(Json l) async {
    final name = str(l['shortName']).isEmpty ? str(l['name']) : str(l['shortName']);
    final reason = await promptText(context,
        title: 'Unlink from $name?',
        text: 'Unlinking deletes $name\'s copies of your district\'s rosters at once, and your athletic directors can\'t send it rosters any more.',
        label: 'Reason',
        action: 'Unlink');
    if (reason == null || !mounted) return;
    final r = await _post('/api/district/association-links/${str(l['associationId'])}/remove', {'reason': reason}, 'Couldn\'t unlink it.',
        forbidden: _onlySuperintendent);
    if (r == null || !mounted) return;
    final n = integer(r['removedRosters']);
    toast(context, 'Unlinked. Deleted $n ${n == 1 ? 'roster' : 'rosters'} from $name.');
  }

  /// The superintendent's links, at the end of the screen.
  List<Widget> _links(List<Json> list, List<Json> links) {
    final linked = {for (final l in links) str(l['associationId'])};
    final candidates = list.where((a) => str(a['status']) == 'active' && !linked.contains(str(a['id']))).toList();
    return [
      SectionCard(children: [
        Semantics(header: true, child: Text('Linked to your district', style: Theme.of(context).textTheme.titleMedium)),
        const SizedBox(height: 4),
        const Text('For a game a linked association oversees, your athletic directors can send it the team\'s roster: '
            'name, school, grade and eligible, only for athletes whose guardian signed the district sports slip. '
            'It never says why an athlete isn\'t eligible. Unlinking deletes the association\'s copies of your rosters at once.'),
      ]),
      if (links.isEmpty) const SectionCard(children: [EmptyState('Your district isn\'t linked to an association.')]),
      for (final l in links)
        SectionCard(title: _label(l), children: [
          Text([str(l['state']), if (DateTime.tryParse(str(l['linkedAt'])) case final d?) 'Linked ${fmtDay(d.toLocal())}, ${d.toLocal().year}'].join(' · ')),
          const SizedBox(height: 8),
          OutlinedButton(
            onPressed: _busy ? null : () => _unlink(l),
            child: Text('Unlink', semanticsLabel: 'Unlink from ${str(l['name'])}'),
          ),
        ]),
      for (final a in candidates)
        SectionCard(title: _label(a), children: [
          Text(str(a['state'])),
          const SizedBox(height: 8),
          FilledButton(
            onPressed: _busy ? null : () => _link(a),
            child: Text('Link', semanticsLabel: 'Link to ${str(a['name'])}'),
          ),
        ]),
    ];
  }

  Widget _association(Json a) {
    final name = str(a['name']);
    final (chip, chipText) = _status[str(a['status'])] ?? ('expected', str(a['status']));
    final vouches = integer(a['vouches']);
    return SectionCard(title: name, children: [
      Align(alignment: Alignment.centerLeft, child: StatusChip(chip, text: chipText)),
      const SizedBox(height: 6),
      Text([str(a['shortName']), str(a['state']), '$vouches of 3 districts vouched'].where((s) => s.isNotEmpty).join(' · ')),
      if (a['proposedByUs'] == true) Text('Your district proposed it.', style: Theme.of(context).textTheme.bodySmall),
      if (a['vouchedByUs'] == true) Text('Your district vouched for it.', style: Theme.of(context).textTheme.bodySmall),
      if (str(a['status']) == 'pending' && a['vouchedByUs'] != true) ...[
        const SizedBox(height: 8),
        FilledButton(
          onPressed: _busy ? null : () => _vouch(a),
          child: Text('Vouch', semanticsLabel: 'Vouch for $name'),
        ),
      ],
    ]);
  }

  @override
  Widget build(BuildContext context) => Loader<(List<Json>, List<Json>?)>(
        key: _key,
        load: _load,
        builder: (context, data, reload) {
          final (list, links) = data;
          final pending = list.where((a) => str(a['status']) == 'pending').toList();
          final active = list.where((a) => str(a['status']) == 'active').toList();
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(children: [
              Semantics(header: true, child: Text('State associations', style: Theme.of(context).textTheme.titleLarge)),
              const SizedBox(height: 4),
              const Text('A state association goes live on EduOS once the superintendent or district IT of three different districts vouch for it, '
                  'one vouch per district. Its staff then run its page on the web. No student information is shared.'),
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: _busy ? null : _propose,
                icon: const Icon(Icons.add),
                label: const Text('Propose an association'),
              ),
            ]),
            SectionCard(children: [Semantics(header: true, child: Text('Waiting for vouches', style: Theme.of(context).textTheme.titleMedium))]),
            if (pending.isEmpty) const SectionCard(children: [EmptyState('No associations are waiting. Propose one above.')]),
            for (final a in pending) _association(a),
            SectionCard(children: [Semantics(header: true, child: Text('Active', style: Theme.of(context).textTheme.titleMedium))]),
            if (active.isEmpty) const SectionCard(children: [EmptyState('No active associations yet.')]),
            for (final a in active) _association(a),
            if (links != null) ..._links(list, links),
          ]);
        },
      );
}

/// The association, its pages and its first admin (invited as Executive
/// Director). Returns the request body, or null when cancelled.
class _ProposeDialog extends StatefulWidget {
  const _ProposeDialog();

  @override
  State<_ProposeDialog> createState() => _ProposeDialogState();
}

class _ProposeDialogState extends State<_ProposeDialog> {
  final _name = TextEditingController(), _short = TextEditingController(), _state = TextEditingController();
  final _website = TextEditingController(), _staffPage = TextEditingController(), _sports = TextEditingController();
  final _adminName = TextEditingController(), _adminEmail = TextEditingController();
  String? _problem;

  @override
  void dispose() {
    for (final c in [_name, _short, _state, _website, _staffPage, _sports, _adminName, _adminEmail]) {
      c.dispose();
    }
    super.dispose();
  }

  static bool _https(String s) {
    final u = Uri.tryParse(s);
    return u != null && u.scheme == 'https' && u.host.isNotEmpty;
  }

  void _send() {
    final name = _name.text.trim(), short = _short.text.trim(), state = _state.text.trim().toUpperCase();
    final website = _website.text.trim(), staffPage = _staffPage.text.trim();
    final sports = _sports.text.split(',').map((s) => s.trim()).where((s) => s.isNotEmpty).toList();
    final adminName = _adminName.text.trim(), adminEmail = _adminEmail.text.trim().toLowerCase();
    String? problem;
    if (name.isEmpty || short.isEmpty || adminName.isEmpty) {
      problem = 'Add the association\'s name, its short name and the first admin\'s name.';
    } else if (!RegExp(r'^[A-Z]{2}$').hasMatch(state)) {
      problem = 'Write the state as two letters, like TX.';
    } else if (!_https(website) || !_https(staffPage)) {
      problem = 'Both addresses start with https://.';
    } else if (sports.length > 30 || sports.any((s) => s.length > 60)) {
      problem = 'List at most 30 sports, each up to 60 letters.';
    } else if (adminEmail.length > 320 || !RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(adminEmail)) {
      problem = 'Check the first admin\'s email.';
    }
    if (problem != null) {
      setState(() => _problem = problem);
      return;
    }
    Navigator.pop(context, <String, Object?>{
      'name': name,
      'shortName': short,
      'state': state,
      'website': website,
      'staffPageUrl': staffPage,
      'sports': sports,
      'firstAdminName': adminName,
      'firstAdminEmail': adminEmail,
    });
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('Propose an association'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            TextField(controller: _name, maxLength: 160, decoration: const InputDecoration(labelText: 'Association name')),
            TextField(controller: _short, maxLength: 20, decoration: const InputDecoration(labelText: 'Short name', hintText: 'Like UIL')),
            TextField(controller: _state, maxLength: 2, textCapitalization: TextCapitalization.characters, decoration: const InputDecoration(labelText: 'State', hintText: 'Two letters, like TX')),
            TextField(controller: _website, keyboardType: TextInputType.url, decoration: const InputDecoration(labelText: 'Website', hintText: 'https://')),
            TextField(controller: _staffPage, keyboardType: TextInputType.url, decoration: const InputDecoration(labelText: 'Staff page address', hintText: 'The page on its site that lists its staff')),
            TextField(controller: _sports, decoration: const InputDecoration(labelText: 'Sports', hintText: 'Separated by commas, like Football, Volleyball')),
            TextField(controller: _adminName, maxLength: 160, decoration: const InputDecoration(labelText: 'First admin\'s name')),
            TextField(controller: _adminEmail, maxLength: 320, keyboardType: TextInputType.emailAddress, decoration: const InputDecoration(labelText: 'First admin\'s work email')),
            const Text('The first admin is invited as Executive Director and can rename the title. Nobody on it can do anything until three districts vouch.'),
            if (_problem != null) Text(_problem!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(onPressed: _send, child: const Text('Propose')),
        ],
      );
}

const _sanctionKinds = {
  'warning': 'Warning',
  'fine': 'Fine',
  'probation': 'Probation',
  'forfeit': 'Forfeit',
  'postseason_ban': 'Postseason ban',
  'coach_suspension': 'Coach suspension',
};
const _sanctionReasons = {
  'ineligible_participant': 'Ineligible participant',
  'conduct': 'Conduct',
  'rule_violation': 'Rule violation',
  'administrative': 'Administrative',
  'other': 'Other',
};
const _sanctionStatus = {'in_force': ('expected', 'In force'), 'rescinded': ('absent', 'Rescinded'), 'closed': ('present', 'Closed')};
const _sanctionChanges = {
  'issued': 'Issued',
  'amended': 'Amended',
  'rescinded': 'Rescinded',
  'closed': 'Closed',
  'fine_paid': 'Fine marked paid',
  'fine_waived': 'Fine waived',
};
const _levels = {'varsity': 'Varsity', 'junior_varsity': 'Junior varsity', 'freshman': 'Freshman', 'middle_school': 'Middle school'};
const _appealStatus = {
  'open': ('expected', 'Appeal open'),
  'withdrawn': ('absent', 'Appeal withdrawn'),
  'decided': ('present', 'Appeal decided'),
  'superseded': ('absent', 'Appeal closed by an amendment'),
};
const _appealDecisions = {
  'upheld': 'Upheld: the sanction stands',
  'reduced': 'Reduced: the association sent a new version',
  'overturned': 'Overturned: the sanction is rescinded',
};
const _appealChanges = {
  'filed': 'Appeal filed',
  'withdrawn': 'Appeal withdrawn',
  'hearing_set': 'Hearing set',
  'decided': 'Decided',
  'superseded': 'Closed by an amendment',
};
const _appealErrors = {
  'appeal_deadline_passed': 'The appeal date has passed, so it can\'t be appealed in EduOS.',
  'already_appealed': 'This version already has an appeal.',
  'not_in_force': 'That sanction was rescinded or closed, so it can\'t be appealed.',
  'link_not_found': 'Your district no longer links to that association.',
  'appeal_not_open': 'That appeal isn\'t open any more. Pull down to refresh.',
  'invalid_appeal': 'Give the grounds in 3 to 2,000 characters.',
  'appeal_filer_required': 'Only the superintendent or the school\'s principal can do this.',
};
const _fineStatus = {'unpaid': 'not paid', 'paid': 'paid', 'waived': 'waived'};

/// ATH-13 sanctions, slice 1 (GET /api/athletics/association-notices): the
/// district's state association notices, read only. The server answers each
/// reader with what they may read: the superintendent every notice, the
/// school's principal and athletic director their school's, a coach only a
/// suspension naming them. Everyone else gets none, so nothing shows.
/// Slice 2: every reader sees each notice's appeals; the superintendent, or
/// the sanctioned school's principal, files one with its grounds and
/// withdraws it (the server's canAppeal and canWithdraw, checked again there).
/// Those two writes go straight to the server: nothing goes in the offline queue.
class AssociationNoticesEntry extends StatefulWidget {
  const AssociationNoticesEntry({super.key});

  @override
  State<AssociationNoticesEntry> createState() => _AssociationNoticesEntryState();
}

class _AssociationNoticesEntryState extends State<AssociationNoticesEntry> {
  Future<List<Json>>? _notices;
  bool _busy = false;

  Future<void> _send(String path, Map<String, Object?> body, String done) async {
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, done);
      setState(() {
        _notices = _load();
      });
    } on ApiException catch (e) {
      if (mounted) toast(context, _appealErrors[e.error] ?? (e.isOffline ? 'You\'re offline. Nothing was sent.' : 'Couldn\'t send it. Try again.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // One line: the server takes the grounds and the reason without line breaks.
  static String _line(String v) => v.replaceAll(RegExp(r'\s+'), ' ').trim();

  Future<void> _appeal(Json n) async {
    final grounds = await promptText(context,
        title: 'Appeal this sanction?',
        text: 'The association gets your grounds at once and sets a hearing date. Don\'t name a student.',
        label: 'Grounds for the appeal',
        action: 'Appeal',
        maxLength: 2000);
    if (grounds == null || !mounted) return;
    await _send('/api/athletics/association-notices/${str(n['sanctionRef'])}/appeal', {'grounds': _line(grounds)}, 'Appeal filed. The association has it now.');
  }

  Future<void> _withdraw(Json n) async {
    final reason = await promptText(context, title: 'Withdraw the appeal?', text: 'The association is told at once.', label: 'Reason', action: 'Withdraw');
    if (reason == null || !mounted) return;
    await _send('/api/athletics/association-notices/${str(n['sanctionRef'])}/appeal/withdraw', {'reason': _line(reason)}, 'Appeal withdrawn. The association is told.');
  }

  Widget _appealView(BuildContext context, Json a) {
    final (chip, chipText) = _appealStatus[str(a['status'])] ?? ('expected', str(a['status']));
    final small = Theme.of(context).textTheme.bodySmall;
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Appeal of version ${integer(a['version'])}', style: Theme.of(context).textTheme.labelLarge),
        Align(alignment: Alignment.centerLeft, child: StatusChip(chip, text: chipText)),
        Text('Grounds: ${str(a['grounds'])}'),
        if (a['hearingOn'] != null) Text('Hearing on ${_day(a['hearingOn'])}', style: small),
        if (a['decision'] != null) Text(_appealDecisions[str(a['decision'])] ?? str(a['decision']), style: small),
        for (final h in objs(a['history']))
          Text('${_appealChanges[str(h['change'])] ?? str(h['change'])}'
              '${h['decision'] == null ? '' : ': ${_appealDecisions[str(h['decision'])] ?? str(h['decision'])}'}'
              '${str(h['change']) == 'hearing_set' && h['hearingOn'] != null ? ' for ${_day(h['hearingOn'])}' : ''}, ${_day(h['at'])}'
              '${h['note'] == null ? '' : ': ${str(h['note'])}'}', style: small),
      ]),
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _notices ??= _load();
  }

  Future<List<Json>> _load() async {
    final app = AppScope.read(context);
    if (app.me == null || !app.me!.inDistrict) return const [];
    try {
      return objs((await app.api.get('/api/athletics/association-notices'))['data']);
    } on ApiException {
      return const [];
    }
  }

  static String _day(Object? v) {
    final d = DateTime.tryParse(str(v));
    return d == null ? '' : '${fmtDay(d)}, ${d.year}';
  }

  static String _target(Json n) {
    final level = _levels[str(n['teamLevel'])] ?? str(n['teamLevel']);
    return switch (str(n['targetKind'])) {
      'coach' => '${str(n['coachName'])}, ${str(n['teamSport'])} $level, ${str(n['schoolName'])}',
      'team' => '${str(n['schoolName'])} ${str(n['teamSport'])}, $level',
      _ => str(n['schoolName']),
    };
  }

  static String _terms(Json n) => [
        if (n['startsOn'] != null) 'From ${_day(n['startsOn'])}',
        if (n['endsOn'] != null) 'to ${_day(n['endsOn'])}',
        if (n['games'] != null) '${integer(n['games'])} ${integer(n['games']) == 1 ? 'game' : 'games'}',
        if (str(n['kind']) == 'fine')
          '\$${(integer(n['fineAmountCents']) / 100).toStringAsFixed(2)} due ${_day(n['fineDueOn'])}, ${_fineStatus[str(n['fineStatus'])] ?? str(n['fineStatus'])}',
        if (n['gameOn'] != null) 'Game on ${_day(n['gameOn'])} against ${str(n['gameOpponent'])}',
      ].join(' · ');

  Widget _notice(BuildContext context, Json n) {
    final (chip, chipText) = _sanctionStatus[str(n['status'])] ?? ('expected', str(n['status']));
    final small = Theme.of(context).textTheme.bodySmall;
    final terms = _terms(n);
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${_sanctionKinds[str(n['kind'])] ?? str(n['kind'])}: ${_target(n)}', style: Theme.of(context).textTheme.titleSmall),
        Align(alignment: Alignment.centerLeft, child: StatusChip(chip, text: chipText)),
        Text([str(n['associationName']), _sanctionReasons[str(n['reasonCode'])] ?? str(n['reasonCode']), 'Version ${integer(n['version'])}', 'Appeal by ${_day(n['appealBy'])}'].join(' · '),
            style: small),
        Text(str(n['summary'])),
        if (terms.isNotEmpty) Text(terms, style: small),
        for (final h in objs(n['history']))
          Text('${_sanctionChanges[str(h['change'])] ?? str(h['change'])}, version ${integer(h['version'])}, ${_day(h['receivedAt'])}'
              '${h['note'] == null ? '' : ': ${str(h['note'])}'}', style: small),
        for (final a in objs(n['appeals'])) _appealView(context, a),
        if (n['canAppeal'] == true || (n['canWithdraw'] == true && objs(n['appeals']).any((a) => str(a['status']) == 'open')))
          Wrap(spacing: 8, children: [
            if (n['canAppeal'] == true)
              OutlinedButton(
                onPressed: _busy ? null : () => _appeal(n),
                child: Text('Appeal', semanticsLabel: 'Appeal ${_sanctionKinds[str(n['kind'])] ?? str(n['kind'])}: ${_target(n)}'),
              ),
            if (n['canWithdraw'] == true && objs(n['appeals']).any((a) => str(a['status']) == 'open'))
              OutlinedButton(
                onPressed: _busy ? null : () => _withdraw(n),
                child: Text('Withdraw appeal', semanticsLabel: 'Withdraw the appeal of ${_sanctionKinds[str(n['kind'])] ?? str(n['kind'])}: ${_target(n)}'),
              ),
          ]),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<List<Json>>(
        future: _notices,
        builder: (context, snap) {
          final list = snap.data ?? const [];
          if (list.isEmpty) return const SizedBox.shrink();
          return SectionCard(title: 'State association notices', children: [
            const Text('Sanctions your state association recorded. EduOS only records them: nothing here changes eligibility, rosters or entries.'),
            if (list.any((n) => str(n['kind']) == 'fine')) const Text('A fine is recorded only. Pay the association directly.'),
            for (final n in list) _notice(context, n),
          ]);
        },
      );
}
