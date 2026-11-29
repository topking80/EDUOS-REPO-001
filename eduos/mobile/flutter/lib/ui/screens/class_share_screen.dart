import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// CS-02: Class Share for a learner. Their class's open session appears on
/// Courses; joining registers this install's device pin. Handouts come
/// through the EduOS server: each download uses a one-minute, one-use link,
/// and the app checks the file's SHA-256 against the one the server logged
/// before showing it. Pictures and text open here; other files open in the
/// browser with a fresh link. Nothing downloaded is kept on the device.
/// CS-03: a file from a classmate can be reported; the teacher is told and it
/// can't be opened any more. Sending to a classmate is on the web for now:
/// the app has no file picker.
class ClassShareBanner extends StatelessWidget {
  const ClassShareBanner({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    return InlineLoader<List<Json>>(
      load: () async {
        try {
          return objs((await app.api.get('/api/class-share/my-sessions'))['data']);
        } on ApiException catch (e) {
          if (e.isUnauthorized) rethrow;
          return const [];
        }
      },
      builder: (context, sessions) => sessions.isEmpty
          ? const SizedBox.shrink()
          : SectionCard(title: 'Class Share', children: [
              for (final s in sessions)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(str(s['course'])),
                  subtitle: Text('Open until ${_time(str(s['expiresAt']))}'),
                  trailing: FilledButton(
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                        builder: (_) => ClassShareScreen(sessionId: str(s['id']), course: str(s['course'])))),
                    child: Text(s['joined'] == true ? 'Open' : 'Join', semanticsLabel: '${s['joined'] == true ? 'Open' : 'Join'} Class Share: ${str(s['course'])}'),
                  ),
                ),
            ]),
    );
  }
}

String _time(String iso) {
  final d = DateTime.tryParse(iso)?.toLocal();
  return d == null ? '' : '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
}

String _size(num b) => b >= 1048576 ? '${(b / 1048576).toStringAsFixed(1)} MB' : '${(b / 1024).round().clamp(1, 1024)} KB';

class ClassShareScreen extends StatefulWidget {
  const ClassShareScreen({super.key, required this.sessionId, required this.course});
  final String sessionId, course;

  /// Opens a file the app doesn't show itself (tests replace this).
  static Future<bool> Function(Uri) opener = (u) => launchUrl(u, mode: LaunchMode.externalApplication);

  @override
  State<ClassShareScreen> createState() => _ClassShareScreenState();
}

class _ClassShareScreenState extends State<ClassShareScreen> {
  int _round = 0;

  Set<String> _classmates = {};
  final _reason = TextEditingController();

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<List<Json>> _load() async {
    final app = AppScope.read(context);
    await app.api.post('/api/class-share/sessions/${widget.sessionId}/join', {'fingerprint': await app.classSharePin()});
    final view = obj((await app.api.get('/api/class-share/sessions/${widget.sessionId}'))['data']);
    _classmates = {for (final m in objs(view['members'])) if (m['role'] == 'student') str(m['userId'])};
    return objs((await app.api.get('/api/class-share/sessions/${widget.sessionId}/transfers'))['data']).where((t) => t['status'] != 'removed').toList();
  }

