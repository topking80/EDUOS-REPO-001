import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _kinds = {'snow_day': 'Snow day', 'in_service': 'Teacher in-service day'};
const _groups = {'families': 'Families', 'students': 'Students', 'staff': 'Staff'};
String _iso(DateTime d) => d.toIso8601String().split('T').first;

/// SAFE-06: post and cancel snow days and in-service days, as on the web's
/// School notices page. The server says who may send (the superintendent, and
/// a principal or vice principal they named as a safety lead); only the
/// superintendent sets who is told. Never queued offline.
class SchoolNoticeSenderCard extends StatefulWidget {
  const SchoolNoticeSenderCard({super.key, required this.onChanged});
  final Future<void> Function() onChanged;

  @override
  State<SchoolNoticeSenderCard> createState() => _SchoolNoticeSenderCardState();
}

class _SchoolNoticeSenderCardState extends State<SchoolNoticeSenderCard> {
  bool _loaded = false, _started = false, _busy = false;
  List<Json> _schools = const [], _posted = const [];
  Map<String, Set<String>> _told = const {};
  String _kind = 'snow_day';
  String? _school; // null: every school
  DateTime? _from, _to;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    _load();
  }

  Future<void> _load() async {
    final api = AppScope.read(context).api;
    try {
      final sender = obj((await api.get('/api/district-alerts'))['data']);
      if (sender['canSend'] != true) return;
      final now = DateTime.now();
      final r = await Future.wait([
        api.get('/api/district-calendar-notices?from=${_iso(now)}&to=${_iso(DateTime(now.year + 1, now.month, now.day))}'),
        api.get('/api/district-calendar-notice-settings'),
      ]);
      if (!mounted) return;
      setState(() {
        _loaded = true;
        _schools = objs(sender['schools']);
        _posted = objs(obj(r[0]['data'])['notices']).where((n) => n['cancelled'] != true && _kinds.containsKey(n['kind'])).toList();
        _told = {for (final s in objs(obj(r[1]['data'])['settings'])) str(s['kind']): {for (final g in s['groups'] as List? ?? const []) '$g'}};
      });
    } on ApiException {
      // Someone who can't send, or no connection: the notices above still show.
    }
  }

  Future<void> _write(Future<void> Function(ApiClient api) send, String done, String failed) async {
    setState(() => _busy = true);
    try {
      await send(AppScope.read(context).api);
      if (!mounted) return;
      toast(context, done);
      setState(() => _from = _to = null);
      await _load();
      await widget.onChanged();
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. This needs a connection.' : e.status == 400 ? 'Check the days. A notice can\'t start in the past.' : failed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // The server's day, read as a calendar day in any time zone.
  String _days(Object? start, Object? end) {
    String day(Object? v) => fmtDay(DateTime.tryParse(str(v).split('T').first));
    return day(start) == day(end) ? day(start) : '${day(start)} to ${day(end)}';
  }

  String _where(Json n) {
    final ids = (n['schoolIds'] as List? ?? const []).map((e) => '$e').toSet();
    if (ids.length == _schools.length) return 'All schools';
    return [for (final s in _schools) if (ids.contains(str(s['id']))) str(s['name'])].join(', ');
  }

  Future<void> _pick(bool last) async {
    final now = DateUtils.dateOnly(DateTime.now()), first = last ? _from ?? now : now;
    final d = await showDatePicker(context: context, initialDate: (last ? _to : _from) ?? first, firstDate: first, lastDate: DateTime(now.year + 1, now.month, now.day));
    if (d == null || !mounted) return;
    setState(() {
      if (last) {
        _to = d;
      } else {
        _from = d;
        if (_to != null && _to!.isBefore(d)) _to = null;
      }
    });
  }

  Future<void> _post() async {
    final from = _iso(_from!), to = _iso(_to ?? _from!);
    final told = [for (final g in _told[_kind] ?? const <String>{}) (_groups[g] ?? g).toLowerCase()].join(', ');
    final where = _school == null ? 'every school in the district' : str(_schools.firstWhere((s) => s['id'] == _school)['name']);
    if (!await confirm(context, title: 'Post ${_kinds[_kind]!.toLowerCase()}, ${_days(from, to)}?', text: 'This goes to $told at $where now.', action: 'Post notice') || !mounted) return;
    await _write((api) => api.post('/api/district-calendar-notices',
        {'kind': _kind, 'startDate': from, 'endDate': to, 'schoolIds': _school == null ? null : [_school]}), 'Notice posted.', 'Couldn\'t post the notice.');
  }

  Future<void> _cancel(Json n) async {
    final what = '${_kinds[n['kind']]}, ${_days(n['startDate'], n['endDate'])}';
    if (!await confirm(context, title: 'Cancel this notice?', text: '$what leaves everyone\'s school notices. EduOS doesn\'t tell people that it was cancelled.',
            action: 'Cancel the notice', dismiss: 'Keep it', danger: true) || !mounted) {
      return;
    }
    await _write((api) => api.post('/api/district-calendar-notices/${str(n['id'])}/cancel'), 'Notice cancelled.', 'Couldn\'t cancel it.');
  }

  @override
  Widget build(BuildContext context) {
    if (!_loaded) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SectionCard(title: 'Post a notice', children: [
        DropdownButtonFormField<String>(
          initialValue: _kind,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Kind'),
          items: [for (final k in _kinds.entries) DropdownMenuItem(value: k.key, child: Text(k.value))],
          onChanged: (v) => setState(() => _kind = v ?? _kind),
        ),
        const SizedBox(height: 8),
        // shortcut: all schools or one, as on the web; checkboxes when a district needs some of its schools at once.
        DropdownButtonFormField<String?>(
          initialValue: _school,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Schools'),
          items: [
            const DropdownMenuItem(value: null, child: Text('All schools')),
            for (final s in _schools) DropdownMenuItem(value: str(s['id']), child: Text(str(s['name']))),
          ],
          onChanged: (v) => setState(() => _school = v),
        ),
        const SizedBox(height: 8),
        OutlinedButton(onPressed: () => _pick(false), child: Text(_from == null ? 'Pick the first day' : 'First day: ${fmtDay(_from)}')),
        OutlinedButton(onPressed: _from == null ? null : () => _pick(true), child: Text(_to == null ? 'Pick the last day (optional)' : 'Last day: ${fmtDay(_to)}')),
        FilledButton(onPressed: _busy || _from == null ? null : _post, child: const Text('Post notice')),
      ]),
      SectionCard(title: 'Posted notices', children: [
        if (_posted.isEmpty) const EmptyState('Nothing posted for the coming year.'),
        for (final n in _posted)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text('${_kinds[n['kind']]}, ${_days(n['startDate'], n['endDate'])}'),
            subtitle: Text(_where(n)),
            trailing: OutlinedButton(
              onPressed: _busy ? null : () => _cancel(n),
              child: Text('Cancel', semanticsLabel: 'Cancel notice: ${_kinds[n['kind']]}, ${_days(n['startDate'], n['endDate'])}'),
            ),
          ),
      ]),
      if (AppScope.of(context).me?.role == 'superintendent')
        SectionCard(title: 'Who gets these notices', children: [
          const Text('This also changes who can see the notices already posted.'),
          for (final k in _kinds.entries) ...[
            const SizedBox(height: 8),
            Text(k.value, style: Theme.of(context).textTheme.titleSmall),
            for (final g in _groups.entries)
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(g.value, semanticsLabel: '${g.value}, ${k.value}'),
                value: _told[k.key]?.contains(g.key) ?? false,
                onChanged: (on) => setState(() => _told = {..._told, k.key: on == true ? {...?_told[k.key], g.key} : ({...?_told[k.key]}..remove(g.key))}),
              ),
            OutlinedButton(
              onPressed: _busy || (_told[k.key]?.isEmpty ?? true)
                  ? null
                  : () => _write((api) => api.put('/api/district-calendar-notice-settings', {'kind': k.key, 'groups': _told[k.key]!.toList()}), 'Saved.', 'Couldn\'t save it.'),
              child: Text('Save for ${k.value.toLowerCase()}s'),
            ),
          ],
        ]),
    ]);
  }
}
