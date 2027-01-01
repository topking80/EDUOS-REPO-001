import 'package:flutter/material.dart';

import '../../app/app_controller.dart';
import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/auth_service.dart' show SignInException;
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'program_fees.dart';
import 'activity_ops_screens.dart' show SportsClearanceCard;

/// Parent App phase 7: forms and permissions, one place for everything a family
/// signs or agrees to. Activity permission slips
/// (GET /api/my/permission-slips): one row per slip and child, signed by a
/// parent or guardian with their typed name and a consent tick
/// (POST /api/permission-slips/:id/sign). The server keeps the slip's text hash,
/// so a signature always matches the words the parent read; if staff change the
/// slip, the app reloads it before anyone can sign. Signing needs the server and
/// is never queued offline. Parents also answer club sign-ups (under grade 9),
/// third-party sharing (MaxPreps and Hudl rosters; the athletic association's
/// eligibility checks), well-being check-in consent and the district sports slip
/// (ATH-14 part C: GET /api/family/sports-slips, POST /api/family/sports-slips/:id/sign; a yes
/// needs a fresh sign-in, SIGN-01, so it is signed on the web and the phone only declines).
/// Last, each athlete's sports physical status, expiry and any return-to-play
/// step list (ATH-07 slice 5); forms are uploaded on the web.
/// Learners see slips only.
class FamilyFormsScreen extends StatelessWidget {
  const FamilyFormsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    final parent = app.me?.role == 'parent';
    // One section's failure (a feature the district hasn't turned on, a network hiccup) leaves the others showing.
    Future<Object?> data(String path) async {
      try {
        return (await app.api.get(path))['data'];
      } on ApiException {
        return null;
      }
    }

    // Outside the builder, so a rebuild doesn't re-enable Retry while one is still waiting.
    var retrying = false;

    return Loader<List<Object?>>(
      load: () async => Future.wait([
        data('/api/my/permission-slips'),
        if (parent) ...[
          _trips(data, app.api),
          _programs(data, app.api),
          data('/api/my/club-approvals'),
          data('/api/family/sports-sharing'),
          data('/api/family/association-consents'),
          data('/api/wellbeing/consent'),
          data('/api/family/sports-slips'),
        ],
      ]),
      builder: (context, d, reload) {
        return RefreshIndicator(
          onRefresh: reload,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            Text('Permission slips', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 8),
            // Its own rebuild, so Retry reads only the slips and leaves the other forms as typed.
            StatefulBuilder(builder: (context, rebuild) {
              // null means the slips couldn't be read, which is not "none to sign".
              if (d[0] == null) {
                return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Semantics(liveRegion: true, child: const EmptyState('Permission slips couldn’t be loaded. Check your connection and try again.')),
                  OutlinedButton(
                    // One Retry at a time, so an older answer can't replace a newer one.
                    onPressed: retrying ? null : () async {
                      rebuild(() => retrying = true);
                      d[0] = await data('/api/my/permission-slips');
                      retrying = false;
                      if (context.mounted) rebuild(() {});
                    },
                    child: const Text('Retry permission slips'),
                  ),
                ]);
              }
              final slips = objs(d[0]);
              return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                if (slips.isEmpty) const EmptyState('No permission slips right now.'),
                for (final s in slips)
                  // Keyed on the text's hash too: changed words always start a fresh, unticked form.
                  _Slip(key: ValueKey('${str(s['id'])}/${str(s['studentId'])}/${str(s['bodySha256'])}'), slip: s, canSign: parent, onChanged: reload),
              ]);
            }),
            if (parent) ...[
              // OPS-11: trips to answer and before/after-school places.
              for (final t in objs(d[1])) _Trip(trip: t, onChanged: reload),
              _Programs(programs: objs(d[2]), onChanged: reload),
              _ClubApprovals(rows: objs(d[3]), onChanged: reload),
              _SportsSharing(kids: objs(d[4]), association: d[5] is Map ? obj(d[5]) : null, onChanged: reload),
              if (d[6] is Map) _Wellbeing(data: obj(d[6]), onChanged: reload),
              for (final x in objs(d[7]))
                // Keyed on the statement's hash: a new version always starts a fresh, unticked form.
                _SportsSlip(key: ValueKey('ss/${str(x['id'])}/${str(x['studentId'])}/${str(x['statementSha256'])}'), slip: x, onChanged: reload),
              // ATH-07 slice 5: each athlete's physical status and, while a hold is open, the plain step list.
              for (final k in objs(d[4]).where((k) => k['teams'] is List && (k['teams'] as List).isNotEmpty))
                SportsClearanceCard(key: ValueKey('sc/${str(k['studentId'])}'), studentId: str(k['studentId']), name: str(k['name'])),
            ],
          ]),
        );
      },
    );
  }
}

