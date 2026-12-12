import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/models.dart';
import '../widgets.dart';

typedef _SchoolNotice = ({String title, DateTime start, DateTime end});

const _calendarArtwork = 'assets/branding/school-calendar.png';

class SchoolNoticesScreen extends StatelessWidget {
  const SchoolNoticesScreen({super.key});

  String _day(DateTime date) => '${date.year.toString().padLeft(4, '0')}-'
      '${date.month.toString().padLeft(2, '0')}-'
      '${date.day.toString().padLeft(2, '0')}';

  DateTime? _noticeDate(Object? value) {
    final match =
        RegExp(r'^([0-9]{4}-[0-9]{2}-[0-9]{2})(?:$|T)').firstMatch(str(value));
    if (match == null) return null;
    final date = DateTime.tryParse(match[1]!);
    return date != null && _day(date) == match[1] ? date : null;
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final me = app.me;
    if (me == null || !me.inDistrict) return const SizedBox.shrink();

    return Loader<List<Json>>(
      key: ValueKey((me.userId, me.districtId, me.schoolId, me.role)),
      load: () async {
        final today = DateTime.now();
        // Use calendar components, not elapsed hours or the server's UTC default.
        final from = _day(DateTime(today.year, today.month, today.day - 1));
        final to = _day(DateTime(today.year, today.month, today.day + 30));
        final response = await app.api
            .get('/api/district-calendar-notices?from=$from&to=$to');
        return objs(obj(response['data'])['notices']);
      },
      builder: (context, notices, reload) {
        final today = DateUtils.dateOnly(DateTime.now());
        final agenda = <_SchoolNotice>[];
        for (final notice in notices) {
          if (notice['cancelled'] == true) continue;
          final title = switch (notice['kind']) {
            'snow_day' => 'Snow day',
            'in_service' => 'Teacher in-service day',
            _ => null,
          };
          final start = _noticeDate(notice['startDate']);
          final end = _noticeDate(notice['endDate']);
          if (title == null ||
              start == null ||
              end == null ||
              end.isBefore(start)) {
            continue;
          }
          agenda.add((title: title, start: start, end: end));
        }
        agenda.sort((a, b) {
          final byStart = a.start.compareTo(b.start);
          return byStart != 0 ? byStart : a.end.compareTo(b.end);
        });

        final active = <_SchoolNotice>[];
        final upcoming = <_SchoolNotice>[];
        final recent = <_SchoolNotice>[];
        for (final notice in agenda) {
          if (notice.end.isBefore(today)) {
            recent.add(notice);
          } else if (notice.start.isAfter(today)) {
            upcoming.add(notice);
          } else {
            active.add(notice);
          }
        }
        recent.sort((a, b) => b.end.compareTo(a.end));
        final featured = active.isNotEmpty
            ? active
            : upcoming.isNotEmpty
                ? [upcoming.removeAt(0)]
                : <_SchoolNotice>[];
        final theme = Theme.of(context);
        final muted = theme.textTheme.bodyMedium
            ?.copyWith(color: theme.colorScheme.onSurfaceVariant);
        return ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(16),
          children: [
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Image.asset(_calendarArtwork,
                  width: 36, height: 36, excludeFromSemantics: true),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Semantics(
                        header: true,
                        child: Text('District calendar notices',
                            style: theme.textTheme.titleLarge)),
                    const SizedBox(height: 4),
                    Text('Snow days and teacher in-service days.',
                        style: muted),
                  ],
                ),
              ),
            ]),
            const SizedBox(height: 18),
            if (agenda.isEmpty)
              const EmptyState('No school notices in this date range.'),
            if (featured.isNotEmpty)
              _AgendaGroup(
                  title: active.isNotEmpty
                      ? 'Happening now'
                      : 'Next on the calendar',
                  rows: featured,
                  featured: true),
            if (upcoming.isNotEmpty)
              _AgendaGroup(
                  title: active.isNotEmpty ? 'Upcoming' : 'More upcoming',
                  rows: upcoming),
            if (recent.isNotEmpty)
              _AgendaGroup(title: 'Recently ended', rows: recent),
            Text('Emergency alerts appear separately.', style: muted),
          ],
        );
      },
    );
  }
}

class _AgendaGroup extends StatelessWidget {
  const _AgendaGroup(
      {required this.title, required this.rows, this.featured = false});

  final String title;
  final List<_SchoolNotice> rows;
  final bool featured;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final dates = MaterialLocalizations.of(context);
    final colors = theme.colorScheme;
    final content = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
            header: true,
            child: Text(title,
                style: theme.textTheme.titleSmall?.copyWith(
                    color:
                        featured ? colors.primary : colors.onSurfaceVariant))),
        const SizedBox(height: 6),
        for (var i = 0; i < rows.length; i++) ...[
          if (i != 0 || !featured) const Divider(height: 1),
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 9),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                ExcludeSemantics(
                  child: Container(
                    width: 52,
                    constraints: const BoxConstraints(minHeight: 40),
                    alignment: Alignment.center,
                    padding: const EdgeInsets.all(4),
                    decoration: BoxDecoration(
                        color: colors.surfaceContainerHighest,
                        borderRadius: BorderRadius.circular(8)),
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(dates.formatShortMonthDay(rows[i].start),
                          style: theme.textTheme.labelLarge),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(rows[i].title,
                          style: featured
                              ? theme.textTheme.titleLarge
                              : theme.textTheme.titleMedium),
                      const SizedBox(height: 2),
                      Text(
                        rows[i].start == rows[i].end
                            ? dates.formatFullDate(rows[i].start)
                            : '${dates.formatFullDate(rows[i].start)} to ${dates.formatFullDate(rows[i].end)}',
                        style: theme.textTheme.bodyMedium
                            ?.copyWith(color: colors.onSurfaceVariant),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
        if (!featured) const Divider(height: 1),
      ],
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: featured
          ? DecoratedBox(
              decoration: BoxDecoration(
                color: colors.surface,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: colors.outline),
              ),
              child: Padding(padding: const EdgeInsets.all(12), child: content),
            )
          : content,
    );
  }
}
