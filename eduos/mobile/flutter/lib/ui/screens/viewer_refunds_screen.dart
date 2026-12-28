import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// WATCH-01 (db/368): refunds for viewers' stream passes, as on the web. "Helper asks, principal confirms":
/// the principal names helpers and decides requests; a named helper sees this school's viewer sales and asks.
class ViewerRefundsScreen extends StatelessWidget {
  const ViewerRefundsScreen({super.key});

  static void open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const ViewerRefundsScreen()));

  @override
  Widget build(BuildContext context) {
    final me = AppScope.of(context).me;
    // A vice principal's session acts as 'principal' but may only be a helper.
    final lead = me?.role == 'principal' && me?.membershipRole == 'principal';
    return Scaffold(appBar: AppBar(title: const Text('Viewer refunds')), body: lead ? const _Lead() : const _Helper());
  }
}

String _said(Object e, String fallback) => switch (e is ApiException ? e.error : '') {
      'refund_helper_required' => "You're not a refund helper. Your principal names helpers.",
      'school_lead_required' => 'Only the principal can do this.',
      'refund_helper_not_eligible' => "That person can't be a refund helper.",
      'refund_helper_expiry_invalid' => 'Choose an end date within 90 days.',
      'refund_already_requested' => 'A refund was already requested.',
      'payment_not_refundable' => "That payment can't be refunded.",
      'refund_confirm_not_allowed' => "You can't confirm this refund.",
      _ => fallback,
    };

/// One write, then a fresh read; a refusal says why.
Future<void> _send(BuildContext context, Future<void> Function() write, String done, String fail, Future<void> Function() reload) async {
  var message = done;
  try {
    await write();
  } catch (e) {
    message = _said(e, fail);
  }
  if (!context.mounted) return;
  toast(context, message);
  await reload();
}

class _Lead extends StatefulWidget {
  const _Lead();

  @override
  State<_Lead> createState() => _LeadState();
}

