import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../../core/paging.dart';
import '../widgets.dart';

/// HD-03: a person's own support requests (src/support-request-routes.js).
/// The server keeps them to this person and school. Nothing is kept on the
/// phone or queued offline: a failed send leaves the text in the form.
/// Roles the API refuses don't get the screen.
const supportClosedRoles = {'pupil', 'volunteer', 'chief_of_staff', 'athletic_trainer'};

const _categories = {
  'account': 'Signing in or my account', 'accessibility': 'Accessibility', 'teaching': 'Teaching', 'family': 'Family',
  'school_operations': 'School operations', 'finance': 'Finance', 'technical': 'Something is broken', 'other': 'Something else',
};
const _impacts = {'blocked': "I can't do my work", 'degraded': 'I can, but with difficulty', 'question': 'I have a question'};
const _statuses = {
  'new': ('Sent', ChipTone.waiting), 'triaged': ('Being looked at', ChipTone.waiting), 'assigned': ('Assigned', ChipTone.waiting),
  'in_progress': ('In progress', ChipTone.waiting), 'waiting_on_requester': ('Waiting for your answer', ChipTone.bad),
  'resolved': ('Resolved', ChipTone.good), 'closed': ('Closed', ChipTone.info),
};
const _errors = {
  'request_closed': 'This request is closed. Start a new one if you still need help.',
  'not_resolved': 'Only a resolved request can be reopened.',
  'too_many_replies': 'This request has too many replies. Start a new one.',
  'request_not_found': "That request isn't here any more.",
};

String _errorText(ApiException e) => e.isOffline
    ? "You're offline. Nothing was sent."
    : _errors[e.error] ?? (e.status == 429 ? 'Too many tries. Wait a minute.' : "Couldn't save that. Try again.");

Widget _chip(Json r) {
  final found = _statuses[str(r['status'])];
  return StatusChip(str(r['status']), text: found?.$1, tone: found?.$2 ?? ChipTone.info);
}

String _day(Object? iso) => fmtDay(DateTime.tryParse(str(iso))?.toLocal());

const _emergency = Notice("This is not for emergencies. If someone is in danger, call 911 and follow your school's emergency plan.");

Widget _pick(String label, Map<String, String> options, String? value, void Function(String?) onChanged) => InputDecorator(
      decoration: InputDecoration(labelText: label),
      isEmpty: value == null,
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          isExpanded: true,
          isDense: true,
          value: options.containsKey(value) ? value : null,
          items: [for (final o in options.entries) DropdownMenuItem(value: o.key, child: Text(o.value))],
          onChanged: onChanged,
        ),
      ),
    );

class SupportScreen extends StatelessWidget {
  const SupportScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Help requests')),
      body: Loader<({List<Json> rows, bool incomplete})>(
        load: () => allPages(app.api, Uri.parse('/api/support/requests'), serverCap: 100),
        builder: (context, found, reload) {
          final list = found.rows;
          Future<void> show(String id) async {
            await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => SupportRequestScreen(id: id)));
            await reload();
          }

          return ListView(padding: const EdgeInsets.all(16), children: [
            _emergency,
            SectionCard(title: 'My requests', children: [
              if (found.incomplete) Notice('Showing ${list.length} requests. The rest didn’t load.'),
              if (list.isEmpty) const EmptyState("You haven't asked for help yet."),
              for (final r in list)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(r['subject'])),
                  subtitle: Text('${str(r['reference'])} · ${_day(r['createdAt'])}'),
                  trailing: _chip(r),
                  onTap: () => show(str(r['id'])),
                ),
            ]),
            if (!app.readOnly) _NewRequest(onSent: show),
          ]);
        },
      ),
    );
  }
}

class _NewRequest extends StatefulWidget {
  const _NewRequest({required this.onSent});
  final Future<void> Function(String id) onSent;

  @override
  State<_NewRequest> createState() => _NewRequestState();
}

class _NewRequestState extends State<_NewRequest> {
  late final _draft = Draft.of(context, 'support-request');
  TextEditingController get _subject => _draft.text('subject');
  TextEditingController get _description => _draft.text('description');
  String? get _category => _draft.values['category'] as String?;
  String? get _impact => _draft.values['impact'] as String?;
  bool _sending = false;