const _decisions = {'pending': ('expected', 'Waiting for you'), 'granted': ('present', 'Permission given'), 'declined': ('absent', 'Declined')};

String slipError(ApiException e) => switch (e.error) {
      'permission_slip_text_changed' => 'The school changed this slip. Read it again before you sign.',
      'permission_slip_closed' => 'This slip is closed. Contact the school if you still need to answer.',
      'permission_slip_not_found' => 'This slip isn\'t open to you any more.',
      'invalid_signature' => 'Type your full name and tick the box to sign.',
      _ when e.isOffline => 'You\'re offline. Connect to sign.',
      _ => 'Couldn\'t save your answer. Please try again.',
    };

class _Slip extends StatefulWidget {
  const _Slip({super.key, required this.slip, required this.canSign, required this.onChanged});
  final Json slip;
  final bool canSign;
  final Future<void> Function() onChanged;

  @override
  State<_Slip> createState() => _SlipState();
}

class _SlipState extends State<_Slip> {
  // The typed name is kept through a reload; the tick is made again.
  late final _draft = Draft.of(context, 'slip/${widget.slip['id']}/${widget.slip['studentId']}/${widget.slip['bodySha256']}');
  TextEditingController get _name => _draft.text('name');
  bool _read = false, _busy = false;

  Future<void> _sign(String decision) async {
    final s = widget.slip;
    if (_name.text.trim().length < 2 || !_read) {
      toast(context, 'Type your full name and tick the box to sign.');
      return;
    }
    final draft = _draft;
    if (draft.sending) return;
    draft.sending = true;
    setState(() => _busy = true);
    try {
      final app = AppScope.read(context);
      final proof = await _proof(context, app, 'permission_slip', {'slipId': str(s['id']), 'studentId': str(s['studentId']), 'decision': decision});
      await app.api.post('/api/permission-slips/${Uri.encodeComponent(str(s['id']))}/sign', {
        'verificationId': proof,
        'studentId': str(s['studentId']),
        'decision': decision,
        'signedName': _name.text.trim(),
        'consent': true,
        'bodySha256': str(s['bodySha256']),
      });
      draft.clear();
      if (!mounted) return;
      toast(context, decision == 'granted' ? 'Permission given.' : 'Declined.');
      await widget.onChanged();
    } on _NotSigned {
      // Already told.
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, slipError(e));
      if (e.error == 'permission_slip_text_changed' || e.error == 'permission_slip_closed') await widget.onChanged();
    } finally {
      draft.sending = false;
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.slip, decision = str(s['decision'], 'pending');
    final (tone, label) = _decisions[decision] ?? ('expected', decision);
    final signed = decision == 'pending' ? null : '${str(s['signedName'])} · ${fmtDay(date(s['signedAt']))}';
    final open = widget.canSign && boolean(s['canSign']);
    return SectionCard(title: str(s['title'], 'Permission slip'), children: [
      Text('${str(s['activityTitle'])} · ${str(s['studentName'])} · due ${fmtDay(date(s['dueOn']))}', style: Theme.of(context).textTheme.bodySmall),
      const SizedBox(height: 8),
      Align(alignment: Alignment.centerLeft, child: StatusChip(tone, text: label)),
      if (signed != null) Text('Answered by $signed', style: Theme.of(context).textTheme.bodySmall),
      const SizedBox(height: 8),
      SelectableText(str(s['body'])),
      if (open) ...[
        const SizedBox(height: 12),
        TextField(
          controller: _name,
          maxLength: 120,
          autofillHints: const [AutofillHints.name],
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(labelText: 'Type your full name to sign'),
        ),
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          controlAffinity: ListTileControlAffinity.leading,
          value: _read,
          onChanged: (v) => setState(() => _read = v ?? false),
          title: const Text('I have read this slip and I am this learner\'s parent or guardian.'),
        ),
        Wrap(spacing: 8, children: [
          FilledButton(onPressed: _busy ? null : () => _sign('granted'), child: Text(decision == 'pending' ? 'Give permission' : 'Change to give permission')),
          OutlinedButton(onPressed: _busy ? null : () => _sign('declined'), child: Text(decision == 'pending' ? 'Decline' : 'Change to decline')),
        ]),
      ],
    ]);
  }
}

