import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// A family-facing weekly schedule. The server verifies the active parent or
/// guardian link for every selected child; this screen never caches schedules.
class ParentScheduleScreen extends StatefulWidget {
  const ParentScheduleScreen({super.key});

  @override
  State<ParentScheduleScreen> createState() => _ParentScheduleScreenState();
}

const _calendarLabels = {
  'no_school': 'No school',
  'early_release': 'Early release',
  'late_start': 'Late start',
  'modified': 'Modified day',
};
const _classLabels = {
  'scheduled': ('present', 'Scheduled'),
  'adjusted': ('expected', 'New time'),
  'changed': ('expected', 'Changed'),
  'cancelled': ('cancelled', 'Cancelled'),
  'no_school': ('absent', 'No school'),
};

DateTime _scheduleDay(String value) => DateTime.parse('${value}T12:00:00');

class _ParentScheduleScreenState extends State<ParentScheduleScreen> {
  String? _studentId;
  String? _from;

  Future<Json> _load() async {
    final api = AppScope.read(context).api;
    final home = await api.get('/api/home');
    final children = objs(obj(home['data'])['children']);
    if (children.isEmpty) return {'children': <Json>[]};
    final selected = children.any((c) => str(c['id']) == _studentId)
        ? _studentId!
        : str(children.first['id']);
    if (selected != _studentId) _studentId = selected;
    final query = StringBuffer('/api/learning/schedule?studentId=$selected&days=7');
    if (_from != null) query.write('&from=$_from');
    final result = await api.get(query.toString());
    return {'children': children, 'schedule': obj(result['data'])};
  }

  void _move(Json schedule, int days) {
    setState(() => _from = isoDate(_scheduleDay(str(schedule['from'])).add(Duration(days: days))));
  }

  @override
  Widget build(BuildContext context) => Loader<Json>(
        key: ValueKey('${_studentId ?? 'family'}:${_from ?? 'today'}'),
        load: _load,
        builder: (context, data, reload) {
          final children = objs(data['children']);
          if (children.isEmpty) {
            return ListView(
              padding: const EdgeInsets.all(16),
              children: const [
                EmptyState('No children are linked to your family account yet.'),
              ],
            );
          }
          final schedule = obj(data['schedule']);
          final days = objs(schedule['days']);
          final today = str(schedule['today']);
          final selected = str(schedule['student'] == null
              ? _studentId
              : obj(schedule['student'])['id']);
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: 'Child', children: [
              DropdownButtonFormField<String>(
                value: children.any((c) => str(c['id']) == selected) ? selected : str(children.first['id']),
                decoration: const InputDecoration(labelText: 'Schedule for'),
                items: [
                  for (final child in children)
                    DropdownMenuItem(
                      value: str(child['id']),
                      child: Text('${str(child['display_name'], 'Student')} · Grade ${str(child['grade_level'])}'),
                    ),
                ],
                onChanged: (value) {
                  if (value == null) return;
                  setState(() { _studentId = value; _from = null; });
                },
              ),
            ]),
            SectionCard(title: 'Weekly schedule', children: [
              Text('Times are school time (${str(schedule['timezone'], 'local school time')}).',
                  style: Theme.of(context).textTheme.bodySmall),
              const SizedBox(height: 8),
              Wrap(spacing: 8, children: [
                OutlinedButton(onPressed: () => _move(schedule, -7), child: const Text('Previous week')),
                if (_from != null)
                  OutlinedButton(onPressed: () => setState(() => _from = null), child: const Text('Today')),
                OutlinedButton(onPressed: () => _move(schedule, 7), child: const Text('Next week')),
              ]),
            ]),
            for (final day in days)
              _ParentScheduleDay(day, isToday: str(day['date']) == today),
          ]);
        },
      );
}

class _ParentScheduleDay extends StatelessWidget {
  const _ParentScheduleDay(this.day, {required this.isToday});
  final Json day;
  final bool isToday;

  @override
  Widget build(BuildContext context) {
    final calendar = day['calendar'] == null ? null : obj(day['calendar']);
    final classes = objs(day['classes']);
    final events = objs(day['events']);
    final label = fmtDay(_scheduleDay(str(day['date'])));
    return SectionCard(title: isToday ? 'Today · $label' : label, children: [
      if (calendar != null)
        Notice('${_calendarLabels[str(calendar['kind'])] ?? str(calendar['kind'])}: ${str(calendar['label'])}'),
      if (classes.isEmpty && events.isEmpty)
        EmptyState(calendar?['kind'] == 'no_school' ? 'No school today.' : 'Nothing scheduled.'),
      for (final item in classes)
        _ScheduleItem(
          title: '${str(item['starts'])}–${str(item['ends'])} ${str(item['title'])}',
          detail: [item['period'], item['room'], item['teacher']]
              .where((value) => value != null && '$value'.isNotEmpty).join(' · '),
          note: strOrNull(item['note']),
          status: _classLabels[str(item['status'])] ?? ('present', str(item['status'])),
        ),
      for (final event in events)
        _ScheduleItem(
          title: '${str(event['starts'])}${event['ends'] == null ? '' : '–${str(event['ends'])}'} ${str(event['title'])}',
          detail: [event['activity'], event['venue']]
              .where((value) => value != null && '$value'.isNotEmpty).join(' · '),
          status: event['status'] == 'cancelled'
              ? ('cancelled', 'Cancelled')
              : ('present', str(event['kind']) == 'sport' ? 'Sport' : 'Club'),
        ),
    ]);
  }
}

class _ScheduleItem extends StatelessWidget {
  const _ScheduleItem({required this.title, required this.detail, required this.status, this.note});
  final String title, detail;
  final String? note;
  final (String, String) status;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: const TextStyle(fontWeight: FontWeight.w600)),
            if (detail.isNotEmpty) Text(detail, style: Theme.of(context).textTheme.bodySmall),
            if (note != null) Text(note!),
          ])),
          const SizedBox(width: 8),
          StatusChip(status.$1, text: status.$2),
        ]),
      );
}