  Future<void> _report(Json t) async {
    final reason = _reason..clear();
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Report ${str(t['fileName'])}'),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Your teacher will be told and can look at it. You won\'t be able to open it.'),
          TextField(controller: reason, maxLength: 500, decoration: const InputDecoration(labelText: 'What\'s wrong with it?')),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Report')),
        ],
      ),
    );
    final text = reason.text.trim();
    if (ok != true || !mounted) return;
    if (text.length < 3) return toast(context, 'Say a few words about what\'s wrong.');
    try {
      await AppScope.read(context).api.post('/api/class-share/transfers/${t['id']}/report', {'reason': text});
      if (mounted) toast(context, 'Reported. Your teacher will look at it.');
      setState(() => _round++);
    } on ApiException {
      if (mounted) toast(context, 'Couldn\'t report it.');
    }
  }

  Future<void> _decide(Json t, bool accept) async {
    try {
      await AppScope.read(context).api.post('/api/class-share/transfers/${t['id']}/decision', {'accept': accept});
      setState(() => _round++);
    } on ApiException {
      if (mounted) toast(context, 'Couldn\'t do that.');
    }
  }

  Future<Json> _link(Json t) async => obj((await AppScope.read(context).api.post('/api/class-share/transfers/${t['id']}/link')).data);

  Future<void> _open(Json t) async {
    final app = AppScope.read(context);
    try {
      final link = await _link(t);
      final mime = str(link['mimeType']);
      if (!mime.startsWith('image/') && !mime.startsWith('text/')) {
        final server = app.server;
        if (server == null || !await ClassShareScreen.opener(server.resolve(str(link['url'])))) {
          if (mounted) toast(context, 'Couldn\'t open it.');
        }
        return;
      }
      final size = (link['sizeBytes'] as num?)?.toInt() ?? 0;
      final bytes = await app.api.download(str(link['url']), maxBytes: size);
      if (bytes.length != size || sha256.convert(bytes).toString() != str(link['sha256'])) {
        if (mounted) toast(context, 'That download didn\'t match the file your teacher handed out, so it wasn\'t opened.');
        return;
      }
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _Viewer(name: str(link['fileName']), mime: mime, bytes: bytes)));
    } on ApiException catch (e) {
      if (mounted) toast(context, e.isOffline ? 'You\'re offline. Class Share needs the school network.' : 'Couldn\'t get that file.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = AppScope.read(context).me?.userId;
    return Scaffold(
      appBar: AppBar(title: Text('Class Share · ${widget.course}')),
      body: Loader<List<Json>>(
        key: ValueKey(_round),
        load: _load,
        builder: (context, files, reload) => ListView(padding: const EdgeInsets.all(16), children: [
          const Notice('Files from your teacher are virus-checked, and each download is checked before it opens.'),
          SectionCard(title: 'Files', children: [
            if (files.isEmpty) const EmptyState('No files yet.'),
            for (final t in files)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(str(t['fileName'])),
                subtitle: Text('${_size((t['sizeBytes'] as num?) ?? 0)} · from ${str(t['sender'])}${t['recipient'] == null ? ' to the class' : ''}'),
                trailing: t['status'] == 'offered' && t['recipientUserId'] == me
                    ? Wrap(spacing: 8, children: [
                        FilledButton(onPressed: () => _decide(t, true), child: Text('Accept', semanticsLabel: 'Accept ${str(t['fileName'])}')),
                        OutlinedButton(onPressed: () => _decide(t, false), child: Text('Decline', semanticsLabel: 'Decline ${str(t['fileName'])}')),
                        if (_classmates.contains(str(t['senderUserId'])))
                          TextButton(onPressed: () => _report(t), child: Text('Report', semanticsLabel: 'Report ${str(t['fileName'])}')),
                      ])
                    : t['status'] == 'accepted' && t['stored'] == true && t['senderUserId'] != me
                        ? Wrap(spacing: 8, children: [
                            OutlinedButton(onPressed: () => _open(t), child: Text('Open', semanticsLabel: 'Open ${str(t['fileName'])}')),
                            if (t['recipientUserId'] == me && _classmates.contains(str(t['senderUserId'])))
                              TextButton(onPressed: () => _report(t), child: Text('Report', semanticsLabel: 'Report ${str(t['fileName'])}')),
                          ])
                        : StatusChip(t['status'] == 'declined' ? 'absent' : 'expected',
                            text: {'declined': 'Declined', 'offered': 'Waiting', 'reported': 'Reported', 'accepted': 'Accepted'}[t['status']] ?? (t['stored'] == false ? 'No longer kept' : str(t['status']))),
              ),
          ]),
        ]),
      ),
    );
  }
}

class _Viewer extends StatelessWidget {
  const _Viewer({required this.name, required this.mime, required this.bytes});
  final String name, mime;
  final Uint8List bytes;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(name)),
        body: mime.startsWith('image/')
            ? InteractiveViewer(child: Center(child: Image.memory(bytes, semanticLabel: name)))
            : SingleChildScrollView(padding: const EdgeInsets.all(16), child: SelectableText(utf8.decode(bytes, allowMalformed: true))),
      );
}
