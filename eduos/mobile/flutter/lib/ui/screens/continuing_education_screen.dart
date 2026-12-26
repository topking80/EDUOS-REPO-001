import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// LRN-13: a staff member's own verified continuing education credits
/// (/api/staff/continuing-education/me), totalled by school year and credit
/// type. Read only: district managers describe activities and record
/// completions on the web. No ratings, notes or certificate numbers.
class ContinuingEducationScreen extends StatelessWidget {
  const ContinuingEducationScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Continuing education')), body: const ContinuingEducationScreen()),
      ));

  String _day(String iso) {
    final d = DateTime.tryParse(iso);
    return d == null ? iso : '${fmtDay(d)}, ${d.year}';
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Loader<Json>(
      load: () async => obj((await api.get('/api/staff/continuing-education/me'))['data']),
      builder: (context, d, reload) {
        final totals = objs(d['totals']);
        final completions = objs(d['completions']);
        return ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(children: [
            Semantics(header: true, child: Text('My continuing education', style: Theme.of(context).textTheme.titleLarge)),
            const SizedBox(height: 4),
            const Text('Credits your district verified. Ask the district office to record one you completed.'),
          ]),
          SectionCard(title: 'Totals', children: [
            if (totals.isEmpty) const EmptyState('No verified credits yet.'),
            for (final t in totals) Text('${str(t['school_year'])}: ${str(t['credit_amount'])} ${str(t['credit_type_label']).toLowerCase()}'),
          ]),
          if (completions.isNotEmpty)
            SectionCard(title: 'Completions', children: [
              for (final c in completions)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('${_day(str(c['completed_on']))} · ${str(c['credit_amount'])} ${str(c['credit_type_label']).toLowerCase()}'),
                  subtitle: Text([str(c['verification_label']), if (str(c['void_reason_label']).isNotEmpty) 'Voided: ${str(c['void_reason_label'])}'].join(' · ')),
                  trailing: StatusChip(c['voided_at'] == null ? 'present' : 'absent', text: c['voided_at'] == null ? 'Verified' : 'Voided'),
                ),
            ]),
        ]);
      },
    );
  }
}
