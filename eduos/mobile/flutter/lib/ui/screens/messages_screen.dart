import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'co_written_drafts_screen.dart' show ColleaguePicker;

class _Inbox {
  const _Inbox(this.threads, this.announcements);
  final List<ThreadSummary> threads;
  final List<Announcement> announcements;
}

/// Who can hold a conversation (comms:message in src/policy.js). Other staff only read the school's announcements.
const _canMessage = {'parent', 'teacher', 'principal', 'superintendent', 'driver'};

/// Conversations and announcements (GET /api/comms/threads, /api/comms/announcements).
class MessagesScreen extends StatefulWidget {
  const MessagesScreen({super.key});

  @override
  State<MessagesScreen> createState() => _MessagesScreenState();
}

class _MessagesScreenState extends State<MessagesScreen> {
  bool _news = false;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    if (!_canMessage.contains(app.me?.role)) {
      return Loader<List<Announcement>>(
        load: () async => objs((await app.api.get('/api/comms/announcements'))['data']).map(Announcement.fromJson).toList(),
        builder: (context, news, reload) => ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(title: 'Announcements', children: [AnnouncementList(news, onChanged: reload)]),
        ]),
      );
    }
    return Loader<_Inbox>(
      load: () async {
        final threads = objs((await app.api.get('/api/comms/threads'))['data']).map(ThreadSummary.fromJson).toList();
        List<Announcement> news = const [];
        try {
          news = objs((await app.api.get('/api/comms/announcements'))['data']).map(Announcement.fromJson).toList();
        } on ApiException catch (e) {
          if (e.isUnauthorized) rethrow;
        }
        return _Inbox(threads, news);
      },
      builder: (context, inbox, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        SegmentedButton<bool>(
          segments: const [ButtonSegment(value: false, label: Text('Conversations')), ButtonSegment(value: true, label: Text('Announcements'))],
          selected: {_news},
          onSelectionChanged: (v) => setState(() => _news = v.first),
        ),
        const SizedBox(height: 12),
        if (_news)
          SectionCard(children: [AnnouncementList(inbox.announcements, onChanged: reload)])
        else ...[
          FilledButton.icon(
            onPressed: () async {
              await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const ComposeScreen()));
              await reload();
            },
            icon: const Icon(Icons.send),
            label: const Text('New message'),
          ),
          const SizedBox(height: 12),
          SectionCard(children: [
            if (inbox.threads.isEmpty) const EmptyState('No conversations yet.'),
            for (final t in inbox.threads)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(t.subject, style: const TextStyle(fontWeight: FontWeight.w600)),
                subtitle: Text('${t.withNames}${t.studentName != null ? ' · about ${firstName(t.studentName!)}' : ''} · ${ago(t.lastMessageAt)}\n'
                    '${t.lastBody ?? '(message hidden by a moderator)'}', maxLines: 3, overflow: TextOverflow.ellipsis),
                isThreeLine: true,
                trailing: t.unread > 0
                    ? StatusChip('current', text: '${t.unread} new')
                    : t.status == 'locked'
                        ? const StatusChip('expected', text: 'Locked')
                        : null,
                onTap: () async {
                  await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ThreadScreen(threadId: t.id)));
                  await reload();
                },
              ),
          ]),
        ],
      ]),
    );
  }
}

class AnnouncementList extends StatelessWidget {
  const AnnouncementList(this.items, {super.key, this.onChanged});
  final List<Announcement> items;
  final Future<void> Function()? onChanged;

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty) return const EmptyState('No announcements yet.');
    final app = AppScope.read(context);
    return Column(children: [
      for (final a in items)
        Padding(
          padding: const EdgeInsets.only(bottom: 16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(a.title, style: Theme.of(context).textTheme.titleSmall)),
              if (a.unread) const StatusChip('current', text: 'New'),
            ]),
            const SizedBox(height: 4),
            Text(a.body),
            const SizedBox(height: 4),
            Text('${a.scope == 'class' ? 'Class · ${a.classTeacherName ?? a.authorName}' : 'Whole school'} · ${a.authorName} · ${ago(a.createdAt)}',
                style: Theme.of(context).textTheme.bodySmall),
            if (a.unread)
              TextButton(
                onPressed: () async {
                  try {
                    await app.api.post('/api/comms/announcements/${a.id}/read');
                    if (context.mounted) toast(context, 'Marked as read');
                    await onChanged?.call();
                  } on ApiException {
                    if (context.mounted) toast(context, 'Couldn\'t mark as read.');
                  }
                },
                child: const Text('Mark read'),
              ),
          ]),
        ),
    ]);
  }
}

