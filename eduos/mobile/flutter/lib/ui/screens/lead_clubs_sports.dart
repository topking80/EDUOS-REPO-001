// APP-04: the school leader's own parts of the Clubs & Sports tab, as the web
// app's activitiesLiveView shows a principal: an activity's coaches or
// advisors (manageCoaches, COACH-01), the school's athletic directors
// (athleticDirectorsCard) and certified volunteers (volunteersCard, OPS-11).
// A vice principal reads the coaches but only the principal assigns them; the
// server checks every write again.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../app/role_tabs.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'teacher_clubs_sports_screen.dart' show activityWrite;

/// Who coaches a team or advises a club, and (for the principal) adding a
/// teacher from this school or another school in the district, or removing one.
class ActivityStaffScreen extends StatefulWidget {
  const ActivityStaffScreen({super.key, required this.activityId, required this.title, required this.sport});
  final String activityId;
  final String title;
  final bool sport;

  static Future<void> open(BuildContext context, {required String activityId, required String title, required bool sport}) =>
      Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(
            appBar: AppBar(title: Text('${sport ? 'Coaches' : 'Advisors'} · $title')),
            body: ActivityStaffScreen(activityId: activityId, title: title, sport: sport)),
      ));

  @override
  State<ActivityStaffScreen> createState() => _ActivityStaffScreenState();
}

class _ActivityStaffScreenState extends State<ActivityStaffScreen> {
  String _q = '';
  bool _busy = false;

  String get _word => widget.sport ? 'coach' : 'advisor';
  String get _path => '/api/activities/${Uri.encodeComponent(widget.activityId)}/staff';

  static const _errors = {
    'active_school_teacher_required': 'Choose a teacher.',
    'principal_only': 'Only the principal can do that.',
    'assignment_not_found': 'They were already removed.',
    'activity_not_found': 'That activity isn\'t available.',
  };

  /// The staff, and the district's colleagues to choose from (null when they
  /// couldn't be read; empty for a vice principal, who doesn't assign).
  Future<(List<Json>, List<Json>?)> _load() async {
    final app = AppScope.read(context);
    final staff = objs((await app.api.get(_path))['data']);
    if (app.me?.isVicePrincipal == true) return (staff, const <Json>[]);
    List<Json>? colleagues;
    try {
      colleagues = objs(obj((await app.api.get('/api/network/colleagues'))['data'])['colleagues']);
    } on ApiException {
      colleagues = null;
    }
    return (staff, colleagues);
  }

  Future<void> _run(Future<void> Function() write) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await write();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _remove(Json p, Future<void> Function() reload) async {
    final name = str(p['name']);
    if (!await confirm(context,
        title: 'Remove $name?',
        text: p['visiting'] == true ? 'Their $_word profile at this school ends if this was their last team here.' : 'They stay a teacher here.',
        action: 'Remove',
        danger: true)) {
      return;
    }
    if (!mounted) return;
    await _run(() => activityWrite(context, () => AppScope.read(context).api.post('$_path/${Uri.encodeComponent(str(p['user_id']))}/end'),
        done: 'Removed.', fail: 'Couldn\'t remove them.', noun: 'change', reread: reload, errors: _errors));
  }

  Future<void> _assign(Json c, Future<void> Function() reload) async {
    final name = str(c['name']);
    if (!await confirm(context, title: 'Make $name the $_word?', text: 'They can run this ${widget.sport ? 'team' : 'club'}\'s roster, slips and attendance.', action: 'Assign')) {
      return;
    }
    if (!mounted) return;
    final api = AppScope.read(context).api;
    await _run(() async {
      var profile = false;
      final ok = await activityWrite(context, () async => profile = obj((await api.post(_path, {'userId': str(c['user_id']), 'staffRole': _word})).data)['coachProfile'] == true,
          done: '$name is the $_word.', fail: 'Couldn\'t assign them.', noun: 'assignment', reread: reload, errors: _errors);
      // Someone from another school gets a coach profile here; only the answer says so, so this replaces the first message.
      if (ok && profile && mounted) toast(context, '$name can now $_word here from their $_word profile.');
    });
  }

