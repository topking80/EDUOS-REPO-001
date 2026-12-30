import 'dart:convert';

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'work_page.dart';

// APP-13 (backlog 1.4). The API owns the role and school checks; these sets only
// decide which controls to show. A vice principal signs in with the principal's role.
const facilityPartsRoles = {'principal', 'maintenance', 'superintendent', 'it_admin'};
const _keepers = {'principal', 'maintenance'};
const _district = {'superintendent', 'it_admin'};
const _reasons = <String, String>{'received': 'Received', 'used': 'Used on a work order', 'correction': 'Counted on hand'};
const _history = <String, String>{'received': 'Received', 'used': 'Used on a work order', 'correction': 'Count correction'};
const _errors = <String, String>{
  'part_exists': 'This school already has a part with that name.',
  'not_enough_stock': 'That\'s more than is on hand.',
  'work_order_not_found': 'That work order isn\'t open at your school.',
  'assignee_not_active_in_school': 'That person isn\'t active maintenance staff at your school.',
  'invalid_due_date': 'Pick a due date that isn\'t in the past.',
  'work_item_not_found': 'That work order is closed or isn\'t at your school.',
};

/// Maintenance parts and facilities work-order assignment. Stock changes only as
/// received, used on a facilities work order, or a count correction. A principal
/// assigns open facilities work to maintenance staff at the school.
class FacilityPartsScreen extends StatelessWidget {
  const FacilityPartsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return _ScopedFacilityPartsScreen(
      key: ValueKey((app.me, app.currentContextMembershipId)),
    );
  }
}

class _ScopedFacilityPartsScreen extends StatefulWidget {
  const _ScopedFacilityPartsScreen({super.key});

  @override
  State<_ScopedFacilityPartsScreen> createState() => _FacilityPartsScreenState();
}

