import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// Who may open the screen (src/access-review-routes.js). A vice principal
/// acting as principal is refused by the server (`principalOnly`), so the
/// screen checks [Me.isVicePrincipal] too.
const accessReviewRoles = {'principal', 'superintendent', 'it_admin'};
const _districtRoles = {'superintendent', 'it_admin'};

/// Standings as words; colour only supports them (DESIGN.md).
const standingWords = {'green': 'Good standing', 'yellow': 'Up for review', 'red': 'Suspended', 'black': 'Cancelled'};
const _tones = {'green': ChipTone.good, 'yellow': ChipTone.waiting, 'red': ChipTone.bad, 'black': ChipTone.bad};
const _kinds = {'term_start': 'Start of term', 'mid_year': 'Mid-year', 'requested': 'On request'};

bool canReviewAccess(Me? me) => accessReviewRoles.contains(me?.role) && me?.isVicePrincipal != true;

String _words(Object? v) => str(v).replaceAll('_', ' ');

/// APP-14: staff access reviews. A principal sets Good standing or Up for
/// review for their school's staff and proposes Suspended or Cancelled for the
/// district to sign off; the superintendent and IT admin open review windows,
/// set any standing and confirm or decline proposals. Writes are never queued
/// offline (none of these paths is in OfflineQueue.queueablePaths).
class AccessReviewsScreen extends StatefulWidget {
  const AccessReviewsScreen({super.key});

  @override
  State<AccessReviewsScreen> createState() => _AccessReviewsScreenState();
}

class _AccessReviewsScreenState extends State<AccessReviewsScreen> {
  Key _key = UniqueKey();
  String? _filter; // district: one school, or null for all
  String? _windowSchool; // district: the school a new window covers, or null for all
  String _kind = 'term_start';
  bool _busy = false;