  @override
  Widget build(BuildContext context) {
    final vp = AppScope.of(context).me?.isVicePrincipal == true;
    return Loader<(List<Json>, List<Json>?)>(
      load: _load,
      builder: (context, d, reload) {
        final (staff, colleagues) = d;
        final have = {for (final p in staff) str(p['user_id'])};
        final term = _q.trim().toLowerCase();
        final people = (colleagues ?? const <Json>[])
            .where((c) => !have.contains(str(c['user_id'])))
            .where((c) => term.isEmpty || str(c['name']).toLowerCase().contains(term) || objs(c['schools']).any((s) => str(s['name']).toLowerCase().contains(term)))
            .take(60)
            .toList();
        return ListView(padding: const EdgeInsets.all(16), children: [
          Text(
              'A teacher here, or a teacher at another school in the district, can be this ${widget.sport ? 'team\'s' : 'club\'s'} $_word. '
              'Someone from another school gets a $_word profile here that reaches only this ${widget.sport ? 'team' : 'club'}.',
              style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 8),
          SectionCard(title: widget.sport ? 'Coaches' : 'Advisors', children: [
            if (staff.isEmpty) EmptyState('No $_word yet.'),
            for (final p in staff)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(p['name'])),
                subtitle: Text([str(p['home_school']), if (p['visiting'] == true) 'visiting $_word'].where((x) => x.isNotEmpty).join(' · ')),
                trailing: vp
                    ? null
                    : TextButton(onPressed: _busy ? null : () => _remove(p, reload), child: Text('Remove', semanticsLabel: 'Remove ${str(p['name'])}')),
              ),
            if (vp) Text('Only the principal assigns ${widget.sport ? 'coaches' : 'advisors'}.', style: Theme.of(context).textTheme.bodySmall),
          ]),
          if (!vp)
            SectionCard(title: 'Add a $_word', children: [
              if (colleagues == null)
                const Text('Couldn\'t load colleagues. Pull down to try again.')
              else ...[
                TextField(
                  decoration: const InputDecoration(prefixIcon: Icon(Icons.search), labelText: 'Search colleagues across the district'),
                  onChanged: (v) => setState(() => _q = v),
                ),
                if (people.isEmpty) const EmptyState('Nobody matches.'),
                for (final c in people)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(str(c['name'])),
                    subtitle: Text([
                      ((c['roles'] as List?) ?? const []).map((r) => roleNames['$r'] ?? statusLabel('$r')).join(', '),
                      objs(c['schools']).map((s) => str(s['name'])).join(', '),
                    ].where((x) => x.isNotEmpty).join(' · ')),
                    trailing: TextButton(
                      onPressed: _busy ? null : () => _assign(c, reload),
                      child: Text('Assign', semanticsLabel: 'Assign ${str(c['name'])}'),
                    ),
                  ),
              ],
            ]),
        ]);
      },
    );
  }
}

/// The school's athletic directors: they manage its teams and, with each
/// team's coach, are the only people who see eligibility. Hidden when the
/// server doesn't give this person the list.
class AthleticDirectorsCard extends StatefulWidget {
  const AthleticDirectorsCard({super.key, required this.schoolId});
  final String schoolId;

  @override
  State<AthleticDirectorsCard> createState() => _AthleticDirectorsCardState();
}

class _AthleticDirectorsCardState extends State<AthleticDirectorsCard> {
  late Future<Json?> _data = _load();
  String? _pick;
  bool _busy = false;

  static const _errors = {
    'athletic_director_must_be_school_staff': 'Choose a staff member of this school.',
    'already_athletic_director': 'Already an athletic director.',
    'athletic_director_not_found': 'They were already removed.',
  };

  Future<Json?> _load() async {
    try {
      final d = obj((await AppScope.read(context).api.get('/api/schools/${Uri.encodeComponent(widget.schoolId)}/athletic-directors'))['data']);
      return d['directors'] is List ? d : null;
    } on ApiException {
      return null;
    }
  }

  Future<void> _reread() async {
    final next = _load();
    setState(() {
      _data = next;
      _pick = null;
    });
    await next;
  }

  Future<void> _run(Future<void> Function() write) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await write();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _remove(Json x) async {
    if (!await confirm(context, title: 'Remove ${str(x['name'])} as athletic director?', text: 'They stop seeing eligibility and managing the school\'s teams.', action: 'Remove', danger: true)) {
      return;
    }
    if (!mounted) return;
    await _run(() => activityWrite(context, () => AppScope.read(context).api.post('/api/athletic-directors/${Uri.encodeComponent(str(x['id']))}/revoke'),
        done: 'Removed.', fail: 'Could not remove.', noun: 'change', reread: _reread, errors: _errors));
  }

