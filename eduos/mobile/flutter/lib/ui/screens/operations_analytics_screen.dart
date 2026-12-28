import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// The roles GET /api/operations-analytics answers (a vice principal reads as a principal).
const operationsAnalyticsRoles = {'principal', 'vice_principal', 'superintendent'};
const _domainText = {'facilities': 'Facilities', 'meal_service': 'Meal service', 'supply_requests': 'Supply requests', 'library_checkouts': 'Library checkouts'};

/// OPS-16: a button to the operations counts, shown only to the roles the API answers.
class OperationsAnalyticsEntry extends StatelessWidget {
  const OperationsAnalyticsEntry({super.key});

  @override
  Widget build(BuildContext context) {
    if (!operationsAnalyticsRoles.contains(AppScope.of(context).me?.role)) return const SizedBox.shrink();
    return SectionCard(title: 'Operations counts', children: [
      const Text('How much facilities, meal-service and supply work is open, in progress and done, and library checkouts by week. Counts only.'),
      const SizedBox(height: 8),
      FilledButton.tonalIcon(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const OperationsAnalyticsScreen())),
        icon: const Icon(Icons.bar_chart),
        label: const Text('Open operations counts'),
      ),
    ]);
  }
}

/// OPS-16: school operational analytics, counts per school and queue as the API returns them.
/// The server applies each school's supply-request minimum and the library's weekly minimum; this screen never computes counts.
class OperationsAnalyticsScreen extends StatelessWidget {
  const OperationsAnalyticsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Scaffold(
      appBar: AppBar(title: const Text('Operations counts')),
      body: Loader<List<Json>>(
        load: () async => objs((await api.get('/api/operations-analytics'))['data']),
        builder: (context, list, _) {
          final schools = <String, List<Json>>{};
          for (final r in list) {
            schools.putIfAbsent(str(r['schoolId']), () => []).add(r);
          }
          return ListView(padding: const EdgeInsets.all(16), children: [
            const Notice('Counts of work, never people or item text. Health office and counseling are left out. '
                'A school\'s supply requests show only once it has at least its minimum number of requests. '
                'Library checkouts show by week, and only for a week with at least 5, never who borrowed or what.'),
            if (schools.isEmpty) const EmptyState('No operations counts yet. They appear once facilities or meal-service work is logged.'),
            for (final e in schools.entries)
              SectionCard(title: str(e.value.first['schoolName'], 'School'), children: [
                for (final r in e.value) ...[
                  Semantics(header: true, child: Text(_domainText[str(r['domain'])] ?? str(r['domain']), style: Theme.of(context).textTheme.titleSmall)),
                  const SizedBox(height: 4),
                  if (r['weeks'] is List)
                    Wrap(spacing: 16, runSpacing: 8, children: [
                      for (final w in objs(r['weeks'])) StatTile(integer(w['checkouts']), 'week of ${fmtDay(date(w['weekStart']))}'),
                    ])
                  else
                    Wrap(spacing: 16, runSpacing: 8, children: [
                      StatTile(integer(r['open']), 'open'),
                      StatTile(integer(r['inProgress']), r['domain'] == 'supply_requests' ? 'approved' : 'in progress'),
                      StatTile(integer(r['completedLast30Days']), 'done (30 days)'),
                      if (r.containsKey('highPriorityOpen')) StatTile(integer(r['highPriorityOpen']), 'high or urgent', warnWhenPositive: true),
                      if (r.containsKey('oldestOpenDays')) StatTile(integer(r['oldestOpenDays']), 'days, oldest open'),
                    ]),
                  const Divider(),
                ],
              ]),
          ]);
        },
      ),
    );
  }
}
