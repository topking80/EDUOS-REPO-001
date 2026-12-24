import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

// OPS-08: school supply requests on the phone (src/school-supply-routes.js). The API decides
// who reads and writes what; these screens only ask, and say its refusals in plain words.
// Staff ask for an item and a quantity and cancel a request that still waits. The principal,
// a vice principal the principal chose, and the superintendent approve, decline with a note,
// mark approved requests fulfilled and link one to a purchase request they asked for. Nobody
// decides their own request. Writes go straight to the API, never the offline queue.
// shortcut: delegations and the school's supply settings stay on the web (the phone has no
// staff picker for a vice principal); add them here if principals ask for them on the phone.
const _base = '/api/school-supplies';
const _requesters = {'teacher', 'counselor', 'nurse', 'librarian', 'coach', 'maintenance', 'lunch_staff', 'school_secretary', 'principal'};
const _approvers = {'principal', 'superintendent'}; // a vice principal's session runs as 'principal'

const _status = {
  'requested': (ChipTone.waiting, 'Waiting'),
  'approved': (ChipTone.good, 'Approved'),
  'declined': (ChipTone.bad, 'Declined'),
  'cancelled': (ChipTone.bad, 'Cancelled'),
  'fulfilled': (ChipTone.info, 'Fulfilled'),
};

const _errors = {
  'invalid_request': 'Check the item and the quantity: an item of up to 200 characters, a whole number from 1 to 10000, and a reason of up to 500 characters.',
  'request_refused': "A request can't name a student. Take the name out and send it again.",
  'invalid_step': 'Write a note of up to 500 characters. A decline needs one.',
  'step_refused': "That couldn't be saved. A note can't name a student.",
  'own_request': 'You asked for this, so someone else must decide it.',
  'not_allowed': "You can't do that for this request. Only the person who asked can cancel it, and only the school's principal, "
      'a vice principal they chose or the superintendent can decide it.',
  'role_not_allowed': "You don't have access to supply requests.",
  'wrong_status': 'This request has already moved on. Pull down to see where it stands.',
  'request_not_found': "This request isn't open to you. Pull down to see your list as it stands.",
  'invalid_purchasing_link': 'Pick one of your purchase requests.',
  'purchase_request_not_found': "That purchase request couldn't be found.",
  'supply_request_not_found': "This supply request couldn't be found.",
  'supply_request_not_approved': 'Only an approved supply request can be linked to a purchase request.',
  'purchasing_request_scope_mismatch': 'Link a purchase request you asked for, at the same school as the supply request.',
  'purchasing_request_not_submitted': 'Link a purchase request that is still waiting for approval.',
  'supply_request_already_linked': 'This supply request is already linked to a purchase request.',
  'purchasing_link_conflict': 'This supply request is already linked to a purchase request.',
  'purchasing_link_forbidden': "You can't link this supply request.",
};

String _errorText(ApiException e, String fallback) => e.isOffline
    ? "You're offline. Nothing was sent."
    : _errors[e.error] ?? (e.status == 429 ? 'Too many requests. Try again in a minute.' : fallback);

String _what(Json r) => '${str(r['item'])} (${integer(r['quantity'])})';

/// OPS-08: the way in, for the staff who ask for supplies and the leaders who decide them.
class SchoolSuppliesEntry extends StatelessWidget {
  const SchoolSuppliesEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final me = AppScope.of(context).me;
    final role = me?.role;
    if (!_requesters.contains(role) && !_approvers.contains(role)) return const SizedBox.shrink();
    return SectionCard(title: 'Supply requests', children: [
      Text(role == 'superintendent'
          ? "The district's supply requests: approve or decline them and mark them fulfilled."
          : me?.isVicePrincipal == true
              ? "Ask for supplies, and decide your school's requests once your principal gives you that."
              : role == 'principal'
                  ? "Ask for supplies, and decide the requests your school's staff send."
                  : 'Ask the school for supplies and see where your requests stand.'),
      const SizedBox(height: 8),
      FilledButton.tonalIcon(
        onPressed: () => SchoolSuppliesScreen.open(context),
        icon: const Icon(Icons.inventory_2_outlined),
        label: const Text('Open supply requests'),
      ),
    ]);
  }
}

/// The supply requests the API shows this account: the requester's own (with the form to ask), and for
/// a leader the school's (the district's for the superintendent) waiting, approved and decided ones.
class SchoolSuppliesScreen extends StatefulWidget {
  const SchoolSuppliesScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Supply requests')), body: const SchoolSuppliesScreen()),
      ));

  @override
  State<SchoolSuppliesScreen> createState() => _SchoolSuppliesScreenState();
}

