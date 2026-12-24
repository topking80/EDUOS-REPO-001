import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../profile_switcher.dart';
import '../widgets.dart';
import 'homeschool_learner_screen.dart';
import 'tuition_screen.dart';
import 'private_school_employees_screen.dart';

/// PARENT-08 (P8-1): the first native screens in a homeschool family or a
/// private school. Each environment is its own session (POST /api/session/context);
/// these screens call only that environment's routes, so nothing from a district
/// (or another family or school) can show here. Deeper views come in P8-2 and P8-4.

const _authority = {'full': 'Full access', 'educational': 'Teaching and records', 'view': 'View only'};

/// Homeschool: the family, your role and the learners you can see.
class HomeschoolHomeScreen extends StatelessWidget {
  const HomeschoolHomeScreen({super.key});

  @override
  Widget build(BuildContext context) => Loader<Json>(
        load: () async => obj((await AppScope.read(context).api.get('/api/homeschool/me'))['data']),
        builder: (context, d, reload) {
          final learners = objs(d['learners']);
          return RefreshIndicator(
            onRefresh: reload,
            child: ListView(padding: const EdgeInsets.all(16), children: [
              SectionCard(title: str(obj(d['family'])['name'], 'Your homeschool'), children: [
                Text('Homeschool · ${contextRoles[str(d['role'])] ?? str(d['role'])}'),
                Text('${integer(d['familyEventsThisWeek'])} family events this week', style: Theme.of(context).textTheme.bodySmall),
              ]),
              SectionCard(title: 'Learners', children: [
                if (learners.isEmpty) const Text('No learners you can see yet.'),
                for (final l in learners)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: const Icon(Icons.person_outline),
                    title: Text(str(l['displayName'])),
                    subtitle: Text([
                      if (str(l['gradeBand']).isNotEmpty) str(l['gradeBand']),
                      if (l['authority'] != null) _authority[str(l['authority'])] ?? str(l['authority']),
                      '${integer(l['upcomingThisWeek'])} this week',
                    ].join(' · ')),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
                        builder: (_) => HomeschoolLearnerScreen(id: str(l['id']), name: str(l['displayName'])))),
                  ),
              ]),
              const ActivityEntry(path: '/api/homeschool/audit', note: 'Changes made in this family, newest first. The owner sees everyone\'s; other members see their own.'),
            ]),
          );
        },
      );
}

/// Private school: the school, your role, and (for a guardian) your children;
/// staff get their employee record (HSP-10).
class PrivateSchoolHomeScreen extends StatelessWidget {
  const PrivateSchoolHomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Loader<(Json, List<Json>)>(
      load: () async {
        final me = obj((await api.get('/api/private-school/me'))['data']);
        // The server shows a guardian only their own linked children.
        final kids = str(me['role']) == 'guardian' ? objs((await api.get('/api/private-school/learners'))['data']) : const <Json>[];
        return (me, kids);
      },
      builder: (context, d, reload) {
        final (me, kids) = d;
        final school = obj(me['school']), guardian = str(me['role']) == 'guardian';
        return RefreshIndicator(
          onRefresh: reload,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: str(school['displayName'], 'Your school'), children: [
              Text(['Private school', contextRoles[str(me['role'])] ?? str(me['role']), if (me['campus'] is Map) str(obj(me['campus'])['name'])].join(' · ')),
              if (str(school['status']) == 'pending_verification') const Notice('This school is waiting for verification.'),
            ]),
            if (guardian)
              SectionCard(title: 'Your children', children: [
                if (kids.isEmpty) const Text('No children are linked to you here yet.'),
                for (final k in kids)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: const Icon(Icons.person_outline),
                    title: Text(str(k['displayName'])),
                    subtitle: Text([if (str(k['gradeLevel']).isNotEmpty) 'Grade ${str(k['gradeLevel'])}', statusLabel(str(k['enrollmentStatus']))].join(' · ')),
                  ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.receipt_long_outlined),
                  title: const Text('Tuition and fees'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const TuitionScreen())),
                ),
              ])
            else ...[
              const Notice('School work for staff is in EduOS on the web.'),
              PsNoticesEntry(role: str(me['role'])), // HSP-10 reminders
              EmployeeRecordsEntry(role: str(me['role'])), // HSP-10 slice 3
            ],
            const ActivityEntry(path: '/api/private-school/audit', note: 'Changes made in this school, newest first. The school administrator sees everyone\'s; others see their own.'),
          ]),
        );
      },
    );
  }
}

