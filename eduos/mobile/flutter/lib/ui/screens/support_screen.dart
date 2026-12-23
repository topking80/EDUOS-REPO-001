import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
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

class SupportScreen extends StatelessWidget {
  const SupportScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Help requests')),
      body: Loader<List<Json>>(
        load: () async => objs((await app.api.get('/api/support/requests'))['data']),
        builder: (context, list, reload) {
          Future<void> show(String id) async {
            await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => SupportRequestScreen(id: id)));
            await reload();
          }

          return ListView(padding: const EdgeInsets.all(16), children: [
            _emergency,
            SectionCard(title: 'My requests', children: [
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
  final _subject = TextEditingController();
  final _description = TextEditingController();
  String? _category, _impact;
  bool _sending = false;

  @override
  void dispose() {
    _subject.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final subject = _subject.text.trim(), description = _description.text.trim();
    if (_category == null || _impact == null || subject.isEmpty || description.isEmpty) {
      toast(context, 'Fill in all four fields.');
      return;
    }
    setState(() => _sending = true);
    try {
      final made = await AppScope.read(context).api.post('/api/support/requests',
          {'category': _category, 'impact': _impact, 'subject': subject, 'description': description});
      if (!mounted) return;
      _subject.clear();
      _description.clear();
      setState(() => _category = _impact = null);
      toast(context, 'Request sent.');
      await widget.onSent(str(obj(made.data)['id']));
    } on ApiException catch (e) {
      if (mounted) toast(context, _errorText(e));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Widget _pick(String label, Map<String, String> options, String? value, void Function(String?) onChanged) => InputDecorator(
        decoration: InputDecoration(labelText: label),
        isEmpty: value == null,
        child: DropdownButtonHideUnderline(
          child: DropdownButton<String>(
            isExpanded: true,
            isDense: true,
            value: value,
            items: [for (final o in options.entries) DropdownMenuItem(value: o.key, child: Text(o.value))],
            onChanged: onChanged,
          ),
        ),
      );

  @override
  Widget build(BuildContext context) => SectionCard(title: 'Ask for help', children: [
        const Text("Don't include student names, health, discipline or money details."),
        const SizedBox(height: 12),
        _pick('What is it about?', _categories, _category, (v) => setState(() => _category = v)),
        const SizedBox(height: 12),
        _pick('How much does it stop you?', _impacts, _impact, (v) => setState(() => _impact = v)),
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
