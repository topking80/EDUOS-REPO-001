import 'package:flutter/material.dart';

import '../../app/app_controller.dart';
import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// A notice send that EduOS hasn't confirmed.
class _Tried {
  _Tried(this.title, this.schools);
  final String title, schools;
  final DateTime at = DateTime.now();
}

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

  /// Unconfirmed sends by person and school. Kept with the app, not this
  /// screen, so leaving and coming back can't lose one. Sending stays off
  /// until the person ends it.
  static final _unsureIn = Expando<Map<String, _Tried>>();

  /// The send this screen is waiting on: not uncertain yet.
  _Tried? _sending;

  Map<String, _Tried> _unsure(AppController app) => _unsureIn[app] ??= {};
  String _who(AppController app) => '${app.me?.userId}|${app.me?.schoolId}';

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

  /// Only an ID back means sent and only a 4xx means refused. Anything else
  /// (a timeout, a 5xx, an answer that can't be read) is uncertain, and
  /// nothing here tries again by itself.
  Future<void> _send(String code, List<String> schoolIds, String title, String schools) async {
    final app = AppScope.read(context);
    final unsure = _unsure(app), who = _who(app);
    if (unsure.containsKey(who)) return;
    final tried = _Tried(title, schools);
    unsure[who] = tried;
    setState(() {
      _busy = true;
      _sending = tried;
    });
    String? said;
    try {
      final r = await app.api.post('/api/school-safety-notices', {'code': code, 'schoolIds': schoolIds});
      if (obj(r.data)['id'] != null) said = 'Notice sent.';
    } on Object catch (e) {
      if (e is ApiException && e.status >= 400 && e.status < 500) said = 'Couldn\'t send it.';
    }
    if (said != null && identical(unsure[who], tried)) unsure.remove(who);
    if (!mounted) return;
    toast(context, said ?? 'Delivery uncertain. Check before you send again.');
    setState(() {
      _busy = false;
      _sending = null;
      if (said != 'Couldn\'t send it.') {
        _schools.clear();
        _key = UniqueKey();
      }
    });
  }

  Widget _unsureCard(_Tried tried, VoidCallback resume, {required bool listed}) => SectionCard(title: 'Delivery uncertain', children: [
        Semantics(
          liveRegion: true,
          child: Text('EduOS hasn\'t confirmed your notice “${tried.title}” to ${tried.schools}, tried at ${fmtTime(tried.at)}. '
              'It may or may not have been sent, and sending it again could send it twice.'),
        ),
        const SizedBox(height: 8),
        Text(listed
            ? 'The sent list below was read again. A notice there may be yours or a colleague\'s, so it doesn\'t settle it. If you can\'t tell, check with the other school before you send again.'
            : 'The sent list couldn\'t be read again, so there is nothing to check against yet.'),
        const SizedBox(height: 8),
        OutlinedButton(onPressed: _busy ? null : () => setState(() => _key = UniqueKey()), child: const Text('Check the sent list again')),
        if (listed) OutlinedButton(onPressed: _busy ? null : resume, child: const Text('I\'ve checked. Let me send again')),
      ]);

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
      body: Loader<(Json?, Json?)>(
        key: _key,
        load: () async {
          final Json notices;
          try {
            notices = obj((await app.api.get('/api/school-safety-notices'))['data']);
          } on Object {
            if (!_unsure(app).containsKey(_who(app))) rethrow;
            return (null, null); // keep the uncertain send on screen
          }
          try {
            return (notices, obj((await app.api.get('/api/district-alerts'))['data']));
          } on Object {
            return (notices, null);
          }
        },
        builder: (context, data, _) => ListView(padding: const EdgeInsets.all(16), children: _cards(app, data.$1, data.$2)),
      ),
    );
  }

  List<Widget> _cards(AppController app, Json? d, Json? mine) {
    final readOnly = app.readOnly;
    final waiting = _unsure(app)[_who(app)];
    final tried = identical(waiting, _sending) ? null : waiting;
    void resume() => setState(() => _unsure(app).remove(_who(app)));
    final listed = d != null && mine?['peerSchools'] != null;
    final unsure = [if (tried != null) _unsureCard(tried, resume, listed: listed)];
    if (d == null) return [...unsure, const Notice('Couldn\'t load the notices. Pull down to try again.')];

    Widget clearButton(Json n) {
      final when = '${fmtDay(date(n['createdAt']))} ${fmtTime(date(n['createdAt']))}';
      return OutlinedButton(onPressed: _busy ? null : () => _clear(str(n['id'])), child: Text('Clear', semanticsLabel: 'Clear notice from $when'));
    }

    final received = objs(d['notices']);
    final cards = <Widget>[
      ...unsure,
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
            onPressed: _busy || waiting != null || code == null || picked.isEmpty
                ? null
                : () => _send(code, picked, titles[code] ?? 'Notice',
                    [for (final s in peers) if (_schools.contains(str(s['id']))) str(s['name'])].join(', ')),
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