// ---------------------------------------------------------------------------
// AUD-01: each environment's Activity (its audit trail) on Home. Row security
// decides what each person reads (db/160, db/162): a homeschool owner and a
// private-school administrator see every change, anyone else only their own.
// A 403 hides the card. Plain words only: no ids, and the detail only where it
// is a reason someone typed.
//
// shortcut: no Remove access on the phone, because neither API lists a family's
// relationships or a school's guardian links (only the revoke routes exist) and
// the phone shows none; add it here once a GET route lists them.

/// What each kind of record is called (the resource types the routes write).
const _activityNouns = {
  'family': 'the family details', 'family_learner': 'a learner', 'family_invitation': 'an invitation', 'family_membership': 'a member',
  'family_learner_relationship': 'a person\'s access to a learner', 'family_event': 'a calendar event', 'family_course': 'a course', 'family_goal': 'a goal',
  'family_resource': 'a resource', 'family_syllabus_item': 'a syllabus item', 'family_reading': 'a reading log entry', 'family_attendance': 'attendance',
  'family_work': 'a piece of work', 'family_record': 'records', 'compliance_profile': 'the compliance plan', 'learner_transfer': 'a records transfer',
  'private_school': 'the school details', 'private_school_campus': 'a campus', 'private_school_invitation': 'an invitation', 'private_school_membership': 'a member',
  'private_school_learner': 'a learner', 'private_school_guardian_link': 'a guardian link', 'private_school_event': 'a calendar event', 'ps_application': 'an application',
  'ps_class': 'a class', 'ps_attendance': 'attendance', 'ps_report_card': 'a report card', 'ps_invoice': 'an invoice', 'ps_invoice_line': 'an invoice line',
  'ps_payment': 'a payment', 'ps_refund': 'a refund', 'ps_billing_account': 'a billing account', 'ps_payment_provider': 'a payment provider',
  'ps_reconciliation': 'a reconciliation', 'receivables_aging': 'the unpaid balances report', 'ps_message_thread': 'a conversation', 'ps_message': 'a message',
  'employee_record': 'an employee record', 'employee_credential': 'a credential', 'employee_contract': 'a contract', 'employee_step': 'an onboarding step',
  'hr_representative': 'an HR representative', 'ps_notice': 'a notice',
};

/// What each action did, before the record's name.
const _activityVerbs = {
  'add': 'added', 'add_line': 'added a line to', 'adopt': 'adopted', 'approve': 'approved', 'approve_refund': 'approved', 'archive': 'archived',
  'cancel': 'cancelled', 'change_role': 'changed the role of', 'check': 'checked', 'close': 'closed', 'complete': 'completed', 'create': 'added',
  'decline': 'declined', 'disable': 'turned off', 'end': 'ended', 'enroll': 'enrolled', 'export': 'exported', 'grade': 'graded', 'hide_message': 'hid',
  'issue': 'issued', 'open': 'opened', 'prepare': 'prepared', 'propose': 'proposed', 'publish': 'published', 'read': 'opened', 'reactivate': 'reactivated',
  'reconcile_refund': 'reconciled', 'record': 'recorded', 'record_payment': 'recorded', 'reject': 'rejected', 'reject_refund': 'rejected', 'release': 'released',
  'remove_line': 'removed a line from', 'request_refund': 'asked for', 'roster_add': 'added a learner to', 'roster_remove': 'removed a learner from',
  'schedule': 'scheduled', 'set_retention': 'set how long to keep', 'sign_off': 'signed off', 'status': 'changed the status of', 'submit': 'submitted',
  'suspend': 'suspended', 'update': 'updated', 'verify': 'verified', 'view': 'viewed', 'void': 'voided', 'withdraw': 'withdrew', 'write_line': 'wrote a line on',
};

