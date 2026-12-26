import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// SAFE-06 school messages and school-to-school notices (db/296, db/404): the
/// web Safety screen's cards. Everyone here sees what their school received;
/// the server sends the sending lists to principals and vice principals only.
/// Writes go straight to the API, never the offline queue.
class SchoolSafetyNoticesScreen extends StatefulWidget {
  const SchoolSafetyNoticesScreen({super.key});

  @override
  State<SchoolSafetyNoticesScreen> createState() => _SchoolSafetyNoticesScreenState();
}

class _SchoolSafetyNoticesScreenState extends State<SchoolSafetyNoticesScreen> {
  Key _key = UniqueKey();
  bool _busy = false;
  String? _code;
  final _schools = <String>{};
  final _label = TextEditingController();

  @override
  void dispose() {
    _label.dispose();
    super.dispose();
  }

  Future<void> _write(String path, Map<String, Object?> body, String done, String failed, [VoidCallback? clearForm]) async {
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      clearForm?.call();
      toast(context, done);
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) {
        toast(context, switch (e) {
          ApiException(isOffline: true) => 'You\'re offline. This needs a connection.',
          ApiException(status: 409) => 'That message already exists.',
          _ => failed,
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _clear(String id) async {
    if (!await confirm(context, title: 'Clear this notice?', text: 'The schools that received it no longer see it.', action: 'Clear') || !mounted) return;
    await _write('/api/school-safety-notices/$id/clear', {}, 'Notice cleared.', 'Couldn\'t clear it.');
  }

  void _addMessage() {
    final text = _label.text.trim();
    if (text.length < 2) return toast(context, 'Type a message first.');
    final slug = text.toLowerCase().replaceAll(RegExp('[^a-z0-9]+'), '_').replaceAll(RegExp(r'^_+|_+$'), '');
    var code = RegExp('^[a-z]').hasMatch(slug) && slug.length > 1 ? slug : 'm_$slug';
    if (code.length > 48) code = code.substring(0, 48);
    _write('/api/school-safety-messages', {'code': code, 'label': text}, 'Message added. District leaders are told.',
        'Couldn\'t add it. Leave out names, rooms and addresses.', _label.clear);
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Notices between schools')),
      body: Loader<(Json, Json?)>(
        key: _key,
        load: () async {
          final notices = obj((await app.api.get('/api/school-safety-notices'))['data']);
          try {
            return (notices, obj((await app.api.get('/api/district-alerts'))['data']));
          } on ApiException {
            return (notices, null);
          }
        },
        builder: (context, data, _) => ListView(padding: const EdgeInsets.all(16), children: _cards(data.$1, data.$2, app.readOnly)),
      ),
    );
  }

  List<Widget> _cards(Json d, Json? mine, bool readOnly) {
    Widget clearButton(Json n) {
      final when = '${fmtDay(date(n['createdAt']))} ${fmtTime(date(n['createdAt']))}';
      return OutlinedButton(onPressed: _busy ? null : () => _clear(str(n['id'])), child: Text('Clear', semanticsLabel: 'Clear notice from $when'));
    }

    final received = objs(d['notices']);
    final cards = <Widget>[
      SectionCard(title: 'Notices from other schools', children: [
        if (received.isEmpty) const EmptyState('No notices.'),
        for (final n in received)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(str(n['message'])),
            subtitle: Text('${fmtDay(date(n['createdAt']))} ${fmtTime(date(n['createdAt']))}'),
            trailing: mine?['canSend'] == true && !readOnly ? clearButton(n) : null,
          ),
      ]),
    ];
    if (mine == null) return [...cards, const Notice('Couldn\'t load the sending options. Pull down to try again.')];
    if (mine['peerSchools'] == null || readOnly) return cards;

    final own = objs(mine['schoolMessages']).where((m) => m['active'] == true).toList();
    final titles = {
      for (final m in objs(mine['fixedMessages'])) str(m['code']): str(m['title']),
      for (final m in objs(mine['schoolMessages'])) str(m['code']): str(m['label']),
    };
    final choices = [for (final m in objs(mine['fixedMessages'])) str(m['code']), for (final m in own) str(m['code'])];
    final code = choices.contains(_code) ? _code : choices.firstOrNull;
    final peers = objs(mine['peerSchools']);
    final picked = [for (final s in peers) if (_schools.contains(str(s['id']))) str(s['id'])];
    final sent = objs(d['sent']);

    return [
      ...cards,
      SectionCard(title: 'Send a notice to other schools', children: [
        const Text('They see that they received an administrative notice. It never starts an emergency there.'),
        if (peers.isEmpty)
          const EmptyState('There is no other school in the district.')
        else ...[
          DropdownButtonFormField<String>(
            initialValue: code,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Message'),
            items: [for (final c in choices) DropdownMenuItem(value: c, child: Text(titles[c] ?? c))],
            onChanged: (v) => setState(() => _code = v),
          ),
          for (final s in peers)
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(str(s['name'])),
              value: _schools.contains(str(s['id'])),
              onChanged: (on) => setState(() => on == true ? _schools.add(str(s['id'])) : _schools.remove(str(s['id']))),
            ),
          FilledButton(
            onPressed: _busy || code == null || picked.isEmpty
                ? null
                : () => _write('/api/school-safety-notices', {'code': code, 'schoolIds': picked}, 'Notice sent.', 'Couldn\'t send it.', _schools.clear),
            child: const Text('Send notice'),
          ),
        ],
        for (final n in sent)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(titles[str(n['code'])] ?? 'Notice'),
            subtitle: Text('Sent ${fmtDay(date(n['createdAt']))} ${fmtTime(date(n['createdAt']))} · ${n['schools']} ${n['schools'] == 1 ? 'school' : 'schools'}'),
            trailing: clearButton(n),
          ),
      ]),
      SectionCard(title: 'Your school\'s messages', children: [
        if (own.isEmpty) const EmptyState('No messages of your own yet.'),
        for (final m in own)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(str(m['label'])),
            trailing: OutlinedButton(
              onPressed: _busy ? null : () => _write('/api/school-safety-messages/${str(m['id'])}/retire', {}, 'Message retired.', 'Couldn\'t retire it.'),
              child: Text('Retire', semanticsLabel: 'Retire message: ${str(m['label'])}'),
            ),
          ),
        TextField(controller: _label, maxLength: 60, decoration: const InputDecoration(labelText: 'New message (no names, rooms or addresses)')),
        FilledButton.tonal(onPressed: _busy ? null : _addMessage, child: const Text('Add message')),
      ]),
    ];
  }
}
