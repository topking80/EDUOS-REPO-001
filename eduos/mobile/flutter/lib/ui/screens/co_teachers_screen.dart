import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// An assignment's co-teachers (db/202): its owner names teachers at the
/// school, who then grade it with them. Never queued: the list changes who
/// may grade, so it's done online.
///   GET/POST /api/assignments/:id/co-teachers, DELETE /api/assignments/:id/co-teachers/:userId
class CoTeachersScreen extends StatefulWidget {
  const CoTeachersScreen({super.key, required this.assignmentId, required this.title});
  final String assignmentId, title;

  @override
  State<CoTeachersScreen> createState() => _CoTeachersScreenState();
}

class _CoTeachersScreenState extends State<CoTeachersScreen> {
  Key _key = UniqueKey();
  String? _pick;
  bool _busy = false;

  String get _path => '/api/assignments/${widget.assignmentId}/co-teachers';

  Future<(List<Json>, List<Contact>)> _load() async {
    final app = AppScope.read(context);
    final api = app.api, me = app.me?.userId;
    final current = objs((await api.get(_path))['data']);
    final teachers = objs((await api.get('/api/comms/contacts'))['data']).map(Contact.fromJson)
        .where((c) => c.role == 'teacher' && c.studentId == null && c.userId != me && !current.any((x) => x['userId'] == c.userId))
        .toList();
    return (current, teachers);
  }

  Future<void> _change(Future<void> Function(ApiClient api) call, String done) async {
    setState(() => _busy = true);
    try {
      await call(AppScope.read(context).api);
      if (!mounted) return;
      toast(context, done);
      setState(() {
        _pick = null;
        _key = UniqueKey();
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.isOffline ? 'You\'re offline. Co-teachers change only online.'
          : e.error == 'not_a_teacher_at_this_school' ? 'Choose a teacher at this school.'
          : e.error == 'assignment_owner_only' ? 'Only the assignment\'s teacher changes its co-teachers.' : 'Couldn\'t change co-teachers.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Co-teachers')),
      body: Loader<(List<Json>, List<Contact>)>(
        key: _key,
        load: _load,
        builder: (context, data, _) {
          final (current, teachers) = data;
          return ListView(padding: const EdgeInsets.all(16), children: [
            Semantics(header: true, child: Text(widget.title, style: Theme.of(context).textTheme.titleLarge)),
            const Notice('A co-teacher grades this assignment with you, and can edit it. Only you (or a school leader) change who\'s on the list.'),
            SectionCard(title: 'Co-teaching now', children: [
              if (current.isEmpty) const EmptyState('No co-teachers yet.'),
              for (final c in current)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(c['name'])),
                  trailing: IconButton(
                    tooltip: 'Remove ${str(c['name'])}',
                    icon: const Icon(Icons.person_remove_outlined),
                    onPressed: _busy
                        ? null
                        : () async {
                            if (!await confirm(context, title: 'Remove ${str(c['name'])}?', text: 'They stop grading this assignment.', action: 'Remove', danger: true)) return;
                            await _change((api) => api.delete('$_path/${str(c['userId'])}'), 'Removed ${str(c['name'])}');
                          },
                  ),
                ),
            ]),
            SectionCard(title: 'Add a co-teacher', children: [
              if (teachers.isEmpty)
                const EmptyState('No other teachers at this school to add.')
              else ...[
                DropdownButtonFormField<String>(
                  initialValue: _pick,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Teacher'),
                  items: [for (final t in teachers) DropdownMenuItem(value: t.userId, child: Text(t.name, overflow: TextOverflow.ellipsis))],
                  onChanged: (v) => setState(() => _pick = v),
                ),
                const SizedBox(height: 8),
                FilledButton(
                  onPressed: _busy || _pick == null
                      ? null
                      : () {
                          final who = teachers.firstWhere((t) => t.userId == _pick).name;
                          _change((api) async => (await api.post(_path, {'userId': _pick})).data, 'Added $who');
                        },
                  child: const Text('Add'),
                ),
              ],
            ]),
          ]);
        },
      ),
    );
  }
}
