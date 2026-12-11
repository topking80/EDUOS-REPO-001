import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'operations_screen.dart';
import 'reunification_screen.dart';
import 'staff_pickup_screen.dart';

const _roleName = {'sro': 'School resource officer', 'counselor': 'Counselor', 'school_secretary': 'School secretary'};
const _errors = {
  'not_eligible': 'That person isn\'t an active SRO, counselor or secretary at this school.',
  'already_on_crew': 'That person is already on the crew.',
  'already_removed': 'That person was already taken off the crew.',
  'reason_required': 'Enter a reason of 300 characters or fewer.',
  'not_found': 'That crew member isn\'t there any more.',
};

String _name(Json m) => str(m['displayName'], 'This person');

/// TRN-08 / SAFE-07 (0.9): the school's dismissal and transport crew (db/227).
/// A principal names SROs, counselors and secretaries; being named opens the
/// pick-up desk, bus status and handoffs. The superintendent can only look.
/// The API decides every rule; this screen only asks.
class DismissalCrewScreen extends StatefulWidget {
  const DismissalCrewScreen({super.key});

  @override
  State<DismissalCrewScreen> createState() => _DismissalCrewScreenState();
}

class _DismissalCrewScreenState extends State<DismissalCrewScreen> {
  Key _key = UniqueKey();
  bool _busy = false;
  String? _school; // superintendent: the school being looked at
  int _pick = 0; // index into the people who can still be named

  bool get _principal => AppScope.read(context).me?.role == 'principal';

  Future<(List<Json>, Json?)> _load() async {
    final api = AppScope.read(context).api;
    if (_principal) return (<Json>[], obj((await api.get('/api/dismissal-crew'))['data']));
    final schools = objs((await api.get('/api/schools'))['data']).where((s) => s['status'] != 'inactive').toList();
    final school = schools.any((s) => s['id'] == _school) ? _school : null;
    return (schools, school == null ? null : obj((await api.get('/api/dismissal-crew?schoolId=$school'))['data']));
  }

  Future<void> _run(Future<void> Function() write, String success, String fallback) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await write();
      if (!mounted) return;
      toast(context, success);
      _pick = 0;
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Nothing was changed.' : _errors[e.error] ?? fallback);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _remove(Json m) async {
    final reason = await promptText(context,
        title: 'Remove ${_name(m)} from the crew?',
        text: 'They lose the pick-up desk, bus status and handoffs straight away.',
        label: 'Reason',
        action: 'Remove',
        maxLength: 300);
    if (reason == null || !mounted) return;
    final api = AppScope.read(context).api;
    await _run(() => api.post('/api/dismissal-crew/${m['id']}/remove', {'reason': reason}), 'Removed from the crew.', 'Couldn\'t remove them. Try again.');
  }

  @override
  Widget build(BuildContext context) {
    final principal = _principal;
    return Scaffold(
      appBar: AppBar(title: const Text('Dismissal and transport crew')),
      body: Loader<(List<Json>, Json?)>(
        key: _key,
        load: _load,
        builder: (context, data, _) {
          final (schools, d) = data;
          final crew = d == null ? <Json>[] : objs(d['crew']);
          // Who can still be named: an eligible person and role not already on the crew.
          final open = d == null
              ? <Json>[]
              : objs(d['eligible']).where((e) => !crew.any((m) => m['userId'] == e['userId'] && m['role'] == e['role'])).toList();
          final pick = _pick < open.length ? _pick : 0;
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: 'Dismissal and transport crew', children: [
              Text(principal
                  ? 'Name the SROs, counselors and secretaries who help at dismissal. Being named opens the pick-up desk, bus status and handoffs for them.'
                  : 'Principals name each school\'s crew. You can see who is on it.'),
              if (!principal)
                DropdownButtonFormField<String?>(
                  value: schools.any((s) => s['id'] == _school) ? _school : null,
                  decoration: const InputDecoration(labelText: 'School'),
                  items: [
                    const DropdownMenuItem<String?>(value: null, child: Text('Choose a school')),
                    for (final s in schools) DropdownMenuItem<String?>(value: str(s['id']), child: Text(str(s['name'], 'School'))),
                  ],
                  onChanged: (v) => setState(() {
                    _school = v;
                    _key = UniqueKey();
                  }),
                ),
              if (d == null)
                const EmptyState('Choose a school to see its crew.')
              else if (crew.isEmpty)
                EmptyState(principal ? 'Nobody is on the crew yet. Add someone below.' : 'Nobody is on this school\'s crew.'),
              for (final m in crew)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(_name(m)),
                  subtitle: Text('${_roleName[str(m['role'])] ?? str(m['role'])} · added ${fmtDay(date(m['addedAt']))}'),
                  trailing: principal
                      ? Semantics(
                          label: 'Remove ${_name(m)} from the crew',
                          excludeSemantics: true,
                          button: true,
                          child: OutlinedButton(onPressed: _busy ? null : () => _remove(m), child: const Text('Remove')),
                        )
                      : null,
                ),
            ]),
            if (principal && d != null)
              SectionCard(title: 'Add to the crew', children: [
                if (open.isEmpty)
                  const Text('Everyone at your school who can be named is on the crew.')
                else ...[
                  DropdownButtonFormField<int>(
                    value: pick,
                    decoration: const InputDecoration(labelText: 'Person'),
                    items: [
                      for (var i = 0; i < open.length; i++)
                        DropdownMenuItem(value: i, child: Text('${str(open[i]['displayName'])} (${_roleName[str(open[i]['role'])] ?? str(open[i]['role'])})')),
                    ],
                    onChanged: _busy ? null : (v) => setState(() => _pick = v ?? 0),
                  ),
                  const SizedBox(height: 8),
                  FilledButton(
                    onPressed: _busy
                        ? null
                        : () {
                            final e = open[pick];
                            final api = AppScope.read(context).api;
                            _run(() => api.post('/api/dismissal-crew', {'userId': e['userId'], 'role': e['role']}),
                                '${str(e['displayName'])} is on the crew.', 'Couldn\'t add them. Try again.');
                          },
                    child: const Text('Add to crew'),
                  ),
                ],
              ]),
          ]);
        },
      ),
    );
  }
}

