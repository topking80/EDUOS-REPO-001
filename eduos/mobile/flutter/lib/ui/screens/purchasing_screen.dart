import 'dart:math';

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

// OPS-07 / FIN-04: purchasing requests, quotes, purchase orders and vendor
// invoices. This screen only records inside EduOS: nothing here pays a vendor
// or calls a payment provider. FIN-13 owns the decision, and the database
// refuses a requester who tries to approve their own request.
const _base = '/api/purchasing/requests';
const _roles = ['principal', 'vice_principal', 'superintendent'];
const _statusText = {
  'submitted': 'Waiting for approval',
  'approved': 'Approved',
  'rejected': 'Rejected',
  'cancelled': 'Cancelled',
  'executed': 'Completed',
  'reconciled': 'Reconciled',
};
const purchaseErrorMessages = {
  'purchasing_role_required': "You don't have access to purchasing.",
  'purchasing_forbidden': "You can't do that for this request.",
  'financial_control_role_required': "You don't have access to purchasing.",
  'invoice_goods_not_received': "The goods for this invoice aren't all recorded as received, so its payment can't be approved yet.",
  'financial_control_forbidden': "You can't decide this request. The person who asked for it can't approve it, "
      'and only leaders at its school or the district can.',
  'financial_control_conflict': 'This request has already been decided or changed. Pull down to see where it stands.',
  'invalid_purchase_request': 'Check the title, vendor, reason and amount.',
  'invalid_or_inactive_vendor': "That vendor isn't active in the district directory.",
  'idempotency_key_conflict': 'This was already sent with different details. Reload and try again.',
  'purchase_request_vendor_required': "This request has no vendor from the district directory, so it can't take a quote.",
  'purchase_quote_window_closed': 'A quote can only be added while the request waits for approval.',
  'purchase_quote_total_mismatch': 'The quote lines must add up to the request amount.',
  'invalid_purchase_quote': 'Add between 1 and 100 quote lines.',
  'invalid_purchase_quote_line': 'Check each quote line: a description, a whole-number quantity and a unit price.',
  'invalid_purchase_quote_total': 'Check the quote total.',
  'purchase_order_requires_approval': 'The request must be approved before a purchase order can be issued.',
  'purchase_order_requires_budget_line': 'This school request needs an approved budget line from the same school before '
      'a purchase order can be issued. The person who asked for it links the line.',
  'purchase_order_already_issued': 'A purchase order was already issued for this request.',
  'purchase_request_or_quote_not_found': 'Add a quote before issuing a purchase order.',
  'purchase_order_required': 'Issue the purchase order first.',
  'invalid_purchase_order_invoice': 'Check the invoice number and amount.',
  'invalid_purchase_budget_link': 'Pick a budget line.',
  'invalid_cancellation': 'Give a reason of at least 3 characters.',
  'invalid_execution': 'Enter the payment reference, up to 160 characters.',
  'invalid_reconciliation': 'Enter where you checked the payment, up to 160 characters.',
  'purchasing_conflict': "This couldn't be saved as it stands. It may already be done, or the budget line or order may not have enough left.",
};

/// What the server found when it compared an invoice with the goods received.
const _match = {'matched': 'goods received', 'partly_received': 'only part of the goods received', 'not_received': 'nothing received for it'};
String _errorText(ApiException e, String fallback) => e.isOffline
    ? "You're offline. Nothing was sent."
    : purchaseErrorMessages[e.error] ?? (e.status == 429 ? 'Too many requests. Try again in a minute.' : fallback);

/// "12.50" -> 1250; anything else -> null.
int? _cents(String raw) {
  final s = raw.trim();
  if (!RegExp(r'^\d{1,10}(\.\d{1,2})?$').hasMatch(s)) return null;
  final parts = s.split('.');
  return int.parse(parts.first) * 100 + (parts.length == 1 ? 0 : int.parse(parts.last.padRight(2, '0')));
}