typedef _Data = Future<Object?> Function(String path);

/// OPS-11: one row per upcoming approved trip and child, with the child's answer.
Future<List<Json>> _trips(_Data data, ApiClient api) async {
  final today = DateTime.now().toIso8601String().substring(0, 10);
  final trips = objs(await data('/api/field-trips')).where((t) => str(t['status']) == 'approved' && str(t['trip_date']).compareTo(today) >= 0);
  // shortcut: one request per trip; add a family list route if schools run dozens.
  final rows = await Future.wait(trips.map((t) async {
    final fee = await activityFee(api, str(t['id']));
    return [for (final p in objs(await data('/api/field-trips/${Uri.encodeComponent(str(t['id']))}/permissions'))) <String, Object?>{'trip': t, 'permission': p, 'fee': fee}];
  }));
  return [for (final r in rows) ...r];
}

/// OPS-11: the published programs at the children's schools, with each family's requests.
Future<List<Json>> _programs(_Data data, ApiClient api) async {
  final programs = objs(await data('/api/programs')).where((p) => str(p['status']) == 'published').toList();
  if (programs.isEmpty) return const [];
  final home = await data('/api/home');
  final kids = objs(home is Map ? obj(home)['children'] : null);
  return Future.wait(programs.map((p) async => <String, Object?>{
        'program': p,
        'fee': await activityFee(api, str(p['id'])),
        'kids': [for (final k in kids) if (k['school_id'] == null || k['school_id'] == p['school_id']) k],
        'enrollments': objs(await data('/api/programs/${Uri.encodeComponent(str(p['id']))}/enrollments')),
      }));
}

class _Trip extends StatelessWidget {
  const _Trip({required this.trip, required this.onChanged});
  final Json trip;
  final Future<void> Function() onChanged;

  @override
  Widget build(BuildContext context) {
    final t = obj(trip['trip']), p = obj(trip['permission']), app = AppScope.read(context);
    final status = str(p['status']);
    Future<void> answer(String decision, String word) => _save(context, () async {
          final proof = await _proof(context, app, 'trip_permission', {'permissionId': str(p['id']), 'decision': decision});
          await app.api.post('/api/field-trips/permissions/${Uri.encodeComponent(str(p['id']))}/answer', {'answer': word, 'verificationId': proof});
        }, decision == 'granted' ? 'Permission given.' : 'Declined.', onChanged);
    final (tone, label) = _decisions[status == 'asked' ? 'pending' : status] ?? ('expected', status);
    return SectionCard(title: 'Field trip: ${str(t['title'])}', children: [
      Text('${str(p['display_name'])} · ${str(t['destination'])} · ${fmtDay(date(t['trip_date']))}, ${str(t['departs_at'])} to ${str(t['returns_at'])}'),
      if (str(t['description']).isNotEmpty) Text(str(t['description'])),
      FeeLines(trip['fee'] as ({Json? fee, List<Json>? waivers}), childIds: {str(p['student_id'])}),
      const SizedBox(height: 8),
      Align(alignment: Alignment.centerLeft, child: StatusChip(tone, text: label)),
      const SizedBox(height: 8),
      Wrap(spacing: 8, children: [
        if (status != 'granted') FilledButton(onPressed: () => answer('granted', 'grant'), child: const Text('Give permission')),
        if (status != 'declined') OutlinedButton(onPressed: () => answer('declined', 'decline'), child: const Text('Decline')),
      ]),
    ]);
  }
}

