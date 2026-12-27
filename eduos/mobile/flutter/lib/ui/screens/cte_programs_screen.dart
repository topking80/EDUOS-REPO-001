import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _base = '/api/learning/cte-programs';
const _roles = {'superintendent', 'principal', 'counselor'};
const _status = {'draft': ('expected', 'Draft'), 'published': ('present', 'Published'), 'retired': ('absent', 'Retired')};
const _partStatus = {'active': ('present', 'Active'), 'completed': ('expected', 'Completed'), 'withdrawn': ('absent', 'Withdrawn')};
const _courseRoles = {'introductory': 'Introductory', 'concentrator': 'Concentrator', 'capstone': 'Capstone'};
const cteClusters = {
  'advanced_manufacturing': 'Advanced manufacturing', 'agriculture': 'Agriculture', 'arts_entertainment_design': 'Arts, entertainment and design',
  'construction': 'Construction', 'digital_technology': 'Digital technology', 'education': 'Education', 'energy_natural_resources': 'Energy and natural resources',
  'financial_services': 'Financial services', 'healthcare_human_services': 'Healthcare and human services', 'hospitality_events_tourism': 'Hospitality, events and tourism',
  'management_entrepreneurship': 'Management and entrepreneurship', 'marketing_sales': 'Marketing and sales', 'public_service_safety': 'Public service and safety',
  'supply_chain_transportation': 'Supply chain and transportation',
};

String _day(String iso) {
  final d = DateTime.tryParse(iso);
  return d == null ? iso : '${fmtDay(d)}, ${d.year}';
}

/// LRN-10: the way in to programs of study, for principals and counselors at
/// a school and the superintendent (the server refuses everyone else
/// participation).
class CteProgramsEntry extends StatelessWidget {
  const CteProgramsEntry({super.key});

  @override
  Widget build(BuildContext context) {
    if (!_roles.contains(AppScope.of(context).me?.role)) return const SizedBox.shrink();
    return SectionCard(title: 'Career and technical education', children: [
      const Text('Programs of study, their course sequences and the students taking part.'),
      FilledButton.tonalIcon(
        onPressed: () => CteProgramsScreen.open(context),
        icon: const Icon(Icons.construction_outlined),
        label: const Text('Open programs of study'),
      ),
    ]);
  }
}

/// LRN-10: the district catalog (/api/learning/cte-programs). Read only: the
/// superintendent edits the catalog and staff start, complete and withdraw
/// participation on the web.
class CteProgramsScreen extends StatelessWidget {
  const CteProgramsScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Programs of study')), body: const CteProgramsScreen()),
      ));

  @override
  Widget build(BuildContext context) {
    return Loader<List<Json>>(
      load: () async => objs((await AppScope.read(context).api.get(_base))['data']),
      builder: (context, list, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(children: [
          Semantics(header: true, child: Text('Programs of study', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          const Text('Course counts are completed courses with a posted final grade. Manage programs and participation on the web.'),
        ]),
        if (list.isEmpty) const SectionCard(children: [EmptyState('No programs of study yet.')]),
        for (final p in list)
          Builder(builder: (context) {
            final (chip, chipText) = _status[str(p['status'])] ?? ('expected', str(p['status']));
            return SectionCard(children: [
              Text(str(p['title']), style: Theme.of(context).textTheme.titleMedium),
              Text([cteClusters[str(p['career_cluster'])] ?? str(p['career_cluster']), if (str(p['cip_code']).isNotEmpty) 'CIP ${str(p['cip_code'])}'].join(' · ')),
              Row(children: [
                StatusChip(chip, text: chipText),
                const Spacer(),
                TextButton(
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                    builder: (_) => Scaffold(appBar: AppBar(title: Text(str(p['title']))), body: _ProgramScreen(p)),
                  )),
                  child: const Text('Details'),
                ),
              ]),
            ]);
          }),
      ]),
    );
  }
}

/// One program's course sequence and, once published, its participants
/// filtered by status. Course titles come from the courses the reader can
/// see; student names from the student support list, which covers the same
/// students participation does.
class _ProgramScreen extends StatefulWidget {
  const _ProgramScreen(this.program);
  final Json program;

  @override
  State<_ProgramScreen> createState() => _ProgramScreenState();
}

class _ProgramScreenState extends State<_ProgramScreen> {
  Key _key = UniqueKey();
  String _filter = '';

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    final id = str(widget.program['id']);
    final draft = str(widget.program['status']) == 'draft';
    return Loader<(Json, Map<String, String>, List<Json>, Map<String, String>)>(
      key: _key,
      load: () async {
        final detail = obj((await api.get('$_base/$id'))['data']);
        var titles = <String, String>{};
        try {
          titles = {for (final c in objs(obj((await api.get('/api/learning/courses'))['data'])['courses'])) str(c['id']): str(c['title'])};
        } on ApiException {
          // A counselor may manage no courses; the sequence still shows positions and roles.
        }
        if (draft) return (detail, titles, const <Json>[], const <String, String>{});
        final people = obj((await api.get('/api/interventions/people'))['data']);
        final list = objs((await api.get(_filter.isEmpty ? '$_base/$id/participants' : '$_base/$id/participants?status=$_filter'))['data']);
        return (detail, titles, list, {for (final s in objs(people['students'])) str(s['id']): str(s['displayName'])});
      },
      builder: (context, data, reload) {
        final (detail, titles, participants, names) = data;
        final courses = objs(detail['courses']);
        final concentrators = participants.where((r) => r['is_concentrator'] == true).length;
        return ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(title: 'Course sequence', children: [
            if (str(detail['description']).isNotEmpty) Text(str(detail['description'])),
            if (courses.isEmpty) const EmptyState('No courses in the sequence yet.'),
            for (final c in courses)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('${integer(c['sequence_position'])}. ${titles[str(c['course_id'])] ?? 'A course in the district'}'),
                subtitle: Text(_courseRoles[str(c['course_role'])] ?? str(c['course_role'])),
              ),
          ]),
          if (draft)
            const SectionCard(children: [Text('This program is a draft. Students can take part once it is published.')])
          else ...[
            SectionCard(children: [
              DropdownButtonFormField<String>(
                initialValue: _filter,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'Participation status'),
                items: [
                  const DropdownMenuItem(value: '', child: Text('All statuses')),
                  for (final e in _partStatus.entries) DropdownMenuItem(value: e.key, child: Text(e.value.$2)),
                ],
                onChanged: (v) => setState(() {
                  _filter = v ?? '';
                  _key = UniqueKey();
                }),
              ),
            ]),
            SectionCard(title: 'Participants', children: [
              if (participants.isEmpty)
                const EmptyState('No participants for this filter.')
              else
                Text('${participants.length} participant${participants.length == 1 ? '' : 's'} · $concentrators concentrator${concentrators == 1 ? '' : 's'}'),
              for (final r in participants)
                Builder(builder: (context) {
                  final (chip, chipText) = _partStatus[str(r['status'])] ?? ('expected', str(r['status']));
                  final done = integer(r['courses_completed']);
                  return ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text('${names[str(r['student_id'])] ?? 'A student'} · started ${_day(str(r['started_on']))}'),
                    subtitle: Text([
                      '$done sequence course${done == 1 ? '' : 's'} completed',
                      if (str(r['end_reason']).isNotEmpty) 'Reason: ${str(r['end_reason'])}',
                    ].join(' · ')),
                    trailing: Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [
                      if (r['is_concentrator'] == true) const StatusChip('present', text: 'Concentrator'),
                      StatusChip(chip, text: chipText),
                    ]),
                  );
                }),
            ]),
          ],
        ]);
      },
    );
  }
}
