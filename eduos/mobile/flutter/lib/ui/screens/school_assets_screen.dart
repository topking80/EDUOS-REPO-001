import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _assetCategories = <String, String>{
  'furniture': 'Furniture',
  'audio_visual': 'Audio / visual',
  'sports': 'Sports',
  'instructional': 'Instructional',
  'kitchen': 'Kitchen',
  'grounds': 'Grounds',
  'other': 'Other',
};
const _assetConditions = <String, String>{'good': 'Good', 'fair': 'Fair', 'poor': 'Poor'};
const _assetStatuses = <String, String>{
  'in_service': 'In service',
  'in_repair': 'In repair',
  'retired': 'Retired',
};
const _assetManagers = {'principal', 'vice_principal', 'maintenance'};

class _AssetPage {
  _AssetPage(Json response)
      : assets = objs(response['data']), next = response['nextOffset'] as int?,
        legacy = !response.containsKey('nextOffset') {
    if (response['data'] is! List) throw const FormatException('Missing equipment');
  }
  final List<Json> assets;
  final bool legacy;
  int? next;
  bool loading = false;
  bool failed = false;
  // OPS-06: tags repeat across schools, so district rows name their school.
  Map<String, String> schoolNames = const {};
}

String _pagePath(int offset) => Uri(path: '/api/facilities/assets', queryParameters: {
  'limit': '50', if (offset > 0) 'offset': '$offset',
}).toString();

/// OPS-06 asset register. The API/database own school scope and immutable
/// retirement; the client never offers deletion or edits a retired asset.
class SchoolAssetsScreen extends StatefulWidget {
  const SchoolAssetsScreen({super.key});

  @override
  State<SchoolAssetsScreen> createState() => _SchoolAssetsScreenState();
}

class _SchoolAssetsScreenState extends State<SchoolAssetsScreen> {
  Key _key = UniqueKey();
  final _tag = TextEditingController();
  final _name = TextEditingController();
  final _location = TextEditingController();
  String _category = 'furniture';
  String _condition = 'good';
  bool _busy = false;

  bool get _canManage => _assetManagers.contains(AppScope.read(context).me?.role);

  @override
  void dispose() {
    _tag.dispose();
    _name.dispose();
    _location.dispose();
    super.dispose();
  }

  void _refresh() {
    if (mounted) setState(() => _key = UniqueKey());
  }