  Future<void> _send() async {
    final subject = _subject.text.trim(), description = _description.text.trim();
    if (_category == null || _impact == null || subject.isEmpty || description.isEmpty) {
      toast(context, 'Fill in all four fields.');
      return;
    }
    final draft = _draft;
    if (draft.sending) return;
    draft.sending = true;
    setState(() => _sending = true);
    try {
      final made = await AppScope.read(context).api.post('/api/support/requests',
          {'category': _category, 'impact': _impact, 'subject': subject, 'description': description});
      draft.clear();
      if (!mounted) return;
      setState(() {});
      toast(context, 'Request sent.');
      await widget.onSent(str(obj(made.data)['id']));
    } on ApiException catch (e) {
      if (mounted) toast(context, _errorText(e));
    } finally {
      draft.sending = false;
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) => SectionCard(title: 'Ask for help', children: [
        const Text("Don't include student names, health, discipline or money details."),
        const SizedBox(height: 12),
        _pick('What is it about?', _categories, _category, (v) => setState(() => _draft.values['category'] = v)),
        const SizedBox(height: 12),
        _pick('How much does it stop you?', _impacts, _impact, (v) => setState(() => _draft.values['impact'] = v)),
        const SizedBox(height: 12),
        TextField(controller: _subject, maxLength: 120, decoration: const InputDecoration(labelText: 'Short title')),
        TextField(controller: _description, maxLength: 4000, minLines: 4, maxLines: 8, decoration: const InputDecoration(labelText: 'What happened?')),
        FilledButton(onPressed: _sending ? null : _send, child: const Text('Send request')),
      ]);
}

class SupportRequestScreen extends StatefulWidget {
  const SupportRequestScreen({super.key, required this.id});
  final String id;

  @override
  State<SupportRequestScreen> createState() => _SupportRequestScreenState();
}

class _SupportRequestScreenState extends State<SupportRequestScreen> {
  final _reply = TextEditingController();
  bool _sending = false;

  @override
  void dispose() {
    _reply.dispose();
    super.dispose();
  }

  String get _path => '/api/support/requests/${Uri.encodeComponent(widget.id)}';

  Future<void> _send(String path, Map<String, Object?> body, String done, Future<void> Function() reload) async {
    setState(() => _sending = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      if (body.containsKey('body')) _reply.clear();
      toast(context, done);
      await reload();
    } on ApiException catch (e) {
      if (mounted) toast(context, _errorText(e));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Help request')),
      body: Loader<Json>(
        load: () async => obj((await app.api.get(_path))['data']),
        builder: (context, r, reload) {
          final status = str(r['status']);
          final replies = objs(r['replies']);
          final canAct = status != 'closed' && !app.readOnly;
          return ListView(padding: const EdgeInsets.all(16), children: [
            _emergency,
            SectionCard(title: str(r['subject']), children: [
              Text('${str(r['reference'])} · ${_categories[str(r['category'])] ?? str(r['category'])} · sent ${_day(r['createdAt'])}'),
              const SizedBox(height: 8),
              Align(alignment: AlignmentDirectional.centerStart, child: _chip(r)),
              const SizedBox(height: 8),
              Text(str(r['description'])),
            ]),
            SectionCard(title: 'Replies', children: [
              if (replies.isEmpty) const EmptyState('No replies yet.'),
              for (final p in replies)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(p['body'])),
                  subtitle: Text('${p['mine'] == true ? 'You' : 'Support'} · ${_day(p['createdAt'])}'),
                ),
              if (status == 'closed') const Text('This request is closed.'),
              if (canAct) ...[
                TextField(controller: _reply, maxLength: 4000, minLines: 3, maxLines: 6, decoration: const InputDecoration(labelText: 'Your reply')),
                FilledButton(
                  onPressed: _sending
                      ? null
                      : () {
                          final body = _reply.text.trim();
                          if (body.isNotEmpty) _send('$_path/replies', {'body': body}, 'Reply sent.', reload);
                        },
                  child: const Text('Send reply'),
                ),
              ],
            ]),
            if (canAct && status == 'resolved')
              OutlinedButton(
                onPressed: _sending ? null : () => _send('$_path/reopen', const {}, 'Reopened.', reload),
                child: const Text('Still not fixed: reopen'),
              ),
            if (canAct)
              OutlinedButton(
                onPressed: _sending
                    ? null
                    : () async {
                        if (await confirm(context, title: 'Close this request?', text: "You can't reply to a closed request.", action: 'Close request') && mounted) {
                          await _send('$_path/close', const {}, 'Closed.', reload);
                        }
                      },
                child: const Text('Close request'),
              ),
          ]);
        },
      ),
    );
  }
}

