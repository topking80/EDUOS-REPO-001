import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// Student app Phase D: the learner's own attendance (GET /api/learning/attendance).
/// Dates, statuses and totals only; the server returns nothing about other
/// learners or who marked it. Nothing is kept on the device.
class StudentAttendanceScreen extends StatefulWidget {
  const StudentAttendanceScreen({super.key});

  @override
  State<StudentAttendanceScreen> createState() => _StudentAttendanceScreenState();
}

const attendanceLabels = {'present': 'Present', 'tardy': 'Late', 'absent': 'Absent', 'excused': 'Excused', 'other': 'Other'};
const _tones = {'present': ChipTone.good, 'tardy': ChipTone.waiting, 'absent': ChipTone.bad, 'excused': ChipTone.info, 'other': ChipTone.info};

class _StudentAttendanceScreenState extends State<StudentAttendanceScreen> {
  int _days = 30;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Loader<Json>(
      key: ValueKey(_days),
      load: () async => obj((await api.get('/api/learning/attendance?days=$_days'))['data']),
      builder: (context, a, reload) {
        final c = obj(a['counts']);
        final marks = objs(a['marks']);
        final todayStatus = a['todayStatus'] as String?;
        return ListView(padding: const EdgeInsets.all(16), children: [
          Wrap(spacing: 8, children: [
            for (final d in const [30, 90, 180])
              ChoiceChip(label: Text('$d days'), selected: d == _days, onSelected: (_) => setState(() => _days = d)),
          ]),
          SectionCard(title: 'Last $_days days', children: [
            Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: [
              StatTile(integer(c['present']), 'present'),
              StatTile(integer(c['tardy']), 'late', warnWhenPositive: true),
              StatTile(integer(c['absent']), 'absent', warnWhenPositive: true),
              StatTile(integer(c['excused']), 'excused'),
            ]),
            const SizedBox(height: 8),
            Text(todayStatus == null ? 'You\'re not marked yet today.' : 'Today: ${attendanceLabels[todayStatus] ?? todayStatus}'),
          ]),
          SectionCard(title: 'Each day', children: [
            if (marks.isEmpty) const EmptyState('No attendance marks in this time.'),
            for (final m in marks)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(fmtDay(date('${str(m['date'])}T12:00:00'))),
                trailing: StatusChip(str(m['status']), text: attendanceLabels[str(m['status'])] ?? str(m['status']), tone: _tones[str(m['status'])]),
              ),
          ]),
          const Notice('Does a mark look wrong? Tell your teacher or the school office. Only school staff can change attendance.'),
        ]);
      },
    );
  }
}
