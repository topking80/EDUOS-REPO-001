import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'activity_rolls_screen.dart';
import 'alerts_screen.dart';
import 'association_memberships_screen.dart';
import 'athletic_dashboard_screen.dart';
import 'championships_screen.dart';
import 'class_planner_screen.dart';
import 'class_register_screen.dart';
import 'appointments_screen.dart';
import 'class_report_screen.dart';
import 'coach_teams_screen.dart';
import 'competition_placements_screen.dart';
import 'contests_screen.dart';
import 'course_seating_screen.dart';
import 'cross_district_games_screen.dart';
import 'messages_screen.dart';
import 'officials_screen.dart';
import 'participation_report_screen.dart';
import 'question_bank_screen.dart';
import 'remote_lessons.dart';
import 'rulebooks_screen.dart';
import 'safety_board.dart';
import 'standard_resources_screen.dart';
import 'staff_pickup_screen.dart';
import 'staffing_screen.dart';
import 'state_associations_screen.dart';
import 'teacher_connections_screen.dart';
import 'teacher_reports_screen.dart';
import 'teacher_screens.dart';
import 'team_registrations_screen.dart';
import 'time_capsule/teacher_history_screen.dart';

Future<void> _open(BuildContext context, String title, Widget screen) =>
    Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => Scaffold(appBar: AppBar(title: Text(title)), body: screen),
    ));

Future<void> _act(BuildContext context, VoidCallback reload, String path, {Map<String, Object?> body = const {}, required String ok, String fail = 'Could not save. Try again.'}) async {
  try {
    await AppScope.read(context).api.post(path, body);
    if (!context.mounted) return;
    toast(context, ok);
    reload();
  } on ApiException catch (e) {
    if (!context.mounted) return;
    toast(context, e.error == 'independent_receipt_required'
        ? 'A different staff member must confirm this handoff.'
        : (e.isOffline ? 'You\'re offline. This needs a connection.' : fail));
  }
}

class _TeacherDashboardData {
  const _TeacherDashboardData({
    required this.schoolName,
    required this.date,
    required this.students,
    required this.attendanceMarkedToday,
    required this.toGrade,
    required this.openAssignments,
    required this.draftAssignments,
    required this.myOpenCases,
    required this.absences7d,
    required this.quizzesToReview,
    required this.tutoringFlagged,
    required this.historyDrafts,
    required this.courses,
    required this.scheduleToday,
    required this.upcomingEvents,
    required this.rooms,
    required this.assignedRooms,
    required this.connectedRooms,
    required this.checkinsToday,
    required this.busRidersCount,
    required this.waitingArrivals,
    required this.waitingPickup,
    required this.duties,
    required this.openTasks,
    required this.incompleteChecklists,
    required this.handoffsCount,
    required this.workItems,
    required this.unreadMessages,
    required this.announcements,
    required this.unreadNotifications,
    required this.notifications,
    required this.safetyIncidents,
    required this.pendingArrivals,
    required this.checklistItems,
    required this.recentHandoffs,
    required this.weatherPassOn,
    required this.weatherAdvisories,
    required this.activities,
    required this.attendanceDue,
    required this.bellSchedule,
  });

  final String schoolName;
  final String date;
  final int students;
  final int attendanceMarkedToday;
  final int toGrade;
  final int openAssignments;
  final int draftAssignments;
  final int myOpenCases;
  final int absences7d;
  final int quizzesToReview;
  final int tutoringFlagged;
  final int historyDrafts;
  final List<Json> courses;
  final List<Json> scheduleToday;
  final List<Json> upcomingEvents;
  final List<Json> rooms;
  final int assignedRooms;
  final int connectedRooms;
  final int checkinsToday;
  final int busRidersCount;
  final int waitingArrivals;
  final int waitingPickup;
  final List<Json> duties;
  final int openTasks;
  final int incompleteChecklists;
  final int handoffsCount;
  final List<Json> workItems;
  final int unreadMessages;
  final List<Json> announcements;
  final int unreadNotifications;
  final List<Json> notifications;
  final List<Json> safetyIncidents;
  final List<Json> pendingArrivals;
  final List<Json> checklistItems;
  final List<Json> recentHandoffs;
  final bool weatherPassOn;
  final List<Json> weatherAdvisories;
  final List<Json> activities;
  final int attendanceDue;
  final Json bellSchedule;

