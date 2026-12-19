import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// LRN-03: which standards of the course's approved state sets its published
/// lessons and assignments cover (/api/learning/courses/:id/curriculum-coverage).
/// Read only for course staff; the superintendent proposes and approves sets
/// on the web. Shows nothing when the course follows no approved set or the
/// caller can't read it.
class CourseCoverageCard extends StatelessWidget {
  const CourseCoverageCard({super.key, required this.courseId});
  final String courseId;

  Future<(List<Json>, Map<String, String>)?> _load(BuildContext context) async {
    final api = AppScope.read(context).api;
    try {
      final sets = objs(obj((await api.get('/api/learning/courses/$courseId/curriculum-coverage'))['data'])['sets']);
      if (sets.isEmpty) return null;
      final names = {
        for (final s in objs((await api.get('/api/learning/state-standard-sets'))['data']))
          str(s['id']): '${str(s['title'])} (${str(s['state_code'])} ${str(s['subject'])}, ${str(s['version'])})',
      };
      return (sets, names);
    } on ApiException catch (e) {
      if (e.isOffline) rethrow;
      return null;
    }
  }

  String _count(Object? n, String one) => '${integer(n)} $one${integer(n) == 1 ? '' : 's'}';

  @override
  Widget build(BuildContext context) {
    return InlineLoader<(List<Json>, Map<String, String>)?>(
      load: () => _load(context),
      builder: (context, d) {
        if (d == null) return const SizedBox.shrink();
        final (sets, names) = d;
        return Column(children: [
          for (final s in sets)
            Builder(builder: (context) {
              final t = obj(s['totals']);
              return SectionCard(title: names[str(s['state_standard_set_id'])] ?? 'State standards', children: [
                Text('${integer(t['covered'])} of ${integer(t['standards'])} standards covered · ${integer(t['gaps'])} not covered yet'),
                for (final st in objs(s['standards']))
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text('${str(st['code'])} · grade ${str(st['grade_level'])}', style: const TextStyle(fontWeight: FontWeight.w600)),
                    subtitle: Text([
                      str(st['description']),
                      if (st['covered'] == true) '${_count(st['lesson_count'], 'lesson')}, ${_count(st['assignment_count'], 'assignment')}',
                    ].join('\n')),
                    trailing: StatusChip(st['covered'] == true ? 'present' : 'expected', text: st['covered'] == true ? 'Covered' : 'Not covered'),
                  ),
              ]);
            }),
        ]);
      },
    );
  }
}
