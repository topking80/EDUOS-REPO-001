import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const attendanceLabels = {
  'present': 'Present',
  'late': 'Late',
  'excused': 'Excused',
  'absent': 'Absent',
};

const physicalLabels = {
  'cleared': ('present', 'Physical on file'),
  'expiring': ('expected', 'Physical expiring'),
  'expired': ('absent', 'Physical expired'),
  'missing': ('absent', 'No physical on file'),
  // ATH-07 slice 4: an open return-to-play hold, shown to every role without a reason.
  'not_cleared': ('absent', 'Not cleared'),
};

/// Coach/advisor attendance for one meeting, practice or game (db/152).
class ActivityAttendanceScreen extends StatefulWidget {
  const ActivityAttendanceScreen({super.key, required this.eventId, required this.title});
  final String eventId;
  final String title;

  static Future<void> open(BuildContext context, {required String eventId, required String title}) =>
      Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: Text(title)), body: ActivityAttendanceScreen(eventId: eventId, title: title)),
      ));

  @override
  State<ActivityAttendanceScreen> createState() => _ActivityAttendanceScreenState();
}

class _ActivityAttendanceScreenState extends State<ActivityAttendanceScreen> {
  final _picks = <String, String>{};

  @override
  Widget build(BuildContext context) => Loader<Json>(
        load: () async => obj((await AppScope.read(context).api.get('/api/events/${widget.eventId}/attendance'))['data']),
        builder: (context, d, reload) {
          final students = objs(d['students']);
          String? current(Json s) {
            final id = str(s['studentId']);
            if (_picks.containsKey(id)) return _picks[id];
            final status = str(s['status']);
            return status.isEmpty ? null : status;
          }
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text('${integer(d['unmarked'])} not marked yet', style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 8),
            if (students.isEmpty) const EmptyState('No one is on this activity yet.'),
            for (final s in students)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(s['name'])),
                subtitle: Text('Grade ${str(s['grade'])}'),
                trailing: DropdownButton<String>(
                  key: Key('attendance-status-${str(s['studentId'])}'),
                  value: current(s),
                  hint: const Text('Mark'),
                  items: [
                    for (final e in attendanceLabels.entries) DropdownMenuItem(value: e.key, child: Text(e.value)),
                  ],
                  onChanged: (v) => setState(() {
                    if (v == null) {
                      _picks.remove(str(s['studentId']));
                    } else {
                      _picks[str(s['studentId'])] = v;
                    }
                  }),
                ),
              ),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: students.every((s) => current(s) == null)
                  ? null
                  : () async {
                      final marks = [
                        for (final s in students)
                          if (current(s) != null) {'studentId': str(s['studentId']), 'status': current(s)},
                      ];
                      try {
                        await AppScope.read(context).api.put('/api/events/${widget.eventId}/attendance', {
                          'marks': marks,
                        });
                        if (!context.mounted) return;
                        toast(context, 'Attendance saved.');
                        _picks.clear();
                        reload();
                      } on ApiException catch (e) {
                        if (!context.mounted) return;
                        toast(context, switch (e.error) {
                          'event_not_started' => 'Attendance opens when the event starts.',
                          'event_cancelled' => 'This event was cancelled.',
                          _ when e.isOffline => 'You\'re offline. Connect to save attendance.',
                          _ => 'Couldn\'t save attendance.',
                        });
                      }
                    },
              child: const Text('Save attendance'),
            ),
          ]);
        },
      );
}

const _offline = 'You\'re offline. Nothing was saved.';

/// One team's physicals (db/152, ATH-07). Coaches, nurses and trainers see
/// Cleared, Not cleared or the expiry, never a reason. A [coach] of this team
/// can mark an athlete "Removed from play" and nothing else; the nurse and
/// trainer open an athlete's return-to-play holds. Writes are never queued.
class ActivityPhysicalsScreen extends StatelessWidget {
  const ActivityPhysicalsScreen({super.key, required this.activityId, required this.title, this.coach = false});
  final String activityId;
  final String title;
  final bool coach;

