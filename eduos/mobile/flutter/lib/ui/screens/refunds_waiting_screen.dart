import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// FIN-13 (db/436): every refund takes two people, as on the web's "Refunds waiting" card. The server
/// lists only what this person asked for or may confirm, so an office delegate sees it here too.
class RefundsWaitingScreen extends StatefulWidget {
  const RefundsWaitingScreen({super.key});

  static void open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const RefundsWaitingScreen()));

  @override
  State<RefundsWaitingScreen> createState() => _RefundsWaitingScreenState();
}

class _RefundsWaitingScreenState extends State<RefundsWaitingScreen> {
  bool _busy = false;

  Future<void> _decide(Json r, String decision, String done, String failed, Future<void> Function() reload) async {
    // A second tap can land before the buttons are rebuilt as disabled.
    if (_busy) return;
    final api = AppScope.read(context).api;
    setState(() => _busy = true);
    try {
      final answer = obj((await api.post('/api/commerce/refund-requests/${r['id']}/decision', {'decision': decision})).data);
      if (!mounted) return;
      if (boolean(answer['manual'])) {
        await showDialog<void>(
          context: context,
          builder: (context) => AlertDialog(
            title: const Text('Send the refund yourself'),
            content: Text(str(answer['note'], 'Bitcoin refunds are paid in dollars outside EduOS. The refund is recorded.')),
            actions: [TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('OK'))],
          ),
        );
      } else {
        toast(context, answer['status'] == 'pending' ? 'The processor hasn\'t confirmed the refund yet.' : done);
      }
    } on ApiException catch (e) {
      if (!mounted) return;
      if (e.isUnauthorized) rethrow;
      toast(context, e.isOffline || e.status >= 500
          ? 'We couldn\'t confirm whether that went through. Check the list before trying again.'
          : switch (e.error) {
              'refund_confirm_not_allowed' => 'You can\'t change this request.',
              'refund_request_not_found' => 'That request was already decided.',
              'refund_asker_not_eligible' => 'The person who asked can no longer ask. Decline it and ask again.',
              'ticket_already_used' => 'A ticket on this order was already scanned at the gate.',
              'payment_not_refundable' => 'This payment can\'t be refunded.',
              _ => failed,
            });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (mounted) await reload();
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.of(context).api;
    return Scaffold(
      appBar: AppBar(title: const Text('Refunds waiting')),
      body: Loader<List<Json>>(
        load: () async => objs((await api.get('/api/commerce/refund-requests'))['data']),
        builder: (context, requests, reload) => ListView(padding: const EdgeInsets.all(16), children: [
          const Text('Every refund takes two people: one asks and another confirms.'),
          const SizedBox(height: 12),
          if (requests.isEmpty) const EmptyState('No refunds waiting.'),
          for (final r in requests)
            SectionCard(children: [
              Text('${str(r['title'])} · ${money(r['amountCents'], str(r['currency'], 'USD'))} · ${str(r['payer'])}'),
              Text('Asked by ${boolean(r['mine']) ? 'you' : str(r['requestedBy'])}, ${fmtDate(r['requestedAt'])}', style: Theme.of(context).textTheme.bodySmall),
              if (boolean(r['canConfirm']))
                Wrap(spacing: 8, children: [
                  FilledButton(
                    onPressed: _busy
                        ? null
                        : () async {
                            final ok = await confirm(context,
                                title: 'Confirm this refund?',
                                text: 'Refund ${money(r['amountCents'], str(r['currency'], 'USD'))} to ${str(r['payer'])}? Tickets or licences on it stop working.',
                                action: 'Refund',
                                danger: true);
                            if (ok && mounted) await _decide(r, 'approved', 'Refunded.', 'Couldn\'t refund.', reload);
                          },
                    child: Text('Confirm', semanticsLabel: 'Confirm the refund to ${str(r['payer'])} for ${str(r['title'])}'),
                  ),
                  OutlinedButton(
                    onPressed: _busy ? null : () => _decide(r, 'declined', 'Request declined.', 'Couldn\'t decline the request.', reload),
                    child: Text('Decline', semanticsLabel: 'Decline the refund to ${str(r['payer'])}'),
                  ),
                ])
              else if (boolean(r['mine']))
                OutlinedButton(
                  onPressed: _busy ? null : () => _decide(r, 'withdrawn', 'Request withdrawn.', 'Couldn\'t withdraw the request.', reload),
                  child: Text('Withdraw', semanticsLabel: 'Withdraw your refund request for ${str(r['payer'])}'),
                ),
            ]),
        ]),
      ),
    );
  }
}
