import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'student_help_screen.dart';

const _moods = {'great': 'Great', 'good': 'Good', 'okay': 'Okay', 'low': 'Low', 'struggling': 'Struggling'};
const _needs = {
  'talk_to_someone': 'I\'d like to talk to someone',
  'friends': 'Friends',
  'schoolwork': 'Schoolwork',
  'home': 'Home',
  'sleep': 'Sleep',
  'food': 'Food',
  'safety': 'I don\'t feel safe',
  'other': 'Something else',
};

void _open(BuildContext context, Widget screen) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => screen));

/// The 988 card. The server writes the words, and says someone at school was
/// told only when someone was.
class CrisisCard extends StatelessWidget {
  const CrisisCard(this.crisis, {super.key});
  final Json crisis;

  @override
  Widget build(BuildContext context) => Semantics(
        liveRegion: true,
        container: true,
        child: SectionCard(title: str(crisis['title']), children: [
          for (final line in crisis['lines'] is List ? crisis['lines'] as List : const [])
            Padding(padding: const EdgeInsets.only(bottom: 8), child: Text('$line')),
          Wrap(spacing: 8, children: [
            FilledButton(onPressed: () => StudentHelpScreen.opener(Uri.parse('tel:988')), child: const Text('Call 988')),
            OutlinedButton(onPressed: () => StudentHelpScreen.opener(Uri.parse('sms:988')), child: const Text('Text 988')),
          ]),
        ]),
      );
}

/// The learner's way in, on Help. A TV is a shared screen, so it isn't offered there.
class CheckInButton extends StatelessWidget {
  const CheckInButton({super.key});

  @override
  Widget build(BuildContext context) => AppScope.read(context).isTv
      ? const SizedBox.shrink()
      : OutlinedButton(onPressed: () => _open(context, const CheckInScreen()), child: const Text('Check in with a counselor'));
}

/// A learner's check-in (GET /api/wellbeing/status, POST /api/wellbeing/checkins).
/// It is never queued offline: the learner must know whether it reached anyone.
class CheckInScreen extends StatefulWidget {
  const CheckInScreen({super.key});

  @override
  State<CheckInScreen> createState() => _CheckInScreenState();
}

class _CheckInScreenState extends State<CheckInScreen> {
  final _note = TextEditingController();
  final _chosen = <String>{};
  String? _mood;
  bool _busy = false;
  Widget? _answer;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _send(Json status, Future<void> Function() reload) async {
    if (_mood == null) return toast(context, 'Pick how you\'re feeling.');
    setState(() => _busy = true);
    try {
      final r = obj((await AppScope.read(context).api.post('/api/wellbeing/checkins',
              {'mood': _mood, 'needs': _chosen.toList(), 'note': _note.text.trim().isEmpty ? null : _note.text.trim()}))
          .data);
      if (!mounted) return;
      setState(() {
        _answer = r['crisis'] == true ? CrisisCard(obj(r['response'])) : Semantics(liveRegion: true, child: Notice(str(r['message'])));
        _note.clear();
        _chosen.clear();
        _mood = null;
      });
      await reload();
    } on ApiException {
      // Nothing reached the school, so 988 has to be on the screen, and the words stay to send again.
      if (mounted) {
        setState(() => _answer = Column(children: [
              Semantics(
                liveRegion: true,
                child: const Notice('Couldn\'t send, so nobody at school has seen this. Please talk to an adult at school.'),
              ),
              CrisisCard(obj(status['crisis'])),
            ]));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Check in')),
        body: Loader<Json>(
          load: () async => obj((await AppScope.read(context).api.get('/api/wellbeing/status'))['data']),
          builder: (context, s, reload) {
            final recent = objs(s['recent']);
            List<String> words(String key) => [for (final x in s[key] is List ? s[key] as List : const []) '$x'];
            if (s['allowed'] != true) {
              return ListView(padding: const EdgeInsets.all(16), children: [
                const SectionCard(children: [
                  Text('Check-ins aren\'t turned on for you. Your family can opt you in from their EduOS app.'),
                  SizedBox(height: 8),
                  Text('You can always talk to a counselor or any adult you trust at school.'),
                ]),
                CrisisCard(obj(s['crisis'])),
              ]);
            }
            return ListView(padding: const EdgeInsets.all(16), children: [
              if (_answer != null) _answer!,
              SectionCard(title: 'How are you feeling today?', children: [
                Wrap(spacing: 8, children: [
                  for (final m in words('moods'))
                    ChoiceChip(label: Text(_moods[m] ?? m), selected: _mood == m, onSelected: _busy ? null : (_) => setState(() => _mood = m)),
                ]),
                const SizedBox(height: 16),
                Text('Anything on your mind?', style: Theme.of(context).textTheme.titleSmall),
                for (final n in words('needs'))
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    title: Text(_needs[n] ?? n),
                    value: _chosen.contains(n),
                    onChanged: _busy ? null : (on) => setState(() => on == true ? _chosen.add(n) : _chosen.remove(n)),
                  ),
                TextField(
                  controller: _note,
                  maxLength: 500,
                  minLines: 2,
                  maxLines: 5,
                  decoration: const InputDecoration(labelText: 'Anything you want a counselor to know (optional)'),
                ),
                FilledButton(onPressed: _busy ? null : () => _send(s, reload), child: const Text('Send to a counselor')),
                Notice(str(s['privacy'])),
              ]),
              if (recent.isNotEmpty)
                SectionCard(title: 'Recent', children: [
                  for (final c in recent)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text('${_moods[c['mood']] ?? str(c['mood'])} · ${fmtDay(date(c['at']))}'),
                      subtitle: Text(c['seen'] == true ? 'A counselor saw it' : 'Sent'),
                    ),
                ]),
            ]);
          },
        ),
      );
}

