import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/models.dart';
import '../widgets.dart';

// Other staff may have a personal list. This screen is only for the district office.
bool canReadDistrictFollowups(Me? me) =>
    me != null && me.inDistrict && me.districtId.isNotEmpty && me.userId.isNotEmpty &&
    me.schoolId == null && me.role == 'superintendent' && me.membershipRole == 'superintendent';

class DistrictFollowupsScreen extends StatelessWidget {
  const DistrictFollowupsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final me = app.me;
    return Scaffold(
      appBar: AppBar(title: const Text('District follow-ups')),
      body: me != null && canReadDistrictFollowups(me)
          ? _Followups(key: ValueKey((me.userId, me.districtId, app.currentContextMembershipId)))
          : const Center(child: Text('Choose a district superintendent profile to view follow-ups.')),
    );
  }
}

const _states = {'open': 'Open', 'in_progress': 'In progress', 'done': 'Done', 'cancelled': 'Cancelled'};

const _filters = {'active': 'Active', ..._states, 'all': 'All statuses'};

class _Followups extends StatefulWidget {
  const _Followups({super.key});

  @override
  State<_Followups> createState() => _FollowupsState();
}

class _FollowupsState extends State<_Followups> {
  String _filter = 'active';

  @override
  Widget build(BuildContext context) {
    final api = AppScope.of(context).api;
    final filter = _filter;
    return Column(children: [
      Padding(
        padding: const EdgeInsets.all(16),
        child: DropdownButtonFormField<String>(
          initialValue: filter,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Follow-up status'),
          items: [
            for (final option in _filters.entries)
              DropdownMenuItem(value: option.key, child: Text(option.value)),
          ],
          onChanged: (value) {
            if (value != null) setState(() => _filter = value);
          },
        ),
      ),
      Expanded(child: Loader<List<Json>>(
        key: ValueKey(filter),
        load: () async {
          final path = Uri(
            path: '/api/cos/followups',
            queryParameters: filter == 'all' ? null : {'status': filter},
          ).toString();
          final data = (await api.get(path))['data'];
          if (data is! List || data.any((row) => row is! Json || row['title'] is! String || !_states.containsKey(row['status']))) {
            throw const FormatException('Invalid follow-up list');
          }
          return objs(data);
        },
        builder: (context, rows, reload) => ListView.builder(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          physics: const AlwaysScrollableScrollPhysics(),
          itemCount: rows.length + 1,
          itemBuilder: (context, index) {
            if (index == 0) {
              return SectionCard(children: [
                if (filter == 'active') const Text('Active includes open and in-progress work.'),
                const Text('District coordination only. Use the web tracker to make changes.'),
                Semantics(liveRegion: true, child: Text(rows.isEmpty
                    ? 'No follow-ups match this status.'
                    : rows.length >= 300
                        ? 'Showing the first 300 results. More may exist.'
                        : 'Results shown: ${rows.length}')),
                TextButton.icon(
                  style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
                  onPressed: reload, icon: const Icon(Icons.refresh), label: const Text('Refresh'),
                ),
              ]);
            }
            final row = rows[index - 1];
            return SectionCard(children: [
              Semantics(header: true, child: Text(str(row['title']), style: Theme.of(context).textTheme.titleMedium)),
              Text(_states[row['status']]!),
              Text(row['schoolId'] == null ? 'District-wide' : str(row['schoolName'], 'School name unavailable')),
              Text('Owner: ${str(row['ownerName'], 'Name unavailable')}'),
              // Calendar dates and overdue flags are already district-local.
              Text(row['dueOn'] == null ? 'No due date' : 'Due ${row['dueOn']}${row['overdue'] == true ? ' · Overdue' : ''}'),
              if (str(row['detail']).trim().isNotEmpty) Text(str(row['detail'])),
              if (str(row['closeNote']).trim().isNotEmpty) Text('Closing note: ${row['closeNote']}'),
            ]);
          },
        ),
      )),
    ]);
  }
}
