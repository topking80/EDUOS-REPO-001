import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../theme_picker.dart';
import '../widgets.dart';
import 'wellbeing_screens.dart';

/// Student app Phase E: who to ask, where help with work is, the school's
/// approved resources, and display settings that follow the student to every
/// device. Nothing here lets students message each other or anyone outside school.
class StudentHelpScreen extends StatelessWidget {
  const StudentHelpScreen({super.key});

  static Future<void> Function(Uri) opener = (u) => launchUrl(u, mode: LaunchMode.externalApplication);

  Widget _resource(Json r) {
    final source = obj(r['source']);
    final p = obj(r['provenance']);
    final url = Uri.tryParse(str(source['url']));
    final rights = Uri.tryParse(str(p['rightsUrl']));
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(str(r['title'])),
        subtitle: Text([
          if (source['name'] != p['source']) str(source['name']),
          if (p.isNotEmpty) ...[
            'Proposed by an agent source check, not a district approval',
            "${str(p['source'])} · Checked ${str(p['checked'])} · ${p['use'] == 'redistributable' ? 'Redistributable' : 'Link only'}",
            str(p['rights']),
          ],
        ].join('\n')),
        trailing: const Icon(Icons.open_in_new),
        onTap: url != null && url.scheme == 'https' && url.host.isNotEmpty ? () => opener(url) : null,
      ),
      if (rights != null && rights.scheme == 'https' && rights.host.isNotEmpty)
        TextButton(onPressed: () => opener(rights), child: const Text('Rights page')),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    Future<Map<String, Object?>?> optional(String path) async {
      try {
        return await app.api.get(path);
      } on ApiException catch (e) {
        if (e.isUnauthorized) rethrow;
        return null;
      }
    }

    return Loader<(List<Json>, List<Json>)>(
      load: () async {
        final r = await Future.wait([optional('/api/learning/courses'), optional('/api/resources')]);
        return (objs(obj(r[0]?['data'])['courses']), objs(r[1]?['data']).take(6).toList());
      },
      builder: (context, d, reload) {
        final (courses, resources) = d;
        final teachers = <String, String>{for (final c in courses) str(c['teacher_name']): str(c['title'])}..remove('');
        return ListView(padding: const EdgeInsets.all(16), children: [
          SectionCard(title: 'If you need help right now', children: [
            const Text('Tell a teacher, a counselor or any adult at school straight away.'),
            const Text('If someone is in danger, call 911.'),
            const SizedBox(height: 8),
            const Text('To talk to someone about how you\'re feeling, any time, call or text 988.'),
            Wrap(spacing: 8, children: [
              OutlinedButton(onPressed: () => opener(Uri.parse('tel:988')), child: const Text('Call 988')),
              OutlinedButton(onPressed: () => opener(Uri.parse('sms:988')), child: const Text('Text 988')),
            ]),
          ]),
          SectionCard(title: 'Talk to an adult at school', children: [
            for (final MapEntry(key: name, value: course) in teachers.entries) Text('$name · $course'),
            const Text('You can ask any of your teachers before or after class, or visit the school office or counselor.'),
            const SizedBox(height: 8),
            const CheckInButton(),
          ]),
          const SectionCard(title: 'Help with your work', children: [
            Text('Each assignment\'s page has your teacher\'s instructions. Open it from Courses.'),
            Text('Grades shows what\'s graded, what\'s waiting and your teacher\'s feedback.'),
            Notice('Christie only uses lessons your school approved and gives hints, not answers. Your teacher can read these chats.'),
          ]),
          SectionCard(title: 'School resources', children: [
            if (resources.isEmpty) const Text('Your school hasn\'t chosen digital resources yet.'),
            for (final r in resources) _resource(r),
          ]),
          const _RemindersCard(),
          const ThemePickerCard(),
          const _DisplayCard(),
          const Notice('There\'s no student-to-student messaging in EduOS. If anything here worries you, tell an adult at school.'),
        ]);
      },
    );
  }
}

