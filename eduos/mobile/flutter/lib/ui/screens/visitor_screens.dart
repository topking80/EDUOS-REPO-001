import 'dart:math';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _types = {'parent_guardian': 'Parent or guardian', 'contractor': 'Contractor', 'volunteer': 'Volunteer', 'guest_speaker': 'Guest speaker', 'delivery': 'Delivery', 'other': 'Other'};
const _reasons = {'meeting': 'Meeting', 'drop_off': 'Dropping off or collecting an item', 'delivery': 'Delivery', 'repair': 'Repair or maintenance', 'volunteering': 'Volunteering', 'classroom_visit': 'Classroom visit', 'event': 'School event', 'other': 'Other'};
const _places = {'front_office': 'Front office', 'health_office': 'Health office', 'counseling': 'Counseling', 'cafeteria': 'Cafeteria', 'library': 'Library', 'gym': 'Gym', 'classroom': 'Classroom', 'facilities': 'Facilities', 'other': 'Somewhere else'};
const _idTypes = {'drivers_license': 'Driver\'s license', 'state_id': 'State ID card', 'passport': 'Passport', 'military_id': 'Military ID', 'work_id': 'Work ID', 'other': 'Other ID', 'none': 'No ID shown'};
const _volunteer = {
  'current': 'Volunteer certification is current.',
  'needs_id_check': 'Needs ID check: certified before the photo ID check. They can keep their current activities; a lead certifies them again before new ones.',
  'expired': 'Volunteer certification has expired. The principal has been told.',
  'not_found': 'No volunteer certification was found under this name.',
};
const _warnings = {
  'volunteer_expired': 'Their volunteer certification has expired.',
  'custody': 'Check your school\'s own records for this name before they are near students.',
};
const _duties = {'desk': 'Works the desk', 'safety_contact': 'Safety contact', 'roster': 'Sees visitors in an emergency', 'id_viewer': 'Opens ID images'};
const _dutyLost = {
  'desk': 'They lose the visitor list straight away.',
  'safety_contact': 'They stop being warned about possible matches.',
  'roster': 'They stop seeing who is on site in an emergency.',
  'id_viewer': 'They stop being able to open ID images.',
};
const _marks = {'accounted': 'Accounted for', 'not_found': 'Not found', 'left_before': 'Already left'};
const _errors = {
  'visits_suspended': 'New visits are paused during the lockdown.',
  'host_not_found': 'That person isn\'t active staff at this school. Choose someone else.',
  'already_signed_out': 'They were already signed out.',
  'visit_not_waiting': 'Someone already decided, or they left.',
  'visit_not_found': 'That visit isn\'t on the list any more.',
  'nothing_to_check': 'Someone already checked their ID, or they left.',
  'not_eligible': 'That person isn\'t active staff at this school.',
  'already_named': 'That person is already added for this.',
  'not_found': 'That was already taken off.',
};

/// Staff a principal can name for the desk. The school's leaders always have it, and a secretary has the tab.
const _namedRoles = {'teacher', 'sro', 'librarian', 'counselor', 'nurse', 'maintenance', 'lunch_staff', 'coach', 'driver'};

String _name(Json v) => str(v['visitorName'], 'This visitor');
String _when(Json v, String key) => fmtTime(date(v[key]));
String _cameAt(Json v) => '${v['earlierDay'] == true ? '${fmtDay(date(v['signedInAt']))}, ' : ''}${_when(v, 'signedInAt')}';

/// One id for one visit, however often Sign in is pressed (a version 4 UUID, which the server asks for).
String _requestId() {
  final random = Random.secure();
  final b = List.generate(16, (_) => random.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final x = [for (final n in b) n.toRadixString(16).padLeft(2, '0')].join();
  return '${x.substring(0, 8)}-${x.substring(8, 12)}-${x.substring(12, 16)}-${x.substring(16, 20)}-${x.substring(20)}';
}

void _openDesk(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
    builder: (_) => Scaffold(appBar: AppBar(title: const Text('Visitor desk')), body: const VisitorDeskScreen())));

List<DropdownMenuItem<String>> _items(Map<String, String> choices) => [for (final e in choices.entries) DropdownMenuItem(value: e.key, child: Text(e.value))];

typedef _Reload = Future<void> Function();

class _Desk {
  const _Desk({this.visits, this.checks, this.warned, this.noEntry, this.staff});
  final Json? visits, staff;
  final List<Json>? checks, warned, noEntry;
}

/// The national site has no connection for software and bars automatic searches, so a person types the name there.
/// The web app links to the same address (a test keeps them in step).
const nationalSearch = 'https://www.nsopw.gov/';