  Future<bool> _write(String path, Map<String, Object?> body, String success) async {
    if (_busy) return false;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return true;
      toast(context, success);
      _refresh();
      return true;
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, e.isOffline
            ? 'You\'re offline. Nothing was changed.'
            : switch (e.error) {
                'asset_tag_exists' => 'That asset tag is already in use at this school.',
                'asset_retired' => 'Retired assets cannot be changed.',
                _ => 'Could not update the asset register.',
              });
      }
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _patch(String path, Map<String, Object?> body, String success) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.patch(path, body);
      if (!mounted) return;
      toast(context, success);
      _refresh();
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, e.isOffline
            ? 'You\'re offline. Nothing was changed.'
            : e.error == 'asset_retired'
                ? 'Retired assets cannot be changed.'
                : 'Could not update the asset.');
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _add() async {
    if (_tag.text.trim().isEmpty || _name.text.trim().isEmpty) {
      toast(context, 'Enter an asset tag and name.');
      return;
    }
    final ok = await _write('/api/facilities/assets', {
      'tag': _tag.text.trim(),
      'name': _name.text.trim(),
      'category': _category,
      'condition': _condition,
      if (_location.text.trim().isNotEmpty) 'location': _location.text.trim(),
    }, 'Asset added.');
    if (ok) {
      _tag.clear();
      _name.clear();
      _location.clear();
      if (mounted) {
        setState(() {
          _category = 'furniture';
          _condition = 'good';
        });
      }
    }
  }

  Future<void> _edit(Json asset) async {
    final location = TextEditingController(text: str(asset['location']));
    final originalLocation = str(asset['location']);
    final originalCondition = str(asset['condition'], 'good');
    final originalStatus = str(asset['status'], 'in_service');
    var condition = originalCondition;
    var status = originalStatus;
    final result = await showDialog<Map<String, Object?>>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          title: Text('Update ${str(asset['tag'])}'),
          content: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              TextField(controller: location, maxLength: 80, decoration: const InputDecoration(labelText: 'Location (blank clears it)')),
              DropdownButtonFormField<String>(
                initialValue: condition,
                decoration: const InputDecoration(labelText: 'Condition'),
                items: [for (final e in _assetConditions.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                onChanged: (v) => setDialogState(() => condition = v ?? condition),
              ),
              DropdownButtonFormField<String>(
                initialValue: status,
                decoration: const InputDecoration(labelText: 'Status'),
                items: [for (final e in _assetStatuses.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                onChanged: (v) => setDialogState(() => status = v ?? status),
              ),
              const SizedBox(height: 8),
              const Text('Retirement is permanent. Retired assets remain in the register and cannot be edited.'),
            ]),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(dialogContext), child: const Text('Cancel')),
            FilledButton(
              onPressed: () {
                final nextLocation = location.text.trim();
                Navigator.pop(dialogContext, <String, Object?>{
                  if (nextLocation != originalLocation)
                    'location': nextLocation.isEmpty ? null : nextLocation,
                  if (condition != originalCondition) 'condition': condition,
                  if (status != originalStatus) 'status': status,
                });
              },
              child: const Text('Save changes'),
            ),
          ],
        ),
      ),
    );
    location.dispose();
    if (result != null && result.isNotEmpty && mounted) {
      if (result['status'] == 'retired' && asset['status'] != 'retired') {
        final approved = await confirm(
          context,
          title: 'Retire ${str(asset['tag'])}?',
          text: 'Retirement is permanent. The asset remains in the register and cannot be edited or deleted.',
          action: 'Retire asset',
          danger: true,
        );
        if (!approved || !mounted) return;
      }
      await _patch('/api/facilities/assets/${asset['id']}', result, 'Asset updated.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final manager = _canManage;
    final me = app.me;
    if (me == null || !me.inDistrict || !(manager || const {'it_admin', 'superintendent'}.contains(me.role))) {
      return const Scaffold(body: Center(child: Text('Equipment unavailable for this profile.')));
    }
    final api = app.api;
    return Scaffold(
      appBar: AppBar(title: const Text('Equipment and assets')),
      body: Loader<_AssetPage>(
        key: ValueKey((_key, me.userId, me.districtId, me.schoolId, me.role, app.currentContextMembershipId)),
        load: () async {
          // A failed school list leaves rows without a school name, as other district views do.
          final schools = manager ? Future<Json?>.value(null) : api.get('/api/schools').then<Json?>((r) => r, onError: (Object _) => null);
          final page = _AssetPage(await api.get(_pagePath(0)));
          page.schoolNames = {for (final s in objs((await schools)?['data'])) str(s['id']): str(s['name'])};
          return page;
        },
        builder: (context, page, _) {
          final assets = page.assets;
          Future<void> more() async {
            final offset = page.next;
            if (offset == null || page.loading || app.me != me) return;
            setState(() => page.loading = true);
            try {
              final result = _AssetPage(await api.get(_pagePath(offset)));
              if (!mounted || app.me != me) return;
              if (result.legacy || result.next != null && result.next != offset + 50) {
                throw const FormatException('Invalid continuation');
              }
              setState(() {
                assets.addAll(result.assets);
                page.next = result.next;
                page.failed = false;
              });
            } on Object {
              if (mounted && app.me == me) setState(() => page.failed = true);
            } finally {
              if (mounted) setState(() => page.loading = false);
            }
          }
          return ListView(
          padding: const EdgeInsets.all(16),
          children: [
            SectionCard(children: [
              Text('Equipment loaded', style: Theme.of(context).textTheme.titleLarge),
              Text(manager
                  ? 'Register and maintain school equipment. Tags are unique within this school. Retired assets stay in the history.'
                  : 'View every school\'s equipment register. Contact that school\'s maintenance staff or principal to request a correction.'),
              const SizedBox(height: 8),
              Row(children: [
                Expanded(child: StatTile(assets.length, 'loaded')),
                Expanded(child: StatTile(assets.where((a) => a['status'] == 'in_repair').length, 'in repair', warnWhenPositive: true)),
                Expanded(child: StatTile(assets.where((a) => a['status'] == 'retired').length, 'retired')),
              ]),
            ]),
            Semantics(liveRegion: true, child: Text(page.loading ? 'Loading more equipment…'
                : page.failed ? 'Could not load the next page.'
                : '${assets.length} loaded${page.legacy ? ' · List may be incomplete' : page.next != null ? ' · More available' : ''}')),
            if (page.next != null)
              OutlinedButton(
                style: OutlinedButton.styleFrom(minimumSize: const Size(48, 48)),
                onPressed: page.loading ? null : more,
                child: Text(page.failed ? 'Retry loading equipment' : 'Load more equipment'),
              ),
            if (manager)
              SectionCard(title: 'Add an asset', children: [
                TextField(controller: _tag, maxLength: 40, decoration: const InputDecoration(labelText: 'Asset tag')),
                TextField(controller: _name, maxLength: 120, decoration: const InputDecoration(labelText: 'Asset name')),
                DropdownButtonFormField<String>(
                  initialValue: _category,
                  decoration: const InputDecoration(labelText: 'Category'),
                  items: [for (final e in _assetCategories.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                  onChanged: _busy ? null : (v) => setState(() => _category = v ?? _category),
                ),
                TextField(controller: _location, maxLength: 80, decoration: const InputDecoration(labelText: 'Location (optional)')),
                DropdownButtonFormField<String>(
                  initialValue: _condition,
                  decoration: const InputDecoration(labelText: 'Condition'),
                  items: [for (final e in _assetConditions.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                  onChanged: _busy ? null : (v) => setState(() => _condition = v ?? _condition),
                ),
                FilledButton(onPressed: _busy ? null : _add, child: const Text('Add asset')),
              ]),
            SectionCard(title: 'Equipment register', children: [
              if (assets.isEmpty) const EmptyState('No assets have been registered.'),
              for (final asset in assets) ...[
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('${str(asset['name'])} · ${str(asset['tag'])}'),
                  subtitle: Text([
                    if (page.schoolNames[str(asset['school_id'])] case final school?) school,
                    _assetCategories[str(asset['category'])] ?? str(asset['category']),
                    if (strOrNull(asset['location']) != null) str(asset['location']),
                    _assetConditions[str(asset['condition'])] ?? str(asset['condition']),
                  ].join(' · ')),
                  trailing: StatusChip(
                    str(asset['status']),
                    text: _assetStatuses[str(asset['status'])] ?? str(asset['status']),
                    tone: switch (asset['status']) {
                      'in_service' => ChipTone.good,
                      'in_repair' => ChipTone.bad,
                      'retired' => ChipTone.info,
                      _ => ChipTone.waiting,
                    },
                  ),
                ),
                if (manager && asset['status'] != 'retired')
                  Align(
                    alignment: Alignment.centerRight,
                    child: OutlinedButton.icon(
                      onPressed: _busy ? null : () => _edit(asset),
                      icon: const Icon(Icons.edit_outlined),
                      label: const Text('Update asset'),
                    ),
                  ),
                const Divider(),
              ],
            ]),
            const Notice('Classroom devices managed by EduOS remain in the device registry, not this general equipment register.'),
          ],
        );
        },
      ),
    );
  }
}
