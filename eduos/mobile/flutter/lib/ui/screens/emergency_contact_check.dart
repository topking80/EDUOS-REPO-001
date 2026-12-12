import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// SAFE-08: when a student's emergency contacts were last verified by a school
/// leader and confirmed by the family, and whether a change since has lapsed
/// either (GET /api/students/:id/emergency-contact-checks). [verify] is the
/// leader's button (POST .../verify); otherwise the family's (POST .../confirm).
/// The API returns times only: never who, never the contacts. Never queued
/// offline: the server has to record it.
class EmergencyContactCheck extends StatefulWidget {
  const EmergencyContactCheck({super.key, required this.studentId, required this.name, required this.verify});
  final String studentId;
  final String name;
  final bool verify;

  @override
  State<EmergencyContactCheck> createState() => _EmergencyContactCheckState();
}

class _EmergencyContactCheckState extends State<EmergencyContactCheck> {
  Key _key = UniqueKey();
  bool _busy = false;

  Future<Json?> _load(ApiClient api) async {
    try {
      return obj((await api.get('/api/students/${widget.studentId}/emergency-contact-checks'))['data']);
    } on ApiException catch (e) {
      if (e.isUnauthorized) rethrow;
      return null;
    }
  }

  Future<void> _record() async {
    final ok = widget.verify
        ? await confirm(context, title: 'Record that you verified ${widget.name}\'s emergency contacts?', text: 'This records that you checked them, and when. It doesn\'t change the contacts.', action: 'Record')
        : await confirm(context, title: 'Confirm ${widget.name}\'s emergency contacts are current?', text: 'This tells the school you checked them, and when. If a contact has changed, tell the school office.', action: 'Confirm');
    if (!ok) return;
    if (!mounted) return;
    setState(() => _busy = true);
    try {
      final api = AppScope.read(context).api;
      if (widget.verify) {
        await api.post('/api/students/${widget.studentId}/emergency-contact-checks/verify', const {});
      } else {
        await api.post('/api/students/${widget.studentId}/emergency-contact-checks/confirm', const {});
      }
      if (!mounted) return;
      toast(context, widget.verify ? 'Verification recorded.' : 'Confirmed. Thank you.');
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, switch (e.error) {
          'check_refused' => 'You can\'t record this check.',
          'student_not_found' => 'This student isn\'t available to you.',
          _ => e.isOffline ? 'You\'re offline. Connect to record this check.' : e.status == 429 ? 'Too many tries. Wait a moment and try again.' : 'Couldn\'t record it. Try again.',
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _row(String label, Object? at, Object? current, Object? lapsed) {
    final ok = boolean(current), old = boolean(lapsed);
    return ListTile(
      dense: true,
      contentPadding: EdgeInsets.zero,
      title: Text(label),
      subtitle: Text(at == null ? 'Not recorded' : fmtDay(date(at))),
      trailing: StatusChip(ok ? 'present' : old ? 'absent' : 'expected', text: ok ? 'Up to date' : old ? 'Contacts changed since' : 'Not yet'),
    );
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    return InlineLoader<Json?>(
      key: _key,
      load: () => _load(api),
      builder: (context, s) {
        if (s == null) return widget.verify ? const EmptyState('Couldn\'t load this student\'s checks.') : const SizedBox.shrink();
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (!widget.verify) ...[
            const SizedBox(height: 12),
            Text('Emergency contacts', style: Theme.of(context).textTheme.titleSmall),
            Text('Let the school know the emergency contacts they have for ${firstName(widget.name)} are still right.', style: Theme.of(context).textTheme.bodySmall),
          ],
          _row('Verified by the school', s['staffVerified'], s['staffVerifiedCurrent'], s['staffVerifiedLapsed']),
          _row('Confirmed by the family', s['familyConfirmed'], s['familyConfirmedCurrent'], s['familyConfirmedLapsed']),
          if (s['contactsChangedAt'] != null) Text('Contacts last changed ${fmtDay(date(s['contactsChangedAt']))}.', style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 8),
          OutlinedButton(
            onPressed: _busy ? null : _record,
            child: Text(widget.verify ? 'Record that I verified them' : 'Confirm emergency contacts',
                semanticsLabel: '${widget.verify ? 'Record that I verified them' : 'Confirm emergency contacts'}: ${widget.name}'),
          ),
        ]);
      },
    );
  }
}