  Future<void> _name() async {
    final pick = _pick;
    if (pick == null) return toast(context, 'Choose a staff member first.');
    await _run(() => activityWrite(context, () => AppScope.read(context).api.post('/api/schools/${Uri.encodeComponent(widget.schoolId)}/athletic-directors', {'userId': pick}),
        done: 'Athletic director named.', fail: 'Could not name them.', noun: 'change', reread: _reread, errors: _errors));
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<Json?>(
        future: _data,
        builder: (context, snap) {
          final d = snap.data;
          if (d == null) return const SizedBox.shrink();
          final directors = objs(d['directors']);
          final named = {for (final x in directors) str(x['userId'])};
          final candidates = objs(d['candidates']).where((c) => !named.contains(str(c['userId']))).toList();
          return SectionCard(title: 'Athletic directors', children: [
            Text('Athletic directors manage this school\'s teams and, with each team\'s coach, are the only people who see eligibility.',
                style: Theme.of(context).textTheme.bodySmall),
            if (directors.isEmpty) const EmptyState('None named yet.'),
            for (final x in directors)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(x['name'])),
                trailing: TextButton(onPressed: _busy ? null : () => _remove(x), child: Text('Remove', semanticsLabel: 'Remove ${str(x['name'])} as athletic director')),
              ),
            if (candidates.isNotEmpty) ...[
              const SizedBox(height: 8),
              DropdownButtonFormField<String>(
                key: ObjectKey(d), // a new list starts the choice over
                initialValue: _pick,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'Staff member to name as athletic director'),
                items: [
                  for (final c in candidates)
                    DropdownMenuItem(value: str(c['userId']), child: Text('${str(c['name'])} (${str(c['role']).replaceAll('_', ' ')})', overflow: TextOverflow.ellipsis)),
                ],
                onChanged: (v) => setState(() => _pick = v),
              ),
              const SizedBox(height: 8),
              FilledButton(onPressed: _busy ? null : _name, child: const Text('Name athletic director')),
            ],
          ]);
        },
      );
}

/// OPS-11 volunteers (db/259): the school's certified volunteers with their
/// expiry, ending one, certifying a volunteer account, and who opened rosters.
/// Assigning a volunteer to a trip or program stays on the web, with planning.
class VolunteersCard extends StatefulWidget {
  const VolunteersCard({super.key});

  @override
  State<VolunteersCard> createState() => _VolunteersCardState();
}

class _VolunteersCardState extends State<VolunteersCard> {
  late Future<(List<Json>, List<Json>)?> _data = _load();
  List<Json>? _log;
  String? _who;
  DateTime? _until;
  // The only thing kept is this yes: no birth date, age or ID details (db/426).
  bool _adult = false;
  bool _busy = false;

  static const _errors = {
    'volunteer_exists': 'That\'s already done.',
    'volunteer_refused': 'Check the certification and its expiry date.',
    'certification_not_found': 'That certification already ended.',
  };

  /// Certified volunteers, and volunteer accounts not yet certified. Null when
  /// the server doesn't give this person the list (the card hides).
  Future<(List<Json>, List<Json>)?> _load() async {
    final api = AppScope.read(context).api;
    final List<Json> certified;
    try {
      certified = objs((await api.get('/api/volunteers'))['data']);
    } on ApiException {
      return null;
    }
    var accounts = const <Json>[];
    try {
      accounts = objs((await api.get('/api/users?role=volunteer&limit=200'))['data']);
    } on ApiException {
      accounts = const [];
    }
    final have = {for (final v in certified) str(v['userId'])};
    return (certified, accounts.where((u) => str(u['status']) == 'active' && !have.contains(str(u['id']))).toList());
  }

  Future<void> _reread() async {
    final next = _load();
    setState(() {
      _data = next;
      _who = null;
      _until = null;
      _adult = false;
    });
    await next;
  }