/// VISIT-01 (db/415 to db/420): the front-office visitor desk. The principal
/// names who works it; the API decides every rule, this screen only asks.
/// Online only: a visit is never kept on the phone. Badges, sign-in tablets
/// and ID images stay on the web.
class VisitorDeskScreen extends StatefulWidget {
  const VisitorDeskScreen({super.key});

  /// Opens a link in the device's browser. Tests replace it.
  static Future<bool> Function(Uri) opener = (uri) => launchUrl(uri, mode: LaunchMode.externalApplication);

  @override
  State<VisitorDeskScreen> createState() => _VisitorDeskScreenState();
}

class _VisitorDeskScreenState extends State<VisitorDeskScreen> {
  bool _busy = false;
  // [Loader] swaps its tree while it reloads; these keep what someone has typed.
  final _signInForm = GlobalKey(), _noEntryForm = GlobalKey();

  Future<_Desk> _load() async {
    final api = AppScope.read(context).api;
    final may = obj((await api.get('/api/visitors/me'))['data']);
    Future<Object?> part(String duty, String path) async => may[duty] == true ? (await api.get(path))['data'] : null;
    final r = await Future.wait([
      part('worksDesk', '/api/visitors'),
      part('decides', '/api/visitors/checks'),
      part('decides', '/api/visitors/warnings'),
      part('keepsList', '/api/visitors/no-entry'),
      part('namesStaff', '/api/visitors/staff'),
    ]);
    return _Desk(
        visits: r[0] == null ? null : obj(r[0]),
        checks: r[1] == null ? null : objs(r[1]),
        warned: r[2] == null ? null : objs(r[2]),
        noEntry: r[3] == null ? null : objs(r[3]),
        staff: r[4] == null ? null : obj(r[4]));
  }

