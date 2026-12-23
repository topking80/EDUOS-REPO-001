import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _credentialKinds = <String, String>{
  'teaching_license': 'Teaching licence',
  'background_check': 'Background check',
  'first_aid_cpr': 'First aid / CPR',
  'commercial_driver_license': 'Commercial driver licence',
  'nursing_license': 'Nursing licence',
  'food_handler': 'Food handler',
  'mandated_reporter_training': 'Mandated reporter training',
  'safety_training': 'Safety training',
};

const _credentialLeads = {'principal', 'superintendent', 'it_admin'};

/// OPS-04: credential records and expiry. The server remains the authority for
/// school/district scope and permissions; this screen never stores documents or
/// licence numbers and never changes account access.
class StaffCredentialsScreen extends StatefulWidget {
  const StaffCredentialsScreen({super.key});

  @override
  State<StaffCredentialsScreen> createState() => _StaffCredentialsScreenState();
}

class _StaffCredentialsScreenState extends State<StaffCredentialsScreen> {
  Key _key = UniqueKey();
  String? _staffId;
  String _kind = 'teaching_license';
  DateTime _expires = DateUtils.dateOnly(DateTime.now().add(const Duration(days: 365)));
  bool _busy = false;

  bool get _canManage => _credentialLeads.contains(AppScope.read(context).me?.role);
  // A vice principal may renew and end credentials but can't read the access review that lists staff to add.
  bool get _canAdd => _canManage && AppScope.read(context).me?.isVicePrincipal != true;

  Future<void> _refresh() async {
    if (mounted) setState(() => _key = UniqueKey());
  }

  Future<void> _write(String path, Map<String, Object?> body, String success) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, success);
      await _refresh();
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, e.isOffline
            ? 'You\'re offline. This needs a connection.'
            : switch (e.error) {
                'credential_exists' => 'An active credential of this type already exists.',
                'credential_refused' => 'This credential could not be recorded for that staff member.',
                _ => 'Could not update this credential.',
              });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<DateTime?> _chooseDate(DateTime initial) => showDatePicker(
        context: context,
        initialDate: initial.isBefore(DateTime(2000)) ? DateTime.now() : initial,
        firstDate: DateTime(2000),
        lastDate: DateTime.now().add(const Duration(days: 3650)),
      );

  Future<void> _renew(Json credential) async {
    final picked = await _chooseDate(date(credential['expiresOn']) ?? DateTime.now());
    if (picked == null || !mounted) return;
    await _write('/api/staff-credentials/${credential['id']}/renew',
        {'expiresOn': picked.toIso8601String().substring(0, 10)}, 'Credential renewed.');
  }

  Future<void> _end(Json credential) async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('End credential?'),
        content: const Text('This ends the current record. Its history is retained.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('End credential')),
        ],
      ),
    );
    if (yes == true && mounted) {
      await _write('/api/staff-credentials/${credential['id']}/end', const {}, 'Credential ended.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final lead = _canManage;
    final canAdd = _canAdd;
    return Scaffold(
      appBar: AppBar(title: const Text('Staff credentials')),
      body: Loader<(List<Json>, List<Json>)>(
        key: _key,
        load: () async {
          final credentials = objs((await app.api.get('/api/staff-credentials'))['data']);
          final review = canAdd ? obj((await app.api.get('/api/access-reviews'))['data']) : <String, dynamic>{};
          final people = canAdd ? objs(review['staff']) : <Json>[];
          return (credentials, people.where((p) => p['membership_status'] == 'active').toList());
        },
        builder: (context, loaded, _) {
          final (credentials, people) = loaded;
          final activePeople = {for (final p in people) str(p['user_id']): p}.values.toList()
            ..sort((a, b) => str(a['display_name']).compareTo(str(b['display_name'])));
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [
              SectionCard(children: [
                Text('Staff credentials and certifications', style: Theme.of(context).textTheme.titleLarge),
                Text(lead
                    ? 'Record and maintain staff credentials. Expiry status uses the school’s local date. Licence numbers and documents are not stored.'
                    : 'View your own credential records and expiry status. Contact your school principal if a record needs updating.'),
              ]),
              if (lead && !canAdd)
                const SectionCard(children: [Text('Your principal adds new credential records.')]),
              if (canAdd)
                SectionCard(title: 'Add credential', children: [
                  DropdownButtonFormField<String>(
                    initialValue: activePeople.any((p) => p['user_id'] == _staffId) ? _staffId : null,
                    isExpanded: true,
                    decoration: const InputDecoration(labelText: 'Staff member'),
                    items: [for (final p in activePeople)
                      DropdownMenuItem(value: str(p['user_id']), child: Text(str(p['display_name'], 'Staff member')))],
                    onChanged: _busy ? null : (v) => setState(() => _staffId = v),
                  ),
                  DropdownButtonFormField<String>(
                    initialValue: _kind,
                    decoration: const InputDecoration(labelText: 'Credential type'),
                    items: [for (final e in _credentialKinds.entries)
                      DropdownMenuItem(value: e.key, child: Text(e.value))],
                    onChanged: _busy ? null : (v) => setState(() => _kind = v ?? _kind),
                  ),
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Expiry date'),
                    subtitle: Text(fmtDay(_expires)),
                    trailing: const Icon(Icons.event),
                    onTap: _busy ? null : () async {
                      final picked = await _chooseDate(_expires);
                      if (picked != null && mounted) setState(() => _expires = picked);
                    },
                  ),
                  FilledButton(
                    onPressed: _busy || _staffId == null ? null : () => _write(
                      '/api/staff-credentials',
                      {'userId': _staffId, 'kind': _kind, 'expiresOn': _expires.toIso8601String().substring(0, 10)},
                      'Credential recorded.',
                    ),
                    child: const Text('Add credential'),
                  ),
                ]),
              SectionCard(title: lead ? 'Staff credentials' : 'My credentials', children: [
                if (credentials.isEmpty) const EmptyState('No credential records to display.'),
                for (final c in credentials) ...[
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(_credentialKinds[str(c['kind'])] ?? str(c['kind'])),
                    subtitle: Text([
                      if (lead && strOrNull(c['name']) != null) str(c['name']),
                      'Expires ${fmtDay(date(c['expiresOn']))}',
                      '${str(c['daysLeft'])} days remaining',
                    ].join(' · ')),
                    trailing: StatusChip(str(c['status'])),
                  ),
                  if (lead)
                    Wrap(spacing: 8, children: [
                      OutlinedButton.icon(
                        onPressed: _busy ? null : () => _renew(c),
                        icon: const Icon(Icons.refresh),
                        label: const Text('Renew'),
                      ),
                      TextButton.icon(
                        onPressed: _busy ? null : () => _end(c),
                        icon: const Icon(Icons.stop_circle_outlined),
                        label: const Text('End'),
                      ),
                    ]),
                  const Divider(),
                ],
              ]),
            ],
          );
        },
      ),
    );
  }
}
