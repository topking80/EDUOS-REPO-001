// APP-04: a school leader's Ticketing & revenue on the phone, as the web app's
// VIEWS.commerce shows a principal (and a vice principal, who signs in as
// one): whether paid tickets are on and the district's split, the school's
// revenue and each payment's breakdown (GET /api/commerce/report), gate
// check-in (POST /api/events/:id/check-in) and adding tickets or stream passes
// (POST /api/events/:id/ticket-types). Figures are the server's cents, shown
// as the web shows them. The phone takes no payment and starts no refund:
// refunds, livestreams, recordings and viewer refund helpers stay on the web.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'teacher_clubs_sports_screen.dart' show activityWrite;
import 'web_fallback_screen.dart';

// The web app's CM_LINE.
const _lines = {
  'gross': 'Paid', 'processing_fee': 'Payment processing', 'sales_tax': 'Sales tax', 'network_fee': 'EduOS network fee',
  'school_share': 'School', 'district_share': 'District', 'state_share': 'State fund', 'marketplace_fee': 'Marketplace fee',
  'vendor_payable': 'Vendor',
};
const _passKinds = [('admission', 'Admission ticket'), ('stream_pass', 'Per-event livestream pass'), ('season_stream_pass', 'Season livestream pass')];
// The web app's CM_ERR, for what these two writes can answer.
const _errors = {
  'ticket_not_found': 'That code isn\'t a ticket for this event.',
  'ticket_not_checkin_eligible': 'That ticket was already used or refunded.',
  'invalid_ticket_type': 'Check the name, price and capacity.',
  'invalid_pass_kind': 'Pick a stream season for a season pass.',
  'stream_season_not_found': 'That stream season isn\'t at this event\'s school.',
  'event_not_found': 'That event isn\'t available.',
};

/// "3%" or "2.50%" from basis points (the web app's pct).
String _pct(Object? bps) {
  final b = integer(bps);
  return '${(b / 100).toStringAsFixed(b % 100 == 0 ? 0 : 2)}%';
}

class LeadTicketingData {
  const LeadTicketingData({required this.status, required this.report, required this.events, required this.seasons});
  final Json status;

  /// Null when the server doesn't give this person the report.
  final Json? report;
  final List<Json> events;
  final List<Json> seasons;
}

class LeadTicketingScreen extends StatefulWidget {
  const LeadTicketingScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => Scaffold(appBar: AppBar(title: const Text('Ticketing & revenue')), body: const LeadTicketingScreen())));

  @override
  State<LeadTicketingScreen> createState() => _LeadTicketingScreenState();
}

class _LeadTicketingScreenState extends State<LeadTicketingScreen> {
  String? _gateEvent, _typeEvent, _season;
  String _passKind = 'admission';
  bool _onSale = true, _busy = false;
  String? _gateResult;
  final _code = TextEditingController();
  final _name = TextEditingController(text: 'General admission');
  final _price = TextEditingController(text: '0');
  final _capacity = TextEditingController(text: '100');