  /// Saves, says so and reads the desk again. Answers whether it was saved.
  Future<bool> _send(String path, Json body, _Reload reload, {required String fallback, required String Function(Json data) done}) async {
    if (_busy) return false;
    setState(() => _busy = true);
    var saved = false;
    try {
      final r = await AppScope.read(context).api.post(path, body);
      saved = true;
      if (mounted) toast(context, done(obj(r.json?['data'])));
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Nothing was saved.' : _errors[e.error] ?? fallback);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (mounted) await reload(); // after a refusal too: someone else may have changed the list
    return saved;
  }

  Future<void> _signOut(Json v, _Reload reload, {bool waiting = false}) => _send('/api/visitors/${v['id']}/sign-out', const {}, reload,
      fallback: 'Couldn\'t sign them out. Try again.', done: (_) => waiting ? '${_name(v)} is marked as left.' : '${_name(v)} is signed out.');

  Future<void> _checkId(Json v, _Reload reload) async {
    final answer = await showDialog<Json>(context: context, builder: (_) => _IdCheckDialog(_name(v)));
    if (answer == null || !mounted) return;
    await _send('/api/visitors/${v['id']}/id-check', answer, reload, fallback: 'Couldn\'t save that. Try again.', done: (_) => 'Saved.');
  }

  Future<void> _decide(Json v, bool admit, _Reload reload) async {
    final sure = await confirm(context,
        title: admit ? 'Let ${_name(v)} in?' : 'Turn ${_name(v)} away?',
        text: 'Your name is recorded with the decision. It can\'t be changed afterwards.',
        action: admit ? 'Let them in' : 'Don\'t let them in',
        danger: !admit);
    if (!sure || !mounted) return;
    await _send('/api/visitors/${v['id']}/decision', {'admit': admit}, reload, fallback: 'Couldn\'t record that. Try again.', done: (_) => 'The front desk can see your decision.');
  }

  Widget _button(String label, String who, VoidCallback onPressed) =>
      OutlinedButton(onPressed: _busy ? null : onPressed, child: Text(label, semanticsLabel: '$label: $who'));

  Widget _row(String title, List<String> lines, [List<Widget> actions = const []]) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: const TextStyle(fontWeight: FontWeight.w600)),
          for (final line in lines) Text(line),
          if (actions.isNotEmpty) Wrap(spacing: 8, runSpacing: 4, children: actions),
        ]),
      );

  Widget _visit(Json v, String badge, _Reload reload) {
    final out = v['signedOutAt'] != null, unchecked = v['idType'] == 'unchecked' && !out;
    return _row(_name(v), [
      [
        _types[v['visitorType']] ?? 'Visitor',
        _reasons[v['reason']] ?? 'Other',
        if (v['hostName'] != null) 'to see ${v['hostName']}',
        if (_places[v['destination']] != null) _places[v['destination']]!,
      ].join(' · '),
      'In ${_cameAt(v)} by ${str(v['signedInBy'], 'the sign-in tablet')}${out ? ' · Out ${_when(v, 'signedOutAt')} by ${str(v['signedOutBy'], 'staff')}' : ''}',
      if (_volunteer[v['volunteerCheck']] != null) _volunteer[v['volunteerCheck']]!,
      if (v['badgeNumber'] != null && !out && badge != 'none') 'Badge ${v['badgeNumber']}',
      if (unchecked) 'Signed in on the tablet. Their ID hasn\'t been checked.',
      if (v['earlierDay'] == true && !out) 'Never signed out. Sign them out once you know they left.',
    ], [
      if (unchecked) _button('Check ID', _name(v), () => _checkId(v, reload)),
      if (!out) _button('Sign out', _name(v), () => _signOut(v, reload)),
    ]);
  }

  // The desk is told only to wait or what the office decided, never why.
  Widget _waiting(Json v, _Reload reload) => v['officeCheck'] == 'refused'
      ? _row(_name(v), ['The office said no. Decided by ${str(v['decidedBy'], 'the office')}.'])
      : _row(_name(v), ['Please wait for the office. They aren\'t signed in yet.'], [
          if (v['idType'] == 'unchecked') _button('Check ID', _name(v), () => _checkId(v, reload)),
          _button('They left', _name(v), () => _signOut(v, reload, waiting: true)),
        ]);

  Widget _check(Json v, _Reload reload) {
    final near = [
      for (final m in objs(v['matches']))
        '${str(m['personName'])}${m['otherNames'] is List && (m['otherNames'] as List).isNotEmpty ? ' (also ${(m['otherNames'] as List).join(', ')})' : ''}',
    ];
    final onState = [
      for (final m in objs(v['stateMatches'])) '${str(m['personName'])}, ${m['birthYear'] == null ? 'birth year not given' : 'born ${m['birthYear']}'} (${str(m['state'])})',
    ];
    final open = v['officeCheck'] == 'waiting' && v['signedOutAt'] == null;
    return _row(_name(v), [
      '${_types[v['visitorType']] ?? 'Visitor'} · ${_reasons[v['reason']] ?? 'Other'} · ${_idTypes[v['idType']] ?? 'ID not checked yet'} · Came at ${_cameAt(v)}',
      if (near.isNotEmpty || onState.isEmpty) 'Close to ${near.isEmpty ? 'an entry that was taken off the list' : near.join('; ')} on the no-entry list.',
      if (onState.isNotEmpty) 'Close to a name on a state\'s public offender list. Compare the birth year with their ID.',
      ...onState,
      if (v['officeCheck'] != 'waiting')
        '${v['officeCheck'] == 'admitted' ? 'Let in' : 'Not let in'} by ${str(v['decidedBy'], 'the office')}, ${_when(v, 'decidedAt')}'
      else if (!open)
        'They left before anyone decided.',
    ], [
      if (open) ...[
        _button('Let them in', _name(v), () => _decide(v, true, reload)),
        _button('Don\'t let them in', _name(v), () => _decide(v, false, reload)),
      ],
    ]);
  }

  Future<void> _takeOff(Json e, _Reload reload) async {
    final name = str(e['personName'], 'This person');
    if (!await confirm(context, title: 'Take $name off the no-entry list?', text: 'The desk stops being told to wait for this name straight away.', action: 'Take off', danger: true) || !mounted) return;
    await _send('/api/visitors/no-entry/${e['id']}/remove', const {}, reload, fallback: 'Couldn\'t take them off. Try again.', done: (_) => '$name is off the list.');
  }

  Future<void> _removeStaff(Json s, _Reload reload) async {
    final name = str(s['displayName'], 'This person');
    if (!await confirm(context, title: 'Take $name off the visitor desk?', text: _dutyLost[s['duty']], action: 'Take off', danger: true) || !mounted) return;
    await _send('/api/visitors/staff/${s['id']}/remove', const {}, reload, fallback: 'Couldn\'t take them off. Try again.', done: (_) => '$name is taken off.');
  }

  @override
  Widget build(BuildContext context) => Loader<_Desk>(
        load: _load,
        builder: (context, d, reload) {
          final v = d.visits, checks = d.checks, warned = d.warned, noEntry = d.noEntry, staff = d.staff;
          final waiting = objs(v?['waiting']), onSite = objs(v?['onSite']), left = objs(v?['left']);
          final badge = str(v?['badge'], 'none');
          final named = objs(staff?['staff']);
          return ListView(key: const PageStorageKey('visitor-desk'), padding: const EdgeInsets.all(16), children: [
            if (v == null && checks == null) const Notice('Your principal chooses who works the visitor desk. Ask them to add you.'),
            if (checks != null)
              SectionCard(title: 'Possible matches', children: [
                const Text('EduOS compares names only, and two people can share a name. Check their ID, then decide.'),
                if (checks.isEmpty) const EmptyState('Nobody is waiting for a decision.'),
                for (final c in checks) _check(c, reload),
              ]),
            if (warned != null && warned.isNotEmpty)
              SectionCard(title: 'Visitors to check on', children: [
                const Text('EduOS compares names only, and two people can share a name.'),
                for (final w in warned)
                  _row(_name(w), [
                    for (final k in w['warnings'] is List ? w['warnings'] as List : const <Object?>[])
                      if (_warnings[k] != null) _warnings[k]!,
                    '${_types[w['visitorType']] ?? 'Visitor'} · ${_reasons[w['reason']] ?? 'Other'} · In ${_when(w, 'signedInAt')}${w['signedOutAt'] == null ? '' : ' · Out ${_when(w, 'signedOutAt')}'}',
                  ]),
              ]),
            if (v != null) ...[
              SectionCard(title: 'Sign in a visitor', children: [
                if (v['suspended'] == true)
                  const Notice('New visits are paused while a lockdown or lockdown drill is on. You can still sign people out.')
                else
                  _SignInForm(
                    key: _signInForm,
                    busy: _busy,
                    onSubmit: (body) => _send('/api/visitors', body, reload,
                        fallback: 'Couldn\'t sign them in. Try again.',
                        done: (saved) => saved['officeCheck'] == 'waiting' ? 'Please wait for the office.' : '${_name(saved)} is signed in.'),
                  ),
              ]),
              if (waiting.isNotEmpty) SectionCard(title: 'Waiting for the office', children: [for (final w in waiting) _waiting(w, reload)]),
              SectionCard(title: 'On site now (${onSite.length})', children: [
                if (onSite.isEmpty) const EmptyState('No visitors are on site.'),
                for (final x in onSite) _visit(x, badge, reload),
              ]),
              SectionCard(title: 'Left today', children: [
                if (left.isEmpty) const EmptyState('Nobody has signed out today.'),
                for (final x in left) _visit(x, badge, reload),
              ]),
            ],
            if (v != null || checks != null)
              SectionCard(title: 'National offender search', children: [
                const Text('The U.S. Department of Justice\'s public site searches every state\'s offender list. You type the name there yourself: EduOS sends the site nothing and doesn\'t record what you find. The site says when a state\'s list is down. A name alone doesn\'t prove who someone is.'),
                OutlinedButton(
                  onPressed: () async {
                    var ok = false;
                    try { ok = await VisitorDeskScreen.opener(Uri.parse(nationalSearch)); } catch (_) {}
                    if (!ok && context.mounted) toast(context, 'Couldn\'t open that link.');
                  },
                  child: const Text('Open the national search'),
                ),
              ]),
            if (noEntry != null)
              SectionCard(title: 'No-entry list', children: [
                const Text('Only you, your principals and your school officer can read this list. Don\'t add a student, and keep reasons in your own office records: EduOS doesn\'t store them.'),
                if (noEntry.isEmpty) const EmptyState('Nobody is on the list.'),
                for (final e in noEntry)
                  _row(str(e['personName']), [
                    if (e['otherNames'] is List && (e['otherNames'] as List).isNotEmpty) 'Also ${(e['otherNames'] as List).join(', ')}',
                    'Added by ${str(e['addedBy'], 'the office')}, ${fmtDay(date(e['addedAt']))}',
                  ], [
                    _button('Take off', str(e['personName']), () => _takeOff(e, reload)),
                  ]),
                _NoEntryForm(
                  key: _noEntryForm,
                  busy: _busy,
                  onSubmit: (body) => _send('/api/visitors/no-entry', body, reload,
                      fallback: 'Couldn\'t add them. Check the names and try again.', done: (_) => 'Added to the no-entry list.'),
                ),
              ]),
            if (staff != null)
              SectionCard(title: 'Who works the desk', children: [
                const Text('You and your vice principals can always use it. Add the staff who sign visitors in and out. A safety contact is warned about a possible match and can decide, as your school officer does.'),
                const SizedBox(height: 8),
                Text(named.any((x) => x['duty'] == 'roster')
                    ? 'In an emergency, only you, your vice principals and the people you added for that see who is on site. Add your school officer and desk staff too if they should.'
                    : 'In an emergency, your school officer and the desk staff see who is on site. Once you add someone for that, only you, your vice principals and the people you add do.'),
                if (named.isEmpty) const EmptyState('Nobody else works the desk yet.'),
                for (final s in named)
                  _row(str(s['displayName'], 'This person'), [_duties[s['duty']] ?? 'Works the desk'], [
                    _button('Take off', '${str(s['displayName'], 'This person')}, ${(_duties[s['duty']] ?? 'desk').toLowerCase()}', () => _removeStaff(s, reload)),
                  ]),
                if (objs(staff['eligible']).isNotEmpty)
                  _StaffForm(
                    eligible: objs(staff['eligible']),
                    busy: _busy,
                    onSubmit: (body, name) => _send('/api/visitors/staff', body, reload, fallback: 'Couldn\'t add them. Try again.', done: (_) => '$name is added.'),
                  ),
                const SizedBox(height: 8),
                Text('Badges, sign-in tablets and ID images are on the EduOS website.', style: Theme.of(context).textTheme.bodySmall),
              ]),
          ]);
        },
      );
}

