// PHOTO-01 on the phone: a guardian approves, withdraws and restores a child's
// photo; a superintendent or principal sets where photos are not shown or taken.
// A photo is shown to a person and never used to match or identify anyone.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/history_models.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'time_capsule/history_widgets.dart';

String _failed(ApiException e) => e.isOffline ? 'You\'re offline. Nothing was saved.' : 'Couldn\'t save that.';

/// On a child's card. Shows nothing when there is no photo or the server says it isn't this person's to decide.
class FamilyPhotoBlock extends StatefulWidget {
  const FamilyPhotoBlock({super.key, required this.studentId, required this.name});
  final String studentId;
  final String name;

  @override
  State<FamilyPhotoBlock> createState() => _FamilyPhotoBlockState();
}

class _FamilyPhotoBlockState extends State<FamilyPhotoBlock> {
  Json _status = const {};
  bool? _withdrawn;
  bool _busy = false;

  String get _path => '/api/students/${Uri.encodeComponent(widget.studentId)}/profile-photo';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<Json> _get(String path) async {
    try {
      final data = (await AppScope.read(context).api.get(path))['data'];
      return data is Map ? obj(data) : const {};
    } on ApiException {
      return const {};
    }
  }

  Future<void> _load() async {
    final status = await _get(_path);
    if (!mounted) return;
    final withdrawal = await _get('$_path/withdrawal');
    if (!mounted) return;
    setState(() {
      _status = status;
      _withdrawn = withdrawal['withdrawn'] is bool ? withdrawal['withdrawn'] as bool : null;
    });
  }

  Future<void> _send(Future<Object?> Function() send, String done) async {
    setState(() => _busy = true);
    try {
      await send();
      if (mounted) toast(context, done);
      if (mounted) await _load();
    } on ApiException catch (e) {
      if (mounted) toast(context, _failed(e));
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    final pending = _status['canDecide'] == true && _status['pending'] is Map ? obj(_status['pending']) : null;
    final approved = _status['approved'] is Map;
    final withdrawn = _withdrawn;
    final canWithdraw = withdrawn != null && (withdrawn || approved);
    if (pending == null && !canWithdraw) return const SizedBox.shrink();
    void decide(String decision, String done) => _send(() => api.post('$_path/decision', {'decision': decision}), done);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const SizedBox(height: 12),
      if (pending != null) ...[
        Text('New profile photo to approve', style: Theme.of(context).textTheme.titleSmall),
        HistoryPhotoView(HistoryPhoto(id: str(pending['assetId']), alt: strOrNull(pending['alt'])), size: 160),
        const Text('The school added this photo. Only people who can already see your child\'s record see it.'),
        Wrap(spacing: 8, children: [
          FilledButton(onPressed: _busy ? null : () => decide('approve', 'Photo approved.'), child: Text('Approve photo of ${widget.name}')),
          OutlinedButton(onPressed: _busy ? null : () => decide('reject', 'Photo not approved.'), child: const Text('Don\'t approve')),
        ]),
      ],
      if (canWithdraw && withdrawn) ...[
        const Text('You\'ve withdrawn the photo. Staff don\'t see it on class rolls, bus lists or at pick-up. You and the school\'s leaders still do.'),
        OutlinedButton(
          onPressed: _busy ? null : () => _send(() => api.put('$_path/withdrawal', {'withdrawn': false}), 'Photo restored.'),
          child: Text('Show ${widget.name}\'s photo to staff again'),
        ),
      ] else if (canWithdraw)
        TextButton(
          onPressed: _busy
              ? null
              : () async {
                  if (!await confirm(context,
                      title: 'Withdraw ${widget.name}\'s photo?',
                      text: 'Staff stop seeing it. During an emergency alert it stays visible until the alert ends.',
                      action: 'Withdraw photo',
                      dismiss: 'Keep it',
                      danger: true)) {
                    return;
                  }
                  if (mounted) await _send(() => api.put('$_path/withdrawal', {'withdrawn': true}), 'Photo withdrawn.');
                },
          child: Text('Withdraw ${widget.name}\'s photo'),
        ),
    ]);
  }
}

class PhotoRulesEntry extends StatelessWidget {
  const PhotoRulesEntry({super.key});

