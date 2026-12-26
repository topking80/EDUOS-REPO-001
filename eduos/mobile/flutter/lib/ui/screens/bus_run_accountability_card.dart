import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// TRN-09: during a live incident, how many riders are accounted for on each
/// bus run in progress at the school. Counts only, for safety leads
/// (GET /api/safety/incidents/:id/transport-accountability): no names, stops,
/// times or bus location.
class BusRunAccountabilityCard extends StatelessWidget {
  const BusRunAccountabilityCard({super.key, required this.incidentId});
  final String incidentId;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    return InlineLoader<List<Json>>(
      load: () async => objs(obj((await app.api.get('/api/safety/incidents/$incidentId/transport-accountability'))['data'])['runs']),
      builder: (context, runs) => SectionCard(title: 'Bus runs in progress', children: [
        if (runs.isEmpty) const EmptyState('No bus runs are in progress at this school.'),
        for (final r in runs) ...[
          Text('${str(r['routeName'])} · ${str(r['busLabel'])} · ${r['direction'] == 'am' ? 'morning' : 'afternoon'} run',
              style: const TextStyle(fontWeight: FontWeight.w600)),
          Text('${integer(obj(r['counts'])['riders'])} ${integer(obj(r['counts'])['riders']) == 1 ? 'rider' : 'riders'} assigned',
              style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 8),
          Wrap(runSpacing: 12, children: [
            for (final (k, label, warn) in [
              ('onBoard', 'on the bus', false),
              ('alighted', 'off the bus', false),
              ('notRiding', 'not riding today', false),
              ('expected', 'not checked in yet', true),
            ])
              SizedBox(width: 104, child: StatTile(integer(obj(r['counts'])[k]), label, warnWhenPositive: warn)),
          ]),
          const SizedBox(height: 12),
        ],
        Text('Counts from drivers\' check-ins only. No names, stops, times or bus location are shown here.', style: Theme.of(context).textTheme.bodySmall),
      ]),
    );
  }
}
