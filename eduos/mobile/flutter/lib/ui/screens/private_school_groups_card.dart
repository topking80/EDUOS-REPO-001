import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// HSP-03b: school groups on a private-school administrator's Home
/// (src/private-school-operator-routes.js), the same words and rules as
/// psGroupsCard() in the web app. The list is the person's own memberships and
/// the server decides every change; this only adds or removes the school they
/// are in now. A group's owner also invites and removes its people; the link is
/// accepted on the web, like a school invitation. Nothing here is queued offline.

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
  'operator_owner_required': 'Only the group\'s owner can do that.',
  'invalid_invitation': 'Enter an email address and pick a role.',
  'invitation_not_found': 'That invitation is no longer open.',
  'person_not_found': 'That person is no longer in the group.',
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
  late final _draft = Draft.of(context, 'school-group/${widget.schoolId}');
  int _reloads = 0;
  bool _busy = false;
  // The group whose people were just changed, and the new link to show for it.
  String? _open, _link;

  /// Each group with its schools and, for its owner, its people; null when a list couldn't be read.
  Future<List<(Json, List<Json>?, Json?)>> _load() async {
    final api = AppScope.read(context).api;
    Future<(Json, List<Json>?, Json?)> withSchools(Json g) async {
      final base = '$_base/${_enc(g['operator_id'])}';
      List<Json>? schools;
      Json? people;
      try {
        schools = objs((await api.get('$base/schools'))['data']);
        if (str(g['role']) == 'operator_owner') people = obj((await api.get('$base/people'))['data']);
      } on ApiException {
        // Each list says for itself that it couldn't be loaded.
      }
      return (g, schools, people);
    }

    return Future.wait(objs((await api.get(_base))['data']).map(withSchools));
  }

  Future<void> _write(Future<void> Function() call, String done, String failure) async {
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

  Future<void> _removePerson(Json g, Json p) async {
    final api = AppScope.read(context).api, name = str(p['name']);
    if (!await confirm(context, title: 'Remove $name from ${str(g['operator_name'])}?', text: 'They lose access to this group.', action: 'Remove', danger: true)) return;
    if (!mounted) return;
    _open = str(g['operator_id']);
    _link = null;
    await _write(() => api.delete('$_base/${_enc(g['operator_id'])}/people/${_enc(p['membershipId'])}'), '$name was removed.', 'Couldn\'t change the group.');
  }

  Future<void> _cancelInvitation(Json g, Json i) async {
    final api = AppScope.read(context).api;
    _open = str(g['operator_id']);
    _link = null;
    await _write(() => api.post('$_base/${_enc(g['operator_id'])}/invitations/${_enc(i['id'])}/revoke', const {}), 'Invitation cancelled.', 'Couldn\'t change the group.');
  }

  Future<void> _invite(Json g, Draft draft) async {
    if (draft.sending) return;
    final email = draft.text('email').text.trim(), role = draft.values['role'] as String? ?? 'group_admin';
    final api = AppScope.read(context).api;
    _open = str(g['operator_id']);
    _link = null;
    await _write(() async {
      final r = obj((await draft.send(() => api.post('$_base/${_enc(g['operator_id'])}/invitations', {'email': email, 'role': role}))).data);
      _link = api.link(str(r['link'])).toString();
    }, 'Invitation link created.', 'Couldn\'t create the invitation.');
  }

  Widget _people(Json g, Json? data) {
    final open = _open == str(g['operator_id']);
    return ExpansionTile(
      title: Text('People in ${str(g['operator_name'])}'),
      tilePadding: EdgeInsets.zero,
      childrenPadding: const EdgeInsets.only(bottom: 8),
      expandedCrossAxisAlignment: CrossAxisAlignment.start,
      initiallyExpanded: open,
      children: data == null
          ? const [Text('Couldn\'t load this group\'s people.')]
          : [
              for (final p in objs(data['people'])) ...[
                Text('${str(p['name'])} · ${str(p['email'])} · ${_roles[str(p['role'])] ?? str(p['role'])}'),
                if (str(p['role']) != 'operator_owner') TextButton(onPressed: _busy ? null : () => _removePerson(g, p), child: Text('Remove ${str(p['name'])}')),
              ],
              for (final i in objs(data['invitations'])) ...[
                Text('${str(i['email'])} · ${_roles[str(i['role'])] ?? str(i['role'])} · invited, not joined yet'),
                TextButton(onPressed: _busy ? null : () => _cancelInvitation(g, i), child: Text('Cancel invitation for ${str(i['email'])}')),
              ],
              _InviteForm(operatorId: str(g['operator_id']), busy: _busy, onInvite: (draft) => _invite(g, draft)),
              if (open && _link != null) ...[
                const Text('Send this link to that person only (shown once, works for 7 days):'),
                SelectableText(_link!),
              ],
            ],
    );
  }

  Future<void> _start() async {
    final draft = _draft;
    if (draft.sending) return;
    final legal = draft.text('legal').text.trim(), name = draft.text('name').text.trim();
    if (legal.length < 2 || name.length < 2) return toast(context, _invalidNames);
    final api = AppScope.read(context).api;
    await _write(() => draft.send(() => api.post(_base, {'legalName': legal, 'displayName': name})), 'Group started.', 'Couldn\'t start the group.');
  }

  @override
  Widget build(BuildContext context) => InlineLoader<List<(Json, List<Json>?, Json?)>>(
        key: ValueKey(_reloads),
        load: _load,
        builder: (context, groups) => SectionCard(title: 'School groups', children: [
          Text('A group lets one organization see which of its schools are in EduOS. It doesn\'t share any school\'s records.', style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 8),
          if (groups.isEmpty) const Text('You don\'t belong to a school group.'),
          for (final (g, schools, people) in groups) ...[
            Text('${str(g['operator_name'])} · ${_roles[str(g['role'])] ?? str(g['role'])}', style: const TextStyle(fontWeight: FontWeight.w600)),
            if (schools == null)
              const Text('Couldn\'t load this group\'s schools.')
            else ...[
              if (schools.isEmpty) const Text('No schools yet.'),
              for (final s in schools) Text('${str(s['school_name'])} · ${_schoolStatus[str(s['school_status'])] ?? str(s['school_status'])}'),
              if (const ['operator_owner', 'group_admin'].contains(str(g['role']))) _changeButton(g, schools.any((s) => str(s['school_id']) == widget.schoolId)),
            ],
            if (str(g['role']) == 'operator_owner') _people(g, people),
            const SizedBox(height: 12),
          ],
          ExpansionTile(
            initiallyExpanded: _draft.text('legal').text.isNotEmpty || _draft.text('name').text.isNotEmpty,
            title: const Text('Start a group'),
            tilePadding: EdgeInsets.zero,
            childrenPadding: const EdgeInsets.only(bottom: 8),
            expandedCrossAxisAlignment: CrossAxisAlignment.start,
            children: [
              TextField(controller: _draft.text('legal'), maxLength: 200, decoration: const InputDecoration(labelText: 'Organization\'s legal name')),
              TextField(controller: _draft.text('name'), maxLength: 120, decoration: const InputDecoration(labelText: 'Group name')),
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

class _InviteForm extends StatefulWidget {
  const _InviteForm({required this.operatorId, required this.busy, required this.onInvite});

  final String operatorId;
  final bool busy;
  final void Function(Draft draft) onInvite;

  @override
  State<_InviteForm> createState() => _InviteFormState();
}

class _InviteFormState extends State<_InviteForm> {
  late final _draft = Draft.of(context, 'school-group-invite/${widget.operatorId}');

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        TextField(controller: _draft.text('email'), keyboardType: TextInputType.emailAddress, maxLength: 254, decoration: const InputDecoration(labelText: 'Their email')),
        DropdownButtonFormField<String>(
          initialValue: _draft.values['role'] as String? ?? 'group_admin',
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Role in the group'),
          items: [for (final e in _roles.entries) if (e.key != 'operator_owner') DropdownMenuItem(value: e.key, child: Text(e.value))],
          onChanged: widget.busy ? null : (v) => setState(() => _draft.values['role'] = v),
        ),
        const SizedBox(height: 8),
        FilledButton.tonal(onPressed: widget.busy ? null : () => widget.onInvite(_draft), child: const Text('Create invitation link')),
      ]);
}
