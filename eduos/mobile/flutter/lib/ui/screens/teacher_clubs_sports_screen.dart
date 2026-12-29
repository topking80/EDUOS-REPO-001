// APP-03: a teacher's Clubs & Sports tab, as the web app's activitiesLiveView
// shows a teacher: the school's clubs and teams (drafts too), upcoming events,
// and for the teams a teacher coaches or advises, eligibility, permission
// slips, attendance, physicals and the MaxPreps and Hudl team pages. The
// server decides who may do each; the buttons follow /api/sports/my-roles.
// The athletic director's own tools stay on the Dashboard, as before.
// APP-04: the principal (and a vice principal, who signs in as one) gets the
// same tab with what the web shows a school leader: every activity's slips,
// attendance, physicals, team pages and coaches; field trips and programs,
// volunteers, the athletics entries and the school's athletic directors.
// Ticketing & revenue opens its own screen (lead_ticketing_screen.dart); the
// MaxPreps and Hudl connectors stay on the web.

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../arbiter_links.dart';
import '../widgets.dart';
import 'activity_ops_screens.dart';
import 'activity_rolls_screen.dart';
import 'association_memberships_screen.dart';
import 'athletic_dashboard_screen.dart';
import 'attestations_screen.dart';
import 'championships_screen.dart';
import 'coach_teams_screen.dart';
import 'competition_placements_screen.dart';
import 'contests_screen.dart';
import 'cross_district_games_screen.dart';
import 'lead_clubs_sports.dart';
import 'lead_ticketing_screen.dart';
import 'officials_screen.dart';
import 'participation_report_screen.dart';
import 'rulebooks_screen.dart';
import 'state_associations_screen.dart';
import 'team_registrations_screen.dart';
import 'trip_program_approvals_screen.dart';

const _eligibility = {
  'eligible': ('present', 'Eligible'),
  'not_eligible': ('absent', 'Not eligible'),
  'not_enough_records': ('expected', 'Not enough records'),
};
const _slipDecision = {
  'granted': ('present', 'Permission given'),
  'declined': ('absent', 'Declined'),
  'pending': ('expected', 'Waiting for a guardian'),
};
// ATH-07: what the district's physical rule means (the web app's PHYS_RULE_TEXT).
const _physicalRule = {
  'block': 'A current physical is needed to play.',
  'warn': 'A missing or expired physical shows as a warning only.',
  'off': 'Physicals don\'t count here.',
};
const _services = [('maxpreps', 'MaxPreps'), ('hudl', 'Hudl')];

Future<void> _push(BuildContext context, String title, Widget body) =>
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => Scaffold(appBar: AppBar(title: Text(title)), body: body)));

/// One write. An answer that never arrived may still have been saved, so it
/// says so and reads the data again; a conflict reloads too, with its own
/// words when [errors] names it. True on success.
Future<bool> activityWrite(BuildContext context, Future<void> Function() send,
    {required String done, required String fail, required String noun, required Future<void> Function() reread, Map<String, String> errors = const {}}) async {
  try {
    await send();
    if (!context.mounted) return true;
    toast(context, done);
    await reread();
    return true;
  } on ApiException catch (e) {
    if (!context.mounted) return false;
    if (e.isOffline || e.status >= 500) {
      toast(context, 'We couldn\'t confirm whether that $noun was saved. Check before trying again.');
      await reread();
    } else if (e.status == 409) {
      toast(context, errors[e.error] ?? 'Someone changed this at the same time. Here is the latest.');
      await reread();
    } else {
      toast(context, errors[e.error] ?? fail);
    }
    return false;
  }
}

class _Data {
  const _Data({required this.activities, required this.events, required this.recent, required this.coachOf, required this.director, required this.commerce, this.lead = false, this.schoolId});
  final List<Json> activities;
  final List<Json> events, recent;
  final Set<String> coachOf;
  final bool director;
  final Json commerce;
  /// The school's principal or vice principal (role "principal").
  final bool lead;
  final String? schoolId;
}

