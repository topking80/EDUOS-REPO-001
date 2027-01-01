import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// I18N-01: the languages a school can choose for translated content (db/435).
const translationNames = {'es': 'Spanish', 'zh-Hans': 'Chinese (Simplified)', 'tl': 'Tagalog', 'vi': 'Vietnamese'};

/// I18N-01: a guardian's or pupil's own translation setup, as on the web. They
/// can turn it off and only the school turns it on. Nothing is translated yet,
/// and a setup that didn't load is never shown as off.
class TranslationCard extends StatefulWidget {
  const TranslationCard({super.key, required this.pupil});
  final bool pupil;

  @override
  State<TranslationCard> createState() => _TranslationCardState();
}

class _TranslationCardState extends State<TranslationCard> {
  List<Json>? _rows;
  bool _failed = false, _busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    if (!mounted) return;
    List<Json>? rows;
    try {
      rows = objs((await AppScope.read(context).api.get('/api/me/translation'))['data']);
    } catch (_) {
      // Said below: the rest of Account works without it.
    }
    if (!mounted) return;
    setState(() {
      _rows = rows;
      _failed = rows == null;
    });
  }

  Future<void> _turnOff(Json row) async {
    final sure = await confirm(context,
        title: widget.pupil ? 'Turn off translation?' : 'Turn off translation for ${str(row['student'])}?',
        text: 'Only the school can turn it back on.',
        action: 'Turn off');
    if (!sure || !mounted) return;
    setState(() => _busy = true);
    var message = 'Turned off.';
    try {
      await AppScope.read(context).api.post('/api/me/translation/${Uri.encodeComponent(str(row['studentId']))}/off', {});
    } catch (_) {
      message = "Couldn't confirm it. Check it before you try again.";
    }
    if (!mounted) return;
    toast(context, message);
    await _load();
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final rows = _rows ?? const <Json>[];
    if (!_failed && rows.isEmpty) return const SizedBox.shrink();
    return SectionCard(title: 'Translation', children: [
      const Text("Translation isn't available yet. To turn it on or change the language, send the school a message."),
      if (_failed) const Notice("Couldn't load your translation setup."),
      for (final r in rows)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text('${widget.pupil ? '' : '${str(r['student'])}: '}'
              '${boolean(r['enabled']) ? 'On, ${translationNames[str(r['language'])] ?? str(r['language'])}' : 'Off'}'),
          trailing: boolean(r['enabled'])
              ? TextButton(
                  onPressed: _busy ? null : () => _turnOff(r),
                  child: Text('Turn off', semanticsLabel: widget.pupil ? 'Turn off translation' : 'Turn off translation for ${str(r['student'])}'),
                )
              : null,
        ),
    ]);
  }
}
