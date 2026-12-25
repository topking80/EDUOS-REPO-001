import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

typedef _Viewer = ({String userId, String districtId, String? schoolId});

_Viewer? _viewer(BuildContext context) {
  final app = AppScope.of(context);
  final me = app.me;
  if (me == null || !me.inDistrict || me.role != 'teacher' || app.isTv) return null;
  return (userId: me.userId, districtId: me.districtId, schoolId: me.schoolId);
}

class SharedMaterialsEntry extends StatelessWidget {
  const SharedMaterialsEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final viewer = _viewer(context);
    if (viewer == null) return const SizedBox.shrink();
    return SectionCard(title: 'Shared materials', children: [
      const Text('Browse lessons and units shared by educators in your district.'),
      const SizedBox(height: 8),
      FilledButton.tonalIcon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _SharedMaterialsScreen(viewer: viewer))),
        icon: const Icon(Icons.menu_book_outlined),
        label: const Text('Browse shared materials'),
      ),
    ]);
  }
}

class _SharedMaterialsScreen extends StatefulWidget {
  const _SharedMaterialsScreen({required this.viewer});
  final _Viewer viewer;

  @override
  State<_SharedMaterialsScreen> createState() => _SharedMaterialsScreenState();
}

class _SharedMaterialsScreenState extends State<_SharedMaterialsScreen> {
  final _search = TextEditingController();
  String _kind = 'lesson';
  String _query = '';
  Key _loadKey = UniqueKey();

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<List<Json>> _load() async {
    final kind = _kind;
    final path = Uri(path: '/api/materials', queryParameters: {
      'kind': kind,
      if (_query.isNotEmpty) 'q': _query,
    }).toString();
    final data = (await AppScope.read(context).api.get(path))['data'];
    return objs(data).where((m) => m['status'] == 'shared' && m['kind'] == kind && _materialId.hasMatch(str(m['id']))).toList();
  }

  void _submit() => setState(() {
    _query = _search.text.trim();
    _loadKey = UniqueKey();
  });

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Shared materials')),
    body: _viewer(context) != widget.viewer
        ? const Center(child: Text('Shared materials are not available in this profile.'))
        : Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                DropdownButtonFormField<String>(
                  initialValue: _kind,
                  decoration: const InputDecoration(labelText: 'Material type'),
                  items: const [DropdownMenuItem(value: 'lesson', child: Text('Lessons')), DropdownMenuItem(value: 'unit', child: Text('Units'))],
                  onChanged: (value) {
                    if (value == null) return;
                    setState(() { _kind = value; _query = _search.text.trim(); _loadKey = UniqueKey(); });
                  },
                ),
                const SizedBox(height: 8),
                TextField(controller: _search, maxLength: 80, textInputAction: TextInputAction.search,
                  decoration: const InputDecoration(labelText: 'Title, subject or note'), onSubmitted: (_) => _submit()),
                FilledButton.tonal(onPressed: _submit, child: const Text('Search')),
              ]),
            ),
            Expanded(child: Loader<List<Json>>(key: _loadKey, load: _load, builder: (context, materials, reload) => ListView(
              padding: const EdgeInsets.all(16),
              children: [
                const Notice('To share or copy materials, use Courses and Teacher network on the web.'),
                if (materials.isEmpty) const SectionCard(children: [EmptyState('No shared materials match. Try another search or material type.')]),
                for (final m in materials) SectionCard(title: str(m['title']), children: [
                  Text(_metadata(m)),
                  if (str(m['summary']).isNotEmpty) Text(str(m['summary'])),
                  TextButton(onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _MaterialPreview(viewer: widget.viewer, id: str(m['id'])))),
                    child: Text('Preview ${str(m['title'])}')),
                ]),
              ],
            ))),
          ]),
  );
}

final _materialId = RegExp(r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$');

String _metadata(Json m) => '${m['kind'] == 'unit' ? 'Unit' : 'Lesson'} · ${str(m['subject'])} · Grade ${str(m['grade_level'])} · ${str(m['author'])}, ${str(m['school'])} · Version ${integer(m['version'])}';

class _MaterialPreview extends StatelessWidget {
  const _MaterialPreview({required this.viewer, required this.id});
  final _Viewer viewer;
  final String id;

  Future<Json> _load(BuildContext context) async {
    final m = obj((await AppScope.read(context).api.get('/api/materials/$id'))['data']);
    if (m['id'] != id || m['status'] != 'shared' || !const ['lesson', 'unit'].contains(m['kind']) || m['body'] is! Map) {
      throw const ApiException(404, 'material_not_found');
    }
    return m;
  }

  Widget _lesson(Json l, {bool hideTitle = false}) => SectionCard(title: hideTitle ? null : str(l['title']), children: [
    Text('Goal: ${str(l['objective'])}'),
    const SizedBox(height: 8),
    Text(str(l['content'])),
    if (objs(l['standards']).isNotEmpty) Text('Standards: ${objs(l['standards']).map((s) => str(s['code'])).join(', ')}'),
    if (objs(l['sources']).isNotEmpty) Text('Primary sources: ${objs(l['sources']).map((s) => str(s['title'])).join('; ')}'),
  ]);

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Material preview')),
    body: _viewer(context) != viewer
        ? const Center(child: Text('Shared materials are not available in this profile.'))
        : Loader<Json>(load: () => _load(context), builder: (context, m, reload) {
            final body = obj(m['body']);
            return ListView(padding: const EdgeInsets.all(16), children: [
              SectionCard(title: str(m['title']), children: [
                Text(_metadata(m)),
                if (str(m['summary']).isNotEmpty) Text(str(m['summary'])),
                if (m['kind'] == 'unit' && str(body['summary']).isNotEmpty) Text(str(body['summary'])),
              ]),
              if (m['kind'] == 'unit') ...objs(body['lessons']).map(_lesson) else _lesson(body, hideTitle: true),
            ]);
          }),
  );
}