class TeacherClubsSportsScreen extends StatelessWidget {
  const TeacherClubsSportsScreen({super.key});

  Future<_Data> _load(BuildContext context) async {
    final app = AppScope.read(context), api = app.api;
    // Asked separately so old events never crowd out upcoming ones; attendance reaches back 30 days.
    final since = DateTime.now().toUtc().subtract(const Duration(days: 30)).toIso8601String();
    final got = await Future.wait([api.get('/api/activities'), api.get('/api/events?upcoming=true'), api.get('/api/events?since=$since')]);
    // Both only shape the screen; it still shows without them, as on the web.
    var roles = const <String, Object?>{}, commerce = const <String, Object?>{};
    try {
      roles = obj((await api.get('/api/sports/my-roles'))['data']);
    } on ApiException {
      roles = const {};
    }
    try {
      commerce = obj((await api.get('/api/commerce/status'))['data']);
    } on ApiException {
      commerce = const {};
    }
    return _Data(
      activities: objs(got[0]['data']),
      events: objs(got[1]['data']),
      recent: objs(got[2]['data']),
      coachOf: {for (final id in roles['coachOf'] is List ? roles['coachOf'] as List : const []) '$id'},
      director: roles['athleticDirector'] == true,
      commerce: commerce,
      lead: app.me?.role == 'principal',
      schoolId: app.me?.schoolId,
    );
  }

