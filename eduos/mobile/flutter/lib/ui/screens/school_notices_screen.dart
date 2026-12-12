import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../branding/eduos_tokens.dart';
import '../../core/models.dart';
import '../widgets.dart';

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
        final dates = MaterialLocalizations.of(context);
        final rows = <Widget>[];
        for (final notice in notices) {
          if (notice['cancelled'] == true) continue;
          final kind = switch (notice['kind']) {
            'snow_day' => ('Snow day', Icons.ac_unit, EduOsTokens.noticeSnowDay),
            'in_service' => (
                'Teacher in-service day',
                Icons.school_outlined,
                EduOsTokens.noticeInService
              ),
            _ => null,
          };
          final start = _noticeDate(notice['startDate']);
          final end = _noticeDate(notice['endDate']);
          if (kind == null ||
              start == null ||
              end == null ||
              end.isBefore(start)) continue;
          final startsOn = dates.formatFullDate(start);
          rows.add(ListTile(
            contentPadding: EdgeInsets.zero,
            leading: ExcludeSemantics(child: Icon(kind.$2, color: kind.$3)),
            title: Text(kind.$1),
            subtitle: Text(start == end
                ? startsOn
                : '$startsOn to ${dates.formatFullDate(end)}'),
          ));
        }

        return ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(16),
          children: [
            SectionCard(children: [
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Image.asset(_calendarArtwork,
                    width: 32, height: 32, excludeFromSemantics: true),
                title: Semantics(
                    header: true,
                    child: const Text('District calendar notices')),
                subtitle: const Text(
                    'Snow days and teacher in-service days shared with your school.'),
              ),
              if (rows.isEmpty)
                const EmptyState('No school notices in this date range.'),
              ...rows,
            ]),
          ],
        );
      },
    );
  }
}