  @override
  void dispose() {
    for (final c in [_code, _name, _price, _capacity]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<LeadTicketingData> _load() async {
    final api = AppScope.read(context).api;
    final status = obj((await api.get('/api/commerce/status'))['data']);
    // The rest only add cards, as on the web (safe()).
    Future<Object?> maybe(String path) async {
      try {
        return (await api.get(path))['data'];
      } on ApiException {
        return null;
      }
    }

    final got = await Future.wait([maybe('/api/commerce/report'), maybe('/api/events'), maybe('/api/stream-seasons')]);
    return LeadTicketingData(status: status, report: got[0] is Map ? obj(got[0]) : null, events: objs(got[1]), seasons: objs(got[2]));
  }

  Future<void> _run(Future<void> Function() write) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await write();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _checkIn(String? eventId) async {
    final code = _code.text.trim();
    if (eventId == null) return;
    if (code.length < 20 || code.length > 128) return toast(context, 'Type or paste the whole ticket code.');
    final api = AppScope.read(context).api;
    await _run(() async {
      String result;
      try {
        await api.post('/api/events/${Uri.encodeComponent(eventId)}/check-in', {'ticketCode': code});
        result = '✓ Admitted.';
        _code.clear();
      } on ApiException catch (e) {
        result = e.isOffline || e.status >= 500
            ? 'We couldn\'t confirm whether that check-in was saved. Check before trying again.'
            : _errors[e.error] ?? 'Not admitted.';
      }
      if (mounted) setState(() => _gateResult = result);
    });
  }

  Future<void> _addTickets(String? eventId, Future<void> Function() reload) async {
    if (eventId == null) return;
    final name = _name.text.trim(), price = double.tryParse(_price.text.trim()), capacity = int.tryParse(_capacity.text.trim());
    // The server's own limits (invalid_ticket_type), checked before sending.
    if (name.length < 2 || name.length > 80 || price == null || price < 0 || price > 10000 || capacity == null || capacity < 1 || capacity > 1000000) {
      return toast(context, 'Check the name, price and capacity.');
    }
    final season = _passKind == 'season_stream_pass' ? _season : null;
    if (_passKind == 'season_stream_pass' && season == null) return toast(context, 'Pick a stream season for a season pass.');
    final body = {
      'name': name,
      'passKind': _passKind,
      if (season != null) 'streamSeasonId': season,
      'priceCents': (price * 100).round(),
      'capacity': capacity,
      'salesOpen': _onSale,
    };
    final api = AppScope.read(context).api;
    await _run(() => activityWrite(context, () => api.post('/api/events/${Uri.encodeComponent(eventId)}/ticket-types', body),
        done: 'Tickets added', fail: 'Couldn\'t add tickets.', noun: 'ticket', reread: reload, errors: _errors));
  }

  @override
  Widget build(BuildContext context) => Loader<LeadTicketingData>(
        load: _load,
        builder: (context, d, reload) {
          final s = d.status, set = obj(s['settings']), split = obj(set['split']), report = d.report;
          final fund = str(set['stateFundLabel'], 'State fund');
          final methods = objs(s['methods']);
          final now = DateTime.now();
          final upcoming = d.events.where((e) => !(date(e['ends_at']) ?? date(e['starts_at']) ?? now).isBefore(now)).toList();
          final ids = {for (final e in upcoming) str(e['id'])};
          final gateEvent = ids.contains(_gateEvent) ? _gateEvent : (upcoming.isEmpty ? null : str(upcoming.first['id']));
          final typeEvent = ids.contains(_typeEvent) ? _typeEvent : (upcoming.isEmpty ? null : str(upcoming.first['id']));
          final small = Theme.of(context).textTheme.bodySmall;
          String lineLabel(String line) => line == 'state_share' ? fund : _lines[line] ?? line.replaceAll('_', ' ');
          Widget kv(String k, String v) => ListTile(contentPadding: EdgeInsets.zero, dense: true, title: Text(k), trailing: Text(v));
          List<DropdownMenuItem<String>> eventItems() => [
                for (final e in upcoming)
                  DropdownMenuItem(value: str(e['id']), child: Text('${str(e['title'])} · ${fmtDay(date(e['starts_at']))}', overflow: TextOverflow.ellipsis)),
              ];

          return ListView(padding: const EdgeInsets.all(16), children: [
            // The web app's cmBanner.
            Notice(boolean(s['enabled'])
                ? str(s['note'], boolean(s['live']) ? 'Payments are live: real money moves.' : 'Test payments: no real money moves.')
                : methods.isEmpty
                    ? 'Paid tickets are off: the district hasn\'t connected a payment option yet. No payment is collected here.'
                    : 'Paid tickets are off until the district turns them on.'),
            SectionCard(title: 'Paid tickets', children: [
              kv('Paid tickets', boolean(s['enabled']) ? (boolean(s['live']) ? 'On (live)' : boolean(s['sandbox']) ? 'On (sandbox)' : 'On (test)') : 'Off'),
              kv('Network fee', _pct(set['networkFeeBps'])),
              kv('School share of net', _pct(split['schoolBps'])),
              kv('District share of net', _pct(split['districtBps'])),
              kv('$fund share of net', _pct(split['stateBps'])),
            ]),
            if (report != null) ..._revenue(context, report, lineLabel, kv),
            if (upcoming.isNotEmpty) ...[
              SectionCard(title: 'Gate check-in', children: [
                DropdownButtonFormField<String>(
                  key: ValueKey('gate-$gateEvent'),
                  initialValue: gateEvent,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Event'),
                  items: eventItems(),
                  onChanged: (v) => setState(() => _gateEvent = v),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _code,
                  autocorrect: false,
                  enableSuggestions: false,
                  maxLength: 128,
                  decoration: const InputDecoration(labelText: 'Ticket code (type or paste)'),
                  onSubmitted: (_) => _checkIn(gateEvent),
                ),
                FilledButton(onPressed: _busy ? null : () => _checkIn(gateEvent), child: const Text('Check in')),
                if (_gateResult != null) Semantics(liveRegion: true, child: Padding(padding: const EdgeInsets.only(top: 8), child: Text(_gateResult!))),
              ]),
              SectionCard(title: 'Add tickets or stream passes', children: [
                DropdownButtonFormField<String>(
                  key: ValueKey('type-$typeEvent'),
                  initialValue: typeEvent,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Event'),
                  items: eventItems(),
                  onChanged: (v) => setState(() => _typeEvent = v),
                ),
                const SizedBox(height: 8),
                TextField(controller: _name, maxLength: 80, decoration: const InputDecoration(labelText: 'Ticket or pass name')),
                DropdownButtonFormField<String>(
                  initialValue: _passKind,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Pass type'),
                  items: [for (final (v, label) in _passKinds) DropdownMenuItem(value: v, child: Text(label))],
                  onChanged: (v) => setState(() => _passKind = v ?? 'admission'),
                ),
                if (_passKind == 'season_stream_pass') ...[
                  const SizedBox(height: 8),
                  DropdownButtonFormField<String>(
                    initialValue: d.seasons.any((x) => str(x['id']) == _season) ? _season : null,
                    isExpanded: true,
                    decoration: const InputDecoration(labelText: 'Stream season'),
                    items: [
                      for (final x in d.seasons)
                        DropdownMenuItem(value: str(x['id']), child: Text('${str(x['title'])} (${str(x['school_year'])})', overflow: TextOverflow.ellipsis)),
                    ],
                    onChanged: (v) => setState(() => _season = v),
                  ),
                  if (d.seasons.isEmpty) Text('No stream seasons yet. Set one up on the web first.', style: small),
                ],
                const SizedBox(height: 8),
                TextField(
                  controller: _price,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(labelText: 'Price (\$, 0 for free)'),
                ),
                const SizedBox(height: 8),
                TextField(controller: _capacity, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'How many')),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('On sale now'),
                  value: _onSale,
                  onChanged: (v) => setState(() => _onSale = v),
                ),
                Text(
                    boolean(s['enabled'])
                        ? 'Families pay with ${methods.map((m) => str(m['label'])).join(', ')}. Students can only get free tickets.'
                        : 'Paid tickets can\'t be sold until commerce is on; free tickets work now.',
                    style: small),
                const SizedBox(height: 8),
                FilledButton(onPressed: _busy ? null : () => _addTickets(typeEvent, reload), child: const Text('Add tickets')),
              ]),
            ] else
              const SectionCard(title: 'Gate check-in and tickets', children: [EmptyState('No upcoming events. Add an event to sell tickets or check them in.')]),
            SectionCard(title: 'On the web', children: [
              Text('Refunds, livestreams, recorded shows and viewer refund helpers are on the web.', style: small),
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton.icon(
                  onPressed: () => openWebApp(context, path: '/app/#/commerce'),
                  icon: const Icon(Icons.open_in_new),
                  label: const Text('Ticketing & revenue on the web'),
                ),
              ),
            ]),
          ]);
        },
      );

  /// The web app's Revenue and Payments cards, without the refund button.
  List<Widget> _revenue(BuildContext context, Json report, String Function(String) lineLabel, Widget Function(String, String) kv) {
    final t = obj(report['totals']), bySchool = objs(report['bySchool']), payments = objs(report['payments']);
    const order = ['gross', 'processing_fee', 'sales_tax', 'network_fee', 'school_share', 'district_share', 'state_share', 'marketplace_fee', 'vendor_payable'];
    final shown = [for (final k in order) if (integer(t[k]) != 0) k];
    return [
      SectionCard(title: str(report['scope']) == 'school' ? 'School revenue' : 'District revenue', children: [
        if (shown.isEmpty) const EmptyState('No sales yet.'),
        for (final k in shown) kv(lineLabel(k), money(t[k])),
        if (bySchool.length > 1)
          for (final b in bySchool)
            kv(str(b['name']), '${money(obj(b['totals'])['gross'] ?? 0)} sold · ${money(obj(b['totals'])['school_share'] ?? 0)} to the school'),
        Text('Refunds appear as negative lines, so totals are net of refunds.', style: Theme.of(context).textTheme.bodySmall),
      ]),
      SectionCard(title: 'Payments', children: [
        if (payments.isEmpty) const EmptyState('No payments yet.'),
        for (final p in payments) _payment(context, p, lineLabel),
        if (payments.any((p) => boolean(p['refundable']))) Text('To refund a payment, use Ticketing & revenue on the web.', style: Theme.of(context).textTheme.bodySmall),
      ]),
    ];
  }

  Widget _payment(BuildContext context, Json p, String Function(String) lineLabel) {
    final currency = str(p['currency'], 'USD'), quantity = integer(p['quantity']);
    final lines = objs(p['breakdown']).where((l) => str(l['line']) != 'gross').toList();
    final title = '${str(p['title'], 'Purchase')}${quantity > 0 ? ' × $quantity' : ''} · ${money(p['amountCents'], currency)}';
    final status = str(p['status']);
    final subtitle = Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
      Text('${str(p['payer'])} · ${fmtDay(date(p['createdAt']))}'),
      StatusChip(status == 'succeeded' ? 'present' : 'expected', text: statusLabel(status)),
    ]);
    if (lines.isEmpty) return ListTile(contentPadding: EdgeInsets.zero, title: Text(title), subtitle: subtitle);
    return ExpansionTile(
      tilePadding: EdgeInsets.zero,
      title: Text(title),
      subtitle: subtitle,
      children: [
        for (final l in lines)
          ListTile(
            dense: true,
            title: Text('${str(l['kind']) == 'refund' ? 'Refund: ' : ''}${lineLabel(str(l['line']))}'),
            trailing: Text(money(l['amountCents'], currency)),
          ),
      ],
    );
  }
}
