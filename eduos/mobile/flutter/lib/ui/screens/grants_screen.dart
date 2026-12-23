import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _base = '/api/finance/grants';
const _statuses = {'': 'All', 'draft': 'Draft', 'active': 'Active', 'closed': 'Closed'};
final _uuid = RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', caseSensitive: false);

bool _year(String s) => RegExp(r'^\d{4}-\d{2}$').hasMatch(s) &&
    int.parse(s.substring(5)) == (int.parse(s.substring(0, 4)) + 1) % 100;

bool _day(String s) {
  final d = DateTime.tryParse(s);
  return d != null && d.year > 0 && isoDate(d) == s;
}

int _cents(String s) {
  if (!RegExp(r'^\d{1,11}(\.\d{1,2})?$').hasMatch(s)) return 0;
  final parts = s.split('.');
  return int.parse(parts.first) * 100 + (parts.length == 1 ? 0 : int.parse(parts.last.padRight(2, '0')));
}

class GrantsScreen extends StatefulWidget {
  const GrantsScreen({super.key});

  @override
  State<GrantsScreen> createState() => _GrantsScreenState();
}

class _GrantsScreenState extends State<GrantsScreen> {
  final _filter = TextEditingController();
  String _status = '', _query = '';
  String? _id, _error;
  bool _creating = false, _saving = false;
  int _revision = 0;

  @override
  void dispose() {
    _filter.dispose();
    super.dispose();
  }

  void _show({String? id, bool create = false}) {
    setState(() {
      _creating = create;
      _id = id;
      _error = null;
      _revision++;
    });
  }

  void _apply() {
    final year = _filter.text.trim();
    if (year.isNotEmpty && !_year(year)) {
      setState(() => _error = 'Enter consecutive years like 2026-27.');
      return;
    }
    final params = {if (year.isNotEmpty) 'fiscal_year': year, if (_status.isNotEmpty) 'status': _status};
    _query = params.isEmpty ? '' : '?${Uri(queryParameters: params).query}';
    _show();
  }