  Future<void> _run(Future<void> Function() write) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await write();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _end(Json v) async {
    final name = str(v['name']);
    if (!await confirm(context, title: 'End $name\'s certification?', text: 'They lose access to their rosters now.', action: 'End certification', dismiss: 'Keep it', danger: true)) {
      return;
    }
    if (!mounted) return;
    await _run(() => activityWrite(context, () => AppScope.read(context).api.post('/api/volunteers/certifications/${Uri.encodeComponent(str(v['id']))}/end'),
        done: 'Ended.', fail: 'Couldn\'t save that.', noun: 'change', reread: _reread, errors: _errors));
  }

  Future<void> _certify() async {
    final who = _who, until = _until;
    if (who == null || until == null) return toast(context, 'Choose a volunteer account and the date the certification ends.');
    if (!_adult) return toast(context, 'See the volunteer\'s photo ID and tick the box first.');
    await _run(() => activityWrite(context, () => AppScope.read(context).api.post('/api/volunteers/certifications', {'userId': who, 'expiresOn': isoDate(until), 'adultIdSeen': true}),
        done: 'Certified.', fail: 'Couldn\'t save that.', noun: 'certification', reread: _reread, errors: _errors));
  }

  Future<void> _pickUntil() async {
    final today = DateUtils.dateOnly(DateTime.now());
    final first = today.add(const Duration(days: 1));
    final picked = await showDatePicker(context: context, initialDate: _until ?? first, firstDate: first, lastDate: today.add(const Duration(days: 1095)));
    if (picked != null && mounted) setState(() => _until = picked);
  }

  Future<void> _reads() async {
    try {
      final list = objs((await AppScope.read(context).api.get('/api/volunteers/access-log'))['data']);
      if (mounted) setState(() => _log = list);
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline.' : 'Couldn\'t load who opened rosters.');
    }
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<(List<Json>, List<Json>)?>(
        future: _data,
        builder: (context, snap) {
          final d = snap.data;
          if (d == null) return const SizedBox.shrink();
          final (certified, waiting) = d;
          final log = _log;
          return SectionCard(title: 'Volunteers', children: [
            if (certified.isEmpty) const EmptyState('No certified volunteers.'),
            for (final v in certified)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(v['name'])),
                subtitle: Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                  Text('Certified until ${fmtDate(v['expiresOn'])}'),
                  v['expired'] == true
                      ? const StatusChip('absent', text: 'Expired')
                      : v['adultIdSeen'] == true
                          ? const StatusChip('present', text: 'Certified')
                          : const StatusChip('pending', text: 'Needs ID check'),
                  if (v['expired'] != true && v['adultIdSeen'] != true)
                    const Text('Certified before the ID check. To add them to an activity, see their photo ID, end this certification and certify them again.'),
                ]),
                trailing: TextButton(onPressed: _busy ? null : () => _end(v), child: Text('End', semanticsLabel: 'End certification: ${str(v['name'])}')),
              ),
            if (waiting.isNotEmpty) ...[
              const SizedBox(height: 8),
              DropdownButtonFormField<String>(
                key: ObjectKey(d),
                initialValue: _who,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'Volunteer account'),
                items: [for (final u in waiting) DropdownMenuItem(value: str(u['id']), child: Text(str(u['displayName']), overflow: TextOverflow.ellipsis))],
                onChanged: (v) => setState(() => _who = v),
              ),
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton.icon(
                  onPressed: _pickUntil,
                  icon: const Icon(Icons.event_outlined),
                  label: Text(_until == null ? 'Certified until: pick a date' : 'Certified until ${fmtDate(isoDate(_until!))}'),
                ),
              ),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                value: _adult,
                title: const Text('I saw photo ID showing this volunteer is an adult'),
                onChanged: _busy ? null : (v) => setState(() => _adult = v == true),
              ),
              const SizedBox(height: 8),
              FilledButton(onPressed: _busy ? null : _certify, child: const Text('Certify')),
            ],
            const SizedBox(height: 8),
            Align(alignment: Alignment.centerLeft, child: OutlinedButton(onPressed: _reads, child: const Text('Who opened rosters'))),
            if (log != null) ...[
              if (log.isEmpty) const EmptyState('No volunteer has opened a roster yet.'),
              for (final r in log)
                ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(r['name'])),
                  subtitle: Text('${fmtDay(date(r['at']))} ${fmtTime(date(r['at']))}'),
                ),
            ],
          ]);
        },
      );
}