  @override
  Widget build(BuildContext context) => Loader<_Data>(
        load: () => _load(context),
        builder: (context, d, reload) {
          final now = DateTime.now();
          final upcoming = d.events.where((e) => (date(e['ends_at']) ?? date(e['starts_at']) ?? now).isAfter(now)).take(10).toList();
          return ListView(padding: const EdgeInsets.all(16), children: [
            if (d.director)
              Notice(d.lead ? 'You\'re this school\'s athletic director.' : 'You\'re this school\'s athletic director. Your other athletics tools are on the Dashboard.'),
            if (d.director || d.lead) const AthleticDashboardEntry(),
            if (d.coachOf.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: FilledButton.icon(
                  onPressed: () => _push(context, 'My teams', const CoachTeamsScreen()),
                  icon: const Icon(Icons.emoji_events_outlined),
                  label: const Text('My teams'),
                ),
              ),
            const AssociationNoticesEntry(),
            if (!d.lead) const StaffRolls(),
            if (d.lead) ...[const TripProgramApprovalsEntry(), const VolunteersCard()],
            if (d.activities.isEmpty)
              const SectionCard(title: 'Clubs & Sports', children: [EmptyState('No clubs or teams are published yet.')])
            else
              for (final a in d.activities) _card(context, a, d),
            if (d.coachOf.isNotEmpty || d.director || d.lead) const ArbiterLinksCard(),
            SectionCard(title: 'Upcoming events', children: [
              if (upcoming.isEmpty) const EmptyState('No upcoming events.'),
              for (final e in upcoming)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(e['title'])),
                  subtitle: Text([
                    '${fmtDay(date(e['starts_at']))} ${fmtTime(date(e['starts_at']))}',
                    if (str(e['venue']).isNotEmpty) str(e['venue']),
                  ].join(' · ')),
                ),
              const SizedBox(height: 8),
              Notice(d.commerce['enabled'] == true
                  ? '${str(d.commerce['note'], 'Paid tickets are on.')} Live video is not enabled.'
                  : 'Paid tickets and live video are not enabled. No payment is collected here.'),
              if (d.lead)
                Align(
                  alignment: Alignment.centerLeft,
                  child: OutlinedButton.icon(
                    // Revenue, gate check-in and ticket types; refunds and livestreams stay on the web.
                    onPressed: () => LeadTicketingScreen.open(context),
                    icon: const Icon(Icons.confirmation_number_outlined),
                    label: const Text('Ticketing & revenue'),
                  ),
                )
              else
                Text('Ticketing & revenue is on the web.', style: Theme.of(context).textTheme.bodySmall),
            ]),
            // The web's athletics cards for a school leader, in its order; each checks its own access.
            if (d.lead) ...const [
              AssociationMembershipsEntry(),
              CompetitionPlacementsEntry(),
              RulebooksEntry(),
              OfficialsEntry(),
              TeamRegistrationsEntry(),
              ContestsEntry(),
              ChampionshipsEntry(),
              ParticipationReportEntry(),
              CrossDistrictGamesEntry(),
            ],
            if (d.lead && d.schoolId != null) AthleticDirectorsCard(schoolId: d.schoolId!),
          ]);
        },
      );

  Widget _card(BuildContext context, Json a, _Data d) {
    final id = str(a['id']), title = str(a['title'], 'School activity');
    final sport = str(a['kind']) == 'sport', coach = d.coachOf.contains(id);
    // The web app's rules (canSeeEligibility, canRunSlips); the server checks each again.
    final eligibility = sport && (coach || d.director);
    final staff = coach || (d.director && sport) || d.lead;
    Widget button(String label, VoidCallback onPressed) =>
        OutlinedButton(onPressed: onPressed, child: Text(label, semanticsLabel: '$label: $title'));
    return SectionCard(title: title, children: [
      Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
        StatusChip(str(a['kind']), text: sport ? 'Sports team' : 'Club'),
        if (str(a['status']) != 'published') StatusChip('expected', text: const {'draft': 'Draft', 'archived': 'Archived'}[str(a['status'])] ?? statusLabel(str(a['status']))),
      ]),
      if (str(a['description']).isNotEmpty) ...[const SizedBox(height: 8), Text(str(a['description']))],
      if (str(a['meetingDetails']).isNotEmpty) ...[
        const SizedBox(height: 6),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Icon(Icons.schedule, size: 18),
          const SizedBox(width: 6),
          Expanded(child: Text(str(a['meetingDetails']))),
        ]),
      ],
      const SizedBox(height: 6),
      Text('${integer(a['memberCount'])} members', style: Theme.of(context).textTheme.bodySmall),
      const SizedBox(height: 8),
      Wrap(spacing: 8, runSpacing: 8, children: [
        if (eligibility)
          button('Eligibility', () => _push(context, 'Eligibility · $title', ActivityEligibilityScreen(activityId: id, title: title, director: d.director))),
        if (staff) button('Permission slips', () => _push(context, 'Permission slips · $title', ActivitySlipsScreen(activityId: id))),
        if (staff) button('Attendance', () => _push(context, 'Attendance · $title', _AttendanceEvents(events: d.recent.where((e) => str(e['activity_id']) == id).toList()))),
        if (sport && staff) button('Physicals', () => ActivityPhysicalsScreen.open(context, activityId: id, title: title, coach: coach)),
        if (d.lead) button(sport ? 'Coaches' : 'Advisors', () => ActivityStaffScreen.open(context, activityId: id, title: title, sport: sport)),
        if (sport) button('MaxPreps & Hudl', () => _push(context, 'MaxPreps & Hudl · $title', TeamPagesScreen(activityId: id, title: title, manages: coach || d.lead))),
      ]),
    ]);
  }
}

/// The activity's meetings, practices and games from the last 30 days up to
/// the next hour, newest first (the web app's attendancePanel).
class _AttendanceEvents extends StatelessWidget {
  const _AttendanceEvents({required this.events});
  final List<Json> events;

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final recent = events.where((e) {
      final at = date(e['starts_at']);
      return str(e['status']) != 'cancelled' && at != null && !at.isAfter(now.add(const Duration(hours: 1))) && !at.isBefore(now.subtract(const Duration(days: 30)));
    }).toList().reversed.toList();
    return ListView(padding: const EdgeInsets.all(16), children: [
      if (recent.isEmpty) const EmptyState('No events in the last 30 days.'),
      for (final e in recent)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(str(e['title'])),
          subtitle: Text(fmtDay(date(e['starts_at']))),
          trailing: TextButton(
            onPressed: () => ActivityAttendanceScreen.open(context, eventId: str(e['id']), title: str(e['title'], 'Attendance')),
            child: Text('Take attendance', semanticsLabel: 'Take attendance: ${str(e['title'])}'),
          ),
        ),
    ]);
  }
}