const _programStatus = {'requested': ('expected', 'Waiting for the school'), 'active': ('present', 'Enrolled'), 'declined': ('absent', 'Declined'), 'withdrawn': ('none', 'Withdrawn')};
const _dayNames = {'mon': 'Mon', 'tue': 'Tue', 'wed': 'Wed', 'thu': 'Thu', 'fri': 'Fri', 'sat': 'Sat', 'sun': 'Sun'};

class _Programs extends StatelessWidget {
  const _Programs({required this.programs, required this.onChanged});
  final List<Json> programs;
  final Future<void> Function() onChanged;

  @override
  Widget build(BuildContext context) {
    if (programs.isEmpty) return const SizedBox.shrink();
    final api = AppScope.read(context).api;
    String why(ApiException e) => switch (e.error) {
          'grade_eligibility_not_met' => 'This program isn\'t open to that grade.',
          'enrollment_exists' => 'That child already has a request or a place.',
          _ => 'Couldn\'t save your answer. Please try again.',
        };
    Widget child(Json program, Json kid, List<Json> enrollments) {
      final mine = enrollments.where((e) => e['student_id'] == kid['id']).toList();
      final current = mine.where((e) => e['status'] == 'active' || e['status'] == 'requested').firstOrNull;
      final shown = current ?? mine.firstOrNull;
      final name = str(kid['display_name']);
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Wrap(spacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
          Text(name),
          if (shown != null) StatusChip(_programStatus[shown['status']]?.$1 ?? 'none', text: _programStatus[shown['status']]?.$2),
          if (current != null)
            OutlinedButton(
                onPressed: () async {
                  if (!await confirm(context, title: 'Withdraw $name from ${str(program['title'])}?', text: 'To come back you\'d have to ask again.', action: 'Withdraw', danger: true)) return;
                  if (!context.mounted) return;
                  await _save(context, () => api.post('/api/programs/enrollments/${Uri.encodeComponent(str(current['id']))}/withdraw', {}), 'Withdrawn.', onChanged, error: why);
                },
                child: const Text('Withdraw'))
          else
            FilledButton(
                onPressed: () => _save(context, () => api.post('/api/programs/${Uri.encodeComponent(str(program['id']))}/enrollments', {'studentId': str(kid['id'])}),
                    'Asked. The school will answer.', onChanged, error: why),
                child: const Text('Ask for a place')),
        ]),
      );
    }

    return SectionCard(title: 'Before and after school', children: [
      for (final row in programs) ...[
        Text(str(obj(row['program'])['title']), style: Theme.of(context).textTheme.titleMedium),
        Text(
            '${[for (final d in (obj(row['program'])['days'] as List? ?? const [])) _dayNames[d] ?? str(d)].join(', ')} · ${str(obj(row['program'])['starts_at'])} to ${str(obj(row['program'])['ends_at'])}',
            style: Theme.of(context).textTheme.bodySmall),
        FeeLines(row['fee'] as ({Json? fee, List<Json>? waivers}), childIds: {for (final k in objs(row['kids'])) str(k['id'])}),
        for (final kid in objs(row['kids'])) child(obj(row['program']), kid, objs(row['enrollments'])),
      ],
    ]);
  }
}

/// The person didn't finish signing in; nothing is sent.
class _NotSigned implements Exception {}

/// SIGN-01: a signature needs a sign-in made for exactly these terms.
Future<String> _proof(BuildContext context, AppController app, String kind, Json subject) async {
  String? why;
  try {
    final proof = await app.signingProof(kind, subject);
    if (proof != null) return proof;
    why = 'Sign-in cancelled. Nothing was signed.';
  } on SignInException catch (e) {
    why = e.message;
  }
  if (context.mounted) toast(context, why);
  throw _NotSigned();
}

