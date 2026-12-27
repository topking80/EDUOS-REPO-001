import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _status = {
  'present': ('Present', ChipTone.good),
  'extra': ('In another room', ChipTone.good),
  'released': ('Marked released in roll call', ChipTone.good),
  'injured': ('Injured', ChipTone.bad),
  'missing': ('Reported missing', ChipTone.bad),
};

/// Who is still with the school and who left with whom, for school leads once
/// reunification starts (GET /api/safety/incidents/:id/reunification-manifest).
/// Releasing stays at the pick-up line. It needs a connection and is never stored.
class ReunificationListCard extends StatefulWidget {
  const ReunificationListCard({super.key, required this.incidentId});
  final String incidentId;

  @override
  State<ReunificationListCard> createState() => _ReunificationListCardState();
}

class _ReunificationListCardState extends State<ReunificationListCard> {
  Key _key = UniqueKey();
  final _find = TextEditingController();

  @override
  void dispose() {
    _find.dispose();
    super.dispose();
  }

  String _who(Json x) => '${str(x['name'])}${strOrNull(x['grade']) == null ? '' : ' · grade ${x['grade']}'}';

  @override
  Widget build(BuildContext context) {
    return InlineLoader<Json>(
      key: _key,
      load: () async => obj((await AppScope.read(context).api.get('/api/safety/incidents/${widget.incidentId}/reunification-manifest'))['data']),
      builder: (context, d) {
        final summary = obj(d['summary']), q = _find.text.trim().toLowerCase();
        final hit = objs(d['learners']).where((x) => str(x['name']).toLowerCase().contains(q)).toList();
        final here = hit.where((x) => x['releasedAt'] == null).toList(), gone = hit.where((x) => x['releasedAt'] != null).toList();
        final heading = Theme.of(context).textTheme.titleSmall;
        return SectionCard(title: 'Reunification list', children: [
          Text('From teachers\' roll calls and releases at the pick-up line. Up to 1,000 students, by name.', style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 8),
          Wrap(runSpacing: 12, children: [
            for (final (k, label, warn) in [
              ('awaitingGuardianRelease', 'still with the school', true),
              ('released', 'released', false),
              ('missing', 'missing', true),
              ('injured', 'injured', true),
              ('awaitingRollcall', 'not in a roll call yet', true),
            ])
              SizedBox(width: 104, child: StatTile(integer(summary[k]), label, warnWhenPositive: warn)),
          ]),
          TextField(controller: _find, maxLength: 100, onChanged: (_) => setState(() {}), decoration: const InputDecoration(labelText: 'Find a student', counterText: '')),
          const SizedBox(height: 12),
          Semantics(header: true, child: Text('Still with the school', style: heading)),
          if (here.isEmpty) EmptyState(q.isEmpty ? 'Every student has been released.' : 'No match.'),
          for (final x in here)
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: Text(_who(x), style: const TextStyle(fontWeight: FontWeight.w600)),
              subtitle: integer(x['eligibleGuardians']) > 0 ? null : const Text('No parent or guardian is linked in EduOS. Check the school\'s own records.'),
              trailing: StatusChip('expected', text: _status[x['rollcallStatus']]?.$1 ?? 'Not reported yet', tone: _status[x['rollcallStatus']]?.$2 ?? ChipTone.waiting),
            ),
          const SizedBox(height: 12),
          Semantics(header: true, child: Text('Released', style: heading)),
          if (gone.isEmpty) EmptyState(q.isEmpty ? 'No one has been released yet.' : 'No match.'),
          for (final x in gone)
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: Text(_who(x), style: const TextStyle(fontWeight: FontWeight.w600)),
              subtitle: Text('${strOrNull(x['releasedTo']) == null ? 'At the pick-up line' : 'To ${x['releasedTo']}'} · ${fmtTime(date(x['releasedAt']))}'),
            ),
          OutlinedButton(onPressed: () => setState(() => _key = UniqueKey()), child: const Text('Refresh the list')),
        ]);
      },
    );
  }
}
