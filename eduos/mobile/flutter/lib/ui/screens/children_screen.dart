import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'appointments_screen.dart';
import 'student_photo.dart';
import 'family_enrollment_screen.dart';
import 'emergency_contact_check.dart';
import 'health_office_screen.dart';
import 'principal_apps_screen.dart';
import 'tickets_screen.dart';

class ChildCardData {
  const ChildCardData(this.child, this.days, this.ride, [this.toAcknowledge = const []]);
  final ChildSummary child;
  final List<AttendanceDay> days;
  final Rider? ride;

  /// Parent App phase 6: absences and late arrivals waiting for the family
  /// ({id, event_date, status}); each is acknowledged with
  /// POST /api/attendance/:id/acknowledge.
  final List<Json> toAcknowledge;
}

/// Parent home: one card per linked child with attendance, work due and the
/// bus status (GET /api/home, /api/family/children/:id/summary, /api/transport/today).
class ChildrenScreen extends StatelessWidget {
  const ChildrenScreen({super.key, this.onOpenArrival, this.onOpenTab});

  final VoidCallback? onOpenArrival;

  /// Parent App phase 2: opens another tab (Grades, Schedule) on this child.
  final void Function(String tab)? onOpenTab;

  static Future<List<ChildCardData>> load(ApiClient api, {DateTime? now}) async {
    final results = await Future.wait([api.get('/api/home'), _optional(() => api.get('/api/transport/today'))]);
    final kids = objs(obj(results[0]?['data'])['children']).map(ChildSummary.fromJson).toList();
    final riders = objs(obj(results[1]?['data'])['riders']).map(Rider.fromJson).toList();
    final direction = (now ?? DateTime.now()).hour < 12 ? 'am' : 'pm';
    return Future.wait(kids.map((k) async {
      final summary = await _optional(() => api.get('/api/family/children/${k.id}/summary'));
      final days = objs(summary?['attendance']).map(AttendanceDay.fromJson).take(5).toList();
      final mine = riders.where((r) => r.studentId == k.id).toList();
      final ride = mine.where((r) => r.direction == direction).firstOrNull ?? mine.firstOrNull;
      return ChildCardData(k, days, ride, objs(summary?['toAcknowledge']));
    }));
  }

  static Future<Map<String, Object?>?> _optional(Future<Map<String, Object?>> Function() call) async {
    try {
      return await call();
    } on ApiException catch (e) {
      if (e.isUnauthorized) rethrow;
      return null;
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    return Loader<List<ChildCardData>>(
      load: () => load(app.api),
      builder: (context, cards, reload) => ListView(
        padding: const EdgeInsets.all(16),
        children: cards.isEmpty
            ? [const EmptyState('No children are linked to your account yet.'), const EnrollmentEntry(), const AppsCard(webPath: '/app/#/children')]
            : [
                const MissingAlerts(),
                for (final c in cards) _ChildCard(c, onOpenArrival: onOpenArrival, onOpenTab: onOpenTab, onChanged: reload),
                const EnrollmentEntry(),
                // APP-02: meetings between this family and their children's teachers.
                SectionCard(title: 'Teacher appointments', children: [
                  const Text('Book a time with your child\'s teacher and see your bookings.'),
                  const SizedBox(height: 8),
                  OutlinedButton.icon(
                    onPressed: () => AppointmentsScreen.open(context),
                    icon: const Icon(Icons.event_available_outlined),
                    label: const Text('Appointments'),
                  ),
                ]),
                // 37.7.0: school event tickets (sandbox payments, receipts).
                SectionCard(title: 'Event tickets', children: [
                  const Text('Tickets for games and school events, and your receipts.'),
                  const SizedBox(height: 8),
                  OutlinedButton.icon(
                    onPressed: () => TicketsScreen.open(context),
                    icon: const Icon(Icons.confirmation_number_outlined),
                    label: const Text('Tickets & receipts'),
                  ),
                ]),
                // APP-02: the school apps a parent can open, as the web's Children view.
                const AppsCard(webPath: '/app/#/children'),
              ],
      ),
    );
  }
}

const _replies = {'with_me': 'They\'re with me', 'on_the_way': 'They\'re on the way', 'unknown_whereabouts': 'I don\'t know where they are'};

/// OPS-11: a child not checked in at a program or trip today; the parent answers
/// (GET /api/activity-alerts, POST /api/activity-alerts/:id/reply). Never queued offline.
class MissingAlerts extends StatefulWidget {
  const MissingAlerts({super.key});

  @override
  State<MissingAlerts> createState() => _MissingAlertsState();
}

class _MissingAlertsState extends State<MissingAlerts> {
  List<Json> _alerts = const [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final res = await ChildrenScreen._optional(() => AppScope.read(context).api.get('/api/activity-alerts'));
    if (mounted) setState(() => _alerts = objs(res?['data']));
  }