class _SchoolSuppliesScreenState extends State<SchoolSuppliesScreen> {
  Key _key = UniqueKey();
  final _item = TextEditingController(), _quantity = TextEditingController(), _reason = TextEditingController();
  String? _error;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_item, _quantity, _reason]) {
      c.dispose();
    }
    super.dispose();
  }

  void _reload() {
    setState(() {
      _key = UniqueKey();
    });
  }

  /// Sends one write and reloads; a refusal is said in plain words and what was typed stays.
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
      _reload();
      return true;
    } on ApiException catch (e) {
      if (!mounted) return false;
      final message = _errorText(e, failed);
      setState(() {
        _error = message;
      });
      toast(context, message);
      return false;
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
        });
      }
    }
  }

  Future<void> _ask() async {
    final item = _item.text.trim(), reason = _reason.text.trim(), quantity = int.tryParse(_quantity.text.trim());
    if (item.isEmpty || quantity == null || quantity < 1 || quantity > 10000) {
      setState(() {
        _error = _errors['invalid_request'];
      });
      toast(context, _errors['invalid_request']!);
      return;
    }
    final sent = await _send(_base, {'item': item, 'quantity': quantity, if (reason.isNotEmpty) 'reason': reason},
        done: 'Request sent.', failed: "Couldn't send the request. Nothing was saved. Try again.");
    if (sent && mounted) {
      for (final c in [_item, _quantity, _reason]) {
        c.clear();
      }
    }
  }

  Future<void> _cancel(Json r) async {
    final id = Uri.encodeComponent(str(r['id']));
    if (!await confirm(context, title: 'Cancel this request?', text: '${_what(r)}. It stays in your list as cancelled.', action: 'Cancel request', danger: true)) return;
    if (!mounted) return;
    await _send('$_base/$id/cancel', const {}, done: 'Request cancelled.', failed: "Couldn't cancel the request. Try again.");
  }

  Future<void> _approve(Json r) async {
    final id = Uri.encodeComponent(str(r['id']));
    if (!await confirm(context, title: 'Approve this request?', text: '${_what(r)}. A decision can\'t be changed.', action: 'Approve request')) return;
    if (!mounted) return;
    await _send('$_base/$id/decide', {'decision': 'approved'}, done: 'Request approved.', failed: "Couldn't save the decision. Try again.");
  }

  Future<void> _decline(Json r) async {
    final id = Uri.encodeComponent(str(r['id']));
    final note = await promptText(context,
        title: 'Decline this request?',
        text: "Say why. The person who asked sees your note. Don't name a student.",
        label: 'Why decline?',
        action: 'Decline request');
    if (note == null || !mounted) return;
    await _send('$_base/$id/decide', {'decision': 'declined', 'note': note}, done: 'Request declined.', failed: "Couldn't save the decision. Try again.");
  }

  Future<void> _fulfil(Json r) async {
    final id = Uri.encodeComponent(str(r['id']));
    if (!await confirm(context, title: 'Mark this request fulfilled?', text: '${_what(r)}: the supplies were handed over.', action: 'Mark fulfilled')) return;
    if (!mounted) return;
    await _send('$_base/$id/fulfill', const {}, done: 'Marked fulfilled.', failed: "Couldn't save it. Try again.");
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final me = app.me;
    final role = me?.role;
    if (me == null || (!_requesters.contains(role) && !_approvers.contains(role))) {
      return const EmptyState("You don't have access to supply requests.");
    }
    final asks = _requesters.contains(role), decides = _approvers.contains(role);
    return Loader<(List<Json>, Map<String, String>)?>(
      key: _key,
      load: () async {
        try {
          final list = objs((await app.api.get(_base))['data']);
          var schools = const <String, String>{};
          if (role == 'superintendent') {
            try {
              schools = {for (final s in objs((await app.api.get('/api/schools'))['data'])) str(s['id']): str(s['name'])};
            } on ApiException {
              // Without names each request still shows, without its school.
            }
          }
          return (list, schools);
        } on ApiException catch (e) {
          if (e.status == 403) return null;
          rethrow;
        }
      },
      builder: (context, d, _) {
        if (d == null) {
          return ListView(padding: const EdgeInsets.all(16), children: const [
            SectionCard(children: [Text("You don't have access to supply requests.")]),
          ]);
        }
        final (list, schools) = d;
        final mine = [for (final r in list) if (r['requestedBy'] == me.userId) r];
        final others = [for (final r in list) if (r['requestedBy'] != me.userId) r];
        final waiting = [for (final r in others) if (r['status'] == 'requested') r];
        final approved = [for (final r in others) if (r['status'] == 'approved') r];
        final decided = [for (final r in others) if (r['status'] != 'requested' && r['status'] != 'approved') r];
        Widget item(Json r, {bool own = false}) => _request(context, r, own: own, decides: decides, school: schools[str(r['schoolId'])]);
        return ListView(padding: const EdgeInsets.all(16), children: [
          if (_error != null) Notice(_error!),
          if (asks) _askCard(context),
          if (asks)
            SectionCard(title: 'Your requests', children: [
              if (mine.isEmpty) const EmptyState('No requests yet. Use the form above to ask for supplies.'),
              for (final r in mine) item(r, own: true),
            ]),
          if (decides) ...[
            SectionCard(title: 'Waiting for a decision', children: [
              if (me.isVicePrincipal)
                Text("You see your school's requests here once your principal gives you the right to decide them.",
                    style: Theme.of(context).textTheme.bodySmall),
              if (waiting.isEmpty) const EmptyState('No requests waiting for a decision.'),
              for (final r in waiting) item(r),
            ]),
            SectionCard(title: 'Approved, to hand over', children: [
              if (approved.isEmpty) const EmptyState('No approved requests waiting to be handed over.'),
              for (final r in approved) item(r),
            ]),
            if (decided.isNotEmpty) SectionCard(title: 'Decided', children: [for (final r in decided) item(r)]),
          ],
          if (role == 'principal' && !me.isVicePrincipal)
            const Notice('Choose which vice principals may decide supply requests, and set the school\'s supply settings, on the web.'),
        ]);
      },
    );
  }

  Widget _askCard(BuildContext context) => SectionCard(title: 'Ask for supplies', children: [
        Text(
            AppScope.of(context).me?.role == 'principal' && AppScope.of(context).me?.isVicePrincipal != true
                ? "Someone other than you decides: the superintendent, or a vice principal you chose. Don't name a student."
                : "Your school's principal, or a vice principal they chose, decides. Don't name a student.",
            style: Theme.of(context).textTheme.bodySmall),
        TextField(controller: _item, maxLength: 200, decoration: const InputDecoration(labelText: 'Item')),
        TextField(
          controller: _quantity,
          maxLength: 5,
          keyboardType: TextInputType.number,
          decoration: const InputDecoration(labelText: 'Quantity', helperText: 'A whole number from 1 to 10000.', counterText: ''),
        ),
        TextField(controller: _reason, maxLength: 500, minLines: 2, maxLines: 4, decoration: const InputDecoration(labelText: 'Reason (optional)')),
        const SizedBox(height: 8),
        FilledButton(onPressed: _busy ? null : _ask, child: const Text('Send request')),
      ]);

  Widget _request(BuildContext context, Json r, {required bool own, required bool decides, String? school}) {
    final text = Theme.of(context).textTheme;
    final status = str(r['status']);
    final (tone, words) = _status[status] ?? (ChipTone.waiting, statusLabel(status));
    final what = _what(r);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const Divider(),
      Row(children: [
        Expanded(child: Text(what, style: text.titleSmall)),
        StatusChip(status, text: words, tone: tone),
      ]),
      Text([
        '${own ? 'You asked' : r['requesterName'] != null ? '${str(r['requesterName'])} asked' : 'A staff member asked'} ${fmtDay(date(r['requestedAt']))}',
        if (school != null) school,
      ].join(' · '), style: text.bodySmall),
      if (r['reason'] != null) Text('Reason: ${str(r['reason'])}', style: text.bodySmall),
      if (r['decisionNote'] != null) Text('Note: ${str(r['decisionNote'])}', style: text.bodySmall),
      if (r['fulfilledAt'] != null) Text('Handed over ${fmtDay(date(r['fulfilledAt']))}', style: text.bodySmall),
      const SizedBox(height: 4),
      Wrap(spacing: 8, runSpacing: 8, children: [
        if (own && status == 'requested')
          OutlinedButton(onPressed: _busy ? null : () => _cancel(r), child: Text('Cancel request', semanticsLabel: 'Cancel request: $what')),
        if (!own && decides && status == 'requested') ...[
          FilledButton(onPressed: _busy ? null : () => _approve(r), child: Text('Approve', semanticsLabel: 'Approve: $what')),
          OutlinedButton(onPressed: _busy ? null : () => _decline(r), child: Text('Decline', semanticsLabel: 'Decline: $what')),
        ],
        if (decides && status == 'approved')
          FilledButton.tonal(onPressed: _busy ? null : () => _fulfil(r), child: Text('Mark fulfilled', semanticsLabel: 'Mark fulfilled: $what')),
        if (decides && (status == 'approved' || status == 'fulfilled'))
          TextButton(
            onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                builder: (_) => Scaffold(appBar: AppBar(title: const Text('Purchasing link')), body: _PurchasingLinkScreen(r)))),
            child: Text('Purchasing link', semanticsLabel: 'Purchasing link: $what'),
          ),
      ]),
    ]);
  }
}

