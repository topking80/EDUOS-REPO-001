// PARENT-08 (P8-3): a private-school guardian's tuition statement, read only,
// like the web's. The server shows only their own accounts and issued invoices.
// EduOS keeps no card or bank details; paying here is P8-6.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _lineKinds = {'tuition': 'Tuition', 'fee': 'Fee', 'aid': 'Aid', 'discount': 'Discount', 'credit': 'Credit'};

class TuitionScreen extends StatelessWidget {
  const TuitionScreen({super.key});

  @override
  Widget build(BuildContext context) {
    Widget line(String text, Object? cents) => Padding(
          padding: const EdgeInsets.only(top: 4),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Expanded(child: Text(text)), const SizedBox(width: 12), Text(money(cents))]),
        );
    return Scaffold(
      appBar: AppBar(title: const Text('Tuition and fees')),
      body: Loader<List<Json>>(
        load: () async => objs((await AppScope.read(context).api.get('/api/private-school/billing/mine'))['data']),
        builder: (context, accounts, reload) => RefreshIndicator(
          onRefresh: reload,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            if (accounts.isEmpty) const EmptyState('No billing account is set up for you yet.'),
            for (final a in accounts) ...[
              SectionCard(title: str(a['name']), children: [
                Text('Balance ${money(a['balanceCents'])}', style: Theme.of(context).textTheme.titleMedium),
                if (objs(a['invoices']).isEmpty) const Text('No invoices yet.'),
              ]),
              for (final i in objs(a['invoices']))
                SectionCard(title: '${str(i['number'])} · ${str(i['title'])}', children: [
                  Text(i['status'] == 'void'
                      ? 'Void'
                      : '${money(i['balanceCents'])} due of ${money(i['totalCents'])}${i['dueOn'] != null ? ' by ${fmtDay(date(i['dueOn']))}' : ''}'),
                  for (final l in objs(i['lines']))
                    line('${_lineKinds[l['kind']] ?? str(l['kind'])}: ${str(l['description'])}${l['learner'] != null ? ' (${str(l['learner'])})' : ''}', l['amountCents']),
                  for (final p in objs(i['payments'])) line('Paid ${fmtDay(date(p['receivedOn']))} · receipt ${str(p['receiptNumber'])}', p['amountCents']),
                  for (final r in objs(i['refunds']))
                    if (r['status'] == 'approved') line('Refunded', r['amountCents']),
                ]),
            ],
            const Notice('EduOS keeps no card or bank details. Ask the school about payment options.'),
          ]),
        ),
      ),
    );
  }
}
