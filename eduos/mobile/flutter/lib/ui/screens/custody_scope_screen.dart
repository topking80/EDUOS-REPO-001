import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// How far a custody restriction reaches (db/202): the district sets the
/// minimum; a school may go further for itself, never less. Same choices as
/// the web Account page. GET/PUT /api/custody-scope.
class CustodyScopeScreen extends StatefulWidget {
  const CustodyScopeScreen({super.key});

  @override
  State<CustodyScopeScreen> createState() => _CustodyScopeScreenState();
}

class _CustodyScopeScreenState extends State<CustodyScopeScreen> {
  Key _key = UniqueKey();
  // The choices on screen; null on a school means "follow the district".
  bool? _app, _alerts, _visits;
  bool _edited = false, _saving = false;

  static const _appText = 'Also hide the child from that guardian across the parent app (children, attendance, assignments, messages, permission slips, photo consent)';
  static const _visitsText = 'Also warn the principal, school officer and safety contact when a visitor\'s name is close to that guardian\'s (the front desk isn\'t told)';
  static const _alertsText = 'Also leave that guardian out of emergency and reunification notices';

  Future<void> _save(bool district, bool hasVisits) async {
    setState(() => _saving = true);
    try {
      await AppScope.read(context).api.put('/api/custody-scope', {
        'level': district ? 'district' : 'school',
        'parentApp': _app,
        'safetyAlerts': _alerts,
        if (hasVisits) 'visitorDesk': _visits,
      });
      if (!mounted) return;
      toast(context, 'Saved.');
      setState(() {
        _edited = false;
        _key = UniqueKey();
      });
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Settings change only online.' : e.error == 'schools_can_only_add' ? 'Your school can\'t set less than the district.' : 'Couldn\'t save.');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _choice({required String label, required bool district, required bool districtOn, required bool? value, required ValueChanged<bool?> onChanged}) {
    if (!district && districtOn) {
      return ListTile(contentPadding: EdgeInsets.zero, title: Text(label), subtitle: const Text('Yes: the district requires it'));
    }
    final items = district
        ? const [DropdownMenuItem<bool?>(value: true, child: Text('Yes, across the district')), DropdownMenuItem<bool?>(value: false, child: Text('No'))]
        : const [DropdownMenuItem<bool?>(value: null, child: Text('No (follow the district)')), DropdownMenuItem<bool?>(value: true, child: Text('Yes, at this school'))];
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: DropdownButtonFormField<bool?>(initialValue: value, isExpanded: true, decoration: InputDecoration(labelText: label), items: items, onChanged: onChanged),
    );
  }

  @override
  Widget build(BuildContext context) {
    final district = AppScope.of(context).me?.role == 'superintendent';
    return Scaffold(
      appBar: AppBar(title: const Text('Custody restrictions')),
      body: Loader<Json>(
        key: _key,
        load: () async => obj((await AppScope.read(context).api.get('/api/custody-scope'))['data']),
        builder: (context, r, _) {
          final d = obj(r['district']), school = obj(r['school']);
          final dApp = d['parentApp'] == true, dAlerts = d['safetyAlerts'] == true, dVisits = d['visitorDesk'] == true;
          final hasVisits = d.containsKey('visitorDesk'); // VISIT-01: a server from before db/418 doesn't know it
          bool? stored(Object? v) => v is bool ? v : null;
          if (!_edited) {
            _app = district ? dApp : stored(school['parentApp']);
            _alerts = district ? dAlerts : stored(school['safetyAlerts']);
            _visits = district ? dVisits : stored(school['visitorDesk']);
          }
          return ListView(padding: const EdgeInsets.all(16), children: [
            const Notice('A court order or disputed guardianship recorded on a learner always keeps that guardian out of Student History, time capsules, the health office and pick-up. These choices decide whether it reaches further.'),
            Text(district ? 'This is the minimum for every school. A school can go further for itself, never less.' : 'The district sets the minimum. Your school can go further, never less.',
                style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 12),
            SectionCard(children: [
              _choice(label: _appText, district: district, districtOn: dApp, value: _app, onChanged: (v) => setState(() { _app = v; _edited = true; })),
              _choice(label: _alertsText, district: district, districtOn: dAlerts, value: _alerts, onChanged: (v) => setState(() { _alerts = v; _edited = true; })),
              if (hasVisits) _choice(label: _visitsText, district: district, districtOn: dVisits, value: _visits, onChanged: (v) => setState(() { _visits = v; _edited = true; })),
              FilledButton(onPressed: _saving || !_edited ? null : () => _save(district, hasVisits), child: const Text('Save')),
            ]),
          ]);
        },
      ),
    );
  }
}