class _LeadState extends State<_Lead> {
  final _query = TextEditingController();
  List<Json> _found = const [];
  String? _pick;
  DateTime? _until;
  bool _busy = false;

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() write, String done, String fail, Future<void> Function() reload) async {
    if (_busy) return;
    setState(() => _busy = true);
    await _send(context, write, done, fail, reload);
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _find() async {
    final app = AppScope.read(context);
    final q = _query.text.trim(), school = app.me?.schoolId;
    if (q.isEmpty) return toast(context, 'Type a name or email.');
    try {
      final users = objs((await app.api.get('/api/users?q=${Uri.encodeQueryComponent(q)}'))['data']);
      if (!mounted) return;
      final found = users.where((u) => objs(u['memberships']).any(
          (m) => const ['vice_principal', 'teacher', 'school_secretary'].contains(m['role']) && m['schoolId'] == school)).toList();
      setState(() {
        _found = found;
        _pick = found.isEmpty ? null : str(found.first['id']);
      });
      if (found.isEmpty) toast(context, 'No staff member found.');
    } catch (_) {
      if (mounted) toast(context, "Couldn't search.");
    }
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.of(context).api;
    return Loader<(List<Json>, List<Json>)>(
      load: () async {
        final got = await Future.wait([api.get('/api/commerce/viewer-refund-requests'), api.get('/api/commerce/viewer-refund-helpers')]);
        return (objs(got[0]['data']), objs(got[1]['data']));
      },
      builder: (context, data, reload) {
        final (requests, helpers) = data;
        return ListView(padding: const EdgeInsets.all(16), children: [
          const Text('Staff you name can ask for a viewer\'s stream pass to be refunded. You confirm each refund here.'),
          SectionCard(title: 'Waiting for you', children: [
            if (requests.isEmpty) const Text('No refund requests waiting.'),
            for (final r in requests) ...[
              Text('${str(r['title'])} · ${money(r['amountCents'], str(r['currency'], 'USD'))} · ${str(r['payer'])}'),
              Text('Asked by ${str(r['requestedBy'])}, ${fmtDate(r['requestedAt'])}', style: Theme.of(context).textTheme.bodySmall),
              Wrap(spacing: 8, children: [
                FilledButton(
                  onPressed: _busy
                      ? null
                      : () async {
                          final ok = await confirm(context,
                              title: 'Refund this pass?',
                              text: 'Refund ${money(r['amountCents'], str(r['currency'], 'USD'))} to ${str(r['payer'])}? Their pass stops working.',
                              action: 'Refund',
                              danger: true);
                          if (!ok || !context.mounted) return;
                          await _run(() => api.post('/api/commerce/viewer-refund-requests/${r['id']}/decision', {'decision': 'approved'}),
                              'Refunded.', "Couldn't refund.", reload);
                        },
                  child: const Text('Refund'),
                ),
                OutlinedButton(
                  onPressed: _busy
                      ? null
                      : () => _run(() => api.post('/api/commerce/viewer-refund-requests/${r['id']}/decision', {'decision': 'declined'}),
                          'Request declined.', "Couldn't decline the request.", reload),
                  child: const Text('Decline'),
                ),
              ]),
            ],
          ]),
          SectionCard(title: 'Helpers', children: [
            if (helpers.isEmpty) const Text('No refund helpers named.'),
            for (final h in helpers)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(h['name'])),
                subtitle: Text('Until ${fmtDate(h['expiresAt'])}'),
                trailing: IconButton(
                  tooltip: 'Remove ${str(h['name'])} as a refund helper',
                  icon: const Icon(Icons.person_remove_outlined),
                  onPressed: _busy
                      ? null
                      : () => _run(() => api.post('/api/commerce/viewer-refund-helpers/remove', {'userId': h['userId']}),
                          'Helper removed.', "Couldn't remove the helper.", reload),
                ),
              ),
          ]),
          SectionCard(title: 'Name a helper', children: [
            TextField(controller: _query, decoration: const InputDecoration(labelText: 'Vice principal, teacher or school secretary')),
            const SizedBox(height: 8),
            OutlinedButton(onPressed: _find, child: const Text('Find')),
            if (_found.isNotEmpty)
              DropdownButtonFormField<String>(
                key: ValueKey(_pick),
                initialValue: _pick,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'Staff member'),
                items: [for (final u in _found) DropdownMenuItem(value: str(u['id']), child: Text(str(u['displayName'])))],
                onChanged: (v) => _pick = v,
              ),
            const SizedBox(height: 8),
            OutlinedButton.icon(
              icon: const Icon(Icons.event),
              label: Text(_until == null ? 'Until (90 days at most)' : 'Until ${fmtDay(_until)}'),
              onPressed: () async {
                final now = DateTime.now();
                final picked = await showDatePicker(
                    context: context,
                    initialDate: now.add(const Duration(days: 7)),
                    firstDate: now.add(const Duration(days: 1)),
                    lastDate: now.add(const Duration(days: 89)));
                if (picked != null && mounted) setState(() => _until = picked);
              },
            ),
            const SizedBox(height: 8),
            FilledButton(
              onPressed: _busy || _pick == null || _until == null
                  ? null
                  : () => _run(() async {
                        final day = _until!;
                        await api.put('/api/commerce/viewer-refund-helpers', {
                          'userId': _pick,
                          'expiresAt': DateTime(day.year, day.month, day.day, 23, 59, 59).toUtc().toIso8601String(),
                        });
                        if (mounted) {
                          setState(() {
                            _found = const [];
                            _pick = null;
                            _until = null;
                            _query.clear();
                          });
                        }
                      }, 'Helper named.', "Couldn't name the helper.", reload),
              child: const Text('Name helper'),
            ),
          ]),
        ]);
      },
    );
  }
}

class _Helper extends StatefulWidget {
  const _Helper();

  @override
  State<_Helper> createState() => _HelperState();
}

class _HelperState extends State<_Helper> {
  bool _busy = false;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.of(context).api;
    return Loader<List<Json>?>(
      // Null: the server says this person is not a helper.
      load: () async {
        try {
          return objs((await api.get('/api/commerce/viewer-sales'))['data']);
        } on ApiException catch (e) {
          if (e.error == 'refund_helper_required') return null;
          rethrow;
        }
      },
      builder: (context, sales, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        if (sales == null)
          const Notice("You're not a refund helper. Your principal names helpers.")
        else ...[
          const Text("Ask for a viewer's stream pass to be refunded. Your principal confirms each one."),
          SectionCard(title: 'Viewer sales', children: [
            if (sales.isEmpty) const Text('No viewer sales yet.'),
            for (final s in sales)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('${str(s['title'])} · ${money(s['amountCents'], str(s['currency'], 'USD'))} · ${str(s['payer'])}'),
                subtitle: Text(boolean(s['canRequest'])
                    ? fmtDate(s['createdAt'])
                    : boolean(s['refundRequested'])
                        ? 'Requested'
                        : str(s['status']) == 'succeeded'
                            ? 'Pass used'
                            : str(s['status']).replaceAll('_', ' ')),
                trailing: boolean(s['canRequest'])
                    ? TextButton(
                        onPressed: _busy
                            ? null
                            : () async {
                                setState(() => _busy = true);
                                await _send(context, () => api.post('/api/commerce/viewer-sales/${s['paymentId']}/refund-request'),
                                    'Refund requested.', "Couldn't ask for the refund.", reload);
                                if (mounted) setState(() => _busy = false);
                              },
                        child: const Text('Ask for refund'),
                      )
                    : null,
              ),
          ]),
        ],
      ]),
    );
  }
}
