import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _base = '/api/learning/workforce-credentials';
const _roles = {'superintendent', 'principal', 'counselor'};
const _status = {'draft': ('expected', 'Draft'), 'published': ('present', 'Published'), 'retired': ('absent', 'Retired')};
const _category = {
  'safety': 'Safety', 'health_science': 'Health science', 'information_technology': 'Information technology', 'business': 'Business',
  'construction_trades': 'Construction trades', 'manufacturing': 'Manufacturing', 'transportation': 'Transportation', 'hospitality': 'Hospitality', 'arts_media': 'Arts and media',
};
const _verification = {'certificate_viewed': 'Certificate viewed', 'issuer_portal_verified': 'Checked on the issuer\'s portal', 'issuer_report_received': 'Issuer report received'};
const _reasons = {
  'duplicate': 'Duplicate', 'duplicate_record': 'Duplicate record', 'incorrect_record': 'Incorrect record', 'entered_in_error': 'Entered in error',
  'wrong_student': 'Wrong student', 'wrong_credential': 'Wrong credential', 'issuer_revoked': 'Issuer revoked',
};

String _day(String iso) {
  final d = DateTime.tryParse(iso);
  return d == null ? iso : '${fmtDay(d)}, ${d.year}';
}

/// LRN-12: the way in to workforce credentials, for principals, vice
/// principals and counselors at a school and the superintendent (the server
/// refuses everyone else).
class WorkforceCredentialsEntry extends StatelessWidget {
  const WorkforceCredentialsEntry({super.key});

  @override
  Widget build(BuildContext context) {
    if (!_roles.contains(AppScope.of(context).me?.role)) return const SizedBox.shrink();
    return SectionCard(title: 'Workforce credentials', children: [
      const Text('Industry credentials staff verified a student earned.'),
      FilledButton.tonalIcon(
        onPressed: () => WorkforceCredentialsScreen.open(context),
        icon: const Icon(Icons.workspace_premium_outlined),
        label: const Text('Open workforce credentials'),
      ),
    ]);
  }
}

/// LRN-12: the district catalog (/api/learning/workforce-credentials). Read
/// only: the superintendent adds, publishes and retires entries, and staff
/// record attainments, on the web.
class WorkforceCredentialsScreen extends StatelessWidget {
  const WorkforceCredentialsScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Workforce credentials')), body: const WorkforceCredentialsScreen()),
      ));

  @override
  Widget build(BuildContext context) {
    return Loader<List<Json>>(
      load: () async => objs((await AppScope.read(context).api.get(_base))['data']),
      builder: (context, list, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(children: [
          Semantics(header: true, child: Text('Workforce credentials', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          const Text('Fixed codes only; no scores, rankings or notes. Record attainments on the web.'),
        ]),
        if (list.isEmpty) const SectionCard(children: [EmptyState('No credentials in the catalog yet.')]),
        for (final c in list)
          Builder(builder: (context) {
            final (chip, chipText) = _status[str(c['status'])] ?? ('expected', str(c['status']));
            return SectionCard(children: [
              Text(str(c['label']), style: Theme.of(context).textTheme.titleMedium),
              Text(_category[str(c['category'])] ?? str(c['category'])),
              Row(children: [
                StatusChip(chip, text: chipText),
                const Spacer(),
                if (str(c['status']) != 'draft')
                  TextButton(
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                      builder: (_) => Scaffold(appBar: AppBar(title: Text(str(c['label']))), body: _RecordsScreen(c)),
                    )),
                    child: const Text('Records'),
                  ),
              ]),
            ]);
          }),
      ]),
    );
  }
}

/// A credential's attainments, filtered by school year, with void (a fixed
/// reason code). Student names come from the student support list, which
/// covers the same students the records do.
class _RecordsScreen extends StatefulWidget {
  const _RecordsScreen(this.credential);
  final Json credential;

  @override
  State<_RecordsScreen> createState() => _RecordsScreenState();
}

class _RecordsScreenState extends State<_RecordsScreen> {
  Key _key = UniqueKey();
  String _year = '';
  bool _busy = false;

  List<String> get _years {
    final now = DateTime.now();
    final start = now.month >= 7 ? now.year : now.year - 1;
    return [for (var i = 0; i < 5; i++) '${start - i}-${start - i + 1}'];
  }

  Future<void> _void(Json r, String who) async {
    final reason = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(title: Text('Why void $who\'s record?'), children: [
        for (final e in _reasons.entries) SimpleDialogOption(onPressed: () => Navigator.pop(context, e.key), child: Text(e.value)),
      ]),
    );
    if (!mounted || reason == null) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post('/api/learning/workforce-credential-attainments/${str(r['id'])}/void', {'reason_code': reason});
      if (!mounted) return;
      toast(context, 'Voided. The record stays in history.');
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, e.error == 'workforce_credential_conflict' ? 'That record was already voided.' : (e.isOffline ? 'You\'re offline. Nothing was changed.' : 'That didn\'t work.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final api = AppScope.read(context).api;
    final id = str(widget.credential['id']);
    return Loader<(List<Json>, Map<String, String>)>(
      key: _key,
      load: () async {
        final records = objs((await api.get(_year.isEmpty ? '$_base/$id/attainments' : '$_base/$id/attainments?school_year=$_year'))['data']);
        final people = obj((await api.get('/api/interventions/people'))['data']);
        return (records, {for (final s in objs(people['students'])) str(s['id']): str(s['displayName'])});
      },
      builder: (context, data, reload) {
        final (records, names) = data;
        return ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(children: [
            DropdownButtonFormField<String>(
              initialValue: _year,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'School year'),
              items: [
                const DropdownMenuItem(value: '', child: Text('All school years')),
                for (final y in _years) DropdownMenuItem(value: y, child: Text(y)),
              ],
              onChanged: (v) => setState(() {
                _year = v ?? '';
                _key = UniqueKey();
              }),
            ),
          ]),
          SectionCard(title: 'Records', children: [
            if (records.isEmpty) const EmptyState('No records for this credential yet.'),
            for (final r in records)
              Builder(builder: (context) {
                final who = names[str(r['student_id'])] ?? 'A student';
                final voided = r['voided_at'] != null;
                return ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text([who, 'earned ${_day(str(r['earned_on']))}', if (str(r['expires_on']).isNotEmpty) 'expires ${_day(str(r['expires_on']))}'].join(' · ')),
                  subtitle: Text([
                    str(r['school_year']),
                    _verification[str(r['verification_code'])] ?? str(r['verification_code']),
                    if (voided) 'Voided: ${_reasons[str(r['void_reason_code'])] ?? str(r['void_reason_code'])}',
                  ].join(' · ')),
                  trailing: Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [
                    StatusChip(voided ? 'absent' : 'present', text: voided ? 'Voided' : 'Verified'),
                    if (!voided) TextButton(onPressed: _busy ? null : () => _void(r, who), child: const Text('Void')),
                  ]),
                );
              }),
          ]),
        ]);
      },
    );
  }
}