  static Future<void> open(BuildContext context, {required String activityId, required String title, bool coach = false}) =>
      Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(
            appBar: AppBar(title: Text('Physicals · $title')), body: ActivityPhysicalsScreen(activityId: activityId, title: title, coach: coach)),
      ));

  Future<void> _removed(BuildContext context, Json s, Future<void> Function() reload) async {
    final name = str(s['name']);
    // A mark can't be undone by the coach: only the nurse or trainer lifts it, with a clinician's note.
    if (!await confirm(context,
        title: 'Remove $name from play?', text: 'Only the school nurse or athletic trainer can clear them again.', action: 'Removed from play', danger: true)) {
      return;
    }
    if (!context.mounted) return;
    try {
      await AppScope.read(context).api.post('/api/students/${Uri.encodeComponent(str(s['studentId']))}/return-to-play', {'reason': 'removed_by_coach'});
      if (!context.mounted) return;
      toast(context, '$name is not cleared to play until the nurse or athletic trainer checks.');
      await reload();
    } on ApiException catch (e) {
      if (!context.mounted) return;
      toast(context, e.isOffline ? _offline : e.error == 'hold_open' ? 'Already marked.' : 'Couldn\'t mark this athlete.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final recorder = const {'nurse', 'athletic_trainer'}.contains(AppScope.read(context).me?.role);
    return Loader<Json>(
      load: () async => obj((await AppScope.read(context).api.get('/api/activities/${Uri.encodeComponent(activityId)}/physicals'))['data']),
      builder: (context, d, reload) {
        final students = objs(d['students']);
        final summary = obj(d['summary']);
        final held = integer(summary['not_cleared']);
        return ListView(padding: const EdgeInsets.all(16), children: [
          Text(
              '${integer(summary['cleared'])} on file · ${integer(summary['expiring'])} expiring · ${integer(summary['expired'])} expired · ${integer(summary['missing'])} missing'
              '${held > 0 ? ' · $held not cleared' : ''}. Dates only; no medical details are kept.',
              style: Theme.of(context).textTheme.bodySmall),
          if (recorder)
            const Notice('Open an athlete to place a return-to-play hold or record a step. Record dates, upload forms and lift holds on the web.'),
          const SizedBox(height: 8),
          if (students.isEmpty) const EmptyState('No one is on the active roster yet.'),
          for (final s in students) ...[
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(str(s['name'])),
              subtitle: str(s['expiresOn']).isEmpty ? null : Text('${str(s['status']) == 'expired' ? 'Expired' : 'Expires'} on ${fmtDate(s['expiresOn'])}'),
              trailing: () {
                final chip = physicalLabels[str(s['status'])];
                return chip == null ? null : StatusChip(chip.$1, text: chip.$2);
              }(),
              onTap: recorder
                  ? () async {
                      await ReturnToPlayScreen.open(context, studentId: str(s['studentId']), name: str(s['name']));
                      await reload();
                    }
                  : null,
            ),
            if (coach && !recorder && str(s['status']) != 'not_cleared')
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton(
                  onPressed: () => _removed(context, s, reload),
                  child: Text('Removed from play', semanticsLabel: 'Removed from play: ${str(s['name'])}'),
                ),
              ),
          ],
        ]);
      },
    );
  }
}

/// ATH-07 slice 5: the nurse's and trainer's own school's sports teams
/// (GET /api/sports/physical-teams), each opening its physicals list.
class PhysicalTeamsSection extends StatelessWidget {
  const PhysicalTeamsSection({super.key});

  @override
  Widget build(BuildContext context) => InlineLoader<List<Json>>(
        load: () async => objs((await AppScope.read(context).api.get('/api/sports/physical-teams'))['data']),
        builder: (context, teams) => SectionCard(title: 'Sports physicals and return to play', children: [
          Text('Each published team\'s physicals. Open an athlete to place a return-to-play hold or record a step.',
              style: Theme.of(context).textTheme.bodySmall),
          if (teams.isEmpty) const EmptyState('No published sports teams.'),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final t in teams)
              OutlinedButton(
                onPressed: () => ActivityPhysicalsScreen.open(context, activityId: str(t['id']), title: str(t['title'])),
                child: Text(str(t['title']), semanticsLabel: '${str(t['title'])} physicals'),
              ),
          ]),
        ]),
      );
}