/// Whole phrases where the verb and the name together read badly.
const _activityPhrases = {
  'invite:family_invitation': 'sent an invitation', 'invite:private_school_invitation': 'sent an invitation',
  'accept:family_invitation': 'accepted an invitation and joined', 'accept:private_school_invitation': 'accepted an invitation and joined',
  'revoke:family_invitation': 'withdrew an invitation', 'revoke:private_school_invitation': 'withdrew an invitation',
  'revoke:family_membership': 'removed a member', 'revoke:private_school_membership': 'removed a member',
  'change_role:family_membership': 'changed a member\'s role', 'change_role:private_school_membership': 'changed a member\'s role',
  'relate:family_learner_relationship': 'gave a person access to a learner', 'unrelate:family_learner_relationship': 'removed a person\'s access to a learner',
  'link:private_school_guardian_link': 'linked a guardian to a learner', 'unlink:private_school_guardian_link': 'removed a guardian\'s link to a learner',
  'delete:family_learner': 'deleted a learner\'s records', 'delete:private_school_learner': 'deleted a learner\'s records',
  'export:private_school': 'exported the school\'s records', 'register:private_school': 'registered the school',
  'request_closure:private_school': 'asked to close the school', 'name:hr_representative': 'named an HR representative',
  'remove:hr_representative': 'removed an HR representative', 'accept:learner_transfer': 'accepted a records transfer',
  'revoke:learner_transfer': 'withdrew a records transfer', 'void_record:learner_transfer': 'voided a transferred record',
  'attendance:ps_attendance': 'recorded attendance', 'create:family': 'created the family', 'verify:private_school': 'verified the school',
  'suspend:private_school': 'suspended the school', 'reactivate:private_school': 'reactivated the school', 'close:private_school': 'closed the school',
};

/// The entries whose detail is a reason a person typed (everything else holds ids or counts).
const _activityReasons = {
  'unrelate:family_learner_relationship', 'void:family_attendance', 'void:family_work', 'void:ps_invoice', 'request_closure:private_school',
  'withdraw:private_school_learner', 'hide_message:ps_message', 'revoke:learner_transfer', 'decline:learner_transfer',
};

/// One entry in plain words: "Rita Registrar linked a guardian to a learner".
String activityText(Json a) {
  final action = str(a['action']), type = str(a['resourceType']);
  final verb = _activityVerbs[action], noun = _activityNouns[type];
  final what = _activityPhrases['$action:$type'] ?? (verb != null && noun != null ? '$verb $noun' : 'changed a record');
  return '${str(a['by'], 'Someone')} $what';
}

/// The typed reason, if this entry has one; never ids or key=value text.
String? activityReason(Json a) {
  final d = str(a['detail']).trim();
  if (d.isEmpty || !_activityReasons.contains('${str(a['action'])}:${str(a['resourceType'])}')) return null;
  if (d.contains('=') || RegExp(r'[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-').hasMatch(d)) return null;
  return d;
}

List<Widget> _activityTiles(Iterable<Json> events) => [
      for (final a in events)
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const Icon(Icons.history),
          title: Text(activityText(a)),
          subtitle: Text([
            [fmtDate(a['at']), fmtTime(date(a['at']))].where((x) => x.isNotEmpty).join(' · '),
            if (activityReason(a) != null) 'Reason: ${activityReason(a)}',
          ].join('\n')),
        ),
    ];

/// The Activity card on an environment's Home: the latest few entries and the
/// rest (up to the 200 the server sends) a tap away. Hidden on a 403.
class ActivityEntry extends StatelessWidget {
  const ActivityEntry({super.key, required this.path, required this.note});

  /// '/api/homeschool/audit' or '/api/private-school/audit'.
  final String path;

  /// Who sees what here, in a line.
  final String note;

  static const _shown = 3;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return InlineLoader<List<Json>?>(
      load: () async {
        try {
          return objs((await api.get(path))['data']);
        } on ApiException catch (e) {
          if (e.status == 403) return null;
          rethrow;
        }
      },
      builder: (context, events) {
        if (events == null) return const SizedBox.shrink();
        return SectionCard(title: 'Activity', children: [
          Text(note, style: Theme.of(context).textTheme.bodySmall),
          if (events.isEmpty) const EmptyState('Nothing recorded yet. Changes made here will show in this list.'),
          ..._activityTiles(events.take(_shown)),
          if (events.length > _shown)
            FilledButton.tonalIcon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                builder: (_) => Scaffold(
                  appBar: AppBar(title: const Text('Activity')),
                  body: ListView(padding: const EdgeInsets.all(16), children: [
                    Text(note, style: Theme.of(context).textTheme.bodySmall),
                    const SizedBox(height: 8),
                    ..._activityTiles(events),
                  ]),
                ),
              )),
              icon: const Icon(Icons.history),
              label: Text('See all activity (${events.length})'),
            ),
        ]);
      },
    );
  }
}

