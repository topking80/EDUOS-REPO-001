import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _teams = {
  'facilities': 'Building or equipment',
  'health_office': 'Health office',
  'counseling': 'Counseling',
  'meal_service': 'Meals',
};

/// APP-03: a teacher reports a problem to a school team and follows what the
/// team does with it.
class TeacherReportsScreen extends StatefulWidget {
  const TeacherReportsScreen({super.key});

  @override
  State<TeacherReportsScreen> createState() => _TeacherReportsScreenState();
}

class _TeacherReportsScreenState extends State<TeacherReportsScreen> {
  String _team = 'facilities', _priority = 'normal';
  final _what = TextEditingController(), _summary = TextEditingController();
  bool _busy = false;
  int _reload = 0;

  @override
  void dispose() {
    _what.dispose();
    _summary.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (_busy) return;
    final what = _what.text.trim(), summary = _summary.text.trim();
    if (what.isEmpty || summary.isEmpty) {
      toast(context, 'Say what it\'s about and what\'s wrong.');
      return;
    }
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post('/api/school-operations/$_team',
          {'kind': what, 'summary': summary, 'priority': _priority});
      if (!mounted) return;
      _what.clear();
      _summary.clear();
      toast(context, 'Report sent.');
      setState(() => _reload++);
    } on ApiException catch (e) {
      if (!mounted) return;
      // No answer, or a server error, can come after the report was saved.
      if (e.isOffline || e.status >= 500) {
        toast(context,
            'We couldn\'t confirm whether that report was sent. Check your list before sending it again.');
        setState(() => _reload++);
      } else {
        toast(
            context,
            e.error == 'report_text_not_allowed'
                ? 'This may name a student or include health, IEP or discipline details. Reword it.'
                : 'Could not send that report.');
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return ListView(padding: const EdgeInsets.all(16), children: [
      SectionCard(title: 'Report a problem', children: [
        const Text(
            'Don\'t name a student or add health, IEP or discipline details. For a student, use Student support. In an emergency, call for help now.'),
        DropdownButtonFormField<String>(
            initialValue: _team,
            decoration: const InputDecoration(labelText: 'Send to'),
            items: [
              for (final t in _teams.entries)
                DropdownMenuItem(value: t.key, child: Text(t.value))
            ],
            onChanged: (v) => setState(() => _team = v ?? _team)),
        TextField(
            controller: _what,
            maxLength: 60,
            decoration: const InputDecoration(labelText: 'What it\'s about')),
        TextField(
            controller: _summary,
            maxLength: 300,
            maxLines: 3,
            decoration: const InputDecoration(labelText: 'What\'s wrong')),
        DropdownButtonFormField<String>(
            initialValue: _priority,
            decoration: const InputDecoration(labelText: 'Priority'),
            items: [
              for (final p in ['low', 'normal', 'high', 'urgent'])
                DropdownMenuItem(value: p, child: Text(p))
            ],
            onChanged: (v) => setState(() => _priority = v ?? _priority)),
        const SizedBox(height: 8),
        FilledButton(
            onPressed: _busy ? null : _send, child: const Text('Send report')),
      ]),
      InlineLoader<Json>(
          key: ValueKey(_reload),
          load: () => api.get('/api/teacher/reports'),
          builder: (context, data) {
            final reports = objs(data['data']);
            return SectionCard(title: 'My reports', children: [
              if (reports.isEmpty)
                const EmptyState('You haven\'t sent any reports.'),
              for (final r in reports)
                ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(
                        '${_teams[r['domain']] ?? str(r['domain'])} · ${str(r['kind'])}'),
                    subtitle: Text(
                        '${str(r['summary'])}\n${str(r['status']).replaceAll('_', ' ')} · ${str(r['priority'])} priority · ${ago(DateTime.tryParse(str(r['created_at'])))}')),
              if (obj(data['page'])['nextOffset'] != null)
                const Text('Only your newest 100 reports are shown.'),
            ]);
          }),
    ]);
  }
}