const rtpReasons = {'injury': 'Injury', 'concussion': 'Concussion', 'illness': 'Illness', 'removed_by_coach': 'Removed from play by a coach'};
const _rtpRefused = {
  'hold_open': 'A hold for this reason is already open.',
  'one_step_a_day': 'Only one step a day. Pick a later date.',
  'invalid_step_date': 'Pick a date from the day the hold started to today.',
  'steps_complete': 'Every step is already recorded.',
  'hold_not_found': 'This hold isn\'t open to you any more. Pull down to refresh.',
};

/// ATH-07 slice 5: one athlete's return-to-play holds, for the nurse and the
/// athletic trainer only (GET /api/students/:id/return-to-play; every read is
/// logged). Place a hold (injury, concussion, illness) and record the next
/// concussion step with its date. Lifting needs the clinician's note, a file,
/// so it stays on the web. Nothing is cached or queued offline.
class ReturnToPlayScreen extends StatefulWidget {
  const ReturnToPlayScreen({super.key, required this.studentId, required this.name});
  final String studentId;
  final String name;

  static Future<void> open(BuildContext context, {required String studentId, required String name}) =>
      Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: Text('Return to play · $name')), body: ReturnToPlayScreen(studentId: studentId, name: name)),
      ));

  @override
  State<ReturnToPlayScreen> createState() => _ReturnToPlayScreenState();
}

class _ReturnToPlayScreenState extends State<ReturnToPlayScreen> {
  Key _key = UniqueKey();
  String _reason = 'injury';
  final _day = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _day.dispose();
    super.dispose();
  }

  /// Runs one write; [call] returns what to say once it's saved.
  Future<void> _write(Future<String> Function() call, String failed) async {
    setState(() {
      _busy = true;
    });
    try {
      final done = await call();
      if (!mounted) return;
      toast(context, done);
      _day.clear();
      setState(() {
        _key = UniqueKey();
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.isOffline ? _offline : _rtpRefused[e.error] ?? failed);
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
        });
      }
    }
  }

  void _place() => _write(() async {
        await AppScope.read(context).api.post('/api/students/${Uri.encodeComponent(widget.studentId)}/return-to-play', {'reason': _reason});
        return 'Hold placed. Not cleared to play.';
      }, 'Couldn\'t place the hold.');

  void _step(Json hold) {
    final day = _day.text.trim();
    if (!RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(day) || DateTime.tryParse(day) == null) {
      toast(context, 'Enter the date as YYYY-MM-DD.');
      return;
    }
    _write(() async {
      final r = obj((await AppScope.read(context).api.post('/api/return-to-play/${Uri.encodeComponent(str(hold['id']))}/steps', {'doneOn': day})).data);
      return 'Step ${integer(r['step'])} of ${integer(r['total'])} recorded.';
    }, 'Couldn\'t record the step. Check the date.');
  }

  Widget _hold(Json h, List<String> rules) {
    final open = h['liftedAt'] == null;
    final concussion = str(h['reason']) == 'concussion';
    final steps = objs(h['steps']);
    final text = Theme.of(context).textTheme;
    return SectionCard(title: rtpReasons[str(h['reason'])] ?? str(h['reason']), children: [
      Align(alignment: Alignment.centerLeft, child: StatusChip(open ? 'absent' : 'present', text: open ? 'Not cleared' : 'Lifted')),
      const SizedBox(height: 6),
      Text('Placed ${fmtDate(h['placedAt'])} by ${str(h['placedBy'])}'
          '${open ? '' : ' · lifted ${fmtDate(h['liftedAt'])} by ${str(h['liftedBy'])} (${str(h['credential'])} note)'}'),
      if (concussion) ...[
        const SizedBox(height: 8),
        Text('Steps', style: text.titleSmall),
        // The district's list; a step keeps the name it had when it was recorded.
        for (var i = 0; i < math.max(rules.length, steps.length); i++)
          () {
            final done = steps.where((x) => integer(x['stepNo']) == i + 1).firstOrNull;
            final name = done != null ? str(done['name']) : i < rules.length ? rules[i] : '';
            return Text('${i + 1}. $name: ${done == null ? 'not yet' : 'done ${fmtDate(done['doneOn'])}'}');
          }(),
      ],
      if (open && concussion && steps.length < rules.length) ...[
        const SizedBox(height: 8),
        TextField(
          controller: _day,
          keyboardType: TextInputType.datetime,
          decoration: InputDecoration(
            labelText: 'Next step done on',
            hintText: 'YYYY-MM-DD',
            suffixIcon: IconButton(
              tooltip: 'Pick the step date',
              icon: const Icon(Icons.calendar_today_outlined),
              onPressed: () async {
                final today = DateTime.now();
                final placed = date(h['placedAt']) ?? today;
                final first = DateTime(placed.year, placed.month, placed.day);
                final d = await showDatePicker(context: context, initialDate: today, firstDate: first.isAfter(today) ? today : first, lastDate: today);
                if (d != null) _day.text = isoDate(d);
              },
            ),
          ),
        ),
        const SizedBox(height: 8),
        OutlinedButton(
          onPressed: _busy ? null : () => _step(h),
          child: Text('Record step', semanticsLabel: 'Record step for ${widget.name}'),
        ),
      ],
      if (open) const Notice('To lift this hold, upload the clinician\'s clearance note on the web.'),
    ]);
  }

  @override
  Widget build(BuildContext context) => Loader<Json>(
        key: _key,
        load: () async => obj((await AppScope.read(context).api.get('/api/students/${Uri.encodeComponent(widget.studentId)}/return-to-play'))['data']),
        builder: (context, d, reload) {
          final rules = (d['steps'] as List? ?? const []).map((e) => '$e').toList();
          final holds = objs(d['holds']);
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: 'Place a hold', children: [
              DropdownButtonFormField<String>(
                initialValue: _reason,
                decoration: const InputDecoration(labelText: 'Reason'),
                items: [
                  for (final r in const ['injury', 'concussion', 'illness']) DropdownMenuItem(value: r, child: Text(rtpReasons[r]!)),
                ],
                onChanged: (v) => setState(() {
                  _reason = v ?? _reason;
                }),
              ),
              const SizedBox(height: 8),
              FilledButton(
                onPressed: _busy ? null : _place,
                child: Text('Place hold', semanticsLabel: 'Place hold for ${widget.name}'),
              ),
            ]),
            if (holds.isEmpty) const EmptyState('No return-to-play holds.'),
            for (final h in holds) _hold(h, rules),
          ]);
        },
      );
}