/// The environment's calendar: the next weeks, from that environment's own route.
class EnvironmentCalendarScreen extends StatelessWidget {
  const EnvironmentCalendarScreen({super.key, required this.path});

  /// '/api/homeschool/calendar' or '/api/private-school/calendar'.
  final String path;

  @override
  Widget build(BuildContext context) => Loader<List<Json>>(
        load: () async => objs((await AppScope.read(context).api.get(path))['data']).where((e) => !boolean(e['cancelled'])).toList(),
        builder: (context, events, reload) => RefreshIndicator(
          onRefresh: reload,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            Text('Calendar', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 8),
            if (events.isEmpty) const EmptyState('Nothing on the calendar for the next few weeks.'),
            for (final e in events)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.event_outlined),
                title: Text(str(e['title'])),
                subtitle: Text([
                  fmtDay(date(e['startsAt'])),
                  if (!boolean(e['allDay'])) fmtTime(date(e['startsAt'])),
                  if (str(e['campus']).isNotEmpty) str(e['campus']),
                  statusLabel(str(e['kind'])),
                ].where((x) => x.isNotEmpty).join(' · ')),
              ),
          ]),
        ),
      );
}

// ---------------------------------------------------------------------------
// PARENT-08 (P8-2): a private-school guardian's This week, Attendance and
// Report cards. Each screen calls only the private school's routes; the
// database shows a guardian only their own children, their children's classes,
// and report cards once they're published (db/163). Staff use the web.

/// Wraps a guardian-only screen: anyone else in the school is pointed to the web.
class _GuardianOnly extends StatelessWidget {
  const _GuardianOnly({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => AppScope.read(context).me?.privateSchoolRole == 'guardian'
      ? child
      : const Center(child: Padding(padding: EdgeInsets.all(24), child: Notice('School work for staff is in EduOS on the web.')));
}

const _weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/// This week: your children's classes, by day (GET /api/private-school/schedule).
class PrivateSchoolWeekScreen extends StatelessWidget {
  const PrivateSchoolWeekScreen({super.key});

  @override
  Widget build(BuildContext context) => _GuardianOnly(
        child: Loader<List<Json>>(
          load: () async => objs((await AppScope.read(context).api.get('/api/private-school/schedule'))['data']),
          builder: (context, meetings, reload) => RefreshIndicator(
            onRefresh: reload,
            child: ListView(padding: const EdgeInsets.all(16), children: [
              Text('This week', style: Theme.of(context).textTheme.titleLarge),
              const SizedBox(height: 8),
              if (meetings.isEmpty) const EmptyState('No classes are scheduled for your children.'),
              for (var day = 1; day <= 7; day++)
                if (meetings.any((m) => integer(m['weekday']) == day))
                  SectionCard(title: _weekdays[day - 1], children: [
                    for (final m in meetings.where((m) => integer(m['weekday']) == day))
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(str(m['name'])),
                        subtitle: Text([
                          '${str(m['starts'])}–${str(m['ends'])}',
                          if (str(m['room']).isNotEmpty) str(m['room']),
                          if (str(m['subject']).isNotEmpty) str(m['subject']),
                        ].join(' · ')),
                      ),
                  ]),
            ]),
          ),
        ),
      );
}

/// Picks one of the guardian's children (GET /api/private-school/learners,
/// which lists only their own), then builds that child's view.
class _ChildPicker extends StatefulWidget {
  const _ChildPicker({required this.builder});
  final Widget Function(BuildContext context, Json child) builder;

  @override
  State<_ChildPicker> createState() => _ChildPickerState();
}

class _ChildPickerState extends State<_ChildPicker> {
  String? _id;

  @override
  Widget build(BuildContext context) => Loader<List<Json>>(
        load: () async => objs((await AppScope.read(context).api.get('/api/private-school/learners'))['data']),
        builder: (context, kids, reload) {
          if (kids.isEmpty) return const Center(child: EmptyState('No children are linked to you here yet.'));
          final pick = kids.firstWhere((k) => str(k['id']) == _id, orElse: () => kids.first);
          return Column(children: [
            if (kids.length > 1)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                child: Semantics(
                  label: 'Choose a child',
                  child: Wrap(spacing: 8, children: [
                    for (final k in kids)
                      ChoiceChip(label: Text(str(k['displayName'])), selected: str(k['id']) == str(pick['id']), onSelected: (_) => setState(() => _id = str(k['id']))),
                  ]),
                ),
              ),
            Expanded(child: KeyedSubtree(key: ValueKey(str(pick['id'])), child: widget.builder(context, pick))),
          ]);
        },
      );
}