class _FacilityPartsScreenState extends State<_ScopedFacilityPartsScreen> {
  Key _key = UniqueKey();
  final _amount = TextEditingController();
  final _note = TextEditingController();
  // Dialog fields live with the screen: a dialog still draws them while it closes.
  final _newName = TextEditingController();
  final _newUnit = TextEditingController();
  final _newReorder = TextEditingController();
  final _reorder = TextEditingController();
  String? _part;
  String _reason = 'received';
  String? _order;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_amount, _note, _newName, _newUnit, _newReorder, _reorder]) {
      c.dispose();
    }
    super.dispose();
  }

  /// [unconfirmed] is for a write that counts twice if repeated: with no answer, or a
  /// server error, it says so, empties the entry and reloads instead of inviting a resend.
  Future<bool> _run(Future<void> Function() call, String success, String failure, {String? unconfirmed}) async {
    if (_busy) return false;
    setState(() => _busy = true);
    try {
      await call();
      if (!mounted) return true;
      toast(context, success);
      setState(() => _key = UniqueKey());
      return true;
    } on ApiException catch (e) {
      if (!mounted) return false;
      if (unconfirmed != null && (e.isOffline || e.status >= 500)) {
        toast(context, unconfirmed);
        _amount.clear();
        _note.clear();
        setState(() => _key = UniqueKey());
        return false;
      }
      toast(context, e.isOffline ? 'You\'re offline. Nothing was changed.' : _errors[e.error] ?? failure);
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<_Data> _load() async {
    final api = AppScope.read(context).api, me = AppScope.read(context).me;
    final district = _district.contains(me?.role), lead = me?.role == 'principal';
    final page = WorkPage(center: true, domain: 'facilities', schoolId: district ? null : me?.schoolId);
    final none = Future<Json?>.value(null);
    final reads = await Future.wait(<Future<Json?>>[
      api.get('/api/facilities/parts'),
      api.get(page.path),
      lead ? api.get('/api/substitute-coverage/staff') : none,
      district ? api.get('/api/schools') : none,
    ]);
    final crew = <String, String>{
      for (final p in objs(reads[2]?['data']))
        if (p['role'] == 'maintenance' && p['schoolId'] == me?.schoolId) str(p['userId']): str(p['displayName']),
    };
    return _Data(
      objs(reads[0]!['data']),
      page..append(reads[1]!),
      crew,
      {for (final s in objs(reads[3]?['data'])) str(s['id']): str(s['name'])},
    );
  }

  // A picked work order that has since closed is no longer in the list, so it falls back to the first open one.
  String? _orderIn(_Data d) =>
      d.work.any((w) => str(w['id']) == _order) ? _order : (d.work.isEmpty || (_order != null && d.page.next != null) ? null : str(d.work.first['id']));

  // A movement whose reply was lost keeps its key, so entering it again can't count it twice.
  final _unanswered = <String, String>{};

  Future<void> _record(_Data d) async {
    final part = d.parts.where((p) => p['id'] == (_part ?? d.parts.first['id'])).firstOrNull;
    final n = int.tryParse(_amount.text.trim());
    if (part == null || n == null || n < 0) {
      toast(context, 'Enter a whole number.');
      return;
    }
    final change = switch (_reason) { 'received' => n, 'used' => -n, _ => n - integer(part['on_hand']) };
    if (change == 0) {
      toast(context, _reason == 'correction' ? 'That matches what\'s on hand.' : 'Enter how many.');
      return;
    }
    final order = _orderIn(d);
    if (_reason == 'used' && order == null) {
      toast(context, 'Pick the work order the part was used on.');
      return;
    }
    final note = _note.text.trim();
    final body = <String, Object?>{
      'reason': _reason,
      'change': change,
      if (_reason == 'used') 'workId': order,
      if (note.isNotEmpty) 'note': note,
    };
    final entry = jsonEncode([part['id'], body]);
    final key = _unanswered[entry] ??= AppScope.read(context).api.newIdempotencyKey();
    var onHand = 0;
    var already = false;
    final ok = await _run(() async {
      final r = await AppScope.read(context).api.post('/api/facilities/parts/${part['id']}/movements', body, key);
      _unanswered.remove(entry);
      onHand = integer(obj(r.data)['on_hand']);
      already = obj(r.data)['duplicate'] == true;
    }, 'Saved.', 'Couldn\'t save that.',
        unconfirmed: 'We couldn\'t confirm whether that stock change was saved. Enter it again if it isn\'t in the part\'s history; it won\'t be counted twice.');
    if (ok && mounted) {
      final said = already ? 'That entry was already saved, so nothing was added. Save it again if it\'s a second one.' : 'Saved.';
      toast(context, '$said $onHand ${str(part['unit'])} of ${str(part['name'])} on hand.');
      _amount.clear();
      _note.clear();
    }
  }

  Future<void> _addPart() async {
    final name = _newName..clear(), unit = _newUnit..text = 'each', reorder = _newReorder..text = '0';
    final body = await showDialog<Map<String, Object?>>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Add a part'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            TextField(controller: name, maxLength: 120, decoration: const InputDecoration(labelText: 'Part name')),
            TextField(controller: unit, maxLength: 30, decoration: const InputDecoration(labelText: 'Counted in')),
            TextField(controller: reorder, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Reorder when this many are left')),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialogContext), child: const Text('Cancel')),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, <String, Object?>{
              'name': name.text.trim(),
              'unit': unit.text.trim(),
              'reorderAt': int.tryParse(reorder.text.trim()) ?? 0,
            }),
            child: const Text('Add part'),
          ),
        ],
      ),
    );
    if (body == null || !mounted) return;
    if (str(body['name']).isEmpty || str(body['unit']).isEmpty) {
      toast(context, 'Add the part\'s name and what it\'s counted in.');
      return;
    }
    await _run(() => AppScope.read(context).api.post('/api/facilities/parts', body), 'Part added.', 'Couldn\'t add that part.');
  }

  Future<void> _details(Json part, bool keeper) async {
    final api = AppScope.read(context).api;
    final reorder = _reorder..text = str(part['reorder_at']);
    final save = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(str(part['name'])),
        content: SizedBox(
          width: 400,
          child: FutureBuilder<Json>(
            future: api.get('/api/facilities/parts/${part['id']}/movements'),
            builder: (context, snap) => SingleChildScrollView(
              child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                if (keeper) TextField(controller: reorder, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Reorder level')),
                const SizedBox(height: 8),
                if (snap.hasError) const Text('History couldn\'t load.')
                else if (!snap.hasData) const LinearProgressIndicator()
                else if (objs(snap.data!['data']).isEmpty) const Text('No stock changes yet.')
                else
                  for (final m in objs(snap.data!['data']))
                    Text([
                      fmtDay(DateTime.tryParse(str(m['recorded_at']))?.toLocal()),
                      '${integer(m['change']) > 0 ? '+' : ''}${integer(m['change'])}',
                      _history[str(m['reason'])] ?? str(m['reason']),
                      if (strOrNull(m['note']) != null) str(m['note']),
                    ].join(' · ')),
              ]),
            ),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialogContext, false), child: const Text('Close')),
          if (keeper) FilledButton(onPressed: () => Navigator.pop(dialogContext, true), child: const Text('Save reorder level')),
        ],
      ),
    );
    final n = int.tryParse(reorder.text.trim());
    if (save != true || !mounted) return;
    if (n == null || n < 0) {
      toast(context, 'Enter a whole number.');
      return;
    }
    await _run(() => api.patch('/api/facilities/parts/${part['id']}', {'reorderAt': n}), 'Reorder level saved.', 'Couldn\'t save the reorder level.');
  }

  Future<void> _assign(Json w, Map<String, String> crew) async {
    String? person = crew.containsKey(str(w['assigned_to'])) ? str(w['assigned_to']) : null;
    final current = DateTime.tryParse(str(w['due_at']))?.toLocal();
    DateTime? due = current != null && current.isAfter(DateTime.now()) ? current : null;
    final ok = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          title: Text('Assign ${str(w['summary'])}'),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            DropdownButtonFormField<String>(
              initialValue: person,
              decoration: const InputDecoration(labelText: 'Assign to'),
              items: [for (final e in crew.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
              onChanged: (v) => setDialogState(() => person = v),
            ),
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Due date (optional)'),
              subtitle: Text(due == null ? 'None. Leaving it blank clears the due date.' : fmtDay(due)),
              trailing: due == null ? const Icon(Icons.calendar_today_outlined) : IconButton(
                tooltip: 'Clear the due date',
                icon: const Icon(Icons.clear),
                onPressed: () => setDialogState(() => due = null),
              ),
              onTap: () async {
                final now = DateTime.now();
                final d = await showDatePicker(context: context, initialDate: due ?? now, firstDate: now, lastDate: now.add(const Duration(days: 366)));
                if (d != null) setDialogState(() => due = d);
              },
            ),
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(dialogContext, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(dialogContext, true), child: const Text('Assign')),
          ],
        ),
      ),
    );
    if (ok != true || !mounted) return;
    if (person == null) {
      toast(context, 'Choose who to assign it to.');
      return;
    }
    final d = due;
    await _run(
      () => AppScope.read(context).api.post('/api/school-operations/facilities/${w['id']}/assign', {
        'assignedTo': person,
        if (d != null) 'dueAt': DateTime(d.year, d.month, d.day, 23, 59).toUtc().toIso8601String(),
      }),
      'Assigned.',
      'Couldn\'t assign that work order.',
    );
  }

  @override
  Widget build(BuildContext context) {
    final role = AppScope.of(context).me?.role;
    final district = _district.contains(role), keeper = _keepers.contains(role), lead = role == 'principal';
    return Scaffold(
      appBar: AppBar(title: const Text('Parts and work orders')),
      body: Loader<_Data>(
        key: _key,
        load: _load,
        builder: (context, d, _) => ListView(padding: const EdgeInsets.all(16), children: [
          if (lead || district || (keeper && _reason == 'used'))
            WorkMore(d.page, () => setState(() {})),
          if (keeper && d.parts.isNotEmpty)
            SectionCard(title: 'Record stock', children: [
              DropdownButtonFormField<String>(
                initialValue: _part ?? str(d.parts.first['id']),
                decoration: const InputDecoration(labelText: 'Part'),
                items: [for (final p in d.parts) DropdownMenuItem(value: str(p['id']), child: Text('${str(p['name'])} (${integer(p['on_hand'])} on hand)'))],
                onChanged: _busy ? null : (v) => setState(() => _part = v),
              ),
              DropdownButtonFormField<String>(
                initialValue: _reason,
                decoration: const InputDecoration(labelText: 'What happened'),
                items: [for (final e in _reasons.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                onChanged: _busy ? null : (v) => setState(() => _reason = v ?? _reason),
              ),
              TextField(
                controller: _amount,
                keyboardType: TextInputType.number,
                decoration: InputDecoration(labelText: _reason == 'correction' ? 'How many you counted' : 'How many'),
              ),
              if (_reason == 'used')
                d.work.isEmpty
                    ? Text(d.page.legacy ? 'Open work orders unconfirmed.' : 'No open facilities work orders.')
                    : DropdownButtonFormField<String>(
                        key: ValueKey((d.page, _orderIn(d))),
                        initialValue: _orderIn(d),
                        decoration: const InputDecoration(labelText: 'Work order'),
                        items: [for (final w in d.work) DropdownMenuItem(value: str(w['id']), child: Text(str(w['summary'])))],
                        onChanged: _busy ? null : (v) => setState(() => _order = v),
                      ),
              TextField(controller: _note, maxLength: 200, decoration: const InputDecoration(labelText: 'Note (optional)')),
              FilledButton(onPressed: _busy ? null : () => _record(d), child: const Text('Save')),
            ]),
          SectionCard(title: 'Maintenance parts', children: [
            Text(district ? 'Every school\'s parts. School staff keep them.' : 'Stock changes when parts are received, used on a work order, or counted.'),
            if (keeper) OutlinedButton(onPressed: _busy ? null : _addPart, child: const Text('Add a part')),
            if (d.parts.isEmpty) const EmptyState('No parts yet.'),
            for (final p in d.parts)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(p['name'])),
                subtitle: Text([
                  '${integer(p['on_hand'])} ${str(p['unit'])} on hand',
                  'reorder at ${integer(p['reorder_at'])}',
                  if (district && d.schools[str(p['school_id'])] != null) d.schools[str(p['school_id'])]!,
                ].join(' · ')),
                trailing: StatusChip(p['low'] == true ? 'low' : 'in_stock',
                    text: p['low'] == true ? 'Low' : 'In stock', tone: p['low'] == true ? ChipTone.bad : ChipTone.good),
                onTap: () => _details(p, keeper),
              ),
          ]),
          if (lead || district)
            SectionCard(title: 'Facilities work orders', children: [
              Text(district
                  ? 'Every school\'s open facilities work.'
                  : d.crew.isEmpty
                      ? 'No active maintenance staff at your school to assign work to.'
                      : 'Assign open work to your maintenance staff.'),
              if (d.work.isEmpty && !d.page.legacy) const EmptyState('No open facilities work orders.'),
              for (final w in d.work) ...[
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(w['summary'])),
                  subtitle: Text([
                    str(w['priority']),
                    if (strOrNull(w['due_at']) != null) 'due ${fmtDay(DateTime.tryParse(str(w['due_at']))?.toLocal())}',
                    strOrNull(w['assigned_to']) == null ? 'not assigned' : 'assigned to ${d.crew[str(w['assigned_to'])] ?? 'a maintenance staff member'}',
                    if (district && d.schools[str(w['school_id'])] != null) d.schools[str(w['school_id'])]!,
                  ].join(' · ')),
                  trailing: StatusChip(strOrNull(w['assigned_to']) == null ? 'open' : 'assigned',
                      text: strOrNull(w['assigned_to']) == null ? 'Open' : 'Assigned',
                      tone: strOrNull(w['assigned_to']) == null ? ChipTone.waiting : ChipTone.good),
                ),
                if (lead && d.crew.isNotEmpty)
                  Align(
                    alignment: Alignment.centerRight,
                    child: OutlinedButton(
                      onPressed: _busy ? null : () => _assign(w, d.crew),
                      child: Text(strOrNull(w['assigned_to']) == null ? 'Assign' : 'Reassign'),
                    ),
                  ),
              ],
            ]),
        ]),
      ),
    );
  }
}

class _Data {
  const _Data(this.parts, this.page, this.crew, this.schools);
  final List<Json> parts;
  final WorkPage page;
  List<Json> get work => page.rows;
  final Map<String, String> crew;
  final Map<String, String> schools;
}