class _SignInForm extends StatefulWidget {
  const _SignInForm({super.key, required this.busy, required this.onSubmit});
  final bool busy;
  final Future<bool> Function(Json body) onSubmit;

  @override
  State<_SignInForm> createState() => _SignInFormState();
}

class _SignInFormState extends State<_SignInForm> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true; // scrolling down to the lists doesn't clear the form

  final _visitor = TextEditingController();
  String _id = _requestId(), _type = 'parent_guardian', _reason = 'meeting', _place = 'front_office';
  String? _idType, _host, _problem;
  Key _fields = UniqueKey();

  @override
  void dispose() {
    _visitor.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final name = _visitor.text.trim();
    if (name.length < 2 || _idType == null) {
      setState(() => _problem = name.length < 2 ? 'Enter the visitor\'s name.' : 'Choose the ID you checked.');
      return;
    }
    setState(() => _problem = null);
    final saved = await widget.onSubmit({
      'requestId': _id,
      'visitorName': name,
      'visitorType': _type,
      'reason': _reason,
      'destination': _place,
      'idType': _idType,
      if (_host != null) 'hostUserId': _host,
    });
    if (!saved || !mounted) return;
    _visitor.clear();
    setState(() {
      _id = _requestId();
      _type = 'parent_guardian';
      _reason = 'meeting';
      _place = 'front_office';
      _idType = _host = null;
      _fields = UniqueKey();
    });
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return Column(key: _fields, crossAxisAlignment: CrossAxisAlignment.start, children: [
        TextField(controller: _visitor, maxLength: 120, autocorrect: false, textCapitalization: TextCapitalization.words, decoration: const InputDecoration(labelText: 'Visitor\'s name', counterText: '')),
        DropdownButtonFormField<String>(initialValue: _type, isExpanded: true, decoration: const InputDecoration(labelText: 'Kind of visitor'), items: _items(_types), onChanged: (v) => _type = v ?? _type),
        const SizedBox(height: 8),
        DropdownButtonFormField<String>(initialValue: _reason, isExpanded: true, decoration: const InputDecoration(labelText: 'Reason'), items: _items(_reasons), onChanged: (v) => _reason = v ?? _reason),
        const SizedBox(height: 8),
        DropdownButtonFormField<String>(initialValue: _place, isExpanded: true, decoration: const InputDecoration(labelText: 'Where they\'re going'), items: _items(_places), onChanged: (v) => _place = v ?? _place),
        const SizedBox(height: 8),
        _HostPicker(onChanged: (id) => _host = id),
        const SizedBox(height: 8),
        DropdownButtonFormField<String>(initialValue: _idType, isExpanded: true, decoration: const InputDecoration(labelText: 'ID checked'), items: _items(_idTypes), onChanged: (v) => _idType = v),
        const SizedBox(height: 8),
        Text('Visiting doesn\'t allow anyone to collect a child. Use the pick-up desk for that.', style: Theme.of(context).textTheme.bodySmall),
        if (_problem != null) Semantics(liveRegion: true, child: Text(_problem!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
        const SizedBox(height: 8),
        FilledButton(onPressed: widget.busy ? null : _submit, child: const Text('Sign in')),
      ]);
  }
}

/// Finds a staff member by name and picks one; [onChanged] gets their id, or null.
class _HostPicker extends StatefulWidget {
  const _HostPicker({required this.onChanged});
  final ValueChanged<String?> onChanged;

  @override
  State<_HostPicker> createState() => _HostPickerState();
}

class _HostPickerState extends State<_HostPicker> {
  final _q = TextEditingController();
  List<Json> _found = const [];
  Json? _host;
  String? _said;

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<void> _find() async {
    final q = _q.text.trim();
    if (q.length < 2) return setState(() => _said = 'Type at least two letters of their name.');
    try {
      final list = objs((await AppScope.read(context).api.get('/api/visitors/hosts?q=${Uri.encodeQueryComponent(q)}'))['data']);
      if (!mounted || q != _q.text.trim()) return;
      setState(() {
        _found = list;
        _said = list.isEmpty ? 'No staff member here has that name.' : null;
      });
    } on ApiException {
      if (mounted) setState(() => _said = 'Couldn\'t search staff. Try again.');
    }
  }

  void _choose(Json? host) {
    widget.onChanged(host == null ? null : str(host['userId']));
    setState(() {
      _host = host;
      _found = const [];
      _said = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final host = _host;
    if (host != null) {
      return Row(children: [
        Expanded(child: Semantics(liveRegion: true, child: Text('Seeing ${str(host['displayName'])}. They\'ll get a notice.'))),
        TextButton(onPressed: () => _choose(null), child: const Text('Change')),
      ]);
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      TextField(controller: _q, maxLength: 100, autocorrect: false, onSubmitted: (_) => _find(), decoration: const InputDecoration(labelText: 'Staff member they\'re seeing (optional)', counterText: '')),
      const SizedBox(height: 4),
      OutlinedButton(onPressed: _find, child: const Text('Find staff')),
      if (_said != null) Semantics(liveRegion: true, child: Text(_said!)),
      if (_found.isNotEmpty) Wrap(spacing: 8, children: [for (final x in _found) FilledButton.tonal(onPressed: () => _choose(x), child: Text(str(x['displayName'])))]),
    ]);
  }
}

class _IdCheckDialog extends StatefulWidget {
  const _IdCheckDialog(this.visitor);
  final String visitor;

  @override
  State<_IdCheckDialog> createState() => _IdCheckDialogState();
}

class _IdCheckDialogState extends State<_IdCheckDialog> {
  String? _idType, _host;

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text('Check ID: ${widget.visitor}'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            DropdownButtonFormField<String>(initialValue: _idType, isExpanded: true, decoration: const InputDecoration(labelText: 'ID checked'), items: _items(_idTypes), onChanged: (v) => setState(() => _idType = v)),
            const SizedBox(height: 8),
            _HostPicker(onChanged: (id) => _host = id),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
              onPressed: _idType == null ? null : () => Navigator.pop(context, <String, Object?>{'idType': _idType, if (_host != null) 'hostUserId': _host}), child: const Text('Save')),
        ],
      );
}