/// HD-04: the staff queue. Row security decides which requests arrive; the
/// status steps mirror db/380 so only changes it accepts are offered.
bool isSupportStaff(Me me) =>
    const {'superintendent', 'it_admin'}.contains(me.role) || (me.role == 'principal' && me.schoolId != null);

const _next = {
  'new': ['triaged'], 'triaged': ['assigned', 'in_progress', 'resolved'], 'assigned': ['in_progress', 'waiting_on_requester', 'resolved'],
  'in_progress': ['assigned', 'waiting_on_requester', 'resolved'], 'waiting_on_requester': ['in_progress', 'resolved'],
  'resolved': ['in_progress', 'closed'], 'closed': <String>[],
};
const _priorities = {'low': 'Low', 'normal': 'Normal', 'high': 'High', 'urgent': 'Urgent'};
const _queueErrors = {
  'invalid_transition': "That step isn't allowed from this status. Pull down to reload.", 'invalid_assignee': "That person can't work this request.",
  'priority_required': 'Set a priority first.', 'request_closed': 'This request is closed.',
};

String _queueLabel(String status) => switch (status) {
      'new' => 'New',
      'waiting_on_requester' => 'Waiting for requester',
      _ => _statuses[status]?.$1 ?? status,
    };

Widget _queueChip(Json r) => StatusChip(str(r['status']), text: _queueLabel(str(r['status'])), tone: _statuses[str(r['status'])]?.$2 ?? ChipTone.info);

class SupportQueueScreen extends StatefulWidget {
  const SupportQueueScreen({super.key});

  @override
  State<SupportQueueScreen> createState() => _SupportQueueScreenState();
}

class _SupportQueueScreenState extends State<SupportQueueScreen> {
  String _filter = '';

  @override
  Widget build(BuildContext context) {
    final api = AppScope.of(context).api;
    return Scaffold(
      appBar: AppBar(title: const Text('Support queue')),
      body: Loader<({List<Json> rows, bool incomplete})>(
        key: ValueKey(_filter),
        load: () => allPages(api, Uri.parse(_filter.isEmpty ? '/api/support/queue' : '/api/support/queue?status=$_filter'), serverCap: 200),
        builder: (context, found, reload) => ListView(padding: const EdgeInsets.all(16), children: [
          _pick('Show', {'': 'All', for (final s in _next.keys) s: _queueLabel(s)}, _filter, (v) => setState(() => _filter = v ?? '')),
          const SizedBox(height: 12),
          SectionCard(children: [
            if (found.incomplete) Notice('Showing ${found.rows.length} requests. The rest didn’t load.'),
            if (found.rows.isEmpty) const EmptyState('No requests here.'),
            for (final r in found.rows)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(r['subject'])),
                subtitle: Text([
                  str(r['reference']), str(r['requesterName']), _day(r['createdAt']),
                  if (_priorities[str(r['priority'])] != null) '${_priorities[str(r['priority'])]} priority',
                ].join(' · ')),
                trailing: _queueChip(r),
                onTap: () async {
                  await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _QueuedRequestScreen(id: str(r['id']))));
                  await reload();
                },
              ),
          ]),
        ]),
      ),
    );
  }
}

class _QueuedRequestScreen extends StatefulWidget {
  const _QueuedRequestScreen({required this.id});
  final String id;

  @override
  State<_QueuedRequestScreen> createState() => _QueuedRequestScreenState();
}

class _QueuedRequestScreenState extends State<_QueuedRequestScreen> {
  final _reply = TextEditingController();
  // Picked but not saved; null leaves that field as it is.
  String? _status, _priority, _assignee;
  bool _sending = false;

  @override
  void dispose() {
    _reply.dispose();
    super.dispose();
  }

  String get _queuePath => '/api/support/queue/${Uri.encodeComponent(widget.id)}';