/// Pass or fail by named district rule for the active roster; computed now,
/// not stored, not a score. Only the coach and the athletic director see it.
class ActivityEligibilityScreen extends StatelessWidget {
  const ActivityEligibilityScreen({super.key, required this.activityId, required this.title, this.director = false});
  final String activityId;
  final String title;
  final bool director;

  @override
  Widget build(BuildContext context) => Loader<Json>(
        load: () async => obj((await AppScope.read(context).api.get('/api/activities/${Uri.encodeComponent(activityId)}/eligibility'))['data']),
        builder: (context, d, reload) {
          final p = obj(d['policy']);
          final students = objs(d['students']);
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text(
                'District rules: at least ${str(p['minCoursePercent'])}% in every active course and ${str(p['minAttendancePercent'])}% attendance '
                'over the last ${str(p['windowDays'])} days. ${_physicalRule[str(p['physicalRule'])] ?? ''} Computed now, not stored, not a score.',
                style: Theme.of(context).textTheme.bodySmall),
            if (director)
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => AttestationsScreen(activityId: activityId, title: title))),
                  child: const Text('Certify to the association'),
                ),
              ),
            const SizedBox(height: 8),
            if (students.isEmpty) const EmptyState('No one is on the active roster yet.'),
            for (final s in students)
              Builder(builder: (context) {
                final (chip, label) = _eligibility[str(s['status'])] ?? ('expected', str(s['status']));
                final reasons = [...objs(s['reasons']), ...objs(s['warnings'])].map((r) => str(r['text'])).where((t) => t.isNotEmpty).join(' · ');
                return ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('${str(s['name'])}${s['jersey'] != null ? ' · #${s['jersey']}' : ''}'),
                  subtitle: reasons.isEmpty ? null : Text(reasons),
                  trailing: StatusChip(chip, text: label),
                );
              }),
          ]);
        },
      );
}

/// The activity's permission slips for its staff: answers by learner, close a
/// slip, and send a new one. Guardians sign the exact text; it is fixed once sent.
class ActivitySlipsScreen extends StatefulWidget {
  const ActivitySlipsScreen({super.key, required this.activityId});
  final String activityId;

  @override
  State<ActivitySlipsScreen> createState() => _ActivitySlipsScreenState();
}

class _ActivitySlipsScreenState extends State<ActivitySlipsScreen> {
  final _title = TextEditingController();
  final _body = TextEditingController();
  DateTime? _due;
  bool _busy = false;

  static const _errors = {
    'activity_assignment_required': 'Only this activity\'s staff can do that.',
    'invalid_permission_slip': 'Add a title, the details (10+ characters) and a due date.',
    'due_date_in_past': 'The due date has passed.',
    'activity_not_found': 'That activity isn\'t available.',
    'permission_slip_not_found': 'That slip is no longer available.',
  };

