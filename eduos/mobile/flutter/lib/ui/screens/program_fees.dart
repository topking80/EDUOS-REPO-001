// OPS-11 fees and waivers for programs and trips on the phone (db/258). Records
// only: EduOS collects no money here. The server decides who may set, waive and see.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _reasons = {'financial_need': 'Financial need', 'district_policy': 'District policy', 'other': 'Other'};

int? _cents(String text) => RegExp(r'^\d{1,4}(\.\d{1,2})?$').hasMatch(text.trim()) ? (double.parse(text.trim()) * 100).round() : null;

/// `fee` is null when it couldn't be read and empty when none is set; `waivers` is null when they couldn't be read.
Future<({Json? fee, List<Json>? waivers})> activityFee(ApiClient api, String activityId) async {
  final path = '/api/programs/${Uri.encodeComponent(activityId)}';
  Json? fee;
  List<Json>? waivers;
  try {
    fee = obj((await api.get('$path/fee'))['data']);
  } on ApiException catch (e) {
    if (e.error == 'fee_not_set') fee = <String, Object?>{};
  }
  try {
    final data = (await api.get('$path/waivers'))['data'];
    if (data is List) waivers = objs(data);
  } on ApiException {
    // Shown as unknown, never as no waiver.
  }
  return (fee: fee, waivers: waivers);
}

/// What a family sees: the fee, and what their own child's waiver leaves to pay.
class FeeLines extends StatelessWidget {
  const FeeLines(this.info, {super.key, required this.childIds});
  final ({Json? fee, List<Json>? waivers}) info;
  final Set<String> childIds;

  @override
  Widget build(BuildContext context) {
    final fee = info.fee;
    if (fee == null) return const Text('Couldn\'t check the fee. Try again later.');
    final amount = integer(fee['amountCents']);
    if (amount <= 0) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('Fee: ${money(amount)}'),
      if (info.waivers == null) const Text('Couldn\'t check for a waiver, so the amount to pay isn\'t confirmed.'),
      for (final w in info.waivers ?? const <Json>[])
        if (childIds.contains(str(w['studentId']))) Text('${str(w['name'])}: ${money(w['waivedCents'])} waived, ${money(w['owedCents'])} to pay'),
    ]);
  }
}

/// The programs and trips that can carry a fee, for the school's leads.
class FeeActivitiesScreen extends StatelessWidget {
  const FeeActivitiesScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return Scaffold(
      appBar: AppBar(title: const Text('Fees and waivers')),
      body: Loader<List<(Json, bool)>>(
        load: () async => [
          for (final p in objs((await api.get('/api/programs'))['data'])) (p, false),
          for (final t in objs((await api.get('/api/field-trips'))['data']))
            if (t['status'] != 'cancelled') (t, true),
        ],
        builder: (context, rows, reload) => ListView(padding: const EdgeInsets.all(16), children: [
          if (rows.isEmpty) const EmptyState('No programs or trips yet.'),
          for (final (a, trip) in rows)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(str(a['title'])),
              subtitle: Text(trip ? 'Field trip' : 'Before and after school'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.of(context)
                  .push(MaterialPageRoute<void>(builder: (_) => FeeScreen(activityId: str(a['id']), title: str(a['title']), trip: trip))),
            ),
        ]),
      ),
    );
  }
}

class FeeScreen extends StatefulWidget {
  const FeeScreen({super.key, required this.activityId, required this.title, required this.trip});
  final String activityId;
  final String title;
  final bool trip;

  @override
  State<FeeScreen> createState() => _FeeScreenState();
}

class _FeeScreenState extends State<FeeScreen> {
  final _amount = TextEditingController();
  final _waived = TextEditingController();
  Json? _fee;
  List<Json> _waivers = const [];
  List<Json> _children = const [];
  String? _child;
  String _reason = 'financial_need';
  bool _failed = false, _busy = false;