/// Who may lock a conversation (comms:moderate in src/policy.js; a vice principal signs in as principal).
const _moderators = {'principal', 'superintendent'};

/// One conversation with reply, report and read receipts (GET /api/comms/threads/:id),
/// adding colleagues and leaving for network conversations, and locking for school leaders.
class ThreadScreen extends StatefulWidget {
  const ThreadScreen({super.key, required this.threadId});
  final String threadId;

  @override
  State<ThreadScreen> createState() => _ThreadScreenState();
}

class _ThreadScreenState extends State<ThreadScreen> {
  final _reply = TextEditingController();
  bool _sending = false, _busy = false;
  Key _loaderKey = UniqueKey();

  @override
  void dispose() {
    _reply.dispose();
    super.dispose();
  }

  void _refresh() => setState(() => _loaderKey = UniqueKey());

  Future<void> _send() async {
    final body = _reply.text.trim();
    if (body.isEmpty) return;
    setState(() => _sending = true);
    try {
      await AppScope.read(context).api.post('/api/comms/threads/${widget.threadId}/messages', {'body': body});
      _reply.clear();
      _refresh();
    } on ApiException {
      if (mounted) toast(context, 'Couldn\'t send.');
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  /// Runs a conversation-management write (add colleagues, leave, lock): true when it was saved,
  /// false when it was refused, null when no answer arrived (it may have been saved, so the conversation is read again).
  Future<bool?> _manage(Future<void> Function(ApiClient api) write, {required String unsure, required String fail, String Function(ApiException e)? known}) async {
    if (_busy) return false;
    setState(() => _busy = true);
    try {
      await write(AppScope.read(context).api);
      return true;
    } on ApiException catch (e) {
      if (!mounted) return false;
      if (e.isOffline || e.status >= 500) {
        toast(context, unsure);
        _refresh();
        return null;
      } else if (e.status == 409) {
        toast(context, 'Someone changed this conversation at the same time. Here is the latest.');
        _refresh();
      } else {
        toast(context, known?.call(e) ?? fail);
      }
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String get _path => '/api/network/threads/${Uri.encodeComponent(widget.threadId)}';

  Future<void> _addColleagues(ThreadDetail t) async {
    final api = AppScope.read(context).api;
    final List<Json> colleagues;
    try {
      colleagues = objs(obj((await api.get('/api/network/colleagues'))['data'])['colleagues']);
    } on ApiException {
      if (mounted) toast(context, 'Couldn\'t load colleagues.');
      return;
    }
    if (!mounted) return;
    final ids = await showDialog<List<String>>(
      context: context,
      builder: (_) => ColleaguePicker(
        title: 'Add colleagues',
        action: 'Add',
        colleagues: colleagues.where((c) => !t.participants.containsKey(str(c['user_id']))).toList(),
      ),
    );
    if (ids == null || ids.isEmpty || !mounted) return;
    var added = 0;
    final ok = await _manage((api) async => added = integer(obj((await api.post('$_path/participants', {'userIds': ids})).data)['added']),
        unsure: 'We couldn\'t confirm whether they were added. Check who is in the conversation before trying again.', fail: 'Couldn\'t add them.');
    if (ok == true && mounted) {
      toast(context, 'Added $added');
      _refresh();
    }
  }

  Future<void> _leave(ThreadDetail t) async {
    final ok = await confirm(context,
        title: t.discoverable ? 'Leave this group?' : 'Leave this conversation?',
        text: t.discoverable ? 'You can join again from Colleagues › Groups.' : 'A member can add you back.',
        action: 'Leave',
        danger: true);
    if (!ok || !mounted) return;
    final nav = Navigator.of(context);
    final left = await _manage((api) => api.post('$_path/leave', {}),
        unsure: 'We couldn\'t confirm whether you left. Check your conversations before trying again.', fail: 'Couldn\'t leave.');
    if (!mounted || left == false) return;
    if (left == true) toast(context, 'You left.');
    // The list is read again on the way back and shows whether the conversation is still there.
    nav.pop();
  }

  Future<void> _lock() async {
    final reason = await promptText(context,
        title: 'Lock this conversation?',
        text: 'Nobody can reply after it is locked. The reason is shown to everyone in it.',
        label: 'Reason (shown to participants)',
        action: 'Lock conversation');
    if (reason == null || !mounted) return;
    final ok = await _manage((api) => api.post('/api/comms/threads/${Uri.encodeComponent(widget.threadId)}/lock', {'reason': reason}),
        unsure: 'We couldn\'t confirm whether the conversation was locked. Check it before trying again.',
        fail: 'Couldn\'t lock the conversation.',
        known: (e) => e.status == 404 ? 'Only the school that started this conversation, or the superintendent, can lock it.' : 'Couldn\'t lock the conversation.');
    if (ok == true && mounted) {
      toast(context, 'Conversation locked.');
      _refresh();
    }
  }

  Future<void> _report(Message m) async {
    final reason = await promptText(context,
        title: 'Report this message',
        text: 'A school leader will review it. The sender is not told who reported it.',
        label: 'Why are you reporting it?',
        action: 'Report');
    if (reason == null || !mounted) return;
    try {
      await AppScope.read(context).api.post('/api/comms/messages/${m.id}/report', {'reason': reason});
      if (mounted) toast(context, 'Reported to the school');
      _refresh();
    } on ApiException {
      if (mounted) toast(context, 'Couldn\'t report.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final meId = app.me?.userId;
    return Scaffold(
      appBar: AppBar(title: const Text('Conversation')),
      body: Loader<ThreadDetail>(
        key: _loaderKey,
        load: () async => ThreadDetail.fromJson(obj((await app.api.get('/api/comms/threads/${widget.threadId}'))['data'])),
        builder: (context, t, _) {
          final others = t.participants.entries.where((e) => e.key != meId).map((e) => e.value).join(', ');
          final members = t.participants.length;
          final open = t.status == 'open';
          return Column(children: [
            Expanded(
              child: ListView(padding: const EdgeInsets.all(16), children: [
                Text(t.subject, style: Theme.of(context).textTheme.titleLarge),
                Text(
                    t.kind == 'network' && t.discoverable
                        ? 'Group · $members member${members == 1 ? '' : 's'}${t.description != null ? ' · ${t.description}' : ''}'
                        : '${t.kind == 'family' ? 'About ${t.studentName ?? ''} · ' : t.kind == 'network' ? 'Colleagues · ' : 'Staff · '}with $others',
                    style: Theme.of(context).textTheme.bodySmall),
                // Network conversations (TEACH-01): any member brings colleagues in or leaves.
                if (t.kind == 'network' && open)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: Wrap(spacing: 8, runSpacing: 8, children: [
                      OutlinedButton.icon(onPressed: _busy ? null : () => _addColleagues(t), icon: const Icon(Icons.group_add_outlined), label: const Text('Add colleagues')),
                      OutlinedButton(onPressed: _busy ? null : () => _leave(t), child: const Text('Leave')),
                    ]),
                  ),
                const SizedBox(height: 12),
                for (final m in t.messages) _Bubble(m, mine: m.authorId == meId, onReport: () => _report(m)),
                // comms:moderate (src/policy.js): principals, vice principals and the superintendent.
                if (_moderators.contains(app.me?.role) && open)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error),
                      onPressed: _busy ? null : _lock,
                      child: const Text('Lock conversation'),
                    ),
                  ),
              ]),
            ),
            if (t.status == 'open')
              SafeArea(
                top: false,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(12, 4, 12, 8),
                  child: Row(children: [
                    Expanded(child: TextField(controller: _reply, maxLength: 4000, minLines: 1, maxLines: 5, decoration: const InputDecoration(labelText: 'Reply', counterText: ''))),
                    IconButton.filled(tooltip: 'Send', onPressed: _sending ? null : _send, icon: const Icon(Icons.send)),
                  ]),
                ),
              )
            else
              Padding(padding: const EdgeInsets.all(16), child: Notice('This conversation was locked by the school${t.lockReason != null ? ': ${t.lockReason}' : ''}.')),
          ]);
        },
      ),
    );
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble(this.m, {required this.mine, required this.onReport});
  final Message m;
  final bool mine;
  final VoidCallback onReport;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final meta = '${mine ? 'You' : m.authorName} · ${fmtTime(m.createdAt)}'
        '${mine ? (m.readBy.isNotEmpty ? ' · Read by ${m.readBy.map(firstName).join(', ')}' : ' · Sent') : ''}';
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: const BoxConstraints(maxWidth: 320),
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: mine ? scheme.primaryContainer : scheme.surfaceContainerHighest, borderRadius: BorderRadius.circular(14)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          m.hidden ? const Text('Hidden by a moderator', style: TextStyle(fontStyle: FontStyle.italic)) : Text(m.body),
          const SizedBox(height: 4),
          Text(meta, style: Theme.of(context).textTheme.bodySmall),
          if (!mine && !m.hidden)
            Align(alignment: Alignment.centerRight, child: TextButton(onPressed: onReport, child: Text('Report', semanticsLabel: 'Report message from ${m.authorName}'))),
        ]),
      ),
    );
  }
}

