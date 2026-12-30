// COACH-02: practice plans and playbooks on the phone, for the field: read
// your own, look through the district's shared ones and copy one. Writing,
// editing and sharing stay on the web. Plans name drills and plays, not players.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _planKinds = {'practice': 'Practice plan', 'playbook': 'Playbook'};
const _itemKinds = {'drill': 'Drill', 'play': 'Play', 'note': 'Note'};

class CoachPlansEntry extends StatelessWidget {
  const CoachPlansEntry({super.key});

  @override
  Widget build(BuildContext context) => SectionCard(title: 'Practice plans & playbooks', children: [
        const Text('Your drills and plays, and the ones coaches shared across the district.'),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const CoachPlansScreen())),
          icon: const Icon(Icons.menu_book_outlined),
          label: const Text('Open plans'),
        ),
      ]);
}

class CoachPlansScreen extends StatefulWidget {
  const CoachPlansScreen({super.key});

  @override
  State<CoachPlansScreen> createState() => _CoachPlansScreenState();
}

class _CoachPlansScreenState extends State<CoachPlansScreen> {
  Key _key = UniqueKey();

  Widget _row(Json p, String sub, VoidCallback onTap) => ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(str(p['title'])),
        subtitle: Text(sub),
        trailing: const Icon(Icons.chevron_right),
        onTap: onTap,
      );

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Practice plans & playbooks')),
        body: Loader<(List<Json>, List<Json>)>(
          key: _key,
          load: () async {
            final api = AppScope.read(context).api;
            final mine = objs((await api.get('/api/coaching/plans'))['data']);
            return (mine, objs((await api.get('/api/coaching/library'))['data']));
          },
          builder: (context, data, reload) {
            final (mine, shared) = data;
            return ListView(padding: const EdgeInsets.all(16), children: [
              SectionCard(title: 'My plans', children: [
                if (mine.isEmpty) const EmptyState('No plans yet. Write one on the web.'),
                for (final p in mine)
                  _row(
                    p,
                    [_planKinds[p['kind']] ?? str(p['kind']), str(p['sport']), '${integer(p['items'])} item${integer(p['items']) == 1 ? '' : 's'}', if (integer(p['minutes']) > 0) '${integer(p['minutes'])} min'].join(' · '),
                    () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _PlanScreen(id: str(p['id']), title: str(p['title'])))),
                  ),
              ]),
              SectionCard(title: 'Coaching library', children: [
                if (shared.isEmpty) const EmptyState('Nothing shared yet.'),
                for (final m in shared)
                  _row(
                    m,
                    [_planKinds[m['kind']] ?? str(m['kind']), str(m['sport']), str(m['author']), str(m['school'])].join(' · '),
                    () async {
                      final copied = await Navigator.of(context).push(MaterialPageRoute<bool>(builder: (_) => _SharedScreen(plan: m)));
                      if (copied == true && mounted) setState(() => _key = UniqueKey());
                    },
                  ),
              ]),
            ]);
          },
        ),
      );
}

List<Widget> _bodyWidgets(BuildContext context, Json body) => [
      if (str(body['summary']).isNotEmpty) Padding(padding: const EdgeInsets.only(bottom: 12), child: Text(str(body['summary']))),
      for (final (i, it) in objs(body['items']).indexed)
        SectionCard(title: '${i + 1}. ${str(it['title'])}', children: [
          Text([_itemKinds[it['kind']] ?? str(it['kind']), if (integer(it['minutes']) > 0) '${integer(it['minutes'])} min'].join(' · '), style: Theme.of(context).textTheme.bodySmall),
          if (str(it['description']).isNotEmpty) Text(str(it['description'])),
          if (str(it['equipment']).isNotEmpty) Text('Equipment: ${str(it['equipment'])}'),
        ]),
    ];

class _PlanScreen extends StatelessWidget {
  const _PlanScreen({required this.id, required this.title});
  final String id;
  final String title;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(title)),
        body: Loader<Json>(
          load: () async => obj((await AppScope.read(context).api.get('/api/coaching/plans/${Uri.encodeComponent(id)}'))['data']),
          builder: (context, p, reload) => ListView(padding: const EdgeInsets.all(16), children: _bodyWidgets(context, obj(p['body']))),
        ),
      );
}

class _SharedScreen extends StatefulWidget {
  const _SharedScreen({required this.plan});
  final Json plan;

  @override
  State<_SharedScreen> createState() => _SharedScreenState();
}

class _SharedScreenState extends State<_SharedScreen> {
  bool _busy = false;

  Future<void> _copy() async {
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post('/api/coaching/library/${Uri.encodeComponent(str(widget.plan['id']))}/copy');
      if (!mounted) return;
      toast(context, 'Added to your plans.');
      Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (!mounted) return;
      // No answer, or a server error: the copy may have been made. Show the plans instead of the button.
      if (e.isOffline || e.status >= 500) {
        toast(context, 'We couldn\'t confirm the copy. Check your plans before copying again.');
        Navigator.of(context).pop(true);
        return;
      }
      setState(() => _busy = false);
      toast(context, 'Couldn\'t copy it.');
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(str(widget.plan['title']))),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          ..._bodyWidgets(context, obj(widget.plan['body'])),
          FilledButton(onPressed: _busy ? null : _copy, child: const Text('Add to my plans')),
        ]),
      );
}