class _NoEntryForm extends StatefulWidget {
  const _NoEntryForm({super.key, required this.busy, required this.onSubmit});
  final bool busy;
  final Future<bool> Function(Json body) onSubmit;

  @override
  State<_NoEntryForm> createState() => _NoEntryFormState();
}

class _NoEntryFormState extends State<_NoEntryForm> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true; // scrolling down to the lists doesn't clear the form

  final _person = TextEditingController(), _others = TextEditingController();

  @override
  void dispose() {
    _person.dispose();
    _others.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_person.text.trim().length < 2) return toast(context, 'Enter the person\'s full name.');
    final others = [for (final x in _others.text.split(',')) if (x.trim().isNotEmpty) x.trim()];
    final saved = await widget.onSubmit({'personName': _person.text.trim(), if (others.isNotEmpty) 'otherNames': others});
    if (!saved || !mounted) return;
    _person.clear();
    _others.clear();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        TextField(controller: _person, maxLength: 120, autocorrect: false, decoration: const InputDecoration(labelText: 'Person\'s full name', counterText: '')),
        const SizedBox(height: 8),
        TextField(
            controller: _others,
            maxLength: 600,
            autocorrect: false,
            decoration: const InputDecoration(
                labelText: 'Other names they use (optional)', counterText: '', helperText: 'Up to five, separated by commas. Short names like Bob for Robert are already checked.', helperMaxLines: 3)),
        const SizedBox(height: 8),
        FilledButton.tonal(onPressed: widget.busy ? null : _submit, child: const Text('Add to the list')),
      ]);
  }
}