/// A crew member's own tab: whether they're named, a student lookup, and the
/// screens the crew opens.
class CrewMemberScreen extends StatefulWidget {
  const CrewMemberScreen({super.key});

  @override
  State<CrewMemberScreen> createState() => _CrewMemberScreenState();
}

class _CrewMemberScreenState extends State<CrewMemberScreen> {
  final _q = TextEditingController();
  List<Json>? _found;
  bool _failed = false;

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<void> _search() async {
    final q = _q.text.trim();
    if (q.length < 2) {
      toast(context, 'Type at least 2 letters or a student number.');
      return;
    }
    try {
      final list = objs((await AppScope.read(context).api.get('/api/dismissal-crew/learners?q=${Uri.encodeQueryComponent(q)}'))['data']);
      if (!mounted) return;
      setState(() {
        _found = list;
        _failed = false;
      });
    } on ApiException {
      if (!mounted) return;
      setState(() {
        _found = null;
        _failed = true;
      });
    }
  }

  void _open(String title, Widget body) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: Text(title)), body: body),
      ));

  @override
  Widget build(BuildContext context) {
    return Loader<bool>(
      load: () async => obj((await AppScope.read(context).api.get('/api/dismissal-crew/me'))['data'])['onCrew'] == true,
      builder: (context, onCrew, _) => ListView(padding: const EdgeInsets.all(16), children: [
        Semantics(header: true, child: Text('Dismissal crew', style: Theme.of(context).textTheme.titleLarge)),
        const SizedBox(height: 8),
        if (!onCrew)
          const SectionCard(children: [
            EmptyState('Your principal hasn\'t named you to the dismissal and transport crew. Once they do, the pick-up desk, bus status and handoffs open here.'),
          ])
        else ...[
          const Text('You\'re on your school\'s dismissal and transport crew.'),
          SectionCard(title: 'Find a student', children: [
            TextField(
              controller: _q,
              maxLength: 100,
              textInputAction: TextInputAction.search,
              onSubmitted: (_) => _search(),
              decoration: const InputDecoration(labelText: 'Name or student number'),
            ),
            FilledButton(onPressed: _search, child: const Text('Search')),
            Semantics(
              liveRegion: true,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                if (_failed) const Text('Couldn\'t search. Try again.'),
                if (_found != null && _found!.isEmpty) const EmptyState('No student at your school matches.'),
                for (final s in _found ?? <Json>[])
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(str(s['displayName'])),
                    subtitle: Text([
                      if (strOrNull(s['grade']) != null) 'Grade ${str(s['grade'])}',
                      if (strOrNull(s['localStudentNumber']) != null) 'Student number ${str(s['localStudentNumber'])}',
                    ].join(' · ')),
                  ),
              ]),
            ),
          ]),
          SectionCard(title: 'Crew screens', children: [
            Wrap(spacing: 8, runSpacing: 8, children: [
              FilledButton.tonal(onPressed: () => _open('Pick-up', const StaffPickupScreen()), child: const Text('Open pick-up desk')),
              FilledButton.tonal(onPressed: () => _open('Transport', const TransportScreen()), child: const Text('Open bus status')),
              FilledButton.tonal(
                onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const ReunificationScreen())),
                child: const Text('Open handoffs'),
              ),
            ]),
          ]),
        ],
      ]),
    );
  }
}
