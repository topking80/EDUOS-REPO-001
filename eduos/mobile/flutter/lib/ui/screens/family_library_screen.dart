import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'reading_log_card.dart';

const _renewErrors = {
  'renewal_limit_reached': 'This book has been renewed as many times as the school allows.',
  'item_has_waiting_reservation': 'Someone is waiting for this book, so it can\'t be renewed.',
  'overdue_loan_requires_librarian': 'This book is overdue. Ask the school library.',
  'loan_not_renewable': 'This book has already been returned.',
};

/// Renews one loan for the learner who has it or the library desk. The server
/// adds the days and refuses past the school's limit or when someone is waiting.
class RenewLoanButton extends StatefulWidget {
  const RenewLoanButton({super.key, required this.loanId, required this.title, required this.reload});
  final String loanId, title;
  final Future<void> Function() reload;

  @override
  State<RenewLoanButton> createState() => _RenewLoanButtonState();
}

class _RenewLoanButtonState extends State<RenewLoanButton> {
  bool _busy = false;

  Future<void> _renew() async {
    setState(() => _busy = true);
    try {
      final data = obj((await AppScope.read(context).api.post('/api/library/loans/${widget.loanId}/renew')).data);
      if (!mounted) return;
      toast(context, 'Renewed. Now due ${fmtDay(date(data['due_at']))}.');
      await widget.reload();
    } on ApiException catch (e) {
      if (mounted) toast(context, _renewErrors[e.error] ?? 'Couldn\'t renew. Try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) =>
      IconButton(tooltip: 'Renew ${widget.title}', icon: const Icon(Icons.autorenew), onPressed: _busy ? null : _renew);
}

/// Library loans: the family's (GET /api/library/family-loans) or, for a
/// learner, their own (GET /api/library/my-loans).
class FamilyLibraryScreen extends StatelessWidget {
  const FamilyLibraryScreen({super.key, this.mine = false});
  final bool mine;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    return Loader<List<Loan>>(
      load: () async => objs((await app.api.get(mine ? '/api/library/my-loans' : '/api/library/family-loans'))['data']).map(Loan.fromJson).toList(),
      builder: (context, loans, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        const Text('Current loans, due dates, returns and overdue items. Renewals follow your school library\'s rules.'),
        const SizedBox(height: 12),
        if (loans.isEmpty)
          const EmptyState('No library books on loan.')
        else
          SectionCard(children: [
            for (final l in loans)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(l.title, style: const TextStyle(fontWeight: FontWeight.w600)),
                subtitle: Text([
                  if (l.studentName != null) l.studentName!,
                  if (l.returnedAt != null) 'Returned ${fmtDay(l.returnedAt)}' else 'Due ${fmtDay(l.dueAt)}',
                ].join(' · ')),
                trailing: Wrap(spacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
                  if (l.returnedAt != null)
                    const StatusChip('present', text: 'Returned')
                  else if (l.overdue)
                    const StatusChip('absent', text: 'Overdue')
                  else
                    const StatusChip('expected', text: 'On loan'),
                  if (mine && l.returnedAt == null && !l.overdue) RenewLoanButton(loanId: l.id, title: l.title, reload: reload),
                ]),
              ),
          ]),
        Notice(mine ? 'For overdue books, returns or questions, contact your school library.' : 'For renewals, returns or questions, contact your school library.'),
        _ReadingLogs(mine: mine),
      ]),
    );
  }
}

/// APP-09 (1.2c): a learner's own reading log (they add books and remove ones
/// they added), or each child's for a family (to read). GET /api/students
/// returns only the learner themselves, or the family's own children.
class _ReadingLogs extends StatefulWidget {
  const _ReadingLogs({required this.mine});
  final bool mine;

  @override
  State<_ReadingLogs> createState() => _ReadingLogsState();
}

class _ReadingLogsState extends State<_ReadingLogs> {
  late Future<List<Json>> _kids = _load();

  Future<List<Json>> _load() async =>
      objs((await AppScope.read(context).api.get('/api/students?limit=20'))['data']);

  void _retry() {
    setState(() {
      _kids = _load();
    });
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context), mine = widget.mine;
    return FutureBuilder<List<Json>>(
      future: _kids,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) {
          return const SectionCard(title: 'Reading logs', children: [LinearProgressIndicator()]);
        }
        if (snap.hasError) {
          return SectionCard(title: 'Reading logs', children: [
            const Semantics(liveRegion: true, child: Text('Couldn\'t load reading logs. Try again.')),
            const SizedBox(height: 8),
            FilledButton.tonal(onPressed: _retry, child: const Text('Retry')),
          ]);
        }
        final kids = snap.data ?? const <Json>[];
        if (kids.isEmpty) {
          return const SectionCard(title: 'Reading logs', children: [EmptyState('No reading logs available.')]);
        }
        return Column(children: [
          for (final k in mine ? kids.take(1) : kids)
            ReadingLogCard(
              key: ValueKey('reading-${k['id']}'),
              studentId: str(k['id']),
              title: mine ? 'Books I\'ve read' : 'Books ${str(k['display_name'])} has read',
              canRecord: mine,
              canRemove: mine ? (r) => r['recorded_by'] == app.me?.userId : null,
            ),
        ]);
      },
    );
  }
}
