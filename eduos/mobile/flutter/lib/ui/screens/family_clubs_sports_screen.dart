import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// Follows `page.nextOffset` so the filters below see every row, 20 pages at most.
/// shortcut: offset pages can repeat or skip a row edited mid-load; Refresh reloads.
Future<({List<Json> rows, bool incomplete})> _listings(ApiClient api, Uri path) async {
  final rows = <Json>[];
  var offset = 0;
  for (var page = 0; page < 20; page++) {
    final response = await api.get('${offset == 0 ? path : path.replace(queryParameters: {...path.queryParameters, 'offset': '$offset'})}');
    if (response['data'] is! List) throw const FormatException('Missing listings');
    rows.addAll(objs(response['data']));
    final next = obj(response['page'])['nextOffset'];
    // A server without pages still stops at 500.
    if (next == null) return (rows: rows, incomplete: !response.containsKey('page') && rows.length >= 500);
    if (next is! int || next <= offset) throw const FormatException('Bad page');
    offset = next;
  }
  return (rows: rows, incomplete: true);
}

/// APP-02: published school listings only. No child or membership lookup.
class FamilyClubsSportsScreen extends StatefulWidget {
  const FamilyClubsSportsScreen({super.key});

  @override
  State<FamilyClubsSportsScreen> createState() => _FamilyClubsSportsScreenState();
}

class _FamilyClubsSportsScreenState extends State<FamilyClubsSportsScreen> {
  bool _events = false;
  String? _kind;
  Object? _scope;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final app = AppScope.of(context);
    final me = app.me;
    final scope = (me?.userId, me?.districtId, me?.schoolId, app.currentContextKey);
    if (_scope != scope) {
      _scope = scope;
      _kind = null;
    }
  }

  String _participation(Json row) {
    final count = row['memberCount'];
    if (count is! int || count < 0) return 'Member count unavailable';
    return count == 1 ? '1 active member' : '$count active members';
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final me = app.me;
    final school = me?.schoolId;
    if (me == null || !me.inDistrict || me.role != 'parent' || me.membershipRole != 'parent' ||
        me.districtId.isEmpty || school == null || school.isEmpty) {
      return const Center(child: Text('Choose a family profile with a school to see activities.'));
    }
    final events = _events;
    return Column(children: [
      Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
        child: Wrap(spacing: 8, children: [
          for (final option in [false, true])
            ChoiceChip(
              materialTapTargetSize: MaterialTapTargetSize.padded,
              label: Text(option ? 'Upcoming events' : 'Clubs and teams'),
              selected: option == events,
              onSelected: (_) => setState(() => _events = option),
            ),
        ]),
      ),
      Expanded(child: Loader<({List<Json> rows, bool incomplete})>(
        key: ValueKey((me.userId, me.districtId, school, app.currentContextKey, events)),
        load: () => _listings(app.api, Uri.parse(events ? '/api/events?upcoming=true' : '/api/activities')),
        builder: (context, data, reload) {
          final rows = data.rows;
          final now = DateTime.now();
          final visible = rows.where((row) {
            if (row[events ? 'school_id' : 'schoolId'] != school || row['status'] != 'published') return false;
            if (!events) return _kind == null || row['kind'] == _kind;
            final start = date(row['starts_at']);
            return start != null && !(date(row['ends_at']) ?? start).isBefore(now);
          }).toList();
          return ListView.builder(
            padding: const EdgeInsets.all(16),
            physics: const AlwaysScrollableScrollPhysics(),
            itemCount: visible.length + 1,
            itemBuilder: (context, index) {
              if (index == 0) {
                return SectionCard(children: [
                  Text(events ? 'School events · Times on this device' : 'Published clubs and teams at this school'),
                  if (!events)
                    Wrap(spacing: 8, children: [
                      for (final kind in ['club', 'sport'])
                        FilterChip(
                          materialTapTargetSize: MaterialTapTargetSize.padded,
                          label: Text(kind == 'club' ? 'Clubs only' : 'Teams only'),
                          selected: _kind == kind,
                          onSelected: (selected) => setState(() => _kind = selected ? kind : null),
                        ),
                    ]),
                  if (data.incomplete) Text('This list may be incomplete. Only the first ${rows.length} records were checked.'),
                  if (visible.isEmpty) Semantics(liveRegion: true, child: Text(events
                      ? 'No upcoming events in these results.'
                      : _kind == null ? 'No clubs or teams in these results.' : 'No matches. Clear the selected filter to see all results.')),
                  TextButton.icon(onPressed: reload, icon: const Icon(Icons.refresh), label: const Text('Refresh')),
                ]);
              }
              final row = visible[index - 1];
              final when = date(row['starts_at']);
              final details = str(row[events ? 'venue' : 'meetingDetails']).trim();
              final description = str(row['description']).trim();
              return SectionCard(title: str(row['title']), children: [
                if (events && when != null) Text('${fmtDate(row['starts_at'])} · ${fmtTime(when)}'),
                if (!events) Text(row['kind'] == 'sport' ? 'Sports team' : 'Club'),
                if (!events) Text(_participation(row)),
                if (details.isNotEmpty) Text(details),
                if (description.isNotEmpty) Text(description),
              ]);
            },
          );
        },
      )),
    ]);
  }
}