  String get _path => '/api/activities/${Uri.encodeComponent(widget.activityId)}/permission-slips';

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    super.dispose();
  }

  Future<void> _run(Future<bool> Function() write) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await write();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _close(Json s, Future<void> Function() reload) async {
    if (!await confirm(context, title: 'Close “${str(s['title'])}”?', text: 'Guardians can no longer answer it.', action: 'Close slip', danger: true)) return;
    if (!mounted) return;
    await _run(() => activityWrite(context, () => AppScope.read(context).api.post('/api/permission-slips/${Uri.encodeComponent(str(s['id']))}/close'),
        done: 'Slip closed.', fail: 'Could not close the slip.', noun: 'change', reread: reload, errors: _errors));
  }

  Future<void> _send(Future<void> Function() reload) async {
    final title = _title.text.trim(), body = _body.text.trim(), due = _due;
    if (title.length < 2 || body.length < 10 || due == null) {
      toast(context, _errors['invalid_permission_slip']!);
      return;
    }
    if (!await confirm(context,
        title: 'Send this slip to families?', text: 'Guardians of everyone on the roster can sign it. The text can\'t be changed once sent.', action: 'Send')) {
      return;
    }
    if (!mounted) return;
    await _run(() async {
      final ok = await activityWrite(context, () => AppScope.read(context).api.post(_path, {'title': title, 'body': body, 'dueOn': isoDate(due)}),
          done: 'Slip sent to families.', fail: 'Could not send the slip.', noun: 'slip', reread: reload, errors: _errors);
      if (ok && mounted) {
        _title.clear();
        _body.clear();
        setState(() => _due = null);
      }
      return ok;
    });
  }

  Future<void> _pickDue() async {
    final today = DateUtils.dateOnly(DateTime.now());
    final picked = await showDatePicker(context: context, initialDate: _due ?? today, firstDate: today, lastDate: today.add(const Duration(days: 366)));
    if (picked != null && mounted) setState(() => _due = picked);
  }

  @override
  Widget build(BuildContext context) => Loader<List<Json>>(
        load: () async => objs((await AppScope.read(context).api.get(_path))['data']),
        builder: (context, slips, reload) => ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(title: 'Sent slips', children: [
            if (slips.isEmpty) const EmptyState('No slips sent yet.'),
            for (final s in slips) ...[
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(s['title'])),
                subtitle: Text('Due ${fmtDate(s['dueOn'])} · ${statusLabel(str(s['status']))}\n'
                    '${integer(obj(s['summary'])['granted'])} given · ${integer(obj(s['summary'])['declined'])} declined · ${integer(obj(s['summary'])['pending'])} waiting'),
                trailing: str(s['status']) == 'open'
                    ? TextButton(onPressed: _busy ? null : () => _close(s, reload), child: Text('Close', semanticsLabel: 'Close slip: ${str(s['title'])}'))
                    : null,
              ),
              ExpansionTile(
                tilePadding: EdgeInsets.zero,
                title: const Text('By learner'),
                children: [
                  for (final l in objs(s['learners']))
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text(str(l['name'])),
                      trailing: () {
                        final (chip, label) = _slipDecision[str(l['decision'])] ?? ('expected', str(l['decision']));
                        return StatusChip(chip, text: label);
                      }(),
                    ),
                ],
              ),
            ],
          ]),
          SectionCard(title: 'New slip', children: [
            TextField(controller: _title, maxLength: 120, decoration: const InputDecoration(labelText: 'Title', hintText: 'e.g. Away game at Central')),
            TextField(
                controller: _body,
                maxLength: 4000,
                minLines: 3,
                maxLines: 8,
                decoration: const InputDecoration(labelText: 'Details guardians will sign', hintText: 'Where, when, transport and return time')),
            const SizedBox(height: 8),
            Align(
              alignment: Alignment.centerLeft,
              child: OutlinedButton.icon(
                onPressed: _pickDue,
                icon: const Icon(Icons.event_outlined),
                label: Text(_due == null ? 'Pick a due date' : 'Due ${fmtDate(isoDate(_due!))}'),
              ),
            ),
            const SizedBox(height: 8),
            Text('The text is fixed once sent. Each signature is bound to it.', style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 8),
            FilledButton(onPressed: _busy ? null : () => _send(reload), child: const Text('Send permission slip')),
          ]),
        ]),
      );
}

/// SPORTS-01: a team's MaxPreps and Hudl pages and game film, for anyone at the
/// school; the team's coach also sets or takes down the page links. Roster and
/// schedule files are downloaded on the web.
class TeamPagesScreen extends StatefulWidget {
  const TeamPagesScreen({super.key, required this.activityId, required this.title, this.manages = false});
  final String activityId;
  final String title;
  final bool manages;

  /// Opens a link in the device's browser. Tests replace it.
  static Future<bool> Function(Uri) opener = (uri) => launchUrl(uri, mode: LaunchMode.externalApplication);

  @override
  State<TeamPagesScreen> createState() => _TeamPagesScreenState();
}