/// Saves one answer and reloads, saying what happened. Never queued offline.
Future<void> _save(BuildContext context, Future<void> Function() send, String done, Future<void> Function() reload,
    {String Function(ApiException)? error}) async {
  try {
    await send();
    if (context.mounted) toast(context, done);
  } on _NotSigned {
    // Already told; reload so a switch shows the saved answer.
  } on ApiException catch (e) {
    if (context.mounted) {
      toast(context, e.isOffline ? 'You\'re offline. Connect to save your answer.' : (error?.call(e) ?? 'Couldn\'t save your answer. Please try again.'));
    }
  }
  await reload();
}

/// A learner under grade 9 needs a guardian's OK to join a club.
class _ClubApprovals extends StatelessWidget {
  const _ClubApprovals({required this.rows, required this.onChanged});
  final List<Json> rows;
  final Future<void> Function() onChanged;

  @override
  Widget build(BuildContext context) {
    if (rows.isEmpty) return const SizedBox.shrink();
    final api = AppScope.read(context).api;
    return SectionCard(title: 'Club sign-ups', children: [
      Text('Clubs need a guardian\'s OK before high school.', style: Theme.of(context).textTheme.bodySmall),
      for (final r in rows)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(str(r['activity_title'])),
          subtitle: Text(str(r['student_name'])),
          trailing: str(r['status']) == 'pending'
              ? Wrap(spacing: 8, children: [
                  FilledButton(
                      onPressed: () => _save(
                          context,
                          () => api.post('/api/activity-memberships/${Uri.encodeComponent(str(r['id']))}/consent', {'decision': 'active'}),
                          'Club sign-up approved.',
                          onChanged),
                      child: const Text('Approve')),
                  OutlinedButton(
                      onPressed: () => _save(
                          context,
                          () => api.post('/api/activity-memberships/${Uri.encodeComponent(str(r['id']))}/consent', {'decision': 'declined'}),
                          'Declined.',
                          onChanged),
                      child: const Text('Decline')),
                ])
              : StatusChip(str(r['status']) == 'active' ? 'present' : 'absent', text: str(r['status']) == 'active' ? 'Approved' : 'Declined'),
        ),
    ]);
  }
}

const _sportServices = [('maxpreps', 'MaxPreps'), ('hudl', 'Hudl')];

/// Third-party sharing for athletes, off until a parent says yes, and
/// changeable any time: roster sites (MaxPreps, Hudl) and the athletic
/// association's eligibility checks. Only children on a team are listed.
class _SportsSharing extends StatelessWidget {
  const _SportsSharing({required this.kids, required this.association, required this.onChanged});
  final List<Json> kids;
  final Json? association;
  final Future<void> Function() onChanged;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    final api = app.api;
    bool onTeam(Json k) => k['teams'] is List && (k['teams'] as List).isNotEmpty;
    final athletes = kids.where(onTeam).toList();
    final agreements = objs(association?['agreements']);
    final assocKids = objs(association?['students']).where(onTeam).toList();
    if (athletes.isEmpty && (agreements.isEmpty || assocKids.isEmpty)) return const SizedBox.shrink();
    String teams(Json k) => (k['teams'] as List).join(', ');
    return SectionCard(title: 'Sharing for sports', children: [
      if (athletes.isNotEmpty) ...[
        Text(
            'Coaches post rosters on these sports sites. Your child is included only if you say yes: name, jersey number, grade and position. '
            'You can change this any time.',
            style: Theme.of(context).textTheme.bodySmall),
        for (final k in athletes)
          for (final (sv, name) in _sportServices)
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: Text('${str(k['name'])}: share with $name'),
              subtitle: Text(teams(k)),
              value: k[sv] != null,
              onChanged: (on) => _save(context, () async {
                await api.put('/api/family/sports-sharing/${Uri.encodeComponent(str(k['studentId']))}', {
                  sv: on,
                  if (on) 'verifications': {sv: await _proof(context, app, 'athlete_sharing', {'studentId': str(k['studentId']), 'service': sv})},
                });
              },
                  on ? '${firstName(str(k['name']))} can be on $name rosters.' : '${firstName(str(k['name']))} won\'t be on $name rosters.', onChanged),
            ),
      ],
      if (agreements.isNotEmpty && assocKids.isNotEmpty) ...[
        const SizedBox(height: 8),
        Text(str(association?['shares']), style: Theme.of(context).textTheme.bodySmall),
        Text('Saying no later withdraws anything already sent that lists your child.', style: Theme.of(context).textTheme.bodySmall),
        for (final k in assocKids)
          for (final a in agreements)
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: Text('${str(k['name'])}: share eligibility with ${str(a['associationName'])}'),
              subtitle: Text(teams(k)),
              value: obj(k['consents'])[str(a['id'])] != null,
              onChanged: (on) => _save(
                  context,
                  () async {
                    await api.put('/api/family/association-consents/${Uri.encodeComponent(str(k['studentId']))}', {
                      'agreementId': str(a['id']),
                      'share': on,
                      if (on) 'verificationId': await _proof(context, app, 'association_consent', {'studentId': str(k['studentId']), 'agreementId': str(a['id'])}),
                    });
                  },
                  on
                      ? 'The school can confirm ${firstName(str(k['name']))}\'s eligibility to ${str(a['associationName'])}.'
                      : '${firstName(str(k['name']))} won\'t be included for ${str(a['associationName'])}.',
                  onChanged),
            ),
      ],
    ]);
  }
}

