import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _labels = {
  'identity_verified': 'Identity verified',
  'background_check_on_file': 'Background check on file',
  'role_and_school_confirmed': 'Role and school confirmed',
  'access_granted': 'Access granted',
  'training_assigned': 'Training assigned',
  'equipment_issued': 'Equipment issued',
  'duties_reassigned': 'Duties reassigned',
  'equipment_returned': 'Equipment returned',
  'records_reviewed': 'Records reviewed',
  'access_removed': 'Access removed',
};

const _leadRoles = {'principal', 'superintendent', 'it_admin'};
const _districtRoles = {'superintendent', 'it_admin'};

String _words(Object? value) => str(value).replaceAll('_', ' ');

/// OPS-03: the checklist records onboarding/offboarding steps. It never grants
/// or removes account access; that remains in the access-review workspace.
class EmployeeChecklistsScreen extends StatefulWidget {
  const EmployeeChecklistsScreen({super.key});

  @override
  State<EmployeeChecklistsScreen> createState() => _EmployeeChecklistsScreenState();
}

class _EmployeeChecklistsScreenState extends State<EmployeeChecklistsScreen> {
  Key _key = UniqueKey();
  String? _userId;
  String _kind = 'onboarding';
  bool _busy = false;

  void _reload() => setState(() => _key = UniqueKey());

  Future<void> _write(String path, Map<String, Object?> body, String success) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, success);
      _reload();
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, switch (e.error) {
          'checklist_refused' => 'Complete the related access change before marking that step done.',
          'checklist_exists' => 'An open checklist of that type already exists for this staff member.',
          _ when e.isOffline => 'You\'re offline. Nothing was sent; try again when connected.',
          _ => 'Could not update the staff checklist.',
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final role = app.me?.role ?? '';
    if (!_leadRoles.contains(role)) {
      return Scaffold(
        appBar: AppBar(title: const Text('Staff checklists')),
        body: const Center(child: Text('This workspace is not available for your role.')),
      );
    }
    final district = _districtRoles.contains(role);
    return Scaffold(
      appBar: AppBar(title: const Text('Staff onboarding and offboarding')),
      body: Loader<(List<Json>, List<Json>, List<Json>)>(
        key: _key,
        load: () async {
          final reviews = obj((await app.api.get('/api/access-reviews'))['data']);
          final staff = objs(reviews['staff']);
          final checklists = objs((await app.api.get('/api/employee-checklists?open=true'))['data']);
          final schools = district ? objs((await app.api.get('/api/schools'))['data']) : <Json>[];
          return (staff, checklists, schools);
        },
        builder: (context, loaded, _) {
          final (staffRows, checklists, schools) = loaded;
          final peopleById = <String, Json>{};
          for (final row in staffRows) {
            peopleById.putIfAbsent(str(row['user_id']), () => row);
          }
          final people = peopleById.values.toList()
            ..sort((a, b) => str(a['display_name']).compareTo(str(b['display_name'])));
          final selected = people.any((p) => str(p['user_id']) == _userId)
              ? _userId
              : (people.isEmpty ? null : str(people.first['user_id']));
          final schoolNames = {for (final school in schools) str(school['id']): str(school['name'])};

          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(children: [
              Semantics(header: true, child: Text('Staff operations', style: Theme.of(context).textTheme.titleLarge)),
              const Text('Record the steps completed when a staff member joins or leaves.'),
              const SizedBox(height: 8),
              const Text('These checklists do not grant or remove access. Complete account access changes separately in Access reviews.'),
            ]),
            SectionCard(title: 'Open a checklist', children: [
              if (people.isEmpty)
                const EmptyState('No staff accounts are available for review.'),
              if (people.isNotEmpty) ...[
                DropdownButtonFormField<String>(
                  initialValue: selected,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Staff member'),
                  items: [
                    for (final person in people)
                      DropdownMenuItem(
                        value: str(person['user_id']),
                        child: Text(str(person['display_name'], 'Staff member'), overflow: TextOverflow.ellipsis),
                      ),
                  ],
                  onChanged: _busy ? null : (value) => setState(() => _userId = value),
                ),
                DropdownButtonFormField<String>(
                  initialValue: _kind,
                  decoration: const InputDecoration(labelText: 'Checklist type'),
                  items: const [
                    DropdownMenuItem(value: 'onboarding', child: Text('Onboarding')),
                    DropdownMenuItem(value: 'offboarding', child: Text('Offboarding')),
                  ],
                  onChanged: _busy ? null : (value) => setState(() => _kind = value ?? _kind),
                ),
                const SizedBox(height: 8),
                FilledButton.icon(
                  onPressed: _busy || selected == null
                      ? null
                      : () => _write('/api/employee-checklists', {'userId': selected, 'kind': _kind}, 'Checklist opened.'),
                  icon: const Icon(Icons.add_task),
                  label: const Text('Open checklist'),
                ),
              ],
            ]),
            SectionCard(title: 'Open checklists', children: [
              if (checklists.isEmpty) const EmptyState('No open staff checklists.'),
              for (final checklist in checklists)
                Builder(builder: (context) {
                  final person = peopleById[str(checklist['userId'])];
                  final items = objs(checklist['items']);
                  final allDone = items.isNotEmpty && items.every((item) => item['done'] == true);
                  final checklistId = str(checklist['id']);
                  final kindLabel = checklist['kind'] == 'onboarding' ? 'Onboarding' : 'Offboarding';
                  final school = person == null ? null : schoolNames[str(person['school_id'])];
                  return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text('$kindLabel · ${str(person?['display_name'], 'Staff member')}'),
                      subtitle: Text([
                        if (person != null) _words(person['role']),
                        if (school != null) school,
                        'Opened ${fmtDay(date(checklist['openedAt']))}',
                      ].join(' · ')),
                    ),
                    for (final item in items)
                      CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        controlAffinity: ListTileControlAffinity.leading,
                        value: item['done'] == true,
                        title: Text(_labels[str(item['key'])] ?? _words(item['key'])),
                        onChanged: _busy || item['done'] == true
                            ? null
                            : (_) => _write('/api/employee-checklists/$checklistId/items/${str(item['key'])}/done', const {}, 'Checklist step recorded.'),
                      ),
                    if (allDone)
                      Align(
                        alignment: Alignment.centerRight,
                        child: FilledButton.tonal(
                          onPressed: _busy ? null : () => _write('/api/employee-checklists/$checklistId/close', const {}, 'Checklist closed.'),
                          child: const Text('Close checklist'),
                        ),
                      ),
                    const Divider(height: 24),
                  ]);
                }),
            ]),
          ]);
        },
      ),
    );
  }
}