/// Start a conversation with someone from GET /api/comms/contacts.
class ComposeScreen extends StatefulWidget {
  const ComposeScreen({super.key});

  @override
  State<ComposeScreen> createState() => _ComposeScreenState();
}

class _ComposeScreenState extends State<ComposeScreen> {
  final _subject = TextEditingController(), _body = TextEditingController(), _find = TextEditingController();
  Contact? _to;
  bool _sending = false;
  String _q = '';
  Key _key = UniqueKey();

  @override
  void dispose() {
    _subject.dispose();
    _body.dispose();
    _find.dispose();
    super.dispose();
  }

  Future<(List<Contact>, bool)> _contacts() async {
    final api = AppScope.read(context).api;
    final res = await api.get('/api/comms/contacts?q=${Uri.encodeQueryComponent(_q)}');
    return (objs(res['data']).map(Contact.fromJson).toList(), res['more'] == true);
  }

  void _search() => setState(() {
        _q = _find.text.trim();
        _to = null;
        _key = UniqueKey();
      });

  Future<void> _send() async {
    final app = AppScope.read(context);
    final to = _to;
    if (to == null || _subject.text.trim().isEmpty || _body.text.trim().isEmpty) {
      toast(context, 'Choose who to message, and add a subject and message.');
      return;
    }
    // Same rule as the web app: family conversations are about a learner.
    final familyRole = const {'parent', 'teacher', 'principal'}.contains(app.me?.role);
    final family = to.studentId != null && familyRole;
    setState(() => _sending = true);
    try {
      final res = await app.api.post('/api/comms/threads', {
        'kind': family ? 'family' : 'staff',
        'subject': _subject.text.trim(),
        'body': _body.text.trim(),
        'participantIds': [to.userId],
        if (family) 'studentId': to.studentId,
      });
      if (!mounted) return;
      final id = str(obj(res.data)['id']);
      Navigator.of(context).pushReplacement(MaterialPageRoute<void>(builder: (_) => ThreadScreen(threadId: id)));
    } on ApiException catch (e) {
      if (mounted) toast(context, e.error == 'participant_not_allowed' ? 'You can\'t message that person here.' : 'Couldn\'t send.');
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    return Scaffold(
      appBar: AppBar(title: const Text('New message')),
      body: Loader<(List<Contact>, bool)>(
        key: _key,
        load: _contacts,
        builder: (context, found, _) {
          final (contacts, more) = found;
          return ListView(padding: const EdgeInsets.all(16), children: [
          if (app.me?.role != 'parent') ...[
            Row(children: [
              Expanded(
                child: TextField(
                  controller: _find,
                  maxLength: 80,
                  textInputAction: TextInputAction.search,
                  onSubmitted: (_) => _search(),
                  decoration: const InputDecoration(labelText: 'Find a family', hintText: 'Guardian or learner name', counterText: ''),
                ),
              ),
              const SizedBox(width: 8),
              OutlinedButton(onPressed: _search, child: const Text('Find')),
            ]),
            if (more) const Notice('Showing the first families. Search by name to find others.'),
          ],
          if (contacts.isEmpty)
            const EmptyState('There\'s nobody you can message yet.')
          else ...[
            DropdownButtonFormField<Contact>(
              initialValue: _to,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'To'),
              items: [
                for (final c in contacts)
                  DropdownMenuItem(value: c, child: Text('${c.name} (${c.role})${c.studentName != null ? ' · about ${c.studentName}' : ''}', overflow: TextOverflow.ellipsis)),
              ],
              onChanged: (c) => setState(() => _to = c),
            ),
            TextField(controller: _subject, maxLength: 160, decoration: const InputDecoration(labelText: 'Subject')),
            TextField(controller: _body, maxLength: 4000, minLines: 4, maxLines: 10, decoration: const InputDecoration(labelText: 'Message')),
            const Notice('Family conversations are between a learner\'s guardians and the staff who work with them. School leaders can review reported messages.'),
            FilledButton.icon(onPressed: _sending ? null : _send, icon: const Icon(Icons.send), label: const Text('Send')),
          ],
        ]);
        },
      ),
    );
  }
}