/// Well-being check-ins are opt-in. An opt-in names the notice version the
/// parent read; if the district changed the notice, the server refuses and the
/// app shows the new one.
class _Wellbeing extends StatelessWidget {
  const _Wellbeing({required this.data, required this.onChanged});
  final Json data;
  final Future<void> Function() onChanged;

  @override
  Widget build(BuildContext context) {
    final kids = objs(data['children']);
    if (kids.isEmpty) return const SizedBox.shrink();
    final app = AppScope.read(context);
    final api = app.api;
    String err(ApiException e) =>
        e.error == 'notice_changed_please_reread' ? 'The notice changed. Please read it again.' : 'Couldn\'t save your answer. Please try again.';
    Future<void> decide(Json k, String decision) => _save(
        context,
        () async {
          await api.post('/api/wellbeing/consent', {
            'studentId': str(k['id']),
            'decision': decision,
            'noticeVersion': str(data['noticeVersion']),
            if (decision == 'opted_in')
              'verificationId': await _proof(context, app, 'wellbeing_consent', {'studentId': str(k['id']), 'noticeVersion': str(data['noticeVersion'])}),
          });
        },
        decision == 'opted_in' ? '${firstName(str(k['name']))} is opted in.' : '${firstName(str(k['name']))} is opted out.',
        onChanged,
        error: err);
    return SectionCard(title: 'Well-being check-ins', children: [
      if (!boolean(data['enabled'])) const Notice('Your district hasn\'t turned check-ins on. Your choice is saved for when it does.'),
      Text(str(data['notice'])),
      Text('Notice ${str(data['noticeVersion'])} · kept ${integer(data['retentionDays'])} days', style: Theme.of(context).textTheme.bodySmall),
      for (final k in kids) ...[
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(str(k['name'])),
          trailing: StatusChip(boolean(k['active']) ? 'present' : 'expected',
              text: boolean(k['active'])
                  ? 'Opted in'
                  : boolean(k['needsNewDecision'])
                      ? 'Notice changed'
                      : str(k['decision']) == 'opted_out'
                          ? 'Opted out'
                          : 'Not opted in'),
        ),
        Wrap(spacing: 8, children: [
          FilledButton(onPressed: () => decide(k, 'opted_in'), child: Text('Opt ${firstName(str(k['name']))} in')),
          OutlinedButton(onPressed: () => decide(k, 'opted_out'), child: Text('Opt ${firstName(str(k['name']))} out')),
        ]),
      ],
    ]);
  }
}