  factory _TeacherDashboardData.fromDashboard(Json d) {
    final school = obj(d['school']);
    final ov = obj(d['overview']);
    final cl = obj(d['classroom']);
    final tr = obj(d['transportation']);
    final wq = obj(d['workQueue']);
    final cn = obj(d['connections']);
    final al = obj(d['alerts']);
    return _TeacherDashboardData(
      schoolName: str(school['name'], 'Your school'),
      date: str(d['date']),
      students: integer(ov['students']),
      attendanceMarkedToday: integer(ov['attendanceMarkedToday']),
      toGrade: integer(wq['toGrade']),
      openAssignments: integer(wq['openAssignments']),
      draftAssignments: integer(wq['draftAssignments']),
      myOpenCases: integer(ov['myOpenCases']),
      absences7d: integer(ov['absences7d']),
      quizzesToReview: integer(wq['quizzesToReview']),
      tutoringFlagged: integer(wq['tutoringFlagged']),
      historyDrafts: integer(wq['historyDrafts']),
      courses: objs(ov['courses']),
      scheduleToday: objs(ov['scheduleToday']),
      upcomingEvents: objs(ov['upcomingEvents']),
      rooms: objs(cl['rooms']),
      assignedRooms: integer(cl['assignedRooms']),
      connectedRooms: integer(cl['connectedRooms']),
      checkinsToday: integer(cl['checkinsToday']),
      busRidersCount: integer(tr['busRidersCount']),
      waitingArrivals: integer(tr['arrivalsPending']),
      waitingPickup: integer(tr['pickupWaitingCount']),
      duties: objs(d['duties']),
      openTasks: integer(wq['openTasks']),
      incompleteChecklists: integer(wq['incompleteChecklists']),
      handoffsCount: integer(wq['pendingHandoffs']),
      workItems: objs(wq['items']),
      unreadMessages: integer(cn['unreadMessages']),
      announcements: objs(cn['recentAnnouncements']),
      unreadNotifications: integer(al['unreadNotifications']),
      notifications: objs(al['notifications']),
      safetyIncidents: objs(al['safetyIncidents']),
      pendingArrivals: objs(tr['pendingArrivals']),
      checklistItems: objs(wq['checklistItems']),
      recentHandoffs: objs(cn['recentHandoffs']),
      weatherPassOn: al['weatherPassOn'] == true,
      weatherAdvisories: al['weatherPassOn'] == true ? objs(al['weatherAdvisories']) : const [],
      activities: objs(obj(d['activities'])['items']),
      attendanceDue: integer(obj(d['activities'])['attendanceDue']),
      bellSchedule: obj(ov['bellSchedule']),
    );
  }
}

/// A single daily command center that summarizes existing teacher workflows.
/// Prefers the unified GET /api/teacher/dashboard endpoint and falls back to
/// individual permission-scoped endpoints if unavailable.
class TeacherDashboardScreen extends StatelessWidget {
  const TeacherDashboardScreen({super.key});

