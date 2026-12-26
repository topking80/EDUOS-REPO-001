import 'package:flutter/material.dart';

import '../app/app_scope.dart';
import '../core/api_client.dart';
import 'widgets.dart';

const _names = {'gold': 'EdOS Gold', 'classic': 'EdOS Classic', 'midnight': 'EdOS Midnight', 'slate': 'EdOS Slate'};

/// UI-EDOS-THEMES-01: the person's own palette, among those the district allows.
class ThemePickerCard extends StatefulWidget {
  const ThemePickerCard({super.key});
  @override
  State<ThemePickerCard> createState() => _ThemePickerCardState();
}

class _ThemePickerCardState extends State<ThemePickerCard> {
  bool _saving = false;

  Future<void> _save(String id) async {
    final app = AppScope.read(context);
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _saving = true);
    var saved = false;
    try {
      saved = await app.saveTheme(id);
    } on ApiException {
      // Reported below.
    } finally {
      if (mounted) setState(() => _saving = false);
    }
    messenger.showSnackBar(SnackBar(content: Text(saved ? 'Theme saved.' : "Couldn't save the theme. Try again.")));
  }

  @override
  Widget build(BuildContext context) {
    final brand = AppScope.of(context).brand;
    final allowed = brand?.allowedThemes.where(_names.containsKey).toList() ?? const <String>[];
    if (brand == null || !allowed.contains(brand.themeId)) return const SizedBox.shrink();
    return SectionCard(title: 'EdOS theme', children: [
      Text(brand.themeForced
          ? 'Your district chooses the theme. Accessibility settings still apply.'
          : "Choose a district-approved palette. Your school's colours and accessibility settings still apply."),
      const SizedBox(height: 8),
      InputDecorator(
        decoration: const InputDecoration(labelText: 'Colour palette'),
        child: DropdownButtonHideUnderline(
          child: DropdownButton<String>(
            isExpanded: true,
            value: brand.themeId,
            items: [for (final id in allowed) DropdownMenuItem(value: id, child: Text(_names[id]!))],
            onChanged: brand.themeForced || _saving ? null : (id) => id == null || id == brand.themeId ? null : _save(id),
          ),
        ),
      ),
    ]);
  }
}
