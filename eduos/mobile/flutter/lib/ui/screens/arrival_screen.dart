import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'bus_eligibility_screens.dart';
import 'student_photo.dart' show AdultPhoto;

/// Today's bus check-ins for the family's riders (GET /api/transport/today),
/// then each child's "Ask for the bus" and its answer (TRN-06 slice 5), also
/// before the child has a bus.
class ArrivalScreen extends StatelessWidget {
  const ArrivalScreen({super.key});

  /// The family's children (GET /api/home); none when it fails, so check-ins still show.
  static Future<List<ChildSummary>> _children(ApiClient api) async {
    try {
      return objs(obj((await api.get('/api/home'))['data'])['children']).map(ChildSummary.fromJson).toList();
    } on ApiException {
      return const [];
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    return Loader<(List<Rider>, List<ChildSummary>)>(
      load: () async {
        final kids = app.me?.role == 'parent' ? _children(app.api) : Future.value(const <ChildSummary>[]);
        final riders = objs(obj((await app.api.get('/api/transport/today'))['data'])['riders']).map(Rider.fromJson).toList();
        return (riders, await kids);
      },
      builder: (context, d, _) {
        final (riders, kids) = d;
        return ListView(padding: const EdgeInsets.all(16), children: [
          if (riders.isEmpty) const EmptyState('No bus assignments for your children.'),
          for (final r in riders)
            SectionCard(children: [
              Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(r.name, style: Theme.of(context).textTheme.titleMedium),
                    Text('${r.busLabel} · ${r.routeName} · stop ${r.stopName}${r.stopTime == null ? '' : ' (${r.stopTime})'}',
                        style: Theme.of(context).textTheme.bodySmall),
                  ]),
                ),
                StatusChip(r.status),
              ]),
              if (r.driverPhoto != null) ...[
                AdultPhoto(r.driverPhoto, label: 'Photo of the driver', size: 64),
                const Text('Driving this run now'),
              ],
              const SizedBox(height: 8),
              if (r.events.isEmpty)
                Text(r.runId != null ? 'The run has started. No check-in for this child yet.' : 'This run hasn\'t started yet.')
              else
                for (final e in r.events)
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    leading: Text(fmtTime(e.at)),
                    title: Text('${statusLabel(e.event)} ${e.isSchool ? 'at school' : 'at ${e.stopName}'}'),
                  ),
            ]),
          for (final k in kids) FamilyBusCard(key: ValueKey('bus/${k.id}'), studentId: k.id, name: k.name),
          const Notice('These are check-ins the driver taps at each stop. EduOS never tracks your child\'s location, and the app never asks for yours.'),
        ]);
      },
    );
  }
}