class _StaffForm extends StatefulWidget {
  const _StaffForm({required this.eligible, required this.busy, required this.onSubmit});
  final List<Json> eligible;
  final bool busy;
  final Future<bool> Function(Json body, String name) onSubmit;

  @override
  State<_StaffForm> createState() => _StaffFormState();
}

class _StaffFormState extends State<_StaffForm> {
  String? _userId;
  String _duty = 'desk';

  @override
  Widget build(BuildContext context) {
    final who = widget.eligible.where((e) => e['userId'] == _userId).firstOrNull;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      DropdownButtonFormField<String>(
        initialValue: who == null ? null : _userId,
        isExpanded: true,
        decoration: const InputDecoration(labelText: 'Staff member'),
        items: [for (final e in widget.eligible) DropdownMenuItem(value: str(e['userId']), child: Text(str(e['displayName'])))],
        onChanged: (v) => setState(() => _userId = v),
      ),
      const SizedBox(height: 8),
      DropdownButtonFormField<String>(initialValue: _duty, isExpanded: true, decoration: const InputDecoration(labelText: 'What they do'), items: _items(_duties), onChanged: (v) => _duty = v ?? _duty),
      const SizedBox(height: 8),
      FilledButton.tonal(
          onPressed: widget.busy || who == null ? null : () => widget.onSubmit({'userId': _userId, 'duty': _duty}, str(who['displayName'])), child: const Text('Add')),
    ]);
  }
}

