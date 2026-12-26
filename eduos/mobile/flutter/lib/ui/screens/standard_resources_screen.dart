import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _types = {
  'reference': 'Reference', 'pdf': 'PDF', 'ebook': 'E-book', 'offline_archive': 'Offline archive', 'audio': 'Audio',
  'video': 'Video', 'image': 'Image', 'map_package': 'Map package', 'course_package': 'Course package',
};

/// LRN-01: the way in to the catalog resources that teach a state standard,
/// for staff. Families, learners, volunteers and the chief of staff have no
/// access (the server refuses them too).
class StandardResourcesEntry extends StatelessWidget {
  const StandardResourcesEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final role = AppScope.of(context).me?.role;
    if (role == null || const {'parent', 'pupil', 'volunteer', 'chief_of_staff'}.contains(role)) return const SizedBox.shrink();
    return SectionCard(title: 'Resources by standard', children: [
      const Text('Digital resources the district approved for a state standard.'),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        onPressed: () => StandardResourcesScreen.open(context),
        icon: const Icon(Icons.menu_book_outlined),
        label: const Text('Find resources'),
      ),
    ]);
  }
}

class _Data {
  const _Data({required this.sets, required this.set, required this.standards, required this.standard, required this.resources});
  final List<Json> sets, standards, resources;
  final Json? set, standard;
}

/// LRN-01: pick a published state standard set and a standard in it; the
/// screen lists catalog resources with an approved alignment to a district
/// standard that an approved mapping ties to it
/// (/api/state-standards/:id/resources). Read only. Alignments are proposed
/// and approved on the web.
class StandardResourcesScreen extends StatefulWidget {
  const StandardResourcesScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Resources by standard')), body: const StandardResourcesScreen()),
      ));

  @override
  State<StandardResourcesScreen> createState() => _StandardResourcesScreenState();
}

class _StandardResourcesScreenState extends State<StandardResourcesScreen> {
  Key _key = UniqueKey();
  String? _set, _standard;

  Future<_Data> _load() async {
    final api = AppScope.read(context).api;
    final sets = objs((await api.get('/api/learning/state-standard-sets'))['data']).where((s) => str(s['status']) == 'published').toList();
    final set = sets.where((s) => str(s['id']) == _set).firstOrNull ?? sets.firstOrNull;
    if (set == null) return const _Data(sets: [], set: null, standards: [], standard: null, resources: []);
    final standards = objs(obj((await api.get('/api/learning/state-standard-sets/${str(set['id'])}'))['data'])['standards']);
    final standard = standards.where((s) => str(s['id']) == _standard).firstOrNull;
    final resources = standard == null ? <Json>[] : objs((await api.get('/api/state-standards/${str(standard['id'])}/resources'))['data']);
    return _Data(sets: sets, set: set, standards: standards, standard: standard, resources: resources);
  }

  String _grade(String g) => g == 'pre_k' ? 'Pre-K' : g == 'k' ? 'K' : g;

  @override
  Widget build(BuildContext context) {
    return Loader<_Data>(
      key: _key,
      load: _load,
      builder: (context, d, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(children: [
          Semantics(header: true, child: Text('Resources by standard', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          const Text('Choose a state standard to see the digital resources approved for it.'),
          if (d.set != null) ...[
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: str(d.set!['id']),
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'State standard set'),
              items: [
                for (final s in d.sets)
                  DropdownMenuItem(value: str(s['id']), child: Text('${str(s['title'])} (${str(s['state_code'])} ${str(s['subject'])}, ${str(s['version'])})', overflow: TextOverflow.ellipsis)),
              ],
              onChanged: (v) => setState(() {
                _set = v;
                _standard = null;
                _key = UniqueKey();
              }),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: d.standard == null ? null : str(d.standard!['id']),
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'State standard'),
              items: [
                for (final s in d.standards)
                  DropdownMenuItem(value: str(s['id']), child: Text('${str(s['code'])} · ${str(s['description'])}', overflow: TextOverflow.ellipsis)),
              ],
              onChanged: (v) => setState(() {
                _standard = v;
                _key = UniqueKey();
              }),
            ),
          ],
        ]),
        if (d.set == null)
          const SectionCard(children: [EmptyState('No published state standard sets yet.')])
        else if (d.standard != null && d.resources.isEmpty)
          const SectionCard(children: [EmptyState('No approved resources teach this standard yet.')])
        else
          for (final r in d.resources)
            SectionCard(title: str(r['title']), children: [
              Text([
                _types[str(r['type'])] ?? str(r['type']),
                if (r['grades'] is List && (r['grades'] as List).length == 2) 'Grades ${_grade(str((r['grades'] as List)[0]))}–${_grade(str((r['grades'] as List)[1]))}',
                str(obj(r['source'])['name']),
                str(obj(r['license'])['name']),
              ].where((s) => s.isNotEmpty).join(' · ')),
            ]),
      ]),
    );
  }
}
