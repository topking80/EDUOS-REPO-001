// PARENT-08 (P8-4): one homeschool learner, read only: plan, progress,
// attendance, work and reading. The server decides who may see the learner.
// Records are added on the web (P8-5 brings them to the phone).

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _kinds = {'instruction': 'Lessons', 'field_trip': 'Field trip', 'co_op': 'Co-op', 'independent': 'Independent study', 'absent': 'Absent'};

String _count(Object? n, String one, String many) => '${integer(n)} ${integer(n) == 1 ? one : many}';

class HomeschoolLearnerScreen extends StatelessWidget {
  const HomeschoolLearnerScreen({super.key, required this.id, required this.name});
  final String id;
  final String name;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    final base = '/api/homeschool/learners/${Uri.encodeComponent(id)}';
    final from = DateTime.now().subtract(const Duration(days: 90)).toIso8601String().substring(0, 10);
    // One section failing leaves the others showing.
    Future<Object?> get(String path) async {
      try {
        return (await api.get('$base$path'))['data'];
      } on ApiException {
        return null;
      }
    }

    Widget section<T extends Object>(String title, Object? data, List<Widget> Function(T) body) =>
        SectionCard(title: title, children: data is T ? body(data) : const [Text('This couldn\'t be loaded. Pull down to try again.')]);
    Widget line(String title, [String sub = '']) => ListTile(contentPadding: EdgeInsets.zero, title: Text(title), subtitle: sub.isEmpty ? null : Text(sub));
    String join(List<Object?> parts) => parts.map((p) => str(p)).where((p) => p.isNotEmpty).join(' · ');

    return Scaffold(
      appBar: AppBar(title: Text(name)),
      body: Loader<List<Object?>>(
        load: () => Future.wait([get('/plan'), get('/progress?from=$from'), get('/attendance?from=$from'), get('/work?from=$from'), get('/reading')]),
        builder: (context, d, reload) => RefreshIndicator(
          onRefresh: reload,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            section<Map>('Courses', d[1], (p) {
              final courses = objs(obj(p)['courses']);
              return [
                if (courses.isEmpty) const Text('No courses yet.'),
                for (final c in courses)
                  line(str(c['title']), join([c['subject'], c['school_year'], _count(c['work_items'], 'piece of work', 'pieces of work'), if (c['percent'] != null) '${c['percent']}%'])),
              ];
            }),
            section<Map>('Goals', d[0], (p) {
              final goals = objs(obj(p)['goals']);
              return [
                if (goals.isEmpty) const Text('No goals yet.'),
                for (final g in goals)
                  line(str(g['text']), join([statusLabel(str(g['status'])), if (g['targetOn'] != null) 'by ${fmtDay(date(g['targetOn']))}'])),
              ];
            }),
            section<Map>('Attendance, last 90 days', d[2], (a) {
              final totals = obj(obj(a)['totals']), sessions = objs(obj(a)['sessions']).where((s) => s['voided'] != true).take(10);
              return [
                Text('${_count(totals['instructionalDays'], 'school day', 'school days')} · ${totals['hours'] ?? 0} hours · ${integer(totals['absentDays'])} absent'),
                for (final s in sessions) line(fmtDay(date(s['day'])), join([_kinds[s['kind']] ?? s['kind'], if (integer(s['minutes']) > 0) '${integer(s['minutes'])} minutes', s['note']])),
              ];
            }),
            section<List>('Work, last 90 days', d[3], (w) {
              final work = objs(w).where((x) => x['voided'] != true).take(20).toList();
              return [
                if (work.isEmpty) const Text('No work recorded.'),
                for (final x in work)
                  line(str(x['title']), join([fmtDay(date(x['doneOn'])), if (x['score'] != null) '${x['score']} of ${x['maxScore']}', x['gradeLabel'], x['source']])),
              ];
            }),
            section<Map>('Reading', d[4], (r) {
              final totals = obj(obj(r)['totals']), books = objs(obj(r)['books']).take(20).toList();
              return [
                Text('${integer(totals['finishedThisSchoolYear'])} finished this school year · ${integer(totals['reading'])} reading now'),
                for (final b in books) line(str(b['title']), join([b['author'], statusLabel(str(b['status']))])),
              ];
            }),
          ]),
        ),
      ),
    );
  }
}
