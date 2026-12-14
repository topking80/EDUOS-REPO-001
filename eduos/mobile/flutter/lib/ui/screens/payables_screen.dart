import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

// FIN-05 slice 3: open vendor invoices by age for school and district leaders.
// The server scopes the rows and keeps each currency separate; this screen only
// lays them out. A vice principal reads as a principal.
const _buckets = [
  ('currentCents', 'Current (0–30 days)'),
  ('days31To60Cents', '31–60 days'),
  ('days61To90Cents', '61–90 days'),
  ('over90Cents', 'Over 90 days'),
];
const _truncatedNote = 'Showing the first 200; download the CSV for all';
const _paymentText = {'submitted': 'Submitted for payment', 'approved': 'Approved for payment'};

class PayablesScreen extends StatefulWidget {
  const PayablesScreen({super.key});

  @override
  State<PayablesScreen> createState() => _PayablesScreenState();
}

class _PayablesScreenState extends State<PayablesScreen> {
  final _date = TextEditingController();
  String _asOf = '';
  String? _error;

  @override
  void dispose() {
    _date.dispose();
    super.dispose();
  }

  bool _validDay(String value) {
    if (!RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(value)) return false;
    final day = DateTime.tryParse(value);
    return day != null && isoDate(day) == value;
  }

  void _apply() {
    final value = _date.text.trim();
    if (value.isNotEmpty && !_validDay(value)) {
      setState(() => _error = 'Enter a date like 2026-12-31, or leave it blank for today.');
      return;
    }
    setState(() {
      _error = null;
      _asOf = value;
    });
  }

  Future<Json> _load() async {
    final path = Uri(
      path: '/api/finance/accounts-payable/aging',
      queryParameters: _asOf.isEmpty ? null : {'asOf': _asOf},
    ).toString();
    try {
      final body = await AppScope.read(context).api.get(path);
      return obj(body['data']);
    } on ApiException catch (e) {
      if (e.status == 403) return {'forbidden': true};
      rethrow;
    }
  }

  String _currencyTotal(Object? totals, String currency) {
    final t = obj(totals)[currency];
    if (t == null) return '—';
    final m = obj(t);
    return '${money(m['totalCents'], currency)} (${integer(m['invoiceCount'])})';
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Payables')),
        body: Loader<Json>(
          key: ValueKey(_asOf),
          load: _load,
          builder: (context, report, _) {
            if (boolean(report['forbidden'])) {
              return ListView(padding: const EdgeInsets.all(16), children: const [
                SectionCard(children: [Text("You don't have access to school money records.")]),
              ]);
            }
            final currencies = [for (final c in obj(report['totals']).keys) c]..sort();
            final vendors = objs(report['vendors']), schools = objs(report['schools']), invoices = objs(report['invoices']);
            return ListView(padding: const EdgeInsets.all(16), children: [
              SectionCard(title: 'Report date', children: [
                TextField(
                  controller: _date,
                  keyboardType: TextInputType.datetime,
                  textInputAction: TextInputAction.done,
                  onSubmitted: (_) => _apply(),
                  decoration: InputDecoration(
                    labelText: 'As of date',
                    hintText: 'YYYY-MM-DD',
                    helperText: 'Leave it blank for today.',
                    errorText: _error,
                  ),
                ),
                const SizedBox(height: 8),
                FilledButton(onPressed: _apply, child: const Text('View report')),
              ]),
              Notice('Open vendor invoices as of ${str(report['asOf'])}. Each currency is totaled on its own; '
                  'different currencies are never added together.'),
              if (currencies.isEmpty) const EmptyState('No open vendor invoices as of this date.'),
              for (final currency in currencies) _currencyCard(report, currency),
              if (vendors.isNotEmpty)
                SectionCard(title: 'By vendor', children: [
                  for (final v in vendors) _partyRow(str(v['vendorName'], 'No name on file'), v['totals'], currencies),
                ]),
              if (schools.isNotEmpty)
                SectionCard(title: 'By school', children: [
                  for (final s in schools)
                    _partyRow(str(s['schoolName']).isEmpty ? 'District office' : str(s['schoolName']), s['totals'], currencies),
                ]),
              SectionCard(title: 'Open invoices', children: [
                if (boolean(report['invoicesTruncated'])) const Notice(_truncatedNote),
                if (invoices.isEmpty)
                  const EmptyState('No open vendor invoices as of this date.')
                else
                  for (var n = 0; n < invoices.length; n++) ...[
                    if (n > 0) const Divider(),
                    _invoiceRow(invoices[n]),
                  ],
                // shortcut: no export/share pattern in the app yet; send people to the web app, upgrade when a share sheet lands.
                const Notice('CSV download is on the web app.'),
              ]),
            ]);
          },
        ),
      );

  Widget _currencyCard(Json report, String currency) {
    final t = obj(obj(report['totals'])[currency]);
    final count = integer(t['invoiceCount']);
    return SectionCard(title: '$currency totals', children: [
      for (final b in _buckets)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(children: [Expanded(child: Text(b.$2)), Text(money(t[b.$1], currency))]),
        ),
      const Divider(),
      Row(children: [
        Expanded(child: Text('Total ($count invoice${count == 1 ? '' : 's'})')),
        Text(money(t['totalCents'], currency), style: Theme.of(context).textTheme.titleSmall),
      ]),
    ]);
  }

  Widget _partyRow(String name, Object? totals, List<String> currencies) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(name, style: Theme.of(context).textTheme.titleSmall),
          for (final currency in currencies) Text('$currency: ${_currencyTotal(totals, currency)}'),
        ]),
      );

  Widget _invoiceRow(Json i) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Text('Invoice ${str(i['invoiceNumber'])}', style: Theme.of(context).textTheme.titleSmall)),
            Text(money(i['amountCents'], str(i['currency'], 'USD'))),
          ]),
          Text('${str(i['vendorName'], 'No name on file')} · ${str(i['schoolName'], 'District office')}'),
          Text('Received ${fmtDay(date(i['receivedAt']))} · ${integer(i['ageDays'])} days · '
              '${_paymentText[str(i['paymentStatus'])] ?? str(i['paymentStatus'])}'),
        ]),
      );
}
