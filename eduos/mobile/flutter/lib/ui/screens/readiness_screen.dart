import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _base = '/api/learning/readiness-milestones';
const _roles = {'superintendent', 'principal', 'counselor'};
const _status = {'draft': ('expected', 'Draft'), 'published': ('present', 'Published'), 'retired': ('absent', 'Retired')};
const _voidReasons = {'duplicate': 'Duplicate', 'incorrect_record': 'Incorrect record'};
const _errors = {
  'readiness_conflict': 'That record changed. Reload and try again.',
  'readiness_target_not_found': 'That record wasn\'t found.',
};

String _grade(String g) => g == 'pre_k' ? 'Pre-K' : g == 'k' || g == 'K' ? 'K' : g;

/// LRN-11: the way in to the district's college and career milestones, for
/// the superintendent and a school's principals, vice principals and
/// counselors (the server refuses everyone else).
class ReadinessEntry extends StatelessWidget {
  const ReadinessEntry({super.key});

  @override
  Widget build(BuildContext context) {
    if (!_roles.contains(AppScope.of(context).me?.role)) return const SizedBox.shrink();
    return SectionCard(title: 'College and career milestones', children: [
      const Text('Factual records that a student completed a school-run milestone.'),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        onPressed: () => ReadinessScreen.open(context),
        icon: const Icon(Icons.school_outlined),
        label: const Text('Open college and career milestones'),
      ),
    ]);
  }
}

/// LRN-11: the district milestone catalog (/api/learning/readiness-milestones).
/// Read only here: the catalog is kept, and completions are recorded, on the
/// web. No scores, predictions or rankings.
class ReadinessScreen extends StatelessWidget {
  const ReadinessScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('College and career')), body: const ReadinessScreen()),
      ));

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Loader<List<Json>>(
      load: () async => objs((await api.get(_base))['data']),
      builder: (context, list, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(children: [
          Semantics(header: true, child: Text('College and career milestones', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          const Text('Factual records only. No scores, predictions or rankings. Add milestones and record completions on the web.'),
        ]),
        if (list.isEmpty) const SectionCard(children: [EmptyState('Your district hasn\'t added milestones yet.')]),
        for (final m in list)
          Builder(builder: (context) {
            final (chip, chipText) = _status[str(m['status'])] ?? ('expected', str(m['status']));
            return SectionCard(children: [
              Text(str(m['label']), style: Theme.of(context).textTheme.titleMedium),
              Text('Grades ${_grade(str(m['grade_min']))}–${_grade(str(m['grade_max']))}'),
              Row(children: [
                StatusChip(chip, text: chipText),
                const Spacer(),
                if (str(m['status']) != 'draft')
                  TextButton(onPressed: () => _MilestoneRecords.open(context, m), child: const Text('Records')),
              ]),
            ]);
          }),
      ]),
    );
  }
}

/// One milestone's records (/api/learning/readiness-milestones/:id/records),
/// by school year, with Void for a mistake (fixed reasons).
class _MilestoneRecords extends StatefulWidget {
  const _MilestoneRecords(this.milestone);
  final Json milestone;

  static Future<void> open(BuildContext context, Json m) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: Text(str(m['label']))), body: _MilestoneRecords(m)),
      ));

  @override
  State<_MilestoneRecords> createState() => _MilestoneRecordsState();
}

class _MilestoneRecordsState extends State<_MilestoneRecords> {
  Key _key = UniqueKey();
  String _year = '';
  bool _busy = false;

  // The school year a day falls in, with the server's July boundary.
  String _schoolYear(int back) {
    final d = DateTime.now();
    final start = (d.month >= 7 ? d.year : d.year - 1) - back;
    return '$start-${start + 1}';
  }

  String _day(String iso) {
    final d = DateTime.tryParse(iso);
    return d == null ? iso : '${fmtDay(d)}, ${d.year}';
  }

  Future<void> _void(Json r, String who) async {
    final reason = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(title: Text('Why void $who\'s record?'), children: [
        for (final e in _voidReasons.entries)
          SimpleDialogOption(onPressed: () => Navigator.pop(context, e.key), child: Text(e.value)),
      ]),
    );
    if (!mounted || reason == null) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post('/api/learning/readiness-records/${str(r['id'])}/void', {'reason': reason});
      if (!mounted) return;
      toast(context, 'Voided. The record stays in history.');
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, _errors[e.error] ?? (e.isOffline ? 'You\'re offline. Nothing was changed.' : 'That didn\'t work.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    final id = str(widget.milestone['id']);
    return Loader<(List<Json>, Map<String, String>)>(
      key: _key,
      load: () async {
        final records = objs((await api.get(_year.isEmpty ? '$_base/$id/records' : '$_base/$id/records?school_year=$_year'))['data']);
        final people = obj((await api.get('/api/interventions/people'))['data']);
        return (records, {for (final s in objs(people['students'])) str(s['id']): str(s['displayName'])});
      },
      builder: (context, data, reload) {
        final (records, names) = data;
        return ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(children: [
            DropdownButtonFormField<String>(
              initialValue: _year,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'School year'),
              items: [
                const DropdownMenuItem(value: '', child: Text('All school years')),
                for (final n in [0, 1, 2, 3]) DropdownMenuItem(value: _schoolYear(n), child: Text(_schoolYear(n))),
              ],
              onChanged: (v) => setState(() {
                _year = v ?? '';
                _key = UniqueKey();
              }),
            ),
          ]),
          if (records.isEmpty) const SectionCard(children: [EmptyState('No records for this milestone yet.')]),
          for (final r in records)
            Builder(builder: (context) {
              final who = names[str(r['student_id'])] ?? 'A student';
              final voided = r['voided_at'] != null;
              return SectionCard(children: [
                Text(who, style: Theme.of(context).textTheme.titleMedium),
                Text([
                  _day(str(r['completed_on'])),
                  str(r['school_year']),
                  if (voided) 'Voided: ${_voidReasons[str(r['void_reason'])] ?? str(r['void_reason'])}',
                ].join(' · ')),
                Row(children: [
                  StatusChip(voided ? 'absent' : 'present', text: voided ? 'Voided' : 'Recorded'),
                  const Spacer(),
                  if (!voided) TextButton(onPressed: _busy ? null : () => _void(r, who), child: const Text('Void')),
                ]),
              ]);
            }),
        ]);
      },
    );
  }
}
