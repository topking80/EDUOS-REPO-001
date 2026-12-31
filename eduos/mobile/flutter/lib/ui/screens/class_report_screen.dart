import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'teacher_screens.dart' show GradebookScreen;

String _n(Object? count, String word) => '$count $word${count == 1 ? '' : 's'}';

/// APP-03: one view of attendance, grades and student support for each class.
class ClassReportScreen extends StatelessWidget {
  const ClassReportScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return ListView(padding: const EdgeInsets.all(16), children: [
      InlineLoader<Json>(
          load: () => api.get('/api/teacher/class-report'),
          builder: (context, response) {
            final report = obj(response['data']);
            final courses = objs(report['courses']);
            return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              SectionCard(title: 'Class report', children: [
                Text('Counts only. Attendance is school attendance for each class\'s students, '
                    '${str(report['since'])} to ${str(report['today'])}. Student support counts only what you can already open.'),
                if (courses.isEmpty) const EmptyState('You have no active classes.'),
              ]),
              for (final c in courses) _course(context, c),
            ]);
          }),
    ]);
  }

  Widget _course(BuildContext context, Json c) {
    final at = obj(c['attendance']), grades = obj(c['grades']), support = obj(c['support']);
    final marked = ['present', 'tardy', 'absent', 'excused'].any((k) => at[k] != 0);
    final title = str(c['title']);
    return SectionCard(title: title, children: [
      Text([if (str(c['term']).isNotEmpty) str(c['term']), _n(c['students'], 'student')].join(' · ')),
      const SizedBox(height: 8),
      Text('Attendance', style: Theme.of(context).textTheme.titleSmall),
      Text(marked
          ? '${at['present']} present · ${at['tardy']} tardy · ${at['absent']} absent · ${at['excused']} excused'
          : 'No attendance recorded in these 30 days.'),
      const SizedBox(height: 8),
      Text('Grades', style: Theme.of(context).textTheme.titleSmall),
      Text(grades['average'] == null
          ? 'No graded work yet.'
          : 'Class average ${grades['average']}% · ${grades['below70']} below 70% · ${grades['ungraded']} with no grade'),
      Text('${_n(grades['missing'], 'missing item')} · ${grades['toGrade']} to grade · ${_n(grades['toReview'], 'quiz answer set')} to review'),
      const SizedBox(height: 8),
      Text('Student support', style: Theme.of(context).textTheme.titleSmall),
      Text(support['students'] == 0
          ? 'No open referrals or cases that you can see.'
          : '${_n(support['students'], 'student')} with open support: ${_n(support['referrals'], 'referral')}, ${_n(support['cases'], 'case')}'),
      const SizedBox(height: 8),
      OutlinedButton(
          onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => GradebookScreen(courseId: str(c['id'])))),
          child: Text('Open gradebook', semanticsLabel: 'Open gradebook: $title')),
    ]);
  }
}