/// OPS-08 slice 3: what the purchasing link GET returns for one supply request, and for an approved one
/// with no link, the leader's own purchase requests at the same school still waiting for approval.
class _PurchasingLinkScreen extends StatefulWidget {
  const _PurchasingLinkScreen(this.request);
  final Json request;

  @override
  State<_PurchasingLinkScreen> createState() => _PurchasingLinkScreenState();
}

class _PurchasingLinkScreenState extends State<_PurchasingLinkScreen> {
  Key _key = UniqueKey();
  String? _pick, _error;
  bool _busy = false;

  String get _id => Uri.encodeComponent(str(widget.request['id']));

  /// The link (null when there is none), the linked purchase request's title, and the
  /// purchase requests that may be linked (null when the list couldn't load).
  Future<(Json?, String?, List<Json>?)> _load() async {
    final app = AppScope.read(context);
    Json? link;
    try {
      link = obj((await app.api.get('$_base/$_id/purchasing-link'))['data']);
    } on ApiException catch (e) {
      if (e.status != 404) rethrow;
    }
    if (link != null) {
      String? title;
      try {
        title = strOrNull(obj((await app.api.get('/api/purchasing/requests/${Uri.encodeComponent(str(link['purchaseRequestId']))}'))['data'])['title']);
      } on ApiException {
        // The link still shows, without the title.
      }
      return (link, title, null);
    }
    if (widget.request['status'] != 'approved') return (null, null, const <Json>[]);
    try {
      final list = objs((await app.api.get('/api/purchasing/requests'))['data']);
      return (
        null,
        null,
        [
          for (final p in list)
            if (p['requestedBy'] == app.me?.userId && p['controlStatus'] == 'submitted' && p['schoolId'] == widget.request['schoolId']) p,
        ],
      );
    } on ApiException {
      return (null, null, null);
    }
  }

