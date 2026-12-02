import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// The district's location and time zone (db/213), asked for when the
/// district is set up, and the server's clock against the time server. Same
/// as the web Account page. GET/PUT /api/admin/district-place.
class DistrictPlaceScreen extends StatefulWidget {
  const DistrictPlaceScreen({super.key});

  @override
  State<DistrictPlaceScreen> createState() => _DistrictPlaceScreenState();
}

class _DistrictPlaceScreenState extends State<DistrictPlaceScreen> {
  Key _key = UniqueKey();
  final _location = TextEditingController(), _zone = TextEditingController();
  bool _follow = true, _loaded = false, _saving = false;

  @override
  void dispose() {
    _location.dispose();
    _zone.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    try {
      final out = obj((await AppScope.read(context).api.put('/api/admin/district-place', {
        'location': _location.text.trim(),
        'timeZone': _zone.text.trim(),
        'applyToSchools': _follow,
      }))['data']);
      if (!mounted) return;
      final moved = out['schoolsMoved'] is int ? out['schoolsMoved'] as int : 0;
      toast(context, moved > 0 ? 'Saved. $moved school${moved == 1 ? '' : 's'} moved to ${out['timeZone']}.' : 'Saved.');
      setState(() {
        _loaded = false;
        _key = UniqueKey();
      });
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, e.isOffline ? 'You\'re offline. Settings change only online.'
            : e.error == 'unknown_time_zone' || e.error == 'invalid_district_place' ? 'Check the location and the time zone (for example America/Chicago).' : 'Couldn\'t save.');
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('District location and time zone')),
      body: Loader<Json>(
        key: _key,
        load: () async => obj((await AppScope.read(context).api.get('/api/admin/district-place'))['data']),
        builder: (context, r, _) {
          if (!_loaded) {
            _location.text = (r['location'] as String?) ?? '';
            _zone.text = (r['timeZone'] as String?) ?? '';
            _loaded = true;
          }
          final clock = obj(r['clock']);
          final off = clock['ok'] == false;
          return ListView(padding: const EdgeInsets.all(16), children: [
            if (r['needsSetup'] == true)
              const Notice('Set where the district is and its time zone. District deadlines use this day, and new schools start in this time zone.'),
            SectionCard(children: [
              TextField(controller: _location, maxLength: 160, decoration: const InputDecoration(labelText: 'Location', hintText: 'City, region, country')),
              TextField(controller: _zone, autocorrect: false, decoration: const InputDecoration(labelText: 'Time zone', hintText: 'For example America/Chicago')),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                value: _follow,
                onChanged: (v) => setState(() => _follow = v ?? false),
                title: const Text('Move schools still on the district\'s previous time zone to this one'),
              ),
              FilledButton(onPressed: _saving ? null : _save, child: const Text('Save')),
            ]),
            SectionCard(title: 'Server clock', children: [
              Semantics(
                liveRegion: off,
                child: Text((clock['summary'] as String?) ?? 'Not checked yet.',
                    style: off ? TextStyle(color: Theme.of(context).colorScheme.error, fontWeight: FontWeight.w600) : null),
              ),
            ]),
          ]);
        },
      ),
    );
  }
}
