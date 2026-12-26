// SPORT-05 / SIGN-01: the athletic director certifies a team's eligibility to
// the state athletic association from the phone, with a fresh sign-in, and can
// withdraw it. The server builds and signs it: consented athletes only. The
// signed file itself is downloaded on the web.

import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/auth_service.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _validDays = 14; // the server's default; the signature covers it

class AttestationsScreen extends StatefulWidget {
  const AttestationsScreen({super.key, required this.activityId, required this.title});
  final String activityId;
  final String title;

  @override
  State<AttestationsScreen> createState() => _AttestationsScreenState();
}

class _AttestationsScreenState extends State<AttestationsScreen> {
  Key _key = UniqueKey();
  bool _busy = false;

  String get _path => '/api/activities/${Uri.encodeComponent(widget.activityId)}';

  Future<void> _send(Future<void> Function() send, String done) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await send();
      if (mounted) toast(context, done);
    } on SignInException catch (e) {
      if (mounted) toast(context, e.message);
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, switch (e.error) {
          _ when e.isOffline => 'You\'re offline. Nothing was sent.',
          'exchange_signing_not_configured' => 'This server has no signing key yet.',
          'agreement_not_in_force' => 'That association agreement isn\'t in force.',
          'athletic_director_only' => 'Only the school\'s athletic director can do this.',
          'signing_verification_required' => 'Sign in again to certify.',
          _ => 'That couldn\'t be done. Please try again.',
        });
      }
    }
    if (mounted) {
      setState(() {
        _busy = false;
        _key = UniqueKey();
      });
    }
  }

  Future<void> _certify(String agreementId) => _send(() async {
        final app = AppScope.read(context);
        final proof = await app.signingProof('eligibility_attestation', {'activityId': widget.activityId, 'agreementId': agreementId, 'validDays': _validDays});
        if (proof == null) throw const SignInException('Sign-in cancelled. Nothing was signed.');
        await app.api.post('$_path/attestations', {'agreementId': agreementId, 'validDays': _validDays, 'verificationId': proof});
      }, 'Certified and signed. The association can read it now.');

  Future<void> _withdraw(String id) async {
    final reason = (await promptText(context, title: 'Withdraw certification', label: 'Why withdraw it?', action: 'Withdraw'))?.trim();
    if (reason == null || !mounted) return;
    if (reason.length < 3) return toast(context, 'Say why in a few words. Nothing was withdrawn.');
    await _send(() => AppScope.read(context).api.post('/api/attestations/${Uri.encodeComponent(id)}/withdraw', {'reason': reason}),
        'Withdrawn. The association can\'t read it any more.');
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text('Certify ${widget.title}')),
        body: Loader<Json>(
          key: _key,
          load: () async => obj((await AppScope.read(context).api.get('$_path/attestations'))['data']),
          builder: (context, d, reload) {
            final agreements = objs(d['agreements']), past = objs(d['attestations']).take(5).toList();
            final names = {for (final a in agreements) str(a['id']): str(a['associationName'])};
            return ListView(padding: const EdgeInsets.all(16), children: [
              const Text('Lists only athletes whose family agreed, with name, grade and eligible, not eligible or pending. No grades, attendance or reasons. The association can read it until it expires.'),
              if (d['signingConfigured'] != true) const Notice('This server has no signing key yet.'),
              if (agreements.isEmpty) const EmptyState('No athletic association agreement is in force.'),
              for (final a in agreements)
                SectionCard(title: str(a['associationName']), children: [
                  Text('${integer(a['consented'])} of ${integer(a['rosterSize'])} on the roster agreed'),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: FilledButton(
                      onPressed: d['signingConfigured'] == true && !_busy ? () => _certify(str(a['id'])) : null,
                      child: const Text('Certify eligibility'),
                    ),
                  ),
                ]),
              for (final x in past)
                SectionCard(title: '${names[str(x['agreementId'])] ?? 'Association'} · ${fmtDay(date(x['asOf']))}', children: [
                  Text('${integer(x['athletes'])} athletes, ${integer(x['withheld'])} not shared'),
                  Text(x['withdrawnAt'] != null ? 'Withdrawn (${str(x['withdrawReason'])})' : 'Until ${fmtDay(date(x['expiresOn']))}'),
                  if (x['withdrawnAt'] == null)
                    Align(alignment: Alignment.centerLeft, child: TextButton(onPressed: _busy ? null : () => _withdraw(str(x['id'])), child: const Text('Withdraw'))),
                ]),
            ]);
          },
        ),
      );
}