/// A way to the desk for staff the principal named, shown only when
/// /api/visitors/me says they work it or decide on a possible match. When that
/// couldn't be read, they can check again.
class VisitorDeskLink extends StatefulWidget {
  const VisitorDeskLink({super.key});

  static bool shownTo(String? role) => _namedRoles.contains(role);

  @override
  State<VisitorDeskLink> createState() => _VisitorDeskLinkState();
}

class _VisitorDeskLinkState extends State<VisitorDeskLink> {
  Json? _may;
  bool _checking = true, _checked = false;

  @override
  void initState() {
    super.initState();
    _check();
  }

  Future<void> _check() async {
    final may = await _whatIMay(AppScope.read(context).api);
    if (!mounted) return;
    setState(() {
      _may = may;
      _checking = false;
      _checked = true;
    });
  }

  void _retry() {
    setState(() => _checking = true);
    _check();
  }

  @override
  Widget build(BuildContext context) {
    final may = _may;
    if (!_checked) return const SizedBox.shrink();
    if (may == null) return _DeskUnknown(checking: _checking, onRetry: _retry);
    if (may['worksDesk'] != true && may['decides'] != true) return const SizedBox.shrink();
    return SectionCard(children: [
      ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const Icon(Icons.badge_outlined),
        title: const Text('Visitor desk'),
        subtitle: const Text('Visitors on site, and anyone waiting for a decision'),
        onTap: () => _openDesk(context),
      ),
    ]);
  }
}

/// What /api/visitors/me says this person may do. Only the server's "no" (all
/// false, or 403, given here as an empty answer) is a no; null is unknown, and
/// grants nothing.
Future<Json?> _whatIMay(ApiClient api) async {
  try {
    final may = obj((await api.get('/api/visitors/me'))['data']);
    return const ['worksDesk', 'decides', 'readsRoster'].every((k) => may[k] is bool) ? may : null;
  } on ApiException catch (e) {
    return e.status == 403 ? const <String, Object?>{} : null;
  } on FormatException {
    return null; // a proxy's page instead of an answer
  }
}

/// Stands where the desk or the roster would be while nobody knows whether this person may.
class _DeskUnknown extends StatelessWidget {
  const _DeskUnknown({required this.checking, required this.onRetry});
  final bool checking;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => SectionCard(children: [
        Semantics(liveRegion: true, child: Text(checking ? 'Checking…' : 'Couldn\'t check whether you work the visitor desk. Try again.')),
        TextButton(onPressed: checking ? null : onRetry, child: const Text('Try again')),
      ]);
}

/// Every visitor in the building during an incident, for the leaders and the
/// roster readers the principal chose. Marks work like roll call: the latest
/// counts. Staff see it only when /api/visitors/me says they may, and can check
/// again when that couldn't be read.
class VisitorRosterCard extends StatefulWidget {
  const VisitorRosterCard({super.key, required this.incidentId});
  final String incidentId;

  static bool shownTo(String? role) => _namedRoles.contains(role) || role == 'school_secretary' || _leaders.contains(role);
  static const _leaders = {'principal', 'vice_principal', 'superintendent'};

  @override
  State<VisitorRosterCard> createState() => _VisitorRosterCardState();
}

