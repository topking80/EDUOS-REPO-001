import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../../core/paging.dart';
import '../widgets.dart';
import 'teacher_clubs_sports_screen.dart' show TeamPagesScreen;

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
        load: () => allPages(app.api, Uri.parse(events ? '/api/events?upcoming=true' : '/api/activities')),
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
                // SPORTS-01: the same team pages and game film the web shows families, read only.
                if (!events && row['kind'] == 'sport' && str(row['id']).isNotEmpty)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: OutlinedButton(
                      onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                          builder: (_) => Scaffold(
                              appBar: AppBar(title: Text('MaxPreps & Hudl · ${str(row['title'])}')),
                              body: TeamPagesScreen(activityId: str(row['id']), title: str(row['title']))))),
                      child: Text('MaxPreps & Hudl', semanticsLabel: 'MaxPreps & Hudl: ${str(row['title'])}'),
                    ),
                  ),
              ]);
            },
          );
        },
      )),
    ]);
  }
}