/// The counselor's way in, above Student support, so it stays there even when that list can't load.
class WellbeingEntry extends StatelessWidget {
  const WellbeingEntry({super.key});

  @override
  Widget build(BuildContext context) => ListTile(
        leading: const Icon(Icons.favorite_border),
        title: const Text('Well-being', style: TextStyle(fontWeight: FontWeight.w600)),
        subtitle: const Text('Crisis alerts and check-ins for your school'),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => _open(context, const WellbeingQueueScreen()),
      );
}

/// Opens the counselor's list from a well-being notice; null for anyone else, and on a TV.
VoidCallback? openWellbeing(BuildContext context, String kind) {
  final app = AppScope.read(context);
  return kind == 'wellbeing' && app.me?.role == 'counselor' && !app.isTv ? () => _open(context, const WellbeingQueueScreen()) : null;
}

/// The school's crisis alerts and check-ins (GET /api/wellbeing/queue). The
/// server's order stands: two plain buckets, oldest first, no scores.
class WellbeingQueueScreen extends StatefulWidget {
  const WellbeingQueueScreen({super.key});

  @override
  State<WellbeingQueueScreen> createState() => _WellbeingQueueScreenState();
}

class _WellbeingQueueScreenState extends State<WellbeingQueueScreen> {
  bool _busy = false;

  Future<void> _post(String path, Map<String, Object?> body, Future<void> Function() reload, {String? done, required String Function(ApiException) failed}) async {
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (mounted && done != null) toast(context, done);
    } on ApiException catch (e) {
      if (mounted) toast(context, failed(e));
    }
    if (!mounted) return;
    // Either way, show what the school's list says now: a colleague may have taken it.
    await reload();
    if (mounted) setState(() => _busy = false);
  }

  Widget _checkin(Json c, Future<void> Function() reload) {
    final student = obj(c['student']), closed = c['status'] == 'closed';
    final needs = [for (final n in c['needs'] is List ? c['needs'] as List : const []) _needs[n] ?? '$n'];
    Widget act(String action, String label) => TextButton(
          onPressed: _busy
              ? null
              : () => _post('/api/wellbeing/checkins/${Uri.encodeComponent(str(c['id']))}/actions', {'action': action}, reload,
                  failed: (_) => 'Couldn\'t save that. Try again.'),
          child: Text(label, semanticsLabel: '$label: ${str(student['name'])}'),
        );
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text([str(student['name']), if (student['grade'] != null) 'grade ${str(student['grade'])}'].join(' · '), style: const TextStyle(fontWeight: FontWeight.w600)),
      Text([_moods[c['mood']] ?? str(c['mood']), if (needs.isNotEmpty) needs.join(', '), ago(date(c['createdAt']))].join(' · ')),
      if (strOrNull(c['note']) != null) Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Text(str(c['note']))),
      Wrap(spacing: 6, runSpacing: 6, children: [
        if (c['crisis'] == true) const StatusChip('absent', text: 'Crisis words'),
        StatusChip('expected', text: strOrNull(c['assignedTo']) == null ? str(c['status']).replaceAll('_', ' ') : 'With ${str(c['assignedTo'])}'),
      ]),
      Wrap(children: [
        act('seen', 'Seen'),
        act('assigned', 'I\'ll take it'),
        act('met_with_student', 'Met'),
        act('contacted_family', 'Called family'),
        closed ? act('reopened', 'Reopen') : act('closed', 'Close'),
      ]),
      const Divider(),
    ]);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Well-being')),
        body: Loader<Json>(
          load: () async => obj((await AppScope.read(context).api.get('/api/wellbeing/queue'))['data']),
          builder: (context, q, reload) => ListView(padding: const EdgeInsets.all(16), children: [
            for (final a in objs(q['alerts']))
              Semantics(
                container: true,
                child: SectionCard(title: 'Crisis words: ${str(obj(a['student'])['name'])}', children: [
                  Text('${a['source'] == 'christie' ? 'In a Christie chat' : 'In a check-in'} · ${ago(date(a['at']))}. Find the student now.'),
                  const SizedBox(height: 8),
                  FilledButton(
                    onPressed: _busy
                        ? null
                        : () => _post('/api/wellbeing/alerts/${Uri.encodeComponent(str(a['id']))}/ack', const {}, reload,
                            done: 'Acknowledged',
                            failed: (e) => e.status == 404 ? 'Another counselor already took this one.' : 'Couldn\'t record it. Try again, and find the student now.'),
                    child: Text('I\'m on it', semanticsLabel: 'I\'m on it: ${str(obj(a['student'])['name'])}'),
                  ),
                ]),
              ),
            for (final (key, title, none) in [('now', 'Needs a person now', 'No one right now.'), ('today', 'Today', 'Nothing waiting.')])
              SectionCard(title: title, children: [
                if (objs(q[key]).isEmpty) EmptyState(none),
                for (final c in objs(q[key])) _checkin(c, reload),
              ]),
            if (objs(q['closed']).isNotEmpty)
              SectionCard(title: 'Closed in the last week', children: [for (final c in objs(q['closed'])) _checkin(c, reload)]),
            Notice(str(q['rule'])),
          ]),
        ),
      );
}
