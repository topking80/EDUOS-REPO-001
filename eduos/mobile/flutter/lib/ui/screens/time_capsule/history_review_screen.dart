// School leads review teachers' history items before families see them
// (GET/POST /api/history-review).
import 'package:flutter/material.dart';

import '../../../app/app_scope.dart';
import '../../../core/api_client.dart';
import '../../../core/format.dart';
import '../../../core/history_models.dart';
import '../../../core/models.dart';
import '../../widgets.dart';
import 'history_widgets.dart';

class HistoryReviewScreen extends StatelessWidget {
  const HistoryReviewScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Review teachers\' items')),
      body: Loader<List<HistoryItem>>(
        load: () async => objs((await app.api.get('/api/history-review'))['data']).map(HistoryItem.fromJson).toList(),
        builder: (context, items, reload) {
          Future<void> review(HistoryItem i, String decision) async {
            String? reason;
            if (decision != 'approve') {
              reason = await showModalBottomSheet<String>(
                context: context,
                builder: (context) => SafeArea(
                  child: ListView(shrinkWrap: true, children: [
                    ListTile(title: Text(decision == 'reject' ? 'Why reject it?' : 'What needs changing?', style: const TextStyle(fontWeight: FontWeight.w600))),
                    for (final r in historyReasons.where((r) => r.$1 != 'family_preference')) ListTile(title: Text(r.$2), onTap: () => Navigator.pop(context, r.$1)),
                  ]),
                ),
              );
              if (reason == null) return;
            }
            try {
              await app.api.post('/api/history-review/${i.id}', {'decision': decision, if (reason != null) 'reasonCode': reason});
              if (context.mounted) toast(context, const {'approve': 'Approved; the family decides next.', 'request_changes': 'Sent back to the teacher.', 'reject': 'Rejected.'}[decision]!);
              await reload();
            } on ApiException {
              if (context.mounted) toast(context, 'Couldn\'t save the review.');
            }
          }

          return ReadableList(children: [
            SectionCard(children: [
              if (items.isEmpty) const EmptyState('Nothing waiting for review.'),
              for (final i in items)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(i.title, style: const TextStyle(fontWeight: FontWeight.w600)),
                    Text([if (i.studentName != null) i.studentName!, historyTypeText[i.entryType] ?? i.entryType, fmtDay(i.occurredAt)].join(' · '), style: Theme.of(context).textTheme.bodySmall),
                    if (i.body.isNotEmpty) Text(i.body),
                    for (final d in i.decisions) Text(d.label, style: Theme.of(context).textTheme.bodySmall),
                    Wrap(spacing: 8, children: [
                      FilledButton.tonal(onPressed: () => review(i, 'approve'), child: const Text('Approve')),
                      TextButton(onPressed: () => review(i, 'request_changes'), child: const Text('Ask for changes')),
                      TextButton(onPressed: () => review(i, 'reject'), child: const Text('Reject')),
                    ]),
                  ]),
                ),
            ]),
          ]);
        },
      ),
    );
  }
}

/// APP-04: school leads decide family memories
/// (GET /api/history-contributions) before they reach a student's history.
class FamilyMemoryReviewScreen extends StatelessWidget {
  const FamilyMemoryReviewScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Review family memories')),
      body: Loader<List<Json>>(
        load: () async => objs((await app.api.get('/api/history-contributions'))['data']),
        builder: (context, items, reload) => ReadableList(children: [
          SectionCard(children: [
            if (items.isEmpty) const EmptyState('No family memories are waiting for review.'),
            for (final m in items) _FamilyMemory(key: ValueKey(str(m['id'])), m: m, onDecided: reload),
          ]),
        ]),
      ),
    );
  }
}

class _FamilyMemory extends StatefulWidget {
  const _FamilyMemory({super.key, required this.m, required this.onDecided});
  final Json m;
  final Future<void> Function() onDecided;

  @override
  State<_FamilyMemory> createState() => _FamilyMemoryState();
}

class _FamilyMemoryState extends State<_FamilyMemory> {
  late final _draft = Draft.of(context, 'memory-review/${widget.m['id']}');
  TextEditingController get _note => _draft.text('note');
  bool _busy = false;

  Future<void> _decide(String decision) async {
    final approve = decision == 'approve';
    if (!await confirm(context,
        title: approve ? 'Approve this family memory?' : 'Reject this family memory?',
        text: 'This decision is recorded in the student history audit trail.',
        action: approve ? 'Approve' : 'Reject',
        danger: !approve)) {
      return;
    }
    if (!mounted) return;
    final draft = _draft;
    if (draft.sending) return;
    draft.sending = true;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.patch('/api/students/${str(widget.m['student_id'])}/history-contributions/${str(widget.m['id'])}',
          {'decision': decision, 'note': _note.text.trim()});
      draft.clear();
      if (mounted) toast(context, approve ? 'Family memory approved.' : 'Family memory rejected.');
      await widget.onDecided();
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Nothing was saved.' : 'Couldn\'t save the review.');
    } finally {
      draft.sending = false;
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final m = widget.m;
    final small = Theme.of(context).textTheme.bodySmall;
    final body = str(m['body']);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(str(m['title']), style: const TextStyle(fontWeight: FontWeight.w600)),
        Text('${str(m['student_name'])} · from ${str(m['guardian_name'])} · ${fmtDay(DateTime.tryParse(str(m['occurred_at'])))}', style: small),
        Text(body.isEmpty ? 'No additional memory text.' : body),
        PhotoStrip(objs(m['photos']).map(HistoryPhoto.fromJson).toList()),
        TextField(controller: _note, maxLength: 1000, decoration: const InputDecoration(labelText: 'Note for the family (optional)')),
        Wrap(spacing: 8, children: [
          FilledButton.tonal(onPressed: _busy ? null : () => _decide('approve'), child: const Text('Approve')),
          TextButton(onPressed: _busy ? null : () => _decide('reject'), child: const Text('Reject')),
        ]),
      ]),
    );
  }
}
