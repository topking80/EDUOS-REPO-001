import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

bool _canRead(Me? me) =>
    me != null &&
    me.inDistrict &&
    me.districtId.isNotEmpty &&
    (me.role == 'superintendent' ||
        (me.role == 'principal' && (me.schoolId?.isNotEmpty ?? false)));

class TransportWorkOrdersEntry extends StatelessWidget {
  const TransportWorkOrdersEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    if (app.isTv || !_canRead(app.me)) return const SizedBox.shrink();
    return SectionCard(
      title: 'Bus maintenance',
      children: [
        const Text(
          'Review open and completed vehicle maintenance work orders.',
        ),
        const SizedBox(height: 8),
        FilledButton.tonalIcon(
          onPressed: () => Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) => const TransportWorkOrdersScreen(),
            ),
          ),
          icon: const Icon(Icons.build_outlined),
          label: const Text('View bus maintenance'),
        ),
      ],
    );
  }
}

/// TRN-07: read the existing school-scoped record. Opening and closing work
/// orders stay on the web; this view does not certify a vehicle as safe.
class TransportWorkOrdersScreen extends StatefulWidget {
  const TransportWorkOrdersScreen({super.key});

  @override
  State<TransportWorkOrdersScreen> createState() =>
      _TransportWorkOrdersScreenState();
}

class _TransportWorkOrdersScreenState extends State<TransportWorkOrdersScreen> {
  (String, String, String, String?, String, String)? _profile;
  bool _captured = false;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final me = app.me;
    final profile = me == null
        ? null
        : (
            me.userId,
            me.districtId,
            me.role,
            me.schoolId,
            me.membershipRole,
            me.tenantKind,
          );
    if (!_captured) {
      _profile = profile;
      _captured = true;
    }
    final allowed = !app.isTv && _canRead(me) && profile == _profile;
    return Scaffold(
      appBar: AppBar(title: const Text('Bus maintenance')),
      body: !allowed
          ? const Padding(
              padding: EdgeInsets.all(16),
              child: Notice(
                'This record is not available in your current profile.',
              ),
            )
          : Loader<List<Json>>(
              key: ValueKey(profile),
              load: () async {
                final data = (await app.api.get(
                  '/api/transport/work-orders',
                ))['data'];
                if (data is! List) {
                  throw const FormatException('Invalid work orders');
                }
                return objs(data);
              },
              builder: (context, data, reload) {
                // The API enforces the district and school; never display a
                // mismatched school even if a response is malformed.
                final rows = data
                    .where(
                      (row) =>
                          str(row['school_id']).isNotEmpty &&
                          str(row['bus_label']).isNotEmpty &&
                          str(row['title']).isNotEmpty &&
                          const {
                            'open',
                            'done',
                            'cancelled',
                          }.contains(row['status']) &&
                          (me!.role == 'superintendent' ||
                              row['school_id'] == me.schoolId),
                    )
                    .toList();
                return ListView(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.all(16),
                  children: [
                    const Notice(
                      'Read only. Open or close work orders in the web app. A completed work order does not clear a vehicle inspection.',
                    ),
                    if (data.length >= 200)
                      const Notice(
                        'Showing up to 200 recent records; older work orders may not appear.',
                      ),
                    if (rows.length != data.length)
                      const Notice('Some records could not be shown.'),
                    if (rows.isEmpty)
                      const SectionCard(
                        children: [
                          EmptyState(
                            'No maintenance work orders are available.',
                          ),
                        ],
                      ),
                    for (final status in ['open', 'done', 'cancelled'])
                      if (rows.any((row) => row['status'] == status)) ...[
                        Semantics(
                          header: true,
                          child: Text(switch (status) {
                            'open' => 'Open',
                            'done' => 'Completed',
                            _ => 'Cancelled',
                          }, style: Theme.of(context).textTheme.titleMedium),
                        ),
                        const SizedBox(height: 8),
                        for (final row in rows.where(
                          (row) => row['status'] == status,
                        ))
                          SectionCard(
                            title: str(row['title']),
                            children: [
                              Text(
                                [
                                  str(row['bus_label']),
                                  str(row['school_name']),
                                ].where((v) => v.isNotEmpty).join(' · '),
                              ),
                              Align(
                                alignment: Alignment.centerLeft,
                                child: StatusChip(
                                  status == 'open'
                                      ? 'expected'
                                      : status == 'done'
                                      ? 'present'
                                      : 'none',
                                  text: switch (status) {
                                    'open' => 'Open',
                                    'done' => 'Completed',
                                    _ => 'Cancelled',
                                  },
                                ),
                              ),
                              if (fmtDate(row['opened_at']).isNotEmpty)
                                Text('Opened: ${fmtDate(row['opened_at'])}'),
                              if (str(row['detail']).isNotEmpty)
                                Text(str(row['detail'])),
                              if (fmtDate(row['closed_at']).isNotEmpty)
                                Text('Closed: ${fmtDate(row['closed_at'])}'),
                              if (str(row['resolution']).isNotEmpty)
                                Text('Resolution: ${str(row['resolution'])}'),
                            ],
                          ),
                      ],
                  ],
                );
              },
            ),
    );
  }
}