  String get _path => '/api/programs/${Uri.encodeComponent(widget.activityId)}';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _amount.dispose();
    _waived.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final api = AppScope.read(context).api;
    final info = await activityFee(api, widget.activityId);
    var children = const <Json>[];
    try {
      final id = Uri.encodeComponent(widget.activityId);
      children = [
        for (final c in objs((await api.get(widget.trip ? '/api/field-trips/$id/permissions' : '$_path/enrollments'))['data']))
          if (const {'asked', 'granted', 'requested', 'active'}.contains(c['status'])) c
      ];
    } on ApiException {
      // No one to waive for until it loads.
    }
    if (!mounted) return;
    setState(() {
      _failed = info.fee == null || info.waivers == null;
      _fee = info.fee;
      _waivers = info.waivers ?? const [];
      _children = children;
      _child = null;
      _amount.text = info.fee?['amountCents'] == null ? '' : (integer(info.fee!['amountCents']) / 100).toStringAsFixed(2);
      _waived.clear();
    });
  }

  Future<void> _send(Future<Object?> Function() send, String done) async {
    setState(() => _busy = true);
    try {
      await send();
      if (mounted) toast(context, done);
      if (mounted) await _load();
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, switch (e.error) {
          'waiver_exists' => 'That child already has a waiver. End it first.',
          'waiver_refused' => 'The waiver can\'t be more than the fee, and the child needs a request or a place.',
          _ => e.isOffline ? 'You\'re offline. Nothing was saved.' : 'Couldn\'t save that.',
        });
      }
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api, fee = _fee, amount = integer(fee?['amountCents']);
    final open = [
      for (final c in _children)
        if (!_waivers.any((w) => w['studentId'] == c['student_id'])) c
    ];
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: _failed
          ? const Center(child: Text('Couldn\'t load the fee. Try again.'))
          : fee == null
              ? const Center(child: CircularProgressIndicator())
              : ListView(padding: const EdgeInsets.all(16), children: [
                  SectionCard(title: 'Fee', children: [
                    TextField(
                      controller: _amount,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(labelText: 'Fee in dollars (0 means no fee)'),
                    ),
                    const SizedBox(height: 8),
                    FilledButton(
                      onPressed: _busy
                          ? null
                          : () {
                              final cents = _cents(_amount.text);
                              if (cents == null || cents > 500000) return toast(context, 'Enter an amount from 0 to 5000 dollars.');
                              _send(() => api.put('$_path/fee', {'amountCents': cents}), 'Fee saved.');
                            },
                      child: const Text('Save fee'),
                    ),
                    const Text('A record only. EduOS collects no money for this.'),
                  ]),
                  if (_waivers.isNotEmpty)
                    SectionCard(title: 'Waivers', children: [
                      for (final w in _waivers)
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text(str(w['name'])),
                          subtitle: Text('Waived ${money(w['waivedCents'])} · owes ${money(w['owedCents'])} · ${_reasons[w['reason']] ?? str(w['reason'])}'),
                          trailing: TextButton(
                            onPressed: _busy
                                ? null
                                : () async {
                                    if (!await confirm(context, title: 'End ${str(w['name'])}\'s waiver?', text: 'The full fee will show as owed.', action: 'End waiver', dismiss: 'Keep it', danger: true)) return;
                                    if (mounted) await _send(() => api.post('/api/programs/waivers/${Uri.encodeComponent(str(w['id']))}/end', {}), 'Waiver ended.');
                                  },
                            child: Text('End', semanticsLabel: 'End waiver for ${str(w['name'])}'),
                          ),
                        ),
                    ]),
                  if (amount > 0 && open.isNotEmpty)
                    SectionCard(title: 'Waive the fee', children: [
                      DropdownButtonFormField<String>(
                        key: ValueKey('child/$_child'),
                        initialValue: _child,
                        decoration: const InputDecoration(labelText: 'Waive for'),
                        items: [for (final c in open) DropdownMenuItem(value: str(c['student_id']), child: Text(str(c['display_name'])))],
                        onChanged: (v) => _child = v,
                      ),
                      TextField(
                        controller: _waived,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        decoration: const InputDecoration(labelText: 'Amount to waive in dollars'),
                      ),
                      DropdownButtonFormField<String>(
                        initialValue: _reason,
                        decoration: const InputDecoration(labelText: 'Reason'),
                        items: [for (final r in _reasons.entries) DropdownMenuItem(value: r.key, child: Text(r.value))],
                        onChanged: (v) => _reason = v!,
                      ),
                      const SizedBox(height: 8),
                      OutlinedButton(
                        onPressed: _busy
                            ? null
                            : () {
                                final cents = _cents(_waived.text);
                                if (_child == null) return toast(context, 'Choose a child.');
                                if (cents == null || cents == 0 || cents > amount) return toast(context, 'Enter an amount up to ${money(amount)}.');
                                _send(() => api.post('$_path/waivers', {'studentId': _child, 'waivedCents': cents, 'reason': _reason}), 'Waiver saved.');
                              },
                        child: const Text('Save waiver'),
                      ),
                    ]),
                ]),
    );
  }
}
