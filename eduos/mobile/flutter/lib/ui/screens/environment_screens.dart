import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../profile_switcher.dart';
import '../widgets.dart';
import 'homeschool_learner_screen.dart';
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
              ])
            else ...[
              const Notice('School work for staff is in EduOS on the web.'),
              EmployeeRecordsEntry(role: str(me['role'])), // HSP-10 slice 3
            ],
          ]),
        );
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