  Future<void> _reply(String id, String status) async {
    try {
      await AppScope.read(context).api.post('/api/activity-alerts/${Uri.encodeComponent(id)}/reply', {'status': status});
      if (!mounted) return;
      toast(context, 'Sent to the school.');
      await _load();
    } on ApiException {
      if (mounted) toast(context, 'Couldn\'t send that. Call the school.');
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_alerts.isEmpty) return const SizedBox.shrink();
    return SectionCard(title: 'Please answer', children: [
      const Text('If you don\'t know where your child is, call the school now. In an emergency call 911.'),
      for (final a in _alerts) ...[
        const SizedBox(height: 12),
        Text('${str(a['studentName'])} hasn\'t checked in at ${str(a['activityTitle'])}.'
            '${a['parentStatus'] == null ? '' : ' You answered: ${_replies[a['parentStatus']]}.'}'),
        Wrap(spacing: 8, children: [
          for (final r in _replies.entries) OutlinedButton(onPressed: () => _reply(str(a['id']), r.key), child: Text(r.value)),
        ]),
      ],
    ]);
  }
}

class _ChildCard extends StatelessWidget {
  const _ChildCard(this.data, {this.onOpenArrival, this.onOpenTab, this.onChanged});
  final ChildCardData data;
  final VoidCallback? onOpenArrival;
  final void Function(String tab)? onOpenTab;
  final Future<void> Function()? onChanged;

  /// Grades and Schedule open on this child: the choice they share is set first.
  void _open(BuildContext context, String tab) {
    AppScope.read(context).familyChild.value = data.child.id;
    onOpenTab!(tab);
  }

  @override
  Widget build(BuildContext context) {
    final k = data.child, ride = data.ride;
    return SectionCard(children: [
      Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Semantics(header: true, child: Text(k.name, style: Theme.of(context).textTheme.titleLarge)),
            Text('Grade ${k.grade} · ${k.schoolName}', style: Theme.of(context).textTheme.bodySmall),
          ]),
        ),
        if (ride != null) StatusChip(ride.status),
      ]),
      const SizedBox(height: 12),
      Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: [
        Expanded(child: StatTile(k.absences30d, 'absences (30 days)', warnWhenPositive: true)),
        Expanded(child: StatTile(k.due7d, 'due this week')),
        Expanded(child: StatTile(k.overdue, 'overdue', warnWhenPositive: true)),
        Expanded(child: StatTile(k.toAcknowledge, 'to acknowledge', warnWhenPositive: true)),
      ]),
      if (data.days.isNotEmpty) ...[
        const SizedBox(height: 12),
        Text('Recent attendance', style: Theme.of(context).textTheme.titleSmall),
        const SizedBox(height: 6),
        Wrap(spacing: 6, runSpacing: 6, children: [
          for (final d in data.days) StatusChip(d.status, text: '${fmtDay(d.day)}: ${statusLabel(d.status)}'),
        ]),
      ],
      if (onOpenTab != null) ...[
        const SizedBox(height: 12),
        Wrap(spacing: 8, runSpacing: 8, children: [
          OutlinedButton.icon(
            onPressed: () => _open(context, 'progress'),
            icon: const Icon(Icons.grading_outlined),
            label: Text('${firstName(k.name)}\'s grades'),
          ),
          OutlinedButton.icon(
            onPressed: () => _open(context, 'schedule'),
            icon: const Icon(Icons.calendar_today_outlined),
            label: Text('${firstName(k.name)}\'s schedule'),
          ),
        ]),
      ],
      if (data.toAcknowledge.isNotEmpty) _ToAcknowledge(name: firstName(k.name), events: data.toAcknowledge, onChanged: onChanged),
      FamilyPhotoBlock(studentId: k.id, name: k.name), // PHOTO-01
      FamilyHealthVisits(studentId: k.id), // HO-01
      FamilyCarePlans(studentId: k.id), // HO-02
      FamilyEmergencyAccess(studentId: k.id), // HO-03
      EmergencyContactCheck(studentId: k.id, name: k.name, verify: false), // SAFE-08
      if (ride != null) ...[
        const SizedBox(height: 12),
        OutlinedButton.icon(
          onPressed: onOpenArrival,
          icon: const Icon(Icons.directions_bus),
          label: Text('Bus: ${statusLabel(ride.status)}'),
        ),
      ],
    ]);
  }
}

/// Absences and late arrivals the school is waiting for the family to see.
/// Acknowledging says "we've seen this"; it doesn't excuse or change the record.
/// Never queued offline: it needs the server to confirm.
class _ToAcknowledge extends StatefulWidget {
  const _ToAcknowledge({required this.name, required this.events, this.onChanged});
  final String name;
  final List<Json> events;
  final Future<void> Function()? onChanged;

  @override
  State<_ToAcknowledge> createState() => _ToAcknowledgeState();
}

class _ToAcknowledgeState extends State<_ToAcknowledge> {
  final _busy = <String>{};

  Future<void> _ack(Json e) async {
    final id = str(e['id']);
    setState(() => _busy.add(id));
    try {
      await AppScope.read(context).api.post('/api/attendance/${Uri.encodeComponent(id)}/acknowledge', const {});
      if (!mounted) return;
      toast(context, 'Acknowledged.');
      await widget.onChanged?.call();
    } on ApiException catch (err) {
      if (mounted) toast(context, err.isOffline ? 'You\'re offline. Connect to acknowledge.' : 'Couldn\'t acknowledge that. Please try again.');
    } finally {
      if (mounted) setState(() => _busy.remove(id));
    }
  }

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const SizedBox(height: 12),
        Text('Waiting for you', style: Theme.of(context).textTheme.titleSmall),
        Text('Let the school know you\'ve seen ${widget.name}\'s absences and late arrivals. This doesn\'t excuse them or change the record.',
            style: Theme.of(context).textTheme.bodySmall),
        for (final e in widget.events)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text('${statusLabel(str(e['status']))} · ${fmtDay(date(e['event_date']))}'),
            trailing: OutlinedButton(
              onPressed: _busy.contains(str(e['id'])) ? null : () => _ack(e),
              child: const Text('Acknowledge'),
            ),
          ),
      ]);
}