/// ATH-07 slice 5: a guardian's view of one athlete's sports physical
/// (GET /api/students/:id/physical-clearance) and, while a hold is open, the
/// district's plain step list (GET /api/students/:id/return-to-play, logged).
/// Never a reason or condition. Forms are handed in or uploaded on the web.
class SportsClearanceCard extends StatelessWidget {
  const SportsClearanceCard({super.key, required this.studentId, required this.name});
  final String studentId;
  final String name;

  @override
  Widget build(BuildContext context) => InlineLoader<(Json, List<Json>)>(
        load: () async {
          final api = AppScope.read(context).api;
          final id = Uri.encodeComponent(studentId);
          final s = obj((await api.get('/api/students/$id/physical-clearance'))['data']);
          // The step list is read (and logged) only while a hold is open.
          final holds = str(s['status']) == 'not_cleared' ? objs(obj((await api.get('/api/students/$id/return-to-play'))['data'])['holds']) : const <Json>[];
          return (s, holds);
        },
        builder: (context, d) {
          final (s, holds) = d;
          final status = str(s['status']);
          final chip = physicalLabels[status];
          final steps = [for (final h in holds) ...objs(h['steps'])];
          final text = Theme.of(context).textTheme;
          return SectionCard(title: 'Sports physical: $name', children: [
            if (chip != null) Align(alignment: Alignment.centerLeft, child: StatusChip(chip.$1, text: chip.$2)),
            if (str(s['expiresOn']).isNotEmpty) Text('${status == 'expired' ? 'Expired' : 'Expires'} on ${fmtDate(s['expiresOn'])}'),
            if (status == 'not_cleared') const Text('The school nurse or athletic trainer will tell you when your child may play.'),
            if (steps.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text('Return-to-play steps', style: text.titleSmall),
              for (var i = 0; i < steps.length; i++)
                Text('${i + 1}. ${str(steps[i]['name'])}: ${steps[i]['doneOn'] == null ? 'not yet' : 'done ${fmtDate(steps[i]['doneOn'])}'}'),
            ],
            const SizedBox(height: 6),
            Text('Hand in the physical form at school or upload it on the web.', style: text.bodySmall),
          ]);
        },
      );
}