final _random = Random.secure();
String _key() => List.generate(16, (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0')).join();

class _QuoteLine {
  final description = TextEditingController(), quantity = TextEditingController(), price = TextEditingController();
  void dispose() {
    description.dispose();
    quantity.dispose();
    price.dispose();
  }
}

class PurchasingScreen extends StatefulWidget {
  const PurchasingScreen({super.key});

  @override
  State<PurchasingScreen> createState() => _PurchasingScreenState();
}

class _PurchasingScreenState extends State<PurchasingScreen> {
  final _title = TextEditingController(), _vendorName = TextEditingController(), _why = TextEditingController(), _amount = TextEditingController();
  final _invoiceNumber = TextEditingController(), _invoiceAmount = TextEditingController();
  final List<_QuoteLine> _quote = [_QuoteLine()];
  // Lines taken off the form may still be on screen this frame, so they're disposed with the screen.
  final List<_QuoteLine> _retired = [];
  String? _openId, _vendorId, _createError, _error, _budgetLineId;
  List<Json>? _budgetLines;
  String _createKey = _key(), _orderKey = _key(), _invoiceKey = _key(), _deliveryKey = _key();
  bool _busy = false, _vendorPicked = false;
  int _revision = 0;

  @override
  void dispose() {
    for (final c in [_title, _vendorName, _why, _amount, _invoiceNumber, _invoiceAmount]) {
      c.dispose();
    }
    for (final l in [..._quote, ..._retired]) {
      l.dispose();
    }
    super.dispose();
  }

  void _open(String? id) => setState(() {
        _openId = id;
        _error = null;
        _budgetLines = null;
        _budgetLineId = null;
        _orderKey = _key();
        _invoiceKey = _key();
        _deliveryKey = _key();
        _retired.addAll(_quote);
        _quote
          ..clear()
          ..add(_QuoteLine());
        _revision++;
      });

  Future<Json?> _read(String path) async {
    try {
      return obj((await AppScope.read(context).api.get(path))['data']);
    } on ApiException catch (e) {
      if (e.status == 404) return null;
      rethrow;
    }
  }

  /// Sends one write; shows the server's refusal in plain words and keeps what was typed.
  Future<bool> _send(String path, Json body, {required String done, required String failed}) async {
    if (_busy) return false;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return true;
      toast(context, done);
      return true;
    } on ApiException catch (e) {
      if (!mounted) return false;
      final message = _errorText(e, failed);
      setState(() => _error = message);
      toast(context, message);
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = AppScope.of(context).me;
    if (me == null || !_roles.contains(me.membershipRole)) return const EmptyState("You don't have access to purchasing.");
    final id = _openId;
    if (id != null) {
      return Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
          child: Align(alignment: Alignment.centerLeft, child: OutlinedButton(onPressed: _busy ? null : () => _open(null), child: const Text('Back to requests'))),
        ),
        Expanded(child: Loader<Json>(key: ValueKey('detail$_revision'), load: () => _loadDetail(id), builder: (context, d, _) => _detail(d, me.userId))),
      ]);
    }
    return Loader<Json>(
      key: ValueKey('list$_revision'),
      load: () async {
        final api = AppScope.read(context).api;
        try {
          final list = objs((await api.get(_base))['data']);
          List<Json> vendors = const [];
          try {
            vendors = [for (final v in objs((await api.get('/api/purchasing/vendors'))['data'])) if (v['status'] == 'active') v];
          } on ApiException {
            // Without the directory the form still takes a typed vendor name.
          }
          return {'requests': list, 'vendors': vendors};
        } on ApiException catch (e) {
          if (e.status == 403) return {'forbidden': true};
          rethrow;
        }
      },
      builder: (context, d, _) {
        if (boolean(d['forbidden'])) {
          return ListView(padding: const EdgeInsets.all(16), children: const [
            SectionCard(children: [Text("You don't have access to purchasing.")]),
          ]);
        }
        final requests = objs(d['requests']), vendors = objs(d['vendors']);
        return ListView(padding: const EdgeInsets.all(16), children: [
          const Notice('Requests, quotes, purchase orders and vendor invoices are recorded here. EduOS doesn\'t pay vendors. '
              'The person who asks for a purchase can\'t approve it, and no one reconciles a payment they asked for or approved.'),
          SectionCard(title: 'Purchase requests', children: [
            if (requests.isEmpty) const EmptyState('No purchase requests yet. Use the form below to ask for one.'),
            for (final r in requests)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(r['title'])),
                subtitle: Text('${str(r['vendorName'], 'No vendor')} · ${money(r['amountCents'], str(r['currency'], 'USD'))} · '
                    'asked by ${r['requestedBy'] == me.userId ? 'you' : 'another leader'}'),
                trailing: StatusChip(str(r['controlStatus']), text: _statusText[str(r['controlStatus'])]),
                onTap: () => _open(str(r['id'])),
              ),
          ]),
          _createCard(vendors, me.schoolId != null),
        ]);
      },
    );
  }

  Future<Json> _loadDetail(String id) async {
    final path = '$_base/${Uri.encodeComponent(id)}';
    final r = await _read(path);
    if (r == null) return {'missing': true};
    final quote = await _read('$path/quote');
    final order = await _read('$path/purchase-order');
    return {'request': r, 'quote': quote, 'order': order, 'invoices': order == null ? null : await _read('$path/invoices'), 'received': order == null ? null : await _read('$path/receipts')};
  }

  Widget _createCard(List<Json> vendors, bool school) {
    final vendorId = _vendorPicked ? _vendorId : (vendors.isEmpty ? null : str(vendors.first['id']));
    return SectionCard(title: 'Ask to buy something', children: [
      Text(school
          ? 'The request is for your school. Someone other than you must approve it.'
          : 'The request is district-level, so it needs no school budget line. Someone other than you must approve it.'),
      TextField(controller: _title, maxLength: 160, decoration: const InputDecoration(labelText: 'What to buy')),
      DropdownButtonFormField<String?>(
        initialValue: vendorId,
        isExpanded: true,
        decoration: const InputDecoration(labelText: 'Vendor'),
        items: [
          for (final v in vendors) DropdownMenuItem(value: str(v['id']), child: Text(str(v['name']))),
          const DropdownMenuItem(value: null, child: Text('Not in the district directory')),
        ],
        onChanged: (v) => setState(() {
          _vendorPicked = true;
          _vendorId = v;
        }),
      ),
      if (vendorId == null)
        TextField(
          controller: _vendorName,
          maxLength: 160,
          decoration: const InputDecoration(labelText: 'Vendor name', helperText: "A request without a directory vendor can't take a quote or a purchase order."),
        ),
      TextField(controller: _why, maxLength: 1000, minLines: 2, maxLines: 4, decoration: const InputDecoration(labelText: "Why it's needed")),
      TextField(controller: _amount, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: 'Amount (USD)', errorText: _createError)),
      const SizedBox(height: 8),
      FilledButton(
        onPressed: _busy ? null : () async {
          final cents = _cents(_amount.text);
          if (_title.text.trim().isEmpty || _why.text.trim().isEmpty || cents == null || cents < 1 || (vendorId == null && _vendorName.text.trim().isEmpty)) {
            setState(() => _createError = "Enter what to buy, a vendor, why it's needed and an amount like 125.00.");
            return;
          }
          setState(() => _createError = null);
          final ok = await _send(_base, {
            'title': _title.text.trim(),
            'justification': _why.text.trim(),
            'amountCents': cents,
            'idempotencyKey': _createKey,
            if (vendorId != null) 'vendorId': vendorId else 'vendorName': _vendorName.text.trim(),
          }, done: 'Sent for approval.', failed: "Couldn't send the request. Check the values.");
          if (!ok || !mounted) {
            if (mounted && _error != null) setState(() => _createError = _error);
            return;
          }
          for (final c in [_title, _vendorName, _why, _amount]) {
            c.clear();
          }
          _createKey = _key();
          _open(null);
        },
        child: const Text('Send for approval'),
      ),
    ]);
  }

  Widget _detail(Json d, String userId) {
    if (boolean(d['missing'])) {
      return ListView(padding: const EdgeInsets.all(16), children: const [EmptyState("This request couldn't be found.")]);
    }
    final r = obj(d['request']);
    final status = str(r['controlStatus']), mine = r['requestedBy'] == userId;
    final quote = d['quote'] == null ? null : obj(d['quote']), order = d['order'] == null ? null : obj(d['order']);
    final invoices = d['invoices'] == null ? null : obj(d['invoices']);
    final id = str(r['id']), currency = str(r['currency'], 'USD');
    final path = '$_base/${Uri.encodeComponent(id)}';
    final control = '/api/finance/controls/${Uri.encodeComponent(str(r['financialControlId']))}';
    return ListView(padding: const EdgeInsets.all(16), children: [
      if (_error != null) Notice(_error!),
      SectionCard(title: str(r['title']), children: [
        StatusChip(status, text: _statusText[status]),
        const SizedBox(height: 8),
        Text('${str(r['vendorName'], 'No vendor')} · ${money(r['amountCents'], currency)} · asked by ${mine ? 'you' : 'another leader'} on ${fmtDay(date(r['createdAt']))}'),
        Text('Why: ${str(r['justification'])}'),
        if (status == 'submitted' && mine) ...[
          const Notice('You asked for this, so another school or district leader must approve it.'),
          OutlinedButton(
            onPressed: _busy ? null : () async {
              final why = await promptText(context, title: 'Cancel this request?', label: 'Why cancel this request?', action: 'Cancel request');
              if (why == null || !mounted) return;
              if (await _send('$control/cancel', {'reason': why}, done: 'Request cancelled.', failed: "Couldn't cancel the request.")) _open(id);
            },
            child: const Text('Cancel request'),
          ),
        ],
        if (status == 'submitted' && !mine)
          Wrap(spacing: 8, runSpacing: 8, children: [
            FilledButton(
              onPressed: _busy ? null : () async {
                if (!await confirm(context, title: 'Approve this request?', text: "${str(r['title'])} · ${money(r['amountCents'], currency)}. An approval can't be undone.", action: 'Approve request')) return;
                if (!mounted) return;
                if (await _send('$control/decision', {'approve': true}, done: 'Request approved.', failed: "Couldn't save the decision.")) _open(id);
              },
              child: const Text('Approve request'),
            ),
            OutlinedButton(
              onPressed: _busy ? null : () async {
                final why = await promptText(context, title: 'Reject this request?', label: 'Why reject this request?', action: 'Reject request');
                if (why == null || !mounted) return;
                if (await _send('$control/decision', {'approve': false, 'reason': why}, done: 'Request rejected.', failed: "Couldn't save the decision.")) _open(id);
              },
              child: const Text('Reject request'),
            ),
          ]),
      ]),
      _quoteCard(r, quote, path, currency),
      if (r['budgetLine'] != null)
        _linkedLineCard(obj(r['budgetLine']))
      else if (mine && r['schoolId'] != null && order == null && (status == 'submitted' || status == 'approved'))
        _budgetCard(r, path),
      if (order != null)
        SectionCard(title: 'Purchase order ${str(order['orderNumber'])}', children: [
          Text('${money(order['totalCents'], str(order['currency'], currency))} · issued ${fmtDay(date(order['issuedAt']))} by ${order['issuedBy'] == userId ? 'you' : 'another leader'}'),
        ])
      else if (status == 'approved' && quote != null)
        SectionCard(title: 'Purchase order', children: [
          const Text("Issuing records the order in EduOS. It can't be changed, and EduOS doesn't send money."),
          const SizedBox(height: 8),
          FilledButton(
            onPressed: _busy ? null : () async {
              if (!await confirm(context, title: 'Issue the purchase order?',
                  text: "${str(r['vendorName'], 'Vendor')} · ${money(quote['totalCents'], currency)}. A purchase order can't be changed after it's issued.",
                  action: 'Issue purchase order')) {
                return;
              }
              if (!mounted) return;
              if (await _send('$path/purchase-order', {'idempotencyKey': _orderKey}, done: 'Purchase order issued.', failed: "Couldn't issue the purchase order.")) _open(id);
            },
            child: const Text('Issue purchase order'),
          ),
        ]),
      if (order != null && d['received'] != null) _receivingCard(order, obj(d['received']), path, id),
      if (invoices != null) _invoiceCard(invoices, path, id, userId),
    ]);
  }

  Widget _quoteCard(Json r, Json? quote, String path, String currency) {
    if (quote != null) {
      return SectionCard(title: 'Quote', children: [
        for (final l in objs(quote['lineItems']))
          Text('${str(l['description'])} · ${integer(l['quantity'])} × ${money(l['unitPriceCents'], currency)} = ${money(l['lineTotalCents'], currency)}'),
        Text('Total: ${money(quote['totalCents'], currency)}', style: Theme.of(context).textTheme.titleSmall),
      ]);
    }
    if (r['controlStatus'] != 'submitted') return const SectionCard(title: 'Quote', children: [EmptyState('No quote was added.')]);
    if (r['vendorId'] == null) {
      return const SectionCard(title: 'Quote', children: [EmptyState("This request has no vendor from the district directory, so it can't take a quote.")]);
    }
    return SectionCard(title: "Add the vendor's quote", children: [
      Text("The lines must add up to ${money(r['amountCents'], currency)}. A quote can't be changed after it's saved."),
      for (var n = 0; n < _quote.length; n++) ...[
        Text('Line ${n + 1}', style: Theme.of(context).textTheme.titleSmall),
        TextField(controller: _quote[n].description, maxLength: 200, decoration: const InputDecoration(labelText: 'Description')),
        TextField(controller: _quote[n].quantity, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Quantity')),
        TextField(controller: _quote[n].price, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: 'Unit price ($currency)')),
      ],
      Wrap(spacing: 8, runSpacing: 8, children: [
        OutlinedButton(onPressed: _quote.length >= 100 ? null : () => setState(() => _quote.add(_QuoteLine())), child: const Text('Add another line')),
        FilledButton(
          onPressed: _busy ? null : () async {
            final lines = <Json>[];
            for (final l in _quote) {
              final description = l.description.text.trim(), qty = l.quantity.text.trim(), price = l.price.text.trim();
              if (description.isEmpty && qty.isEmpty && price.isEmpty) continue;
              final quantity = RegExp(r'^\d{1,7}$').hasMatch(qty) ? int.parse(qty) : 0, unit = _cents(price);
              if (description.isEmpty || quantity < 1 || unit == null || unit < 1) {
                setState(() => _error = 'Each line needs a description, a whole-number quantity and a unit price like 12.50.');
                return;
              }
              lines.add({'description': description, 'quantity': quantity, 'unitPriceCents': unit});
            }
            final total = lines.fold<int>(0, (t, l) => t + integer(l['quantity']) * integer(l['unitPriceCents']));
            if (lines.isEmpty || total != integer(r['amountCents'])) {
              setState(() => _error = lines.isEmpty ? 'Add at least one quote line.' : purchaseErrorMessages['purchase_quote_total_mismatch']);
              return;
            }
            if (await _send('$path/quote', {'lineItems': lines}, done: 'Quote saved.', failed: "Couldn't save the quote.")) _open(str(r['id']));
          },
          child: const Text('Save quote'),
        ),
      ]),
    ]);
  }

  Widget _linkedLineCard(Json line) => SectionCard(title: 'Budget line', children: [
        Text(line['lineNo'] == null
            ? 'A school budget line is linked.'
            : 'Linked to line ${integer(line['lineNo'])} · ${str(line['category'])} · ${money(line['amountCents'])}'),
      ]);

  // FIN-04: only the requester links a budget line, while no order exists yet.
  Widget _budgetCard(Json r, String path) {
    final lines = _budgetLines;
    return SectionCard(title: 'Budget line', children: [
      const Text('A school purchase order needs an approved budget line from the same school.'),
      const SizedBox(height: 8),
      if (lines == null)
        OutlinedButton(
          onPressed: _busy ? null : () async {
            final api = AppScope.read(context).api;
            try {
              final budgets = [
                for (final b in objs((await api.get('/api/finance/school-budgets'))['data']))
                  if (b['schoolId'] == r['schoolId'] && b['status'] == 'approved') b,
              ].take(3);
              final found = <Json>[];
              for (final b in budgets) {
                final detail = obj((await api.get('/api/finance/school-budgets/${Uri.encodeComponent(str(b['id']))}'))['data']);
                for (final l in objs(detail['lines'])) {
                  found.add({'id': l['id'], 'text': '${str(b['fiscalYear'])} · line ${integer(l['lineNo'])} · ${str(l['category'])} · ${money(l['amountCents'])}'});
                }
              }
              if (!mounted) return;
              setState(() {
                _budgetLines = found;
                _budgetLineId = found.isEmpty ? null : str(found.first['id']);
              });
            } on ApiException {
              if (mounted) setState(() => _error = "Couldn't load the school's budgets. Try again in a minute.");
            }
          },
          child: const Text('Choose a budget line'),
        )
      else if (lines.isEmpty)
        const EmptyState('Your school has no approved budget lines yet.')
      else ...[
        DropdownButtonFormField<String>(
          initialValue: _budgetLineId,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Approved budget line'),
          items: [for (final l in lines) DropdownMenuItem(value: str(l['id']), child: Text(str(l['text'])))],
          onChanged: (v) => setState(() => _budgetLineId = v),
        ),
        const SizedBox(height: 8),
        FilledButton(
          onPressed: _busy || _budgetLineId == null ? null : () async {
            if (await _send('$path/budget-line', {'budgetLineId': _budgetLineId}, done: 'Budget line linked.', failed: "Couldn't link the budget line.")) _open(str(r['id']));
          },
          child: const Text('Link budget line'),
        ),
      ],
    ]);
  }

  /// FIN-13 vendor payment: the recorder can't approve it, and neither the
  /// recorder nor the approver can reconcile it. Anyone in scope marks it paid.
  Widget? _payment(Json i, String requestId, String userId, String currency) {
    final actionId = Uri.encodeComponent(str(i['financialControlId']));
    final control = '/api/finance/controls/$actionId';
    final number = str(i['invoiceNumber']), amount = money(i['amountCents'], str(i['currency'], currency));
    final recorded = i['receivedBy'] == userId, approved = i['approvedBy'] == userId;
    Future<void> send(String path, Json body, String done) async {
      final ok = await _send(path, body, done: done, failed: "Couldn't save that. Pull down to see where the payment stands.");
      if (ok) {
        _open(requestId);
      } else if (mounted && _error == purchaseErrorMessages['financial_control_forbidden']) {
        setState(() => _error = "EduOS refused this. The person who recorded an invoice can't approve its payment, "
            "and whoever recorded or approved it can't reconcile it.");
      }
    }

    switch (str(i['controlStatus'])) {
      case 'submitted':
        if (recorded) return const Text('You recorded this invoice, so another school or district leader must approve its payment.');
        final held = const ['partly_received', 'not_received'].contains(i['matchStatus']);
        return Wrap(spacing: 8, runSpacing: 8, children: [
          if (held) const Text("Its payment can't be approved until all of its goods are recorded as received."),
          if (!held) FilledButton(
            onPressed: _busy ? null : () async {
              if (!await confirm(context, title: 'Approve this payment?',
                  text: "Invoice $number · $amount. An approval can't be undone. It doesn't pay the vendor.", action: 'Approve payment')) {
                return;
              }
              if (mounted) await send('$control/decision', {'approve': true}, 'Payment approved.');
            },
            child: Text('Approve payment', semanticsLabel: 'Approve payment for invoice $number'),
          ),
          OutlinedButton(
            onPressed: _busy ? null : () async {
              final why = await promptText(context, title: 'Reject this payment?', label: 'Why reject this payment?', action: 'Reject payment');
              if (why != null && mounted) await send('$control/decision', {'approve': false, 'reason': why}, 'Payment rejected.');
            },
            child: Text('Reject payment', semanticsLabel: 'Reject payment for invoice $number'),
          ),
        ]);
      case 'approved':
        return OutlinedButton(
          onPressed: _busy ? null : () async {
            final ref = await promptText(context, title: 'Mark this invoice paid?',
                text: "Do this only after the district has paid $amount through its finance system. EduOS doesn't send money. "
                    "Don't enter bank account or card numbers.",
                label: 'Payment reference (cheque or finance-system number)', action: 'Mark paid', maxLength: 160);
            if (ref != null && mounted) await send('$control/execution', {'externalReference': ref}, 'Marked paid.');
          },
          child: Text('Mark paid', semanticsLabel: 'Mark paid, invoice $number'),
        );
      case 'executed':
        if (recorded || approved) {
          return Text('You ${recorded ? 'recorded this invoice' : 'approved this payment'}, so a third leader must reconcile it.');
        }
        return OutlinedButton(
          onPressed: _busy ? null : () async {
            final ref = await promptText(context, title: 'Reconcile this payment?',
                text: "Check the payment against the bank statement or ledger first. Don't enter bank account or card numbers.",
                label: 'Where you checked it (statement or ledger reference)', action: 'Reconcile', maxLength: 160);
            if (ref != null && mounted) await send('$control/reconciliation', {'evidence': {'reference': ref}}, 'Payment reconciled.');
          },
          child: Text('Reconcile', semanticsLabel: 'Reconcile invoice $number'),
        );
    }
    return null;
  }

  /// FIN-05: what arrived for each order line. A mistake is taken back with a reason, never edited.
  Widget _receivingCard(Json order, Json received, String path, String id) {
    final lines = objs(order['lineItems']), list = objs(received['receipts']), currency = str(received['currency'], 'USD');
    if (lines.isEmpty) return const SizedBox.shrink();
    int sum(Iterable<Json> rows) => rows.fold(0, (n, x) => n + integer(x['quantity']));
    String nameOf(Object? position) => str(lines.where((l) => l['position'] == position).firstOrNull?['description'], 'Line $position');
    Future<void> send(String to, Json body, String done) async {
      if (await _send('$path/receipts$to', body, done: done, failed: "Couldn't save that. Pull down to see what has arrived.")) _open(id);
    }

    Widget line(Json l) {
      final got = sum(list.where((x) => x['position'] == l['position'])), left = integer(l['quantity']) - got, what = str(l['description']);
      return ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(what),
        subtitle: Text('$got of ${integer(l['quantity'])} received'),
        trailing: left <= 0
            ? const StatusChip('present', text: 'All received')
            : OutlinedButton(
                onPressed: _busy ? null : () async {
                  final typed = await promptText(context, title: 'Record a delivery of $what',
                      text: '$left still to come. Count what arrived before you record it.', label: 'How many arrived?', action: 'Record delivery', maxLength: 7);
                  if (typed == null || !mounted) return;
                  final n = int.tryParse(typed.trim());
                  if (n == null || n < 1 || n > left) return toast(context, 'Enter a whole number from 1 to $left.');
                  await send('', {'position': l['position'], 'quantity': n, 'idempotencyKey': _deliveryKey}, 'Delivery recorded.');
                },
                child: Text('Record delivery', semanticsLabel: 'Record a delivery of $what'),
              ),
      );
    }

    Widget delivery(Json x) {
      final n = integer(x['quantity']), what = nameOf(x['position']), day = fmtDay(date(x['recordedAt']));
      if (x['reversalOf'] != null) return ListTile(contentPadding: EdgeInsets.zero, dense: true, title: Text('$what · ${-n} taken back: ${str(x['reason'])}'), subtitle: Text(day));
      final standing = n + sum(list.where((y) => y['reversalOf'] == x['id']));
      return ListTile(
        contentPadding: EdgeInsets.zero,
        dense: true,
        title: Text('$what · $n received'),
        subtitle: Text(day),
        trailing: standing <= 0
            ? null
            : TextButton(
                onPressed: _busy ? null : () async {
                  final why = await promptText(context, title: 'Take back this delivery?', label: 'Why take this back?', action: 'Take back');
                  if (why == null || !mounted) return;
                  await send('/${Uri.encodeComponent(str(x['id']))}/reversal', {'quantity': standing, 'reason': why, 'idempotencyKey': _deliveryKey}, 'Delivery taken back.');
                },
                child: Text('Take back', semanticsLabel: 'Take back $standing $what'),
              ),
      );
    }

    return SectionCard(title: 'Goods received', children: [
      Text('${money(received['receivedCents'], currency)} of ${money(received['totalCents'], currency)} has arrived'),
      for (final l in lines) line(l),
      if (list.isNotEmpty) Semantics(header: true, child: Text('Deliveries', style: Theme.of(context).textTheme.titleSmall)),
      for (final x in list) delivery(x),
    ]);
  }

  Widget _invoiceCard(Json inv, String path, String id, String userId) {
    final currency = str(inv['currency'], 'USD'), list = objs(inv['invoices']);
    return SectionCard(title: 'Vendor invoices', children: [
      Text('Invoiced ${money(inv['invoicedCents'], currency)} of ${money(inv['totalCents'], currency)} · ${money(inv['remainingCents'], currency)} left'),
      if (list.isEmpty) const EmptyState('No invoices recorded yet.'),
      if (list.isNotEmpty)
        const Notice("These buttons only record decisions in EduOS. They don't pay the vendor, move money or contact a bank or payment provider. "
            'Pay through the district\'s finance system first, then record it here.'),
      for (final i in list) ...[
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text('Invoice ${str(i['invoiceNumber'])} · ${money(i['amountCents'], str(i['currency'], currency))}'),
          subtitle: Text(['Received ${fmtDay(date(i['receivedAt']))}', if (_match[i['matchStatus']] case final m?) m].join(' · ')),
          trailing: StatusChip(str(i['controlStatus']), text: _statusText[str(i['controlStatus'])]),
        ),
        if (_payment(i, id, userId, currency) case final payment?) payment,
      ],
      if (integer(inv['remainingCents']) > 0) ...[
        const Text("Recording an invoice asks for payment approval. The person who records it can't approve it."),
        TextField(controller: _invoiceNumber, maxLength: 160, decoration: const InputDecoration(labelText: 'Invoice number')),
        TextField(controller: _invoiceAmount, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: 'Amount ($currency)')),
        const SizedBox(height: 8),
        OutlinedButton(
          onPressed: _busy ? null : () async {
            final cents = _cents(_invoiceAmount.text);
            if (_invoiceNumber.text.trim().isEmpty || cents == null || cents < 1) {
              setState(() => _error = 'Enter the invoice number and an amount like 125.00.');
              return;
            }
            final ok = await _send('$path/invoices', {'invoiceNumber': _invoiceNumber.text.trim(), 'amountCents': cents, 'idempotencyKey': _invoiceKey},
                done: 'Invoice recorded.', failed: "Couldn't record the invoice.");
            if (!ok) return;
            _invoiceNumber.clear();
            _invoiceAmount.clear();
            _open(id);
          },
          child: const Text('Record invoice'),
        ),
      ],
    ]);
  }
}
