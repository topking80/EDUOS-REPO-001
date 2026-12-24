import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _roleText = {'principal': 'Principal', 'vice_principal': 'Vice principal'};

/// SAFE-06: the superintendent names district safety leads, who can send and
/// clear district alerts too (GET /api/district-alerts/leads,
/// PUT /api/district-alerts/leads/:userId {on}). Only an active principal or
/// vice principal in the district can be one. Writes go straight to the API,
/// never the offline queue.
class SafetyLeadsScreen extends StatefulWidget {
  const SafetyLeadsScreen({super.key});

  @override
  State<SafetyLeadsScreen> createState() => _SafetyLeadsScreenState();
}

class _SafetyLeadsScreenState extends State<SafetyLeadsScreen> {
  Key _key = UniqueKey();
  bool _busy = false;

  Future<void> _set(String userId, String name, bool on) async {
    if (!on &&
        !await confirm(context,
            title: 'Remove $name as a safety lead?', text: 'They can no longer send or clear district alerts.', action: 'Remove', danger: true)) {
      return;
    }
    if (!mounted) return;
    setState(() {
      _busy = true;
    });
    try {
      await AppScope.read(context).api.put('/api/district-alerts/leads/$userId', {'on': on});
      if (!mounted) return;
      toast(context, on ? 'Named as a safety lead.' : 'Removed as a safety lead.');
      setState(() {
        _key = UniqueKey();
      });
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, switch (e) {
          ApiException(error: 'not_eligible') => 'Only an active principal or vice principal can be a safety lead.',
          ApiException(isOffline: true) => 'You\'re offline. This needs a connection.',
          _ => 'Couldn\'t save. Try again.',
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    // The server lets only the superintendent change leads (db/282); the screen offers no switch to anyone else.
    final superintendent = app.me?.role == 'superintendent';
    return Scaffold(
      appBar: AppBar(title: const Text('Safety leads')),
      body: Loader<Json>(
        key: _key,
        load: () async => obj((await app.api.get('/api/district-alerts/leads'))['data']),
        builder: (context, d, _) {
          final leads = objs(d['leads']);
          final named = {for (final l in leads) str(l['userId'])};
          final eligible = objs(d['eligible']).where((p) => !named.contains(str(p['id']))).toList();
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: 'Safety leads (${leads.length})', children: [
              if (leads.isEmpty) const EmptyState('No safety leads yet. Name a principal or vice principal below.'),
              for (final l in leads)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(l['name'])),
                  subtitle: Text('Named ${fmtDay(date(l['namedAt']))}'),
                  trailing: superintendent
                      ? OutlinedButton(
                          onPressed: _busy ? null : () => _set(str(l['userId']), str(l['name']), false),
                          child: Text('Remove', semanticsLabel: 'Remove ${str(l['name'])} as a safety lead'),
                        )
                      : null,
                ),
            ]),
            if (superintendent)
              SectionCard(title: 'Principals and vice principals', children: [
                if (eligible.isEmpty) const EmptyState('Everyone who can be a lead already is one.'),
                for (final p in eligible)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(str(p['name'])),
                    subtitle: Text(_roleText[str(p['role'])] ?? str(p['role'])),
                    trailing: FilledButton.tonal(
                      onPressed: _busy ? null : () => _set(str(p['id']), str(p['name']), true),
                      child: Text('Name as lead', semanticsLabel: 'Name ${str(p['name'])} as a safety lead'),
                    ),
                  ),
              ]),
            const Notice('A safety lead can send and clear district alerts, as you can. Removing a lead takes that away at once.'),
          ]);
        },
      ),
    );
  }
}
