import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// Parent App phase 7: forms and permissions. First, activity permission slips
/// (GET /api/my/permission-slips): one row per slip and child, signed by a
/// parent or guardian with their typed name and a consent tick
/// (POST /api/permission-slips/:id/sign). The server keeps the slip's text hash,
/// so a signature always matches the words the parent read; if staff change the
/// slip, the app reloads it before anyone can sign. Signing needs the server and
/// is never queued offline.
class FamilyFormsScreen extends StatelessWidget {
  const FamilyFormsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final canSign = AppScope.read(context).me?.role == 'parent';
    return Loader<List<Json>>(
      load: () async => objs((await AppScope.read(context).api.get('/api/my/permission-slips'))['data']),
      builder: (context, slips, reload) => RefreshIndicator(
        onRefresh: reload,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          Text('Permission slips', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 8),
          if (slips.isEmpty) const EmptyState('No permission slips right now.'),
          for (final s in slips) // Keyed on the text's hash too: changed words always start a fresh, unticked form.
            _Slip(key: ValueKey('${str(s['id'])}/${str(s['studentId'])}/${str(s['bodySha256'])}'), slip: s, canSign: canSign, onChanged: reload),
        ]),
      ),
    );
  }
}

const _decisions = {'pending': ('expected', 'Waiting for you'), 'granted': ('present', 'Permission given'), 'declined': ('absent', 'Declined')};

String slipError(ApiException e) => switch (e.error) {
      'permission_slip_text_changed' => 'The school changed this slip. Read it again before you sign.',
      'permission_slip_closed' => 'This slip is closed. Contact the school if you still need to answer.',
      'permission_slip_not_found' => 'This slip isn\'t open to you any more.',
      'invalid_signature' => 'Type your full name and tick the box to sign.',
      _ when e.isOffline => 'You\'re offline. Connect to sign.',
      _ => 'Couldn\'t save your answer. Please try again.',
    };

class _Slip extends StatefulWidget {
  const _Slip({super.key, required this.slip, required this.canSign, required this.onChanged});
  final Json slip;
  final bool canSign;
  final Future<void> Function() onChanged;

  @override
  State<_Slip> createState() => _SlipState();
}

class _SlipState extends State<_Slip> {
  final _name = TextEditingController();
  bool _read = false, _busy = false;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _sign(String decision) async {
    final s = widget.slip;
    if (_name.text.trim().length < 2 || !_read) {
      toast(context, 'Type your full name and tick the box to sign.');
      return;
    }
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post('/api/permission-slips/${Uri.encodeComponent(str(s['id']))}/sign', {
        'studentId': str(s['studentId']),
        'decision': decision,
        'signedName': _name.text.trim(),
        'consent': true,
        'bodySha256': str(s['bodySha256']),
      });
      if (!mounted) return;
      toast(context, decision == 'granted' ? 'Permission given.' : 'Declined.');
      await widget.onChanged();
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, slipError(e));
      if (e.error == 'permission_slip_text_changed' || e.error == 'permission_slip_closed') await widget.onChanged();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.slip, decision = str(s['decision'], 'pending');
    final (tone, label) = _decisions[decision] ?? ('expected', decision);
    final signed = decision == 'pending' ? null : '${str(s['signedName'])} · ${fmtDay(date(s['signedAt']))}';
    final open = widget.canSign && boolean(s['canSign']);
    return SectionCard(title: str(s['title'], 'Permission slip'), children: [
      Text('${str(s['activityTitle'])} · ${str(s['studentName'])} · due ${fmtDay(date(s['dueOn']))}', style: Theme.of(context).textTheme.bodySmall),
      const SizedBox(height: 8),
      Align(alignment: Alignment.centerLeft, child: StatusChip(tone, text: label)),
      if (signed != null) Text('Answered by $signed', style: Theme.of(context).textTheme.bodySmall),
      const SizedBox(height: 8),
      SelectableText(str(s['body'])),
      if (open) ...[
        const SizedBox(height: 12),
        TextField(
          controller: _name,
          maxLength: 120,
          autofillHints: const [AutofillHints.name],
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(labelText: 'Type your full name to sign'),
        ),
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          controlAffinity: ListTileControlAffinity.leading,
          value: _read,
          onChanged: (v) => setState(() => _read = v ?? false),
          title: const Text('I have read this slip and I am this learner\'s parent or guardian.'),
        ),
        Wrap(spacing: 8, children: [
          FilledButton(onPressed: _busy ? null : () => _sign('granted'), child: Text(decision == 'pending' ? 'Give permission' : 'Change to give permission')),
          OutlinedButton(onPressed: _busy ? null : () => _sign('declined'), child: Text(decision == 'pending' ? 'Decline' : 'Change to decline')),
        ]),
      ],
    ]);
  }
}
