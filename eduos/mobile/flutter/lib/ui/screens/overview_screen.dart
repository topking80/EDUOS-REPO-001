import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'appointments_screen.dart';
import 'student_photo.dart';
import 'activity_rolls_screen.dart';
import 'association_memberships_screen.dart';
import 'athletic_dashboard_screen.dart';
import 'trip_program_approvals_screen.dart';
import 'championships_screen.dart';
import 'competition_placements_screen.dart';
import 'contests_screen.dart';
import 'cross_district_games_screen.dart';
import 'district_followups_screen.dart';
import 'messages_screen.dart';
import 'officials_screen.dart';
import 'operations_analytics_screen.dart';
import 'participation_report_screen.dart';
import 'question_bank_screen.dart';
import 'readiness_screen.dart';
import 'rulebooks_screen.dart';
import 'standard_resources_screen.dart';
import 'state_associations_screen.dart';
import 'state_standards_screen.dart';
import 'team_registrations_screen.dart';
import 'web_fallback_screen.dart';

class _Overview {
  const _Overview({required this.retriable, required this.home, required this.routes, required this.flagged, required this.openReports,
      required this.pendingApprovals, required this.announcements});
  final bool retriable;
  final Json home;
  final List<Json>? routes;
  final int? flagged, openReports, pendingApprovals;
  final List<Announcement> announcements;
}

/// Principal "School" / superintendent "District" overview: today's numbers,
/// buses, what needs attention, and announcements (principals can post).
class OverviewScreen extends StatefulWidget {
  const OverviewScreen({super.key});

  @override
  State<OverviewScreen> createState() => _OverviewScreenState();
}

class _OverviewScreenState extends State<OverviewScreen> {
  Key _key = UniqueKey();

  Future<_Overview> _load() async {
    final api = AppScope.read(context).api;
    // A partner node covering this school refuses some feeds, and Retry can't help with those.
    // Any other failed count can be read again, whatever happened to the rest.
    var retriable = false;
    Future<Map<String, Object?>?> optional(String path, {bool count = true}) async {
      try {
        return await api.get(path);
      } on ApiException catch (e) {
        if (e.isUnauthorized) rethrow;
        if (count && e.error != 'not_available_during_failover') retriable = true;
        return null;
      }
    }

    final r = await Future.wait([
      api.get('/api/home'),
      optional('/api/transport/today'),
      optional('/api/christie/review'),
      optional('/api/comms/reports'),
      optional('/api/learning/approvals'),
      optional('/api/comms/announcements', count: false),
    ]);
    final approvals = obj(r[4]?['data']);
    // A feed that failed is unknown (null), never zero.
    return _Overview(
      retriable: retriable,
      home: obj(r[0]?['data']),
      routes: r[1] == null ? null : objs(obj(r[1]!['data'])['routes']),
      flagged: r[2] == null ? null : objs(r[2]!['data']).where((x) => x['needs_adult'] == true && x['reviewed_at'] == null).length,
      openReports: r[3] == null ? null : objs(r[3]!['data']).where((x) => x['status'] == 'open').length,
      pendingApprovals: r[4] == null ? null : objs(approvals['lessons']).length + objs(approvals['sources']).length + objs(approvals['skills']).length,
      announcements: objs(r[5]?['data']).map(Announcement.fromJson).toList(),
    );
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final principal = app.me?.role == 'principal';
    return Loader<_Overview>(
      key: _key,
      load: _load,
      builder: (context, o, reload) {
        final d = o.home;
        final routes = o.routes;
        final onBoard = routes?.fold<int>(0, (n, r) => n + integer(obj(r['counts'])['onBoard']));
        final riders = routes?.fold<int>(0, (n, r) => n + integer(obj(r['counts'])['riders']));
        return ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(children: [
            Text(str(d['school_name'], app.brand?.placeName ?? ''), style: Theme.of(context).textTheme.bodySmall),
            Semantics(header: true, child: Text(principal ? 'School overview' : 'District overview', style: Theme.of(context).textTheme.titleLarge)),
            Text(routes == null ? 'Bus status unavailable.' : '${routes.length} bus run${routes.length == 1 ? '' : 's'} today · $onBoard of $riders riders on board now'),
            if (o.retriable) ...[
              Semantics(liveRegion: true, child: const Text('Some counts couldn’t be loaded. They aren’t zero.')),
              OutlinedButton(onPressed: reload, child: const Text('Retry counts')),
            ],
            const SizedBox(height: 12),
            Row(children: principal
                ? [
                    Expanded(child: StatTile(integer(d['students']), 'students')),
                    Expanded(child: StatTile(integer(d['absent_today']), 'absent today', warnWhenPositive: true)),
                    Expanded(child: StatTile(integer(d['open_cases']), 'open support cases')),
                    Expanded(child: StatTile(integer(d['overdue_follow_ups']), 'overdue follow-ups', warnWhenPositive: true)),
                  ]
                : [
                    Expanded(child: StatTile(integer(d['schools']), 'schools')),
                    Expanded(child: StatTile(integer(d['students']), 'students')),
                    Expanded(child: StatTile(integer(d['urgent_cases']), 'urgent cases', warnWhenPositive: true)),
                    Expanded(child: StatTile(integer(d['absences_7d']), 'absences (7 days)', warnWhenPositive: true)),
                  ]),
          ]),
          if (canReadDistrictFollowups(app.me))
            SectionCard(children: [
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(minimumSize: const Size(48, 48)),
                icon: const Icon(Icons.checklist),
                label: const Text('District follow-ups'),
                onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                  builder: (_) => const DistrictFollowupsScreen(),
                )),
              ),
            ]),
          const StaffRolls(),
          SectionCard(title: 'Needs attention', children: [
            _CountRow('Christie chats where a learner asked for an adult', o.flagged),
            _CountRow('Reported messages to review', o.openReports),
            if (principal) _CountRow('Pending guardian invitations', integer(d['pending_invitations']), tone: ChipTone.waiting),
            _CountRow('Lessons, sources and practice skills waiting for approval', o.pendingApprovals, tone: ChipTone.waiting),
            const SizedBox(height: 8),
            OutlinedButton.icon(icon: const Icon(Icons.open_in_new), label: const Text('Review approvals on the web'), onPressed: () => openWebApp(context, path: '/app/#/approvals')),
          ]),
          const OperationsAnalyticsEntry(),
          if (principal) SectionCard(title: 'Announce to the school', children: [_AnnounceForm(onPosted: () => setState(() => _key = UniqueKey()))]),
          SectionCard(title: 'Announcements', children: [AnnouncementList(o.announcements.take(3).toList(), onChanged: reload)]),
          const AssociationMembershipsEntry(),
          const CompetitionPlacementsEntry(),
          const RulebooksEntry(),
          const OfficialsEntry(),
          const TeamRegistrationsEntry(),
          const ContestsEntry(),
          const ChampionshipsEntry(),
          const ParticipationReportEntry(),
          const StateStandardsEntry(),
          const StandardResourcesEntry(),
          const QuestionBankEntry(),
          // ATH-14: last, so the athletics entries above keep their place in the list.
          const AthleticDashboardEntry(),
          const ReadinessEntry(),
          const CrossDistrictGamesEntry(),
          const StateAssociationsEntry(),
          const AssociationNoticesEntry(),
          // OPS-11: after the entries above, for the same reason.
          const TripProgramApprovalsEntry(),
          const PhotoRulesEntry(), // PHOTO-01
          // APP-02: a principal or vice principal (both role 'principal') sees and cancels the school's bookings.
          if (principal)
            SectionCard(title: 'Teacher appointments', children: [
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(minimumSize: const Size(48, 48)),
                onPressed: () => AppointmentsScreen.open(context),
                icon: const Icon(Icons.event_available_outlined),
                label: const Text('Appointments'),
              ),
            ]),
        ]);
      },
    );
  }
}