  Future<void> _link(String purchaseId, String title) async {
    if (_busy) return;
    if (!await confirm(context, title: 'Link this purchase request?', text: '$title. A link can\'t be changed later.', action: 'Link')) return;
    if (!mounted) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await AppScope.read(context).api.post('$_base/$_id/purchasing-link', {'purchaseRequestId': purchaseId});
      if (!mounted) return;
      toast(context, 'Linked.');
      setState(() {
        _key = UniqueKey();
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      final message = _errorText(e, "Couldn't link it. Try again.");
      setState(() {
        _error = message;
      });
      toast(context, message);
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final userId = AppScope.of(context).me?.userId;
    return Loader<(Json?, String?, List<Json>?)>(
      key: _key,
      load: _load,
      builder: (context, d, _) {
        final (link, title, choices) = d;
        final text = Theme.of(context).textTheme;
        final options = choices ?? const <Json>[];
        final names = {for (final p in options) str(p['id']): str(p['title'])};
        final pick = names.containsKey(_pick) ? _pick : options.isEmpty ? null : str(options.first['id']);
        return ListView(padding: const EdgeInsets.all(16), children: [
          if (_error != null) Notice(_error!),
          SectionCard(title: _what(widget.request), children: [
            if (link != null) ...[
              Text('Linked to the purchase request ${title ?? 'you chose'}.'),
              Text('Linked ${fmtDay(date(link['linkedAt']))}${link['linkedBy'] == userId ? ' by you' : ''}.', style: text.bodySmall),
            ] else if (choices == null)
              const EmptyState('Couldn\'t load your purchase requests. Pull down to try again.')
            else if (widget.request['status'] != 'approved')
              const Text('Not linked to a purchase request.')
            else if (options.isEmpty)
              const EmptyState('Not linked yet. You have no purchase request at this school waiting for approval. Ask for one in Purchasing, then link it here.')
            else ...[
              const Text('Not linked yet. Pick one of your purchase requests at this school that is waiting for approval.'),
              DropdownButtonFormField<String>(
                key: ValueKey(pick),
                initialValue: pick,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'Purchase request'),
                items: [
                  for (final p in options)
                    DropdownMenuItem(value: str(p['id']), child: Text('${str(p['title'])} · ${money(p['amountCents'], str(p['currency'], 'USD'))}')),
                ],
                onChanged: (v) => setState(() {
                  _pick = v;
                }),
              ),
              const SizedBox(height: 8),
              FilledButton(
                onPressed: _busy || pick == null
                    ? null
                    : () => _link(pick, names[pick] ?? ''),
                child: const Text('Link purchase request'),
              ),
            ],
          ]),
          const Notice('A link only connects the two records. It doesn\'t approve, order or pay for anything, and nothing is copied from the supply request.'),
        ]);
      },
    );
  }
}