/// ATH-14 part C: the district's sports slip for the season, one per child.
/// Signing lets the school send the child's action card to the host school of
/// a game in another district. Needs the server; never queued offline.
/// A yes is a signing (SIGN-01, db/372); a no never waits on a sign-in.
class _SportsSlip extends StatefulWidget {
  const _SportsSlip({super.key, required this.slip, required this.onChanged});
  final Json slip;
  final Future<void> Function() onChanged;

  @override
  State<_SportsSlip> createState() => _SportsSlipState();
}

class _SportsSlipState extends State<_SportsSlip> {
  // The typed name is kept through a reload; the tick is made again.
  late final _draft = Draft.of(context, 'sports-slip/${widget.slip['id']}/${widget.slip['studentId']}/${widget.slip['statementSha256']}');
  TextEditingController get _name => _draft.text('name');
  bool _read = false, _busy = false;

  Future<void> _answer(String decision) async {
    final s = widget.slip;
    if (_name.text.trim().length < 2 || !_read) {
      toast(context, 'Type your full name and tick the box to answer.');
      return;
    }
    final draft = _draft;
    if (draft.sending) return;
    draft.sending = true;
    setState(() => _busy = true);
    try {
      final app = AppScope.read(context);
      final proof = decision == 'granted'
          ? await _proof(context, app, 'district_sports_slip', {'slipId': str(s['id']), 'studentId': str(s['studentId'])})
          : null;
      await app.api.post('/api/family/sports-slips/${Uri.encodeComponent(str(s['id']))}/sign', {
        if (proof != null) 'verificationId': proof,
        'studentId': str(s['studentId']),
        'decision': decision,
        'signedName': _name.text.trim(),
        'consent': true,
        'statementSha256': str(s['statementSha256']),
      });
      draft.clear();
      if (!mounted) return;
      toast(context, decision == 'granted' ? 'Signed.' : 'Declined.');
      await widget.onChanged();
    } on _NotSigned {
      // Already told.
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(
          context,
          e.isOffline
              ? 'You\'re offline. Connect to answer.'
              : (e.error == 'sports_slip_text_changed' || e.error == 'sports_slip_closed')
                  ? 'The district changed this slip. Read it again.'
                  : 'Couldn\'t save your answer. Please try again.');
      if (e.error == 'sports_slip_text_changed' || e.error == 'sports_slip_closed') await widget.onChanged();
    } finally {
      draft.sending = false;
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.slip, decision = str(s['decision'], 'pending');
    final (tone, label) = _decisions[decision] ?? ('expected', decision);
    return SectionCard(title: 'District sports slip: ${str(s['studentName'])}', children: [
      Text('${str(s['seasonName'])} · ${fmtDay(date(s['startsOn']))} to ${fmtDay(date(s['endsOn']))} · version ${integer(s['version'])}',
          style: Theme.of(context).textTheme.bodySmall),
      const SizedBox(height: 8),
      Align(alignment: Alignment.centerLeft, child: StatusChip(tone, text: decision == 'granted' ? 'Signed' : label)),
      if (decision != 'pending') Text('Answered by ${str(s['signedName'])} · ${fmtDay(date(s['signedAt']))}', style: Theme.of(context).textTheme.bodySmall),
      const SizedBox(height: 8),
      SelectableText(str(s['statement'])),
      const SizedBox(height: 12),
      TextField(
        controller: _name,
        maxLength: 120,
        autofillHints: const [AutofillHints.name],
        textCapitalization: TextCapitalization.words,
        decoration: const InputDecoration(labelText: 'Type your full name to answer'),
      ),
      CheckboxListTile(
        contentPadding: EdgeInsets.zero,
        controlAffinity: ListTileControlAffinity.leading,
        value: _read,
        onChanged: (v) => setState(() => _read = v ?? false),
        title: const Text('I have read this and I am this learner\'s parent or guardian.'),
      ),
      Wrap(spacing: 8, children: [
        if (decision != 'granted') FilledButton(onPressed: _busy ? null : () => _answer('granted'), child: const Text('Sign')),
        OutlinedButton(onPressed: _busy ? null : () => _answer('declined'), child: const Text('Decline')),
      ]),
    ]);
  }
}