  Future<_TeacherDashboardData> _load(BuildContext context) async {
    final api = AppScope.read(context).api;
    Future<Map<String, Object?>?> get(String path) async {
      try {
        return await api.get(path);
      } on ApiException catch (e) {
        if (e.isUnauthorized || e.isOffline) rethrow;
        return null;
      }
    }

    // Only a server without this endpoint gets the older reads. Any other failure is shown with Retry:
    // those reads carry no alerts, so they would look like a quiet day.
    Map<String, Object?>? unified;
    try {
      unified = await api.get('/api/teacher/dashboard');
    } on ApiException catch (e) {
      if (e.status != 404) rethrow;
    }
    if (unified != null && obj(unified['data']).isNotEmpty) {
      return _TeacherDashboardData.fromDashboard(obj(unified['data']));
    }

    final results = await Future.wait([
      get('/api/home'),
      get('/api/learning/courses'),
      get('/api/my/rooms'),
      get('/api/staff-workspace'),
      get('/api/arrival/today'),
      get('/api/pickup/queue'),
      get('/api/transport/today'),
    ]);
    final home = obj(results[0]?['data']);
    final courses = objs(obj(results[1]?['data'])['courses']);
    final rooms = objs(results[2]?['data']);
    final workspace = obj(results[3]?['data']);
    final arrivals = objs(results[4]?['data']);
    final pickup = obj(results[5]?['data']);
    final riders = objs(obj(results[6]?['data'])['riders']);

    final tasks = objs(workspace['tasks']);
    final checklists = objs(workspace['checklists']);
    final handoffs = objs(workspace['handoffs']);
    final pairedRooms = rooms.where((r) => obj(r['pairing']).isNotEmpty).length;
    final openTasks = tasks.where((t) => !['done', 'completed', 'closed', 'cancelled'].contains(str(t['status']).toLowerCase())).length;
    final incompleteChecklists = checklists.where((c) => c['completed_at'] == null).length;
    final waitingArrivals = arrivals.where((a) => !['received', 'completed', 'cancelled'].contains(str(a['status']).toLowerCase())).length;
    final waitingPickup = objs(pickup['waiting']).length;

    return _TeacherDashboardData(
      schoolName: str(home['school_name'], 'Your school'),
      date: '',
      students: integer(home['students']),
      attendanceMarkedToday: 0,
      toGrade: integer(home['to_grade']),
      openAssignments: integer(home['open_assignments']),
      draftAssignments: integer(home['draft_assignments']),
      myOpenCases: integer(home['my_open_cases']),
      absences7d: integer(home['absences_7d']),
      quizzesToReview: 0,
      tutoringFlagged: 0,
      historyDrafts: 0,
      courses: courses,
      scheduleToday: const [],
      upcomingEvents: const [],
      rooms: rooms,
      assignedRooms: rooms.length,
      connectedRooms: pairedRooms,
      checkinsToday: 0,
      busRidersCount: riders.length,
      waitingArrivals: waitingArrivals,
      waitingPickup: waitingPickup,
      duties: const [],
      openTasks: openTasks,
      incompleteChecklists: incompleteChecklists,
      handoffsCount: handoffs.length,
      workItems: const [],
      unreadMessages: 0,
      announcements: const [],
      unreadNotifications: 0,
      notifications: const [],
      safetyIncidents: const [],
      pendingArrivals: arrivals.where((a) => !['received', 'completed', 'cancelled'].contains(str(a['status']).toLowerCase())).toList(),
      checklistItems: checklists.where((c) => c['completed_at'] == null).toList(),
      recentHandoffs: handoffs,
      weatherPassOn: false,
      weatherAdvisories: const [],
      activities: const [],
      attendanceDue: 0,
      bellSchedule: const {},
    );
  }

  Widget _openTarget(String target) => switch (target) {
        'grading' => const GradingScreen(),
        'copilot' => const CopilotScreen(),
        'courses' => const TeacherCoursesScreen(),
        'classes' => const ClassRegisterScreen(),
        'contributions' => const TeacherHistoryItemsScreen(),
        'messages' => const MessagesScreen(),
        'alerts' => const AlertsScreen(),
        'pickup' => const StaffPickupScreen(),
        'staffing' => const StaffingScreen(),
        _ => const TeacherConnectionsScreen(),
      };

  String _targetTitle(String target) => switch (target) {
        'grading' => 'Grading',
        'copilot' => 'Christie',
        'courses' => 'My courses',
        'classes' => 'Today in class',
        'contributions' => 'History items',
        'messages' => 'Messages',
        'alerts' => 'Alerts',
        'pickup' => 'Pick-up duty',
        'staffing' => 'Staffing',
        _ => 'School day',
      };