  Future<void> _save(String path, [Json body = const {}]) async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      final result = await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, 'Saved.');
      if (_creating) {
        _filter.text = str(body['fiscalYear']);
        _status = '';
        _query = '?fiscal_year=${_filter.text}';
      }
      _show(id: _creating ? str(obj(result.data)['id']) : _id);
    } on ApiException catch (e) {
      if (!mounted) return;
      toast(context, e.isOffline ? "You're offline. Reconnect before saving."
          : e.status == 409 ? 'Check the grant status, code and remaining balance.'
          : e.status == 403 ? "You can't make this change." : "Couldn't save. Check the values and try again.");
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final me = app.me;
    final district = me?.membershipRole == 'superintendent' && me?.schoolId == null;
    if (me == null || (!district && !const ['principal', 'vice_principal'].contains(me.membershipRole))) {
      return const EmptyState("You don't have access to grants.");
    }
    final canCreate = district || (me.membershipRole == 'principal' && me.schoolId != null);
    final back = OutlinedButton(onPressed: _saving ? null : () => _show(), child: const Text('Back to grants'));
    if (_creating && canCreate) {
      return ListView(padding: const EdgeInsets.all(16), children: [back, _form(me)]);
    }
    final id = _id;
    if (id != null) {
      return Column(children: [
        back,
        Expanded(child: Loader<Json>(
          key: ValueKey(_revision),
          load: () async => obj((await app.api.get('$_base/${Uri.encodeComponent(id)}'))['data']),
          builder: (context, g, _) => ListView(padding: const EdgeInsets.all(16), children: [
            _award(g),
            SectionCard(title: 'Grant details', children: [
              Text(g['schoolId'] == null ? 'District-wide' : "School ${g['schoolId']}"),
              Text("Reporting due ${str(g['reportingDueOn'], 'not set')}"),
              if (g['notes'] != null) Text(str(g['notes'])),
              Text("Created by ${g['createdBy']} · ${g['createdAt']}"),
              Text("Updated ${g['updatedAt']}"),
              if (g['approvedBy'] != null) Text("Approved by ${g['approvedBy']} · ${g['approvedAt']}"),
              if (g['closedBy'] != null) Text("Closed by ${g['closedBy']} · ${g['closedAt']}"),
              if (district && g['status'] == 'draft')
                if (g['createdBy'] == me.userId)
                  const Notice('Another superintendent must activate your draft.')
                else
                  FilledButton(onPressed: _saving ? null : () => _save('$_base/$id/activate'), child: const Text('Activate grant')),
            ]),
            SectionCard(title: 'Expenditures', children: [
              if (objs(g['expenditures']).isEmpty) const Text('No expenditures yet.'),
              for (final x in objs(g['expenditures']))
                Text("${money(x['amountCents'], str(g['currency']))} · ${x['category']} · ${x['purpose']} · "
                    "${x['recordedBy']} · ${x['createdAt']}${x['financialActionId'] == null ? '' : ' · ${x['financialActionId']}'}"),
            ]),
            if (g['status'] == 'active' && integer(g['remainingCents']) > 0) _form(me, g),
            if (district && g['status'] == 'active')
              OutlinedButton(onPressed: _saving ? null : () => _save('$_base/$id/close'), child: const Text('Close grant')),
          ]),
        )),
      ]);
    }
    return Loader<List<Json>>(
      key: ValueKey(_revision),
      load: () async => objs((await app.api.get(_base + _query))['data']),
      builder: (context, grants, _) => ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(title: 'Grants', children: [
          TextField(controller: _filter, onSubmitted: (_) => _apply(),
              decoration: InputDecoration(labelText: 'Fiscal year', helperText: 'YYYY-YY or blank for all years', errorText: _error)),
          DropdownButtonFormField<String>(
            initialValue: _status,
            decoration: const InputDecoration(labelText: 'Status'),
            items: [for (final s in _statuses.entries) DropdownMenuItem(value: s.key, child: Text(s.value))],
            onChanged: (value) => _status = value ?? '',
          ),
          FilledButton(onPressed: _apply, child: const Text('View grants')),
          if (canCreate) OutlinedButton(onPressed: () => _show(create: true), child: const Text('Create a draft grant')),
        ]),
        if (grants.isEmpty) const EmptyState('No grants found. Check the filters.'),
        for (final g in grants) _award(g),
      ]),
    );
  }

  Widget _award(Json g) {
    String total(String key) => money(g[key], str(g['currency']));
    return SectionCard(title: "${g['grantCode']} · ${g['title']}", children: [
      Chip(label: Text(_statuses[g['status']] ?? str(g['status']))),
      Text("${g['grantorName']} · ${g['fiscalYear']}"),
      Text("${g['startsOn']} to ${g['endsOn']}"),
      Text("Awarded ${total('awardedCents')} · Spent ${total('spentCents')} · Remaining ${total('remainingCents')}"),
      if (_id == null) FilledButton.tonal(onPressed: () => _show(id: str(g['id'])), child: Text("View ${g['grantCode']}")),
    ]);
  }

  Widget _form(Me me, [Json? grant]) {
    final draft = grant == null;
    final limit = draft ? 1000000000000 : integer(grant['remainingCents']);
    final body = <String, Object?>{};
    Widget field(String name, String label, {bool optional = false, int? max, String? initial}) {
      final amount = name.endsWith('Cents');
      return TextFormField(
        key: ValueKey(name),
        initialValue: initial,
        enabled: !_saving,
        maxLength: max,
        keyboardType: amount ? const TextInputType.numberWithOptions(decimal: true) : TextInputType.text,
        decoration: InputDecoration(labelText: label, errorMaxLines: 3),
        validator: (raw) {
          final s = raw?.trim() ?? '';
          if (s.isEmpty) return optional ? null : 'Enter a value.';
          if (amount && (_cents(s) <= 0 || _cents(s) > limit)) return 'Enter a positive amount up to ${money(limit, str(grant?['currency'], 'USD'))}.';
          if (name == 'fiscalYear' && !_year(s)) return 'Enter consecutive years like 2026-27.';
          if (name.endsWith('On') && !_day(s)) return 'Enter a date like 2026-09-01.';
          if (name.endsWith('Id') && !_uuid.hasMatch(s)) return 'Enter a valid UUID.';
          if (name == 'currency' && !RegExp(r'^[A-Z]{3}$').hasMatch(s)) return 'Use three uppercase letters.';
          return null;
        },
        onSaved: (raw) {
          final s = raw?.trim() ?? '';
          if (s.isNotEmpty) body[name] = amount ? _cents(s) : s;
        },
      );
    }

    final label = draft ? 'Create draft' : 'Record expenditure';
    return Form(child: SectionCard(title: draft ? 'Create a draft grant' : 'New expenditure', children: [
      if (draft) ...[
        if (me.membershipRole == 'superintendent') field('schoolId', 'School UUID (blank for district-wide)', optional: true),
        field('grantCode', 'Grant code', max: 80),
        field('title', 'Title', max: 200),
        field('grantorName', 'Grantor', max: 200),
        field('fiscalYear', 'Fiscal year (YYYY-YY)', initial: _filter.text),
        field('awardedCents', 'Award amount'),
        field('currency', 'Currency (optional, defaults to USD)', optional: true),
        field('startsOn', 'Start date (YYYY-MM-DD)'),
        field('endsOn', 'End date (YYYY-MM-DD)'),
        field('reportingDueOn', 'Reporting due (optional YYYY-MM-DD)', optional: true),
        field('notes', 'Notes (optional)', optional: true, max: 2000),
      ] else ...[
        field('amountCents', "Amount (${grant['currency']})"),
        field('purpose', 'Purpose', max: 500),
        field('category', 'Category', max: 80),
        field('financialActionId', 'Financial action UUID (optional)', optional: true),
      ],
      Builder(builder: (context) => FilledButton(onPressed: _saving ? null : () {
        final form = Form.of(context);
        if (!form.validate()) return;
        body.clear();
        form.save();
        if (draft && str(body['endsOn']).compareTo(str(body['startsOn'])) < 0) {
          toast(context, 'End date must be on or after the start date.');
          return;
        }
        if (draft && me.membershipRole == 'principal') body['schoolId'] = me.schoolId;
        _save(draft ? _base : '$_base/$_id/expenditures', body);
      }, child: Text(label))),
    ]));
  }
}
