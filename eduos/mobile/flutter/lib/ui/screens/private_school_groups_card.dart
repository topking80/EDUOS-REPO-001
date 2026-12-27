import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// HSP-03b: school groups on a private-school administrator's Home
/// (src/private-school-operator-routes.js), the same words and rules as
/// psGroupsCard() in the web app. The list is the person's own memberships and
/// the server decides every change; this only adds or removes the school they
/// are in now. Nothing here is queued offline.

const _base = '/api/private-school/operators';
const _roles = {'operator_owner': 'Owner', 'group_admin': 'Group administrator', 'group_finance_viewer': 'Finance viewer', 'group_auditor': 'Auditor'};
const _schoolStatus = {'pending_verification': 'Waiting for verification', 'active': 'Verified', 'suspended': 'Suspended', 'closing': 'Closing', 'closed': 'Closed'};
const _invalidNames = 'Enter both names (2 characters or more).';
const _errors = {
  'school_already_associated': 'This school is already in that group.',
  'school_admin_and_operator_admin_required': 'Only this school\'s administrator who also manages the group can add it.',
  'operator_admin_required': 'Only a group owner or administrator can remove a school.',
  'school_association_not_found': 'That school is no longer in the group.',
  'invalid_operator': _invalidNames,
  'verified_email_required': 'Your sign-in needs a verified email for this.',
};

String _enc(Object? id) => Uri.encodeComponent(str(id));

class SchoolGroupsCard extends StatefulWidget {
  const SchoolGroupsCard({super.key, required this.schoolId, required this.schoolName});

  /// The school this session is in (GET /api/private-school/me).
  final String schoolId, schoolName;

  @override
  State<SchoolGroupsCard> createState() => _SchoolGroupsCardState();
}

class _SchoolGroupsCardState extends State<SchoolGroupsCard> {
  final _legal = TextEditingController(), _name = TextEditingController();
  int _reloads = 0;
  bool _busy = false;

  @override
  void dispose() {
    _legal.dispose();
    _name.dispose();
    super.dispose();
  }

  /// Each group with its schools, or null schools when that list couldn't be read.
  Future<List<(Json, List<Json>?)>> _load() async {
    final api = AppScope.read(context).api;
    Future<(Json, List<Json>?)> withSchools(Json g) async {
      try {
        return (g, objs((await api.get('$_base/${_enc(g['operator_id'])}/schools'))['data']));
      } on ApiException {
        return (g, null);
      }
    }

    return Future.wait(objs((await api.get(_base))['data']).map(withSchools));
  }

  Future<void> _write(Future<Object?> Function() call, String done, String failure) async {
    if (_busy) return;
    setState(() => _busy = true);
    var message = done;
    try {
      await call();
    } on ApiException catch (e) {
      message = _errors[e.error] ?? (e.isOffline || e.status >= 500 ? 'We couldn\'t confirm whether that was saved. Check the list before trying again.' : failure);
    }
    if (!mounted) return;
    toast(context, message);
    setState(() {
      _busy = false;
      _reloads++;
    });
  }

  Future<void> _change(Json g, {required bool remove}) async {
    final api = AppScope.read(context).api, id = _enc(g['operator_id']), name = str(g['operator_name']);
    if (remove && !await confirm(context, title: 'Remove ${widget.schoolName} from $name?', text: 'The group stops listing this school. The school\'s records don\'t change.', action: 'Remove', danger: true)) return;
    if (!mounted) return;
    await _write(
      () => remove ? api.delete('$_base/$id/schools/${_enc(widget.schoolId)}') : api.post('$_base/$id/schools', {'schoolId': widget.schoolId}),
      remove ? 'Removed from the group.' : 'Added to the group.',
      'Couldn\'t change the group.',
    );
  }

  Future<void> _start() async {
    final legal = _legal.text.trim(), name = _name.text.trim();
    if (legal.length < 2 || name.length < 2) return toast(context, _invalidNames);
    final api = AppScope.read(context).api;
    await _write(() async {
      await api.post(_base, {'legalName': legal, 'displayName': name});
      _legal.clear();
      _name.clear();
    }, 'Group started.', 'Couldn\'t start the group.');
  }

  @override
  Widget build(BuildContext context) => InlineLoader<List<(Json, List<Json>?)>>(
        key: ValueKey(_reloads),
        load: _load,
        builder: (context, groups) => SectionCard(title: 'School groups', children: [
          Text('A group lets one organization see which of its schools are in EduOS. It doesn\'t share any school\'s records.', style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 8),
          if (groups.isEmpty) const Text('You don\'t belong to a school group.'),
          for (final (g, schools) in groups) ...[
            Text('${str(g['operator_name'])} · ${_roles[str(g['role'])] ?? str(g['role'])}', style: const TextStyle(fontWeight: FontWeight.w600)),
            if (schools == null)
              const Text('Couldn\'t load this group\'s schools.')
            else ...[
              if (schools.isEmpty) const Text('No schools yet.'),
              for (final s in schools) Text('${str(s['school_name'])} · ${_schoolStatus[str(s['school_status'])] ?? str(s['school_status'])}'),
              if (const ['operator_owner', 'group_admin'].contains(str(g['role']))) _changeButton(g, schools.any((s) => str(s['school_id']) == widget.schoolId)),
            ],
            const SizedBox(height: 12),
          ],
          ExpansionTile(
            title: const Text('Start a group'),
            tilePadding: EdgeInsets.zero,
            childrenPadding: const EdgeInsets.only(bottom: 8),
            expandedCrossAxisAlignment: CrossAxisAlignment.start,
            children: [
              TextField(controller: _legal, maxLength: 200, decoration: const InputDecoration(labelText: 'Organization\'s legal name')),
              TextField(controller: _name, maxLength: 120, decoration: const InputDecoration(labelText: 'Group name')),
              const SizedBox(height: 8),
              FilledButton.tonal(onPressed: _busy ? null : _start, child: const Text('Start group')),
            ],
          ),
        ]),
      );

  Widget _changeButton(Json g, bool mine) => OutlinedButton(
        onPressed: _busy ? null : () => _change(g, remove: mine),
        child: Text(mine ? 'Remove this school from ${str(g['operator_name'])}' : 'Add this school to ${str(g['operator_name'])}'),
      );
}