class _TeamPagesScreenState extends State<TeamPagesScreen> {
  final _urls = {for (final (sv, _) in _services) sv: TextEditingController()};
  bool _busy = false;

  String get _base => '/api/activities/${Uri.encodeComponent(widget.activityId)}';

  @override
  void dispose() {
    for (final c in _urls.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<(List<Json>, List<Json>)> _load() async {
    final api = AppScope.read(context).api;
    final links = objs((await api.get('$_base/links'))['data']);
    var film = const <Json>[];
    try {
      film = objs((await api.get('$_base/film'))['data']);
    } on ApiException {
      film = const [];
    }
    for (final (sv, _) in _services) {
      _urls[sv]!.text = str(links.firstWhere((l) => str(l['service']) == sv, orElse: () => const {})['url']);
    }
    return (links, film);
  }

  Future<void> _open(String url) async {
    final uri = Uri.tryParse(url);
    var ok = false;
    if (uri != null && uri.scheme == 'https') {
      try {
        ok = await TeamPagesScreen.opener(uri);
      } catch (_) {
        ok = false;
      }
    }
    if (!ok && mounted) toast(context, 'Couldn\'t open that link.');
  }

  Future<void> _save(String sv, String name, bool linked, Future<void> Function() reload) async {
    if (_busy) return;
    final url = _urls[sv]!.text.trim();
    if (url.isEmpty && !linked) {
      toast(context, 'Paste the team page\'s link first.');
      return;
    }
    if (url.isEmpty &&
        !await confirm(context, title: 'Take down the $name link?', text: 'Families and athletes stop seeing it.', action: 'Take down', danger: true)) {
      return;
    }
    if (!mounted) return;
    final api = AppScope.read(context).api;
    setState(() => _busy = true);
    try {
      await activityWrite(context, () async => url.isEmpty ? await api.post('$_base/links/${Uri.encodeComponent(sv)}/remove') : await api.put('$_base/links/${Uri.encodeComponent(sv)}', {'url': url}),
          done: url.isEmpty ? 'Taken down.' : 'Saved.',
          fail: 'Couldn\'t save it.',
          noun: 'link',
          reread: reload,
          errors: {
            'link_must_be_on_that_service': 'Use a link on $name\'s site.',
            'team_managers_only': 'Only this team\'s coaches can change its pages.',
            'link_not_found': 'That link was already taken down.',
          });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Loader<(List<Json>, List<Json>)>(
        load: _load,
        builder: (context, d, reload) {
          final (links, film) = d;
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: 'Team pages', children: [
              if (links.isEmpty) const EmptyState('No team pages linked yet.'),
              for (final l in links)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.open_in_new),
                  title: Text('${widget.title} on ${str(l['name'])}'),
                  onTap: () => _open(str(l['url'])),
                ),
            ]),
            if (film.isNotEmpty)
              SectionCard(title: 'Game film', children: [
                for (final f in film)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: const Icon(Icons.open_in_new),
                    title: Text(str(f['title'])),
                    subtitle: str(f['event']).isEmpty ? null : Text(str(f['event'])),
                    onTap: () => _open(str(f['url'])),
                  ),
              ]),
            if (widget.manages)
              SectionCard(title: 'Set the team pages', children: [
                for (final (sv, name) in _services) ...[
                  TextField(
                    controller: _urls[sv],
                    maxLength: 500,
                    keyboardType: TextInputType.url,
                    decoration: InputDecoration(labelText: '$name team page', hintText: 'https://www.$sv.com/…'),
                  ),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: OutlinedButton(
                      onPressed: _busy ? null : () => _save(sv, name, links.any((l) => str(l['service']) == sv), reload),
                      child: Text('Save', semanticsLabel: 'Save $name link'),
                    ),
                  ),
                  const SizedBox(height: 8),
                ],
                Text('Leave a box empty and save to take that link down. Roster and schedule files to upload on MaxPreps or Hudl are on the web.',
                    style: Theme.of(context).textTheme.bodySmall),
              ]),
          ]);
        },
      );
}