const _marks = {'present': ('present', 'Present'), 'tardy': ('expected', 'Late'), 'absent': ('absent', 'Absent'), 'excused': ('expected', 'Excused')};

/// Attendance: a child's totals and each recorded day or class mark.
class PrivateSchoolAttendanceScreen extends StatelessWidget {
  const PrivateSchoolAttendanceScreen({super.key});

  @override
  Widget build(BuildContext context) => _GuardianOnly(
        child: _ChildPicker(
          builder: (context, child) => Loader<Json>(
            load: () async =>
                obj((await AppScope.read(context).api.get('/api/private-school/learners/${Uri.encodeComponent(str(child['id']))}/attendance'))['data']),
            builder: (context, d, reload) {
              final totals = obj(d['totals']), marks = objs(d['marks']);
              return RefreshIndicator(
                onRefresh: reload,
                child: ListView(padding: const EdgeInsets.all(16), children: [
                  SectionCard(title: '${firstName(str(child['displayName']))}\'s attendance', children: [
                    Text(['Present ${integer(totals['present'])}', 'Late ${integer(totals['tardy'])}', 'Absent ${integer(totals['absent'])}', 'Excused ${integer(totals['excused'])}']
                        .join(' · ')),
                    Text('Totals count whole-day marks.', style: Theme.of(context).textTheme.bodySmall),
                  ]),
                  if (marks.isEmpty) const EmptyState('No attendance recorded yet.'),
                  for (final m in marks)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text([fmtDay(date(m['day'])), if (str(m['class']).isNotEmpty) str(m['class']) else 'Whole day'].join(' · ')),
                      subtitle: str(m['note']).isEmpty ? null : Text(str(m['note'])),
                      trailing: StatusChip((_marks[str(m['status'])] ?? ('expected', str(m['status']))).$1, text: (_marks[str(m['status'])] ?? ('', str(m['status']))).$2),
                    ),
                ]),
              );
            },
          ),
        ),
      );
}

/// Report cards: published cards for the guardian's children (the database
/// hides drafts from guardians), each opening to its class lines.
class PrivateSchoolReportCardsScreen extends StatelessWidget {
  const PrivateSchoolReportCardsScreen({super.key});

  @override
  Widget build(BuildContext context) => _GuardianOnly(
        child: Loader<List<Json>>(
          load: () async => objs((await AppScope.read(context).api.get('/api/private-school/report-cards'))['data']),
          builder: (context, cards, reload) => RefreshIndicator(
            onRefresh: reload,
            child: ListView(padding: const EdgeInsets.all(16), children: [
              Text('Report cards', style: Theme.of(context).textTheme.titleLarge),
              const SizedBox(height: 8),
              if (cards.isEmpty) const EmptyState('No report cards have been published yet.'),
              for (final c in cards)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.description_outlined),
                  title: Text('${str(c['learner'])} · ${str(c['term'])} ${str(c['schoolYear'])}'),
                  subtitle: c['publishedAt'] == null ? null : Text('Published ${fmtDay(date(c['publishedAt']))}'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _ReportCard(id: str(c['id'])))),
                ),
            ]),
          ),
        ),
      );
}

class _ReportCard extends StatelessWidget {
  const _ReportCard({required this.id});
  final String id;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Report card')),
        body: Loader<Json>(
          load: () async => obj((await AppScope.read(context).api.get('/api/private-school/report-cards/${Uri.encodeComponent(id)}'))['data']),
          builder: (context, c, reload) => ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: '${str(c['learner'])} · ${str(c['term'])} ${str(c['schoolYear'])}', children: [
              if (str(c['comment']).isNotEmpty) Text(str(c['comment'])),
              if (c['publishedAt'] != null) Text('Published ${fmtDay(date(c['publishedAt']))}', style: Theme.of(context).textTheme.bodySmall),
            ]),
            for (final l in objs(c['lines']))
              SectionCard(title: str(l['class']), children: [
                Text('Grade: ${str(l['grade'], '—')}', style: Theme.of(context).textTheme.titleMedium),
                if (str(l['comment']).isNotEmpty) Text(str(l['comment'])),
                if (str(l['by']).isNotEmpty) Text(str(l['by']), style: Theme.of(context).textTheme.bodySmall),
              ]),
          ]),
        ),
      );
}
