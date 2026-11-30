import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../profile_switcher.dart';
import '../widgets.dart';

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
                  ),
              ]),
            ]),
          );
        },
      );
}

/// Private school: the school, your role, and (for a guardian) your children.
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
            else
              const Notice('School work for staff is in EduOS on the web.'),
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