/// db/188: schedule reminders, offered by the district and chosen by the learner.
class _RemindersCard extends StatefulWidget {
  const _RemindersCard();
  @override
  State<_RemindersCard> createState() => _RemindersCardState();
}

class _RemindersCardState extends State<_RemindersCard> {
  Json? _r;
  bool _busy = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_r == null) _load();
  }

  Future<void> _load() async {
    try {
      final r = obj((await AppScope.read(context).api.get('/api/schedule-reminders/me'))['data']);
      if (mounted) setState(() => _r = r);
    } on ApiException {
      // Not offered, offline or not a learner: the card stays hidden.
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = _r;
    if (r == null || r['offered'] != true) return const SizedBox.shrink();
    return SectionCard(title: 'Schedule reminders', children: [
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        title: const Text('Tell me when my classes change'),
        value: r['on'] == true,
        onChanged: _busy
            ? null
            : (v) async {
                setState(() => _busy = true);
                final messenger = ScaffoldMessenger.of(context);
                try {
                  final saved = obj((await AppScope.read(context).api.put('/api/schedule-reminders/me', {'on': v}))['data']);
                  if (mounted) setState(() => _r = saved);
                } on ApiException {
                  messenger.showSnackBar(const SnackBar(content: Text('Couldn\'t save that. Try again.')));
                } finally {
                  if (mounted) setState(() => _busy = false);
                }
              },
      ),
      Text('When a class is cancelled, moved or retimed, or there\'s a no-school or changed day, in the next week. '
          'Nothing goes to your phone between ${str(r['quietStart'])} and ${str(r['quietEnd'])}; you\'ll see it in Alerts.',
          style: Theme.of(context).textTheme.bodySmall),
    ]);
  }
}

class _DisplayCard extends StatefulWidget {
  const _DisplayCard();
  @override
  State<_DisplayCard> createState() => _DisplayCardState();
}

class _DisplayCardState extends State<_DisplayCard> {
  DisplayPrefs? _d;
  bool _saving = false;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    DisplayPrefs cur() => _d ?? app.brand?.display ?? const DisplayPrefs();
    final d = cur();
    // Each change starts from the latest choice, even between rebuilds.
    void set(DisplayPrefs Function(DisplayPrefs) f) => setState(() => _d = f(cur()));
    return SectionCard(title: 'Make EduOS easier to read', children: [
      const Text('Text size'),
      SegmentedButton<String>(
        segments: const [
          ButtonSegment(value: 'standard', label: Text('Standard')),
          ButtonSegment(value: 'large', label: Text('Large')),
          ButtonSegment(value: 'larger', label: Text('Larger')),
        ],
        selected: {d.textSize},
        onSelectionChanged: (s) => set((c) => c.copyWith(textSize: s.first)),
      ),
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        title: const Text('High contrast'),
        value: d.highContrast,
        onChanged: (v) => set((c) => c.copyWith(highContrast: v)),
      ),
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        title: const Text('Reduce motion'),
        value: d.reduceMotion,
        onChanged: (v) => set((c) => c.copyWith(reduceMotion: v)),
      ),
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        title: const Text('More space between lines and letters'),
        value: d.readingSpacing,
        onChanged: (v) => set((c) => c.copyWith(readingSpacing: v)),
      ),
      const Text('Saved with your account, so they follow you to every device. Your device\'s own settings are respected too.'),
      const SizedBox(height: 8),
      FilledButton(
        onPressed: _saving
            ? null
            : () async {
                setState(() => _saving = true);
                final messenger = ScaffoldMessenger.of(context);
                try {
                  await app.saveDisplay(cur());
                  messenger.showSnackBar(const SnackBar(content: Text('Saved.')));
                } on ApiException {
                  messenger.showSnackBar(const SnackBar(content: Text('Couldn\'t save your settings.')));
                } finally {
                  if (mounted) setState(() => _saving = false);
                }
              },
        child: const Text('Save settings'),
      ),
    ]);
  }
}
