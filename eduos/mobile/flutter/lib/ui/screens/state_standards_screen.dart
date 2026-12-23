import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _relations = {'exact': 'Exact match', 'partial': 'Partly matches', 'broader': 'Ours is broader', 'narrower': 'Ours is narrower'};
const _setStatus = {'draft': ('expected', 'Draft'), 'published': ('present', 'Published'), 'retired': ('absent', 'Retired')};

const _errors = {
  'independent_approver_required': 'Another district leader approves a mapping you proposed.',
  'state_standard_set_not_published': 'The set isn\'t published any more.',
  'state_standards_conflict': 'That change isn\'t allowed in the record\'s current state.',
  'state_standards_record_not_found': 'That record wasn\'t found. Pull down to refresh.',
};

/// LRN-02: the way in to the state standards crosswalk, for district leaders
/// (the only role that keeps it). Other staff read it on the web.
class StateStandardsEntry extends StatelessWidget {
  const StateStandardsEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final me = AppScope.of(context).me;
    if (me?.role != 'superintendent') return const SizedBox.shrink();
    return SectionCard(title: 'State standards', children: [
      const Text('How the district\'s learning standards map to the state\'s.'),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        onPressed: () => StateStandardsScreen.open(context),
        icon: const Icon(Icons.rule_outlined),
        label: const Text('Standards crosswalk'),
      ),
    ]);
  }
}

class _Data {
  const _Data({required this.sets, required this.picked, required this.standards, required this.mappings, required this.district, required this.covered});
  final List<Json> sets, standards, mappings;
  final Json? picked;
  final Map<String, String> district; // district standard id -> code
  final String? covered;
}

/// LRN-02: a state standard set, its standards and the district's mappings to
/// them (/api/learning/state-standard-sets). A district leader approves
/// another leader's proposed mapping (never their own) and retires a mapping
/// with a reason. Sets and proposals are made on the web. Catalog data only.
class StateStandardsScreen extends StatefulWidget {
  const StateStandardsScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('State standards')), body: const StateStandardsScreen()),
      ));

  @override
  State<StateStandardsScreen> createState() => _StateStandardsScreenState();
}

class _StateStandardsScreenState extends State<StateStandardsScreen> {
  Key _key = UniqueKey();
  String? _pick;
  bool _busy = false;

  Future<_Data> _load() async {
    final api = AppScope.read(context).api;
    final sets = objs((await api.get('/api/learning/state-standard-sets'))['data']);
    final picked = sets.where((s) => str(s['id']) == _pick).firstOrNull ?? sets.firstOrNull;
    if (picked == null) return const _Data(sets: [], picked: null, standards: [], mappings: [], district: {}, covered: null);
    final id = str(picked['id']);
    final detail = obj((await api.get('/api/learning/state-standard-sets/$id'))['data']);
    final mappings = objs((await api.get('/api/learning/state-standard-sets/$id/mappings'))['data']);
    final district = {for (final s in objs((await api.get('/api/learning/standards'))['data'])) str(s['id']): str(s['code'])};
    String? covered;
    if (str(picked['status']) == 'published') {
      final c = obj((await api.get('/api/learning/state-standard-sets/$id/coverage'))['data']);
      final total = ((c['covered'] as num?) ?? 0) + ((c['uncovered'] as num?) ?? 0);
      covered = '${c['covered'] ?? 0} of $total state standards covered by an approved mapping.';
    }
    return _Data(sets: sets, picked: picked, standards: objs(detail['standards']), mappings: mappings, district: district, covered: covered);
  }

  Future<void> _post(String path, Map<String, Object?> body, String done, String failed) async {
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, done);
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, _errors[e.error] ?? (e.isOffline ? 'You\'re offline. Nothing was changed.' : failed));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _retire(Json m, String name) async {
    final text = await promptText(context, title: 'Retire the mapping $name?', label: 'Reason', action: 'Retire');
    if (!mounted || text == null) return;
    await _post('/api/learning/standard-mappings/${str(m['id'])}/retire', {'retire_reason': text}, 'Retired.', 'Couldn\'t retire it.');
  }

  Widget _standard(Json st, _Data d, String me, bool published) {
    final maps = d.mappings.where((m) => str(m['state_standard_id']) == str(st['id']) && str(m['status']) != 'retired').toList();
    final covered = maps.any((m) => str(m['status']) == 'approved');
    return SectionCard(title: '${str(st['code'])} · grade ${str(st['grade_level'])}', children: [
      if (published) Align(alignment: Alignment.centerLeft, child: StatusChip(covered ? 'present' : 'expected', text: covered ? 'Covered' : 'Not covered')),
      Text(str(st['description'])),
      for (final m in maps)
        Builder(builder: (context) {
          final name = '${d.district[str(m['learning_standard_id'])] ?? 'district standard'} to ${str(st['code'])}';
          final proposed = str(m['status']) == 'proposed';
          return ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text('${d.district[str(m['learning_standard_id'])] ?? 'A district standard'} · ${_relations[str(m['relation'])] ?? str(m['relation'])}'),
            subtitle: Text([proposed ? 'Waiting for approval' : 'Approved', if (str(m['note']).isNotEmpty) str(m['note'])].join(' · ')),
            trailing: Wrap(spacing: 4, children: [
              if (proposed && published && str(m['proposed_by']) != me)
                TextButton(
                  onPressed: _busy ? null : () => _post('/api/learning/standard-mappings/${str(m['id'])}/approve', {}, 'Approved. It counts toward coverage now.', 'Couldn\'t approve it.'),
                  child: Text('Approve', semanticsLabel: 'Approve mapping: $name'),
                ),
              TextButton(onPressed: _busy ? null : () => _retire(m, name), child: Text('Retire', semanticsLabel: 'Retire mapping: $name')),
            ]),
          );
        }),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final me = AppScope.of(context).me?.userId ?? '';
    return Loader<_Data>(
      key: _key,
      load: _load,
      builder: (context, d, reload) {
        final set = d.picked;
        final (chip, chipText) = set == null ? ('expected', '') : _setStatus[str(set['status'])] ?? ('expected', str(set['status']));
        return ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(children: [
            Semantics(header: true, child: Text('State standards crosswalk', style: Theme.of(context).textTheme.titleLarge)),
            const SizedBox(height: 4),
            const Text('Approve another district leader\'s proposed mappings, or retire one with a reason. Load sets and propose mappings on the web. Every change is audited.'),
            if (d.sets.isNotEmpty) ...[
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                initialValue: set == null ? null : str(set['id']),
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'State standard set'),
                items: [
                  for (final s in d.sets)
                    DropdownMenuItem(value: str(s['id']), child: Text('${str(s['title'])} (${str(s['state_code'])} ${str(s['subject'])}, ${str(s['version'])})', overflow: TextOverflow.ellipsis)),
                ],
                onChanged: (v) => setState(() {
                  _pick = v;
                  _key = UniqueKey();
                }),
              ),
            ],
          ]),
          if (set == null)
            const SectionCard(children: [EmptyState('No state standard sets yet.')])
          else ...[
            SectionCard(children: [
              Align(alignment: Alignment.centerLeft, child: StatusChip(chip, text: chipText)),
              if (d.covered != null) Text(d.covered!),
              if (str(set['retire_reason']).isNotEmpty) Text('Retired: ${str(set['retire_reason'])}'),
            ]),
            if (d.standards.isEmpty) const SectionCard(children: [EmptyState('No standards in this set yet.')]),
            for (final st in d.standards) _standard(st, d, me, str(set['status']) == 'published'),
          ],
        ]);
      },
    );
  }
}