  Future<bool> _send(String path, Map<String, Object?> body, String done, Future<void> Function() reload) async {
    setState(() => _sending = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return false;
      toast(context, done);
      await reload();
      return true;
    } on ApiException catch (e) {
      if (mounted) toast(context, _queueErrors[e.error] ?? _errorText(e));
      return false;
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _save(Json r, Future<void> Function() reload) async {
    final change = <String, Object?>{
      if (_status != null && _status!.isNotEmpty) 'status': _status,
      if (_priority != null && _priority != r['priority']) 'priority': _priority,
      if (_assignee != null && _assignee != r['assigneeUserId']) 'assigneeUserId': _assignee,
    };
    if (change.isEmpty) {
      toast(context, 'Nothing to change.');
      return;
    }
    if (r['status'] == 'resolved' && change['status'] == 'in_progress') {
      final reason = await promptText(context, title: 'Reopen this request?', text: 'The requester sees your reason.', label: 'Why reopen?', action: 'Reopen', maxLength: 4000);
      if (reason == null || reason.isEmpty || !mounted) return;
      change['reason'] = reason;
    }
    if (await _send(_queuePath, change, 'Saved.', reload) && mounted) setState(() => _status = _priority = _assignee = null);
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Queued request')),
      body: Loader<Json>(
        load: () async => obj((await app.api.get(_queuePath))['data']),
        builder: (context, r, reload) {
          final status = str(r['status']);
          final replies = objs(r['replies']);
          final canAct = status != 'closed' && !app.readOnly;
          return ListView(padding: const EdgeInsets.all(16), children: [
            SectionCard(title: str(r['subject']), children: [
              Text('${str(r['reference'])} · ${_categories[str(r['category'])] ?? str(r['category'])} · ${_impacts[str(r['impact'])] ?? str(r['impact'])}'),
              Text('From ${str(r['requesterName'])} · sent ${_day(r['createdAt'])}${r['escalatedAt'] != null ? ' · sent to the district' : ''}'),
              const SizedBox(height: 8),
              Align(alignment: AlignmentDirectional.centerStart, child: _queueChip(r)),
              const SizedBox(height: 8),
              Text(str(r['description'])),
            ]),
            SectionCard(title: 'Replies', children: [
              if (replies.isEmpty) const EmptyState('No replies yet.'),
              for (final p in replies)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(p['body'])),
                  subtitle: Text('${p['mine'] == true ? 'You' : str(p['authorName'])} · ${_day(p['createdAt'])}'),
                ),
              if (status == 'closed') const Text('This request is closed.'),
              if (canAct) ...[
                TextField(controller: _reply, maxLength: 4000, minLines: 3, maxLines: 6, decoration: const InputDecoration(labelText: 'Reply to the requester')),
                FilledButton(
                  onPressed: _sending
                      ? null
                      : () async {
                          final body = _reply.text.trim();
                          if (body.isNotEmpty && await _send('$_queuePath/replies', {'body': body}, 'Reply sent.', reload) && mounted) _reply.clear();
                        },
                  child: const Text('Send reply'),
                ),
              ],
            ]),
            if (canAct)
              SectionCard(title: 'Work on it', children: [
                _pick('Priority', _priorities, _priority ?? r['priority'] as String?, (v) => setState(() => _priority = v)),
                const SizedBox(height: 12),
                _pick('Assigned to', {for (final a in objs(r['assignees'])) str(a['userId']): str(a['name'])},
                    _assignee ?? r['assigneeUserId'] as String?, (v) => setState(() => _assignee = v)),
                const SizedBox(height: 12),
                _pick('Status', {'': 'Leave as ${_queueLabel(status)}', for (final s in _next[status] ?? const <String>[]) s: _queueLabel(s)},
                    _status ?? '', (v) => setState(() => _status = v)),
                const SizedBox(height: 12),
                FilledButton(onPressed: _sending ? null : () => _save(r, reload), child: const Text('Save changes')),
                if (app.me?.role == 'principal' && r['escalatedAt'] == null) ...[
                  const SizedBox(height: 12),
                  OutlinedButton(
                    onPressed: _sending
                        ? null
                        : () async {
                            if (await confirm(context, title: 'Send to the district?', text: "The superintendent and IT admin will be able to read and work this request. This can't be undone.", action: 'Send to district') && mounted) {
                              await _send(_queuePath, const {'escalate': true}, 'Sent to the district.', reload);
                            }
                          },
                    child: const Text('Send to the district'),
                  ),
                ],
              ]),
          ]);
        },
      ),
    );
  }
}