  Future<void> _write(String path, Map<String, Object?> body, String Function(Json data) done) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final res = await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, done(obj(res.json?['data'])));
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      // Status 0 also covers a timeout after the server saved the change, so the outcome is unknown:
      // say so and read the list again rather than invite a second suspension or review window.
      if (mounted && e.isOffline) {
        toast(context, 'We couldn\'t confirm whether that change was saved. Check the list before trying again.');
        setState(() => _key = UniqueKey());
      } else if (mounted) {
        toast(context, switch (e.error) {
          'access_review_pending' => 'A change to this account is already waiting for the district.',
          'account_cancelled' => 'This account is cancelled. That can\'t be undone.',
          'district_decides_this_account' => 'The district decides this account now.',
          'proposal_already_decided' => 'The district has already decided this.',
          'membership_not_found' || 'proposal_not_found' => 'That account is no longer on your review list. Refresh and try again.',
          'school_not_found' => 'That school isn\'t in your district.',
          'access_review_refused' => 'That change was refused. Refresh and try again.',
          _ when e.status == 403 => 'Your role can\'t make this change.',
          _ => 'Couldn\'t save the change. Try again.',
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Red and black stop the person signing in: say so, and ask first.
  Future<bool> _confirmStop(String name, String standing, {required bool proposal}) => confirm(
        context,
        title: standing == 'black' ? 'Cancel $name\'s account?' : 'Suspend $name?',
        text: [
          '$name won\'t be able to sign in to EduOS, and any open sessions end.',
          standing == 'black' ? 'Cancelling can\'t be undone.' : 'The district can restore access later.',
          if (proposal) 'This goes to the district to sign off. Nothing changes until they confirm it.',
        ].join(' '),
        action: proposal ? 'Send to the district' : (standing == 'black' ? 'Cancel the account' : 'Suspend'),
        dismiss: 'Go back',
        danger: true,
      );

  Future<void> _setStanding(Json person, String standing, {required bool district}) async {
    final name = str(person['display_name'], 'This staff member');
    final stops = standing == 'red' || standing == 'black';
    if (stops && !await _confirmStop(name, standing, proposal: !district)) return;
    if (!mounted) return;
    await _write('/api/access-reviews/memberships/${str(person['membership_id'])}', {'standing': standing},
        (d) => d['state'] == 'proposed' ? 'Sent to the district to sign off.' : '$name: ${standingWords[standing]}.');
  }

  Future<void> _decide(Json person, String decision) async {
    final name = str(person['display_name'], 'This staff member');
    final standing = str(person['proposed_standing']);
    if (decision == 'confirm' && (standing == 'red' || standing == 'black') && !await _confirmStop(name, standing, proposal: false)) return;
    if (!mounted) return;
    await _write('/api/access-reviews/standings/${str(person['proposal_id'])}/decision', {'decision': decision},
        (_) => decision == 'confirm' ? 'Confirmed: $name is ${standingWords[standing]?.toLowerCase()}.' : 'Declined. $name\'s standing stays as it was.');
  }

  Future<void> _openWindow(String scope) async {
    final ok = await confirm(context,
        title: 'Open a ${_kinds[_kind]!.toLowerCase()} review?',
        text: 'Every active account in good standing at $scope becomes Up for review. They can still sign in.',
        action: 'Open review',
        dismiss: 'Go back');
    if (!ok || !mounted) return;
    await _write('/api/access-reviews/windows', {'kind': _kind, if (_windowSchool != null) 'schoolId': _windowSchool},
        (d) => 'Review opened. ${d['markedYellow'] ?? 0} accounts are now Up for review.');
  }

  /// The buttons a row offers, matching what the server allows the caller.
  List<Widget> _actions(Json person, {required bool district}) {
    final standing = str(person['standing'], 'green');
    final name = str(person['display_name'], 'staff member');
    if (person['proposal_id'] != null) {
      final proposed = standingWords[str(person['proposed_standing'])] ?? _words(person['proposed_standing']);
      return [
        Text('Waiting for the district: $proposed${person['proposed_at'] == null ? '' : ', proposed ${fmtDay(date(person['proposed_at']))}'}.'),
        if (district)
          Wrap(spacing: 8, runSpacing: 8, children: [
            FilledButton(
              onPressed: _busy ? null : () => _decide(person, 'confirm'),
              child: Semantics(label: 'Confirm $proposed for $name', excludeSemantics: true, child: const Text('Confirm')),
            ),
            OutlinedButton(
              onPressed: _busy ? null : () => _decide(person, 'decline'),
              child: Semantics(label: 'Decline $proposed for $name', excludeSemantics: true, child: const Text('Decline')),
            ),
          ]),
      ];
    }
    if (standing == 'black') return const [Text('Cancelled accounts can\'t be changed.')];
    if (!district && !{'green', 'yellow'}.contains(standing)) return const [Text('The district decides this account now.')];
    String label(String s) => switch (s) {
          'green' => 'Good standing',
          'yellow' => 'Up for review',
          'red' => district ? 'Suspend' : 'Propose suspension',
          _ => district ? 'Cancel account' : 'Propose cancelling',
        };
    return [
      Wrap(spacing: 8, runSpacing: 8, children: [
        for (final s in standingWords.keys)
          if (s != standing)
            OutlinedButton(
              style: s == 'red' || s == 'black' ? OutlinedButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error) : null,
              onPressed: _busy ? null : () => _setStanding(person, s, district: district),
              child: Semantics(label: '${label(s)}: $name', excludeSemantics: true, child: Text(label(s))),
            ),
      ]),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    if (!canReviewAccess(app.me)) {
      return Scaffold(
        appBar: AppBar(title: const Text('Staff access reviews')),
        body: const Center(child: Text('This workspace is not available for your role.')),
      );
    }
    final district = _districtRoles.contains(app.me?.role);
    final filter = _filter;
    return Scaffold(
      appBar: AppBar(title: const Text('Staff access reviews')),
      body: Loader<(List<Json>, List<Json>, List<Json>)>(
        key: _key,
        load: () async {
          final path = filter == null ? '/api/access-reviews' : '/api/access-reviews?schoolId=${Uri.encodeQueryComponent(filter)}';
          final d = obj((await app.api.get(path))['data']);
          final schools = district
              ? objs((await app.api.get('/api/schools'))['data']).where((x) => x['status'] != 'inactive').toList()
              : const <Json>[];
          return (objs(d['staff']), objs(d['windows']), schools);
        },
        builder: (context, loaded, _) {
          final (staff, windows, schools) = loaded;
          final schoolNames = {for (final x in schools) str(x['id']): str(x['name'])};
          final waiting = staff.where((p) => p['proposal_id'] != null).length;
          final schoolItems = [
            const DropdownMenuItem<String>(value: null, child: Text('All schools')),
            for (final x in schools) DropdownMenuItem(value: str(x['id']), child: Text(str(x['name']), overflow: TextOverflow.ellipsis)),
          ];
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(children: [
              Semantics(header: true, child: Text('Staff access reviews', style: Theme.of(context).textTheme.titleLarge)),
              Text(district
                  ? 'Set each staff account\'s standing, open a review, and sign off on principals\' proposals.'
                  : 'Keep your school\'s staff accounts in good standing or mark them up for review. A suspension or cancellation goes to the district to sign off.'),
              const SizedBox(height: 8),
              const Text('Suspended and Cancelled accounts can\'t sign in. Cancelled can\'t be undone.'),
              if (waiting > 0) ...[
                const SizedBox(height: 8),
                Text('$waiting ${waiting == 1 ? 'change is' : 'changes are'} waiting for the district.'),
              ],
            ]),
            if (district) ...[
              SectionCard(title: 'Show', children: [
                DropdownButtonFormField<String>(
                  initialValue: filter,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'School'),
                  items: schoolItems,
                  onChanged: _busy ? null : (v) => setState(() {
                        _filter = v;
                        _key = UniqueKey();
                      }),
                ),
              ]),
              SectionCard(title: 'Open a review', children: [
                DropdownButtonFormField<String>(
                  initialValue: _kind,
                  decoration: const InputDecoration(labelText: 'Review'),
                  items: [for (final e in _kinds.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                  onChanged: _busy ? null : (v) => setState(() => _kind = v ?? _kind),
                ),
                DropdownButtonFormField<String>(
                  initialValue: _windowSchool,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Covers'),
                  items: schoolItems,
                  onChanged: _busy ? null : (v) => setState(() => _windowSchool = v),
                ),
                const SizedBox(height: 8),
                FilledButton.icon(
                  onPressed: _busy ? null : () => _openWindow(_windowSchool == null ? 'every school' : (schoolNames[_windowSchool] ?? 'that school')),
                  icon: const Icon(Icons.rule),
                  label: const Text('Open review'),
                ),
                if (windows.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Text('Recent reviews', style: Theme.of(context).textTheme.titleSmall),
                  for (final w in windows.take(5))
                    Text('${_kinds[str(w['kind'])] ?? _words(w['kind'])} · '
                        '${w['school_id'] == null ? 'All schools' : (schoolNames[str(w['school_id'])] ?? 'One school')} · '
                        'opened ${fmtDay(date(w['opened_at']))}'),
                ],
              ]),
            ],
            SectionCard(title: 'Staff', children: [
              if (staff.isEmpty) const EmptyState('No staff accounts to review.'),
              for (final person in staff)
                Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(str(person['display_name'], 'Staff member')),
                    subtitle: Text([
                      _words(person['role']),
                      if (district && schoolNames[str(person['school_id'])] != null) schoolNames[str(person['school_id'])]!,
                    ].join(' · ')),
                    trailing: StatusChip(str(person['standing']),
                        text: standingWords[str(person['standing'])] ?? _words(person['standing']),
                        tone: _tones[str(person['standing'])]),
                  ),
                  ..._actions(person, district: district),
                  const Divider(height: 24),
                ]),
            ]),
          ]);
        },
      ),
    );
  }
}
