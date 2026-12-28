import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// I18N-01: the person's language, as on the web. It stays hidden while English is the only one on offer.
class LanguageCard extends StatefulWidget {
  const LanguageCard({super.key});

  @override
  State<LanguageCard> createState() => _LanguageCardState();
}

class _LanguageCardState extends State<LanguageCard> {
  List<Json> _languages = const [];
  String _picked = '';
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    if (!mounted) return;
    final api = AppScope.read(context).api;
    try {
      final offered = obj((await api.get('/api/languages'))['data']);
      final mine = obj((await api.get('/api/me/language'))['data']);
      if (!mounted) return;
      setState(() {
        _languages = objs(offered['languages']);
        _picked = str(mine['language'], str(offered['base']));
      });
    } catch (_) {
      // Optional card: the rest of Account works without it.
    }
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    var message = 'Saved.';
    try {
      await AppScope.read(context).api.put('/api/me/language', {'language': _picked});
    } catch (_) {
      message = "Couldn't save your language.";
    }
    if (!mounted) return;
    setState(() => _saving = false);
    toast(context, message);
  }

  @override
  Widget build(BuildContext context) {
    if (_languages.length < 2) return const SizedBox.shrink();
    return SectionCard(title: 'Language', children: [
      const Text('Show EduOS in'),
      RadioGroup<String>(
        groupValue: _picked,
        onChanged: (v) => setState(() => _picked = v ?? _picked),
        child: Column(children: [
          for (final l in _languages)
            RadioListTile<String>(
              contentPadding: EdgeInsets.zero,
              value: str(l['tag']),
              title: Text(str(l['nativeName']), locale: Locale(str(l['tag']).split('-').first)),
              subtitle: str(l['nativeName']) == str(l['name']) ? null : Text(str(l['name'])),
            ),
        ]),
      ),
      Text('Safety and emergency messages use your language only when it has been fully reviewed. Otherwise they appear in English.',
          style: Theme.of(context).textTheme.bodySmall),
      const SizedBox(height: 8),
      FilledButton(onPressed: _saving ? null : _save, child: const Text('Save language')),
    ]);
  }
}