class _CountRow extends StatelessWidget {
  const _CountRow(this.label, this.count, {this.tone});
  final String label;
  final int? count;
  final ChipTone? tone;

  @override
  Widget build(BuildContext context) => ListTile(
        dense: true,
        contentPadding: EdgeInsets.zero,
        title: Text(label),
        trailing: StatusChip('', text: count == null ? 'Unavailable' : '$count', tone: count == 0 ? ChipTone.good : count == null ? ChipTone.waiting : (tone ?? ChipTone.bad)),
      );
}

class _AnnounceForm extends StatefulWidget {
  const _AnnounceForm({required this.onPosted});
  final VoidCallback onPosted;

  @override
  State<_AnnounceForm> createState() => _AnnounceFormState();
}

class _AnnounceFormState extends State<_AnnounceForm> {
  late final _draft = Draft.of(context, 'announce');
  TextEditingController get _title => _draft.text('title');
  TextEditingController get _body => _draft.text('body');
  bool _busy = false;

  Future<void> _post() async {
    if (_title.text.trim().isEmpty || _body.text.trim().isEmpty) return toast(context, 'Add a title and a message.');
    final draft = _draft;
    if (draft.sending) return;
    draft.sending = true;
    setState(() => _busy = true);
    try {
      final r = await AppScope.read(context).api.post('/api/comms/announcements', {
        'scope': 'school',
        'title': _title.text.trim(),
        'body': _body.text.trim(),
        'audience': ['staff', 'parent', 'pupil'],
      });
      draft.clear();
      if (!mounted) return;
      toast(context, 'Posted to ${integer(obj(r.data)['recipients'])} people');
      widget.onPosted();
    } on ApiException catch (e) {
      if (mounted) toast(context, e.status == 429 ? 'Too many posts, try again shortly.' : 'Couldn\'t post. Check the title and message.');
    } finally {
      draft.sending = false;
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        TextField(controller: _title, maxLength: 120, decoration: const InputDecoration(labelText: 'Title')),
        TextField(controller: _body, maxLength: 4000, minLines: 3, maxLines: 8, decoration: const InputDecoration(labelText: 'Message')),
        Text('Goes to all staff, families and students at your school, in the app.', style: Theme.of(context).textTheme.bodySmall),
        const SizedBox(height: 8),
        FilledButton(onPressed: _busy ? null : _post, child: const Text('Post')),
      ]);
}