  @override
  Widget build(BuildContext context) {
    if (!const {'principal', 'superintendent'}.contains(AppScope.of(context).me?.role)) return const SizedBox.shrink();
    return SectionCard(title: 'Student photos', children: [
      OutlinedButton.icon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const PhotoRulesScreen())),
        icon: const Icon(Icons.no_photography_outlined),
        label: const Text('Student photo rules'),
      ),
    ]);
  }
}

const _places = {'roll': 'Don\'t show on class rolls', 'run': 'Don\'t show to bus drivers', 'pickup': 'Don\'t show at pick-up', 'capture': 'Don\'t take new photos'};

/// A principal sets their own school's rules; the stricter of district and school wins.
class PhotoRulesScreen extends StatefulWidget {
  const PhotoRulesScreen({super.key});

  @override
  State<PhotoRulesScreen> createState() => _PhotoRulesScreenState();
}

class _PhotoRulesScreenState extends State<PhotoRulesScreen> {
  Json? _settings;
  List<Json> _rules = const [];
  List<Json> _schools = const [];
  String _school = '';
  bool _broken = false, _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final api = AppScope.read(context).api;
    final district = AppScope.read(context).me?.role == 'superintendent';
    try {
      final settings = obj((await api.get('/api/student-photos/settings'))['data']);
      final rules = objs(obj((await api.get('/api/student-photos/restrictions'))['data'])['restrictions']);
      final schools = district ? objs((await api.get('/api/schools'))['data']).where((s) => s['status'] != 'inactive').toList() : const <Json>[];
      if (!mounted) return;
      setState(() {
        _settings = settings;
        _rules = rules;
        _schools = schools;
        _broken = false;
      });
    } on ApiException {
      if (mounted) setState(() => _broken = true);
    }
  }

  Future<void> _save(Future<Object?> Function() send) async {
    setState(() => _busy = true);
    try {
      await send();
      if (mounted) toast(context, 'Saved.');
      if (mounted) await _load();
    } on ApiException catch (e) {
      if (mounted) toast(context, _failed(e));
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api, settings = _settings;
    final district = AppScope.read(context).me?.role == 'superintendent';
    final enabled = settings?['enabled'] == true, storage = settings?['storageReady'] == true;
    return Scaffold(
      appBar: AppBar(title: const Text('Student photo rules')),
      body: _broken
          ? const Center(child: Text('Couldn\'t load the photo rules.'))
          : settings == null
              ? const Center(child: CircularProgressIndicator())
              : ListView(padding: const EdgeInsets.all(16), children: [
                  if (settings['canEdit'] == true)
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Profile photos are on for this district'),
                      subtitle: storage ? null : const Text('Photo storage and malware scanning must be set up before photos can be turned on.'),
                      value: enabled,
                      onChanged: _busy || (!enabled && !storage) ? null : (on) => _save(() => api.put('/api/student-photos/settings', {'enabled': on})),
                    )
                  else
                    Text('The district has profile photos ${enabled ? 'on' : 'off'}.'),
                  if (district)
                    DropdownButtonFormField<String>(
                      initialValue: _school,
                      decoration: const InputDecoration(labelText: 'Rules for'),
                      items: [
                        const DropdownMenuItem(value: '', child: Text('The whole district')),
                        for (final s in _schools) DropdownMenuItem(value: str(s['id']), child: Text(str(s['name']))),
                      ],
                      onChanged: (v) => setState(() => _school = v!),
                    ),
                  for (final place in _places.entries)
                    Builder(builder: (context) {
                      final byDistrict = (!district || _school.isNotEmpty) && _rules.any((r) => r['place'] == place.key && r['schoolId'] == null);
                      final mine = _rules.any((r) => r['place'] == place.key && (district ? (r['schoolId'] ?? '') == _school : r['schoolId'] != null));
                      return CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(byDistrict ? '${place.value} (set by the district)' : place.value),
                        value: byDistrict || mine,
                        onChanged: _busy || byDistrict
                            ? null
                            : (on) => _save(() => api.put('/api/student-photos/restrictions',
                                {'place': place.key, 'on': on, if (district) 'schoolId': _school.isEmpty ? null : _school})),
                      );
                    }),
                  const Text('During a live emergency alert, staff see photos so children can be identified.'),
                ]),
    );
  }
}