  @override
  Widget build(BuildContext context) => Loader<(_TeacherDashboardData, List<Json>?)>(
        load: () async {
          final remote = loadRemoteLessons(AppScope.read(context).api);
          return (await _load(context), await remote);
        },
        builder: (context, loaded, reload) {
          final (data, remote) = loaded;
          final hasAlerts = data.safetyIncidents.isNotEmpty || data.unreadNotifications > 0 || data.waitingArrivals > 0 || data.weatherAdvisories.isNotEmpty;
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Row(children: [
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('Good day', style: Theme.of(context).textTheme.titleLarge),
                  Text(data.date.isEmpty ? data.schoolName : '${data.schoolName} · ${data.date}', style: Theme.of(context).textTheme.bodyMedium),
                ])),
                IconButton(tooltip: 'Refresh dashboard', onPressed: reload, icon: const Icon(Icons.refresh)),
              ]),
              const SizedBox(height: 12),
              const StaffRolls(),
              if (hasAlerts || data.notifications.isNotEmpty)
                SectionCard(title: 'Alerts and safety', children: [
                  for (final inc in data.safetyIncidents)
                    Notice('${str(inc['kind']).toUpperCase()}${inc['is_drill'] == true ? ' (drill)' : ''}: ${str(inc['instructions'], str(inc['status']))}'),
                  if (data.weatherAdvisories.isNotEmpty) const Text('Weather advisories', style: TextStyle(fontWeight: FontWeight.w600)),
                  for (final w in data.weatherAdvisories)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.cloud_outlined),
                      title: Text(str(w['event'])),
                      subtitle: Text([str(w['headline']), str(w['instruction']), w['expires'] != null ? 'Until ${fmtDay(date(w['expires']))}, ${fmtTime(date(w['expires']))}' : ''].where((x) => x.isNotEmpty).join(' · ')),
                      trailing: StatusChip(str(w['level']) == 'warning' ? 'absent' : 'expected', text: str(w['level'], 'advisory')),
                    ),
                  if (data.waitingArrivals > 0 && data.pendingArrivals.isEmpty)
                    Notice('${data.waitingArrivals} arrival handoff(s) awaiting confirmation.'),
                  for (final n in data.notifications.take(3))
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: Icon(alertIcon(str(n['kind']))),
                      title: Text(str(n['title']), style: const TextStyle(fontWeight: FontWeight.w600)),
                      subtitle: str(n['body']).isEmpty ? null : Text(str(n['body'])),
                      trailing: n['read_at'] == null
                          ? TextButton(
                              onPressed: () => _act(context, reload, '/api/notifications/read', body: {'ids': [str(n['id'])]}, ok: 'Notification marked read.', fail: 'Could not mark the notification read.'),
                              child: const Text('Mark read'),
                            )
                          : const StatusChip('present', text: 'Read'),
                    ),
                  for (final row in data.pendingArrivals.take(5))
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.directions_bus_outlined),
                      title: Text(str(row['displayName'], str(row['display_name']))),
                      subtitle: Text([str(row['gradeLevel'], str(row['grade_level'])), str(row['method']).replaceAll('_', ' ')].where((x) => x.isNotEmpty).join(' · ')),
                      trailing: TextButton(
                        onPressed: () => _act(context, reload, '/api/arrival/handoffs/${str(row['id'])}/receive', ok: 'Student handoff confirmed. Record first attendance in Classes.', fail: 'Could not confirm the handoff.'),
                        child: const Text('Confirm handoff'),
                      ),
                    ),
                  Wrap(spacing: 8, runSpacing: 8, children: [
                    if (data.unreadNotifications > 0)
                      OutlinedButton.icon(
                        onPressed: () => _act(context, reload, '/api/notifications/read', ok: 'All notifications marked read.', fail: 'Could not mark notifications read.'),
                        icon: const Icon(Icons.done_all),
                        label: const Text('Mark all read'),
                      ),
                    OutlinedButton.icon(
                      onPressed: () => _open(context, 'Alerts', const AlertsScreen()),
                      icon: const Icon(Icons.notifications_none),
                      label: Text('Alerts (${data.unreadNotifications})'),
                    ),
                    OutlinedButton.icon(
                      onPressed: () => _open(context, 'Safety', const SafetyCenterScreen(embedded: true)),
                      icon: const Icon(Icons.shield_outlined),
                      label: const Text('Safety status'),
                    ),
                  ]),
                ]),
              if (remote == null || remote.isNotEmpty) RemoteLessonsCard(remote, learner: false, onChanged: reload),
              SectionCard(title: 'Your day at a glance', children: [
                LayoutBuilder(builder: (context, constraints) {
                  final columns = constraints.maxWidth >= 560 ? 4 : 2;
                  const gap = 8.0;
                  final tileWidth =
                      (constraints.maxWidth - gap * (columns - 1)) / columns;
                  return Wrap(
                    spacing: gap,
                    runSpacing: 12,
                    children: [
                      for (final tile in [
                        StatTile(data.students, 'Learners'),
                        StatTile(data.toGrade, 'To grade', warnWhenPositive: true),
                        StatTile(data.waitingArrivals, 'Arrivals', warnWhenPositive: true),
                        StatTile(data.waitingPickup, 'Pick-up queue', warnWhenPositive: true),
                      ])
                        SizedBox(width: tileWidth, child: tile),
                    ],
                  );
                }),
                if (data.students > 0)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text('Attendance marked today: ${data.attendanceMarkedToday}/${data.students}', style: Theme.of(context).textTheme.bodySmall),
                  ),
                if (data.myOpenCases > 0)
                  Notice('${data.myOpenCases} student support case(s) need follow-up.'),
                if (data.absences7d > 0)
                  Notice('${data.absences7d} absence event(s) across your roster in the last seven days.'),
                if (data.scheduleToday.isNotEmpty) ...[
                  const Divider(),
                  const Text('Today\'s schedule', style: TextStyle(fontWeight: FontWeight.w600)),
                  for (final s in data.scheduleToday)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text('${str(s['starts'])}–${str(s['ends'])} · ${str(s['label'])}'),
                      subtitle: Text(str(s['room'])),
                      trailing: s['now'] == true ? const StatusChip('current', text: 'Now') : null,
                    ),
                ],
                if (data.bellSchedule.isNotEmpty) ...[
                  const Divider(),
                  Text('Bell: ${str(data.bellSchedule['name'], 'School day')}', style: const TextStyle(fontWeight: FontWeight.w600)),
                  for (final p in objs(data.bellSchedule['periods']))
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text('${str(p['starts'])}–${str(p['ends'])} · ${str(p['label'])}'),
                      subtitle: Text(str(p['kind'])),
                    ),
                ],
                if (data.upcomingEvents.isNotEmpty) ...[
                  const Divider(),
                  const Text('Upcoming events', style: TextStyle(fontWeight: FontWeight.w600)),
                  for (final e in data.upcomingEvents)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.event_outlined),
                      title: Text(str(e['title'])),
                      subtitle: str(e['venue']).isEmpty ? null : Text(str(e['venue'])),
                    ),
                ],
              ]),
              SectionCard(title: 'Classroom operations', children: [
                Row(children: [
                  Expanded(child: StatTile(data.assignedRooms, 'Assigned rooms')),
                  Expanded(child: StatTile(data.connectedRooms, 'Connected rooms')),
                  Expanded(child: StatTile(data.courses.length, 'Courses')),
                ]),
                if (data.checkinsToday > 0)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text('Room check-ins today: ${data.checkinsToday}', style: Theme.of(context).textTheme.bodySmall),
                  ),
                for (final r in data.rooms.take(4))
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    leading: Icon(r['paired'] == true ? Icons.cast_connected : Icons.meeting_room_outlined),
                    title: Text(str(r['name'])),
                    subtitle: Text('${integer(r['deviceCount'])} device(s)${r['controller'] != null ? ' · ${str(r['controller'])}' : ''}'),
                    trailing: r['paired'] == true ? const StatusChip('current', text: 'Paired') : null,
                  ),
                for (final c in data.courses)
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    leading: const Icon(Icons.event_seat_outlined),
                    title: Text(str(c['title'])),
                    subtitle: Text('${integer(c['students'])} learner(s) · ${integer(c['seatedCount'])} seated'),
                    trailing: TextButton(
                      onPressed: () => CourseSeatingScreen.open(context, courseId: str(c['id']), title: 'Seats · ${str(c['title'])}'),
                      child: const Text('Seats'),
                    ),
                  ),
                const SizedBox(height: 8),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  FilledButton.icon(
                    onPressed: () => _open(context, 'Today in class', const ClassRegisterScreen()),
                    icon: const Icon(Icons.fact_check_outlined),
                    label: const Text('Open class register'),
                  ),
                  OutlinedButton.icon(
                    onPressed: () => _open(context, 'School day', const TeacherConnectionsScreen()),
                    icon: const Icon(Icons.tv_outlined),
                    label: const Text('Room controls'),
                  ),
                  OutlinedButton.icon(
                    onPressed: () => _open(context, 'Report a problem', const TeacherReportsScreen()),
                    icon: const Icon(Icons.report_outlined),
                    label: const Text('Report a problem'),
                  ),
                  OutlinedButton.icon(
                    onPressed: () => _open(context, 'Class report', const ClassReportScreen()),
                    icon: const Icon(Icons.summarize_outlined),
                    label: const Text('Class report'),
                  ),
                  OutlinedButton.icon(
                    onPressed: () => _open(context, 'Appointments', const AppointmentsScreen()),
                    icon: const Icon(Icons.event_available_outlined),
                    label: const Text('Appointments'),
                  ),
                ]),
              ]),
              if (data.activities.isNotEmpty)
                SectionCard(title: 'My clubs and teams', children: [
                  StatTile(data.attendanceDue, 'Attendance due', warnWhenPositive: true),
                  for (final a in data.activities)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text(str(a['title'])),
                      subtitle: Text([
                        str(a['role']) == 'coach' ? 'Coach' : 'Advisor',
                        if (obj(a['nextEvent']).isNotEmpty) 'next: ${str(obj(a['nextEvent'])['title'])}',
                        if (integer(a['attendanceDue']) > 0) '${integer(a['attendanceDue'])} to mark',
                      ].join(' · ')),
                    ),
                  OutlinedButton.icon(
                    onPressed: () => _open(context, 'My teams', const CoachTeamsScreen()),
                    icon: const Icon(Icons.emoji_events_outlined),
                    label: const Text('Clubs & Sports'),
                  ),
                ]),
              SectionCard(title: 'Teaching and grading', children: [
                Row(children: [
                  Expanded(child: StatTile(data.openAssignments, 'Published assignments')),
                  Expanded(child: StatTile(data.draftAssignments, 'Drafts')),
                  Expanded(child: StatTile(data.toGrade, 'To grade', warnWhenPositive: true)),
                ]),
                if (data.quizzesToReview > 0 || data.tutoringFlagged > 0 || data.historyDrafts > 0)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(
                      '${data.quizzesToReview} quiz review(s) · ${data.tutoringFlagged} Christie flag(s) · ${data.historyDrafts} history draft(s)',
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ),
                const SizedBox(height: 8),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  OutlinedButton.icon(onPressed: () => _open(context, 'My courses', const TeacherCoursesScreen()), icon: const Icon(Icons.school_outlined), label: const Text('Courses')),
                  OutlinedButton.icon(onPressed: () => _open(context, 'Grading', const GradingScreen()), icon: const Icon(Icons.check_circle_outline), label: const Text('Grading')),
                  OutlinedButton.icon(onPressed: () => _open(context, 'Lesson planner', const ClassPlannerScreen()), icon: const Icon(Icons.event_note_outlined), label: const Text('Planner')),
                  OutlinedButton.icon(onPressed: () => _open(context, 'Christie', const CopilotScreen()), icon: const Icon(Icons.auto_awesome), label: const Text('Christie')),
                ]),
              ]),
              SectionCard(title: 'School-day coordination', children: [
                Row(children: [
                  Expanded(child: StatTile(data.busRidersCount, 'Bus riders')),
                  Expanded(child: StatTile(data.waitingArrivals, 'Awaiting handoff', warnWhenPositive: true)),
                  Expanded(child: StatTile(data.waitingPickup, 'Waiting pick-up', warnWhenPositive: true)),
                ]),
                const SizedBox(height: 8),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  FilledButton.tonalIcon(
                    onPressed: () => _open(context, 'School day', const TeacherConnectionsScreen()),
                    icon: const Icon(Icons.hub_outlined),
                    label: const Text('Open school-day workspace'),
                  ),
                  OutlinedButton.icon(
                    onPressed: () => _open(context, 'Pick-up duty', const StaffPickupScreen()),
                    icon: const Icon(Icons.directions_car_outlined),
                    label: const Text('Pick-up passes'),
                  ),
                ]),
              ]),
              SectionCard(title: 'Staff work queue', children: [
                Row(children: [
                  Expanded(child: StatTile(data.openTasks, 'Open tasks', warnWhenPositive: true)),
                  Expanded(child: StatTile(data.incompleteChecklists, 'Checklist items', warnWhenPositive: true)),
                  Expanded(child: StatTile(data.handoffsCount, 'Staff handoffs', warnWhenPositive: true)),
                ]),
                for (final item in data.workItems.take(5))
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    title: Text(str(item['title']), style: const TextStyle(fontWeight: FontWeight.w600)),
                    subtitle: Text(str(item['detail'])),
                    trailing: TextButton(
                      onPressed: () => _open(context, _targetTitle(str(item['target'])), _openTarget(str(item['target']))),
                      child: const Text('Open'),
                    ),
                  ),
                for (final item in data.checklistItems.take(5))
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    title: Text(str(item['label'])),
                    subtitle: Text(str(item['title'])),
                    trailing: TextButton(
                      onPressed: () => _act(context, reload, '/api/staff-workspace/checklists/${str(item['itemId'], str(item['item_id']))}/complete', ok: 'Checklist item completed.', fail: 'Could not complete that checklist item.'),
                      child: const Text('Complete'),
                    ),
                  ),
                for (final duty in data.duties)
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    leading: const Icon(Icons.assignment_turned_in_outlined),
                    title: Text(str(duty['label'])),
                    subtitle: Text('${integer(duty['shiftsToday'])} shift(s) · ${integer(duty['checklistsCompleted'])}/${integer(duty['checklistsTotal'])} checklist · ${integer(duty['openTasks'])} task(s)'),
                    onTap: () => _open(context, 'School day', const TeacherConnectionsScreen()),
                  ),
                Text('Library, lunchroom, transport and general staff work stay in their dedicated domain dashboards.', style: Theme.of(context).textTheme.bodySmall),
              ]),
              SectionCard(title: 'Stay connected', children: [
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.chat_bubble_outline),
                  title: const Text('Messages and staff updates'),
                  subtitle: Text(data.unreadMessages > 0
                      ? '${data.unreadMessages} unread conversation message(s)'
                      : 'Open your secure school conversations'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => _open(context, 'Messages', const MessagesScreen()),
                ),
                for (final row in data.recentHandoffs.take(5))
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    leading: const Icon(Icons.assignment_ind_outlined),
                    title: Text(str(row['summary'])),
                    subtitle: Text([str(row['domain']).replaceAll('_', ' '), str(row['next_action'])].where((x) => x.isNotEmpty).join(' · ')),
                    // The server refuses an acknowledgement from the person who left the handoff.
                    trailing: row['acknowledged_at'] == null
                        ? row['from_user_id'] == AppScope.read(context).me?.userId
                            ? const StatusChip('expected', text: 'Left by you')
                            : TextButton(
                                onPressed: () => _act(context, reload, '/api/staff-workspace/handoffs/${str(row['id'])}/acknowledge', ok: 'Handoff acknowledged.', fail: 'Could not acknowledge the handoff.'),
                                child: const Text('Acknowledge'),
                              )
                        : const StatusChip('present', text: 'Acknowledged'),
                  ),
                for (final ann in data.announcements.take(2))
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    leading: const Icon(Icons.campaign_outlined),
                    title: Text(str(ann['title'])),
                    subtitle: Text(str(ann['body'])),
                  ),
                OutlinedButton.icon(
                  onPressed: () => _open(context, 'Staffing', const StaffingScreen()),
                  icon: const Icon(Icons.groups_outlined),
                  label: const Text('Staffing & shifts'),
                ),
              ]),
              const AssociationMembershipsEntry(),
              const CompetitionPlacementsEntry(),
              const RulebooksEntry(),
              const OfficialsEntry(),
              const TeamRegistrationsEntry(),
              const ContestsEntry(),
              const ChampionshipsEntry(),
              const ParticipationReportEntry(),
              const StandardResourcesEntry(),
              const QuestionBankEntry(),
              // ATH-14: last, so the athletics entries above keep their place in the list.
              const AthleticDashboardEntry(),
              const CrossDistrictGamesEntry(),
              // ATH-13: the school's athletic director reads its notices; a coach only a suspension naming them.
              const AssociationNoticesEntry(),
            ],
          );
        },
      );
}
