import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _nameText = {'initials': 'Initials only', 'full': 'Full name', 'none': 'No name'};

/// A family's credential wallet, as on the web: share a credential by a link that ends, and turn a link off.
/// shortcut: downloading the signed file stays on the web; saving a file here needs a new package.
class WalletScreen extends StatefulWidget {
  const WalletScreen({super.key});

  static void open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const WalletScreen()));

  @override
  State<WalletScreen> createState() => _WalletScreenState();
}

class _WalletScreenState extends State<WalletScreen> {
  bool _busy = false;

  Future<void> _share(Json c, Future<void> Function() reload) async {
    final choice = await showDialog<Json>(context: context, builder: (_) => _ShareDialog(title: str(c['title'])));
    if (choice == null || !mounted) return;
    final api = AppScope.read(context).api;
    setState(() => _busy = true);
    try {
      final link = obj((await api.post('/api/wallet/credentials/${c['id']}/shares', choice)).data);
      if (!mounted) return;
      // The address is shown this once, so a stray tap must not close it.
      await showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (context) => AlertDialog(
          title: const Text('Your share link'),
          content: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(str(link['note'])),
              const SizedBox(height: 12),
              SelectableText(str(link['url'])),
              const SizedBox(height: 12),
              const Text('Copy it now: it is shown once.'),
            ]),
          ),
          actions: [
            TextButton(
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: str(link['url'])));
                if (context.mounted) toast(context, 'Link copied.');
              },
              child: const Text('Copy link'),
            ),
            FilledButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Done')),
          ],
        ),
      );
    } on ApiException catch (e) {
      if (!mounted) return;
      if (e.isUnauthorized) rethrow;
      toast(context, e.isOffline || e.status >= 500
          ? 'We couldn\'t confirm whether a link was made. Check the list before trying again.'
          : e.error == 'credential_revoked'
              ? 'This credential was revoked.'
              : 'Couldn\'t make a link.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (mounted) await reload();
  }

  Future<void> _turnOff(Json s, Future<void> Function() reload) async {
    final ok = await confirm(context,
        title: 'Turn off this link?', text: 'Anyone using it will see that it was turned off.', action: 'Turn off', danger: true);
    if (!ok || !mounted) return;
    final api = AppScope.read(context).api;
    setState(() => _busy = true);
    try {
      await api.post('/api/wallet/shares/${s['id']}/revoke');
      if (mounted) toast(context, 'Link turned off.');
    } on ApiException catch (e) {
      if (!mounted) return;
      if (e.isUnauthorized) rethrow;
      toast(context, 'We couldn\'t confirm that the link is off. Check the list before trying again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (mounted) await reload();
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Wallet')),
      body: Loader<Json>(
        load: () async => obj((await app.api.get('/api/wallet'))['data']),
        builder: (context, wallet, reload) {
          final credentials = objs(wallet['credentials']);
          final ready = boolean(wallet['issuerReady']);
          final small = Theme.of(context).textTheme.bodySmall;
          return ListView(padding: const EdgeInsets.all(16), children: [
            if (!ready) const Notice('Your district hasn\'t turned on credential signing yet, so credentials can\'t be shared.'),
            if (credentials.isEmpty) const EmptyState('No credentials yet.'),
            for (final c in credentials)
              SectionCard(title: str(c['title']), children: [
                Text('${str(c['learner'])} · ${str(c['school'])} · ${fmtDate(c['issuedAt'])}', style: small),
                if (boolean(c['revoked'])) const Text('Revoked'),
                if (!boolean(c['revoked']) && ready && !app.readOnly)
                  FilledButton(
                    onPressed: _busy ? null : () => _share(c, reload),
                    child: Text('Make share link', semanticsLabel: 'Make share link for ${str(c['title'])}'),
                  ),
                for (final s in objs(c['shares'])) ...[
                  const SizedBox(height: 8),
                  Text('${_nameText[str(s['nameDisplay'])] ?? str(s['nameDisplay'])} · until ${fmtDate(s['expiresAt'])}'),
                  Text('Viewed ${integer(s['views'])} ${integer(s['views']) == 1 ? 'time' : 'times'}', style: small),
                  if (str(s['state']) != 'active')
                    Text(str(s['state']) == 'revoked' ? 'Off' : 'Expired')
                  else if (!app.readOnly)
                    OutlinedButton(
                      onPressed: _busy ? null : () => _turnOff(s, reload),
                      child: Text('Turn off', semanticsLabel: 'Turn off the link for ${str(c['title'])} until ${fmtDate(s['expiresAt'])}'),
                    ),
                ],
              ]),
            Text(str(wallet['profile']), style: small),
          ]);
        },
      ),
    );
  }
}

class _ShareDialog extends StatefulWidget {
  const _ShareDialog({required this.title});
  final String title;

  @override
  State<_ShareDialog> createState() => _ShareDialogState();
}

class _ShareDialogState extends State<_ShareDialog> {
  String _name = 'initials';
  final _days = TextEditingController(text: '30');

  @override
  void dispose() {
    _days.dispose();
    super.dispose();
  }

  void _submit() {
    final days = int.tryParse(_days.text.trim());
    if (days == null || days < 1 || days > 90) return toast(context, 'Choose 1 to 90 days.');
    Navigator.pop<Json>(context, {'nameDisplay': _name, 'days': days});
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text('Share ${widget.title}'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            DropdownButtonFormField<String>(
              initialValue: _name,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Name on the credential'),
              items: [for (final e in _nameText.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
              onChanged: (v) => setState(() => _name = v ?? _name),
            ),
            TextField(controller: _days, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Share link lasts (days)')),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(onPressed: _submit, child: const Text('Make link')),
        ],
      );
}