class _VisitorRosterCardState extends State<VisitorRosterCard> {
  Json? _d;
  bool _mayRead = false, _failed = false, _busy = false, _desk = false, _unknown = false, _checking = false;

  @override
  void initState() {
    super.initState();
    _open();
  }

  Future<void> _open() async {
    final app = AppScope.read(context), role = app.me?.role;
    if (role == 'superintendent') {
      _mayRead = true;
    } else {
      _mayRead = _desk = false;
      final may = await _whatIMay(app.api);
      if (!mounted) return;
      // A leader always may, so the list itself says if it failed. Anyone else is told it's unknown, and the list isn't asked for.
      final leader = VisitorRosterCard._leaders.contains(role);
      setState(() {
        _mayRead = may == null ? leader : may['readsRoster'] == true;
        _desk = may?['worksDesk'] == true || may?['decides'] == true;
        _unknown = may == null && !leader;
        _checking = false;
      });
    }
    if (mounted && _mayRead) await _load();
  }

  void _retry() {
    setState(() => _checking = true);
    _open();
  }

  Future<void> _load() async {
    try {
      final d = obj((await AppScope.read(context).api.get('/api/safety/incidents/${widget.incidentId}/visitors'))['data']);
      if (!mounted) return;
      setState(() {
        _d = d;
        _failed = false;
      });
    } on ApiException {
      if (!mounted) return;
      setState(() {
        _d = null;
        _failed = true;
      });
    }
  }

  Future<void> _mark(Json v, String status) async {
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post('/api/safety/incidents/${widget.incidentId}/visitors/${v['id']}/mark', {'status': status});
      if (mounted) toast(context, '${_name(v)}: ${_marks[status]!.toLowerCase()}');
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Nothing was saved.' : e.error == 'incident_not_live' ? 'The alert is over.' : 'Couldn\'t save that. Try again.');
    }
    if (mounted) await _load();
    if (mounted) setState(() => _busy = false);
  }

  Widget _row(Json v, bool canMark) {
    final out = v['signedOutAt'] != null, mark = strOrNull(v['mark']);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(_name(v), style: const TextStyle(fontWeight: FontWeight.w600)),
        Text([
          _types[v['visitorType']] ?? 'Visitor',
          if (v['hostName'] != null) 'to see ${v['hostName']}',
          if (_places[v['destination']] != null) _places[v['destination']]!,
          'came ${_cameAt(v)}',
        ].join(' · ')),
        if (v['waiting'] == true) const Text('Waiting at the front office, not signed in.'),
        Text(out
            ? 'Signed out at ${_when(v, 'signedOutAt')}'
            : mark == null
                ? 'Not marked yet'
                : '${_marks[mark] ?? 'Marked'}, by ${str(v['markedBy'], 'staff')} at ${_when(v, 'markedAt')}'),
        if (canMark && !out)
          Wrap(spacing: 8, runSpacing: 4, children: [
            for (final e in _marks.entries)
              ChoiceChip(
                label: Text(e.value, semanticsLabel: '${e.value}: ${_name(v)}'),
                selected: mark == e.key,
                onSelected: _busy ? null : (_) => _mark(v, e.key),
              ),
          ]),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final d = _d;
    if (_unknown) return _DeskUnknown(checking: _checking, onRetry: _retry);
    if (d == null) {
      return !_failed
          ? const SizedBox.shrink()
          : SectionCard(title: 'Visitors', children: [const Text('The visitor list couldn\'t be loaded.'), TextButton(onPressed: _load, child: const Text('Try again'))]);
    }
    final t = obj(d['totals']), visitors = objs(d['visitors']);
    final canMark = d['canMark'] == true && !AppScope.of(context).readOnly;
    return SectionCard(title: 'Visitors', children: [
      Row(children: [
        Expanded(child: Text('${integer(t['visitors'])} signed in or waiting')),
        IconButton(tooltip: 'Refresh visitors', icon: const Icon(Icons.refresh), onPressed: _busy ? null : _load),
      ]),
      Wrap(runSpacing: 12, children: [
        for (final (key, label, warn) in [('unmarked', 'not marked yet', true), ('notFound', 'not found', true), ('accounted', 'accounted for', false), ('left', 'left', false)])
          SizedBox(width: 104, child: StatTile(integer(t[key]), label, warnWhenPositive: warn)),
      ]),
      if (visitors.isEmpty) const EmptyState('No visitors were signed in.'),
      for (final v in visitors) _row(v, canMark),
      if (_desk && !AppScope.of(context).readOnly) OutlinedButton(onPressed: () => _openDesk(context), child: const Text('Open the visitor desk')),
    ]);
  }
}
