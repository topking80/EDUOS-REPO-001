// UI-EDOS-THEMES-01 (L73): the palette the server allows is drawn and can be changed.
import 'dart:convert';

import 'package:eduos_mobile_branding/branding/eduos_brand_theme.dart';
import 'package:eduos_mobile_branding/branding/eduos_tokens.dart';
import 'package:eduos_mobile_branding/core/models.dart';
import 'package:eduos_mobile_branding/main.dart';
import 'package:eduos_mobile_branding/ui/widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'learner_screens_test.dart' show FakeServer, launch;

Map<String, Object?> branding({String theme = 'gold', String? forced, String appearance = 'dark'}) => {
      'data': {
        'school': {'name': 'Maple Elementary'},
        'branding': {'appAppearance': appearance},
        'preferences': {'selectedTheme': theme},
        'themePolicy': {'allowed': ['gold', 'midnight'], 'forced': forced},
      },
    };

double contrast(Color a, Color b) {
  final x = a.computeLuminance(), y = b.computeLuminance();
  return (x > y ? x + 0.05 : y + 0.05) / (x > y ? y + 0.05 : x + 0.05);
}

Future<ThemeData> openHelp(WidgetTester tester, FakeServer fake) async {
  await launch(tester, fake);
  await tester.tap(find.text('More'));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Help'));
  await tester.pumpAndSettle();
  await tester.scrollUntilVisible(find.text('EdOS theme'), 100);
  await tester.pumpAndSettle();
  return Theme.of(tester.element(find.text('EdOS theme')));
}

void main() {
  test('every palette keeps body and secondary text readable, with high contrast and without', () {
    for (final id in EduOsThemes.builtIn.keys) {
      for (final mode in Brightness.values) {
        for (final high in [false, true]) {
          final t = eduosTheme(Brand(themeId: id), brightness: mode, highContrast: high);
          final c = t.colorScheme;
          for (final bg in [t.scaffoldBackgroundColor, c.surfaceContainerLow, c.surfaceContainerHighest]) {
            expect(contrast(c.onSurface, bg), greaterThanOrEqualTo(4.5), reason: '$id $mode $high text');
            expect(contrast(c.onSurfaceVariant, bg), greaterThanOrEqualTo(4.5), reason: '$id $mode $high muted');
          }
        }
      }
    }
  });

  test('a school colour stays the primary seed and an unknown palette falls back to Gold', () {
    final t = eduosTheme(const Brand(themeId: 'neon', primaryHex: '#1f4e79'), brightness: Brightness.light);
    expect(t.scaffoldBackgroundColor, EduOsThemes.goldLight.background);
    expect(t.extension<EduOsBrandTheme>()!.primary, parseHex('#1f4e79'));
    expect(eduosTheme(const Brand(), brightness: Brightness.dark).scaffoldBackgroundColor, EduOsThemes.gold.background);
  });

  testWidgets('a pupil picks an allowed palette and it is applied once the server confirms it', (tester) async {
    Object? sent;
    final fake = FakeServer({
      'GET /api/branding/current': (_) => branding(),
      'PUT /api/me/preferences': (r) {
        sent = jsonDecode(r.body);
        return {'data': {'selectedTheme': 'midnight'}};
      },
    });
    final before = await openHelp(tester, fake);
    expect(before.scaffoldBackgroundColor, EduOsThemes.gold.background);
    await tester.tap(find.byType(DropdownButton<String>));
    await tester.pumpAndSettle();
    expect(find.text('EdOS Slate'), findsNothing, reason: 'the district did not allow it');
    await tester.tap(find.text('EdOS Midnight').last);
    await tester.pumpAndSettle();
    expect(sent, {'selectedTheme': 'midnight'});
    expect(Theme.of(tester.element(find.text('EdOS theme'))).scaffoldBackgroundColor, EduOsThemes.midnight.background);
    expect(find.text('Theme saved.'), findsOneWidget);
  });

  testWidgets('a refused change keeps the palette and says so', (tester) async {
    final fake = FakeServer({
      'GET /api/branding/current': (_) => branding(),
      'PUT /api/me/preferences': (_) => http.Response('{"error":"theme_forced"}', 403),
    });
    await openHelp(tester, fake);
    await tester.tap(find.byType(DropdownButton<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('EdOS Midnight').last);
    await tester.pumpAndSettle();
    expect(Theme.of(tester.element(find.text('EdOS theme'))).scaffoldBackgroundColor, EduOsThemes.gold.background);
    expect(find.text("Couldn't save the theme. Try again."), findsOneWidget);
  });

  testWidgets('a forced palette is shown and locked, in the light appearance the school chose', (tester) async {
    final fake = FakeServer({'GET /api/branding/current': (_) => branding(theme: 'midnight', forced: 'midnight', appearance: 'light')});
    final theme = await openHelp(tester, fake);
    expect(theme.scaffoldBackgroundColor, EduOsThemes.midnightLight.background);
    expect(tester.widget<DropdownButton<String>>(find.byType(DropdownButton<String>)).onChanged, isNull);
    expect(find.textContaining('Your district chooses the theme'), findsOneWidget);
  });

  testWidgets('a pale warning card stays readable on a dark palette', (tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: eduosTheme(const Brand(), brightness: Brightness.dark),
      home: const Scaffold(body: SectionCard(color: EduOsTokens.badBg, title: 'Held', children: [Text('Check the pick-up list')])),
    ));
    for (final words in ['Held', 'Check the pick-up list']) {
      final shown = tester.widget<RichText>(find.descendant(of: find.text(words), matching: find.byType(RichText)));
      expect(contrast(shown.text.style!.color!, EduOsTokens.badBg), greaterThanOrEqualTo(4.5), reason: words);
    }
  });
  testWidgets('the picker fits a phone with every display setting on', (tester) async {
    final all = branding();
    (all['data'] as Map<String, Object?>)['preferences'] = {
      'selectedTheme': 'midnight', 'theme': 'high_contrast', 'textSize': 'larger', 'readingSpacing': true, 'reduceMotion': true,
    };
    await openHelp(tester, FakeServer({'GET /api/branding/current': (_) => all}));
    tester.view.physicalSize = const Size(390, 844);
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.byType(DropdownButton<String>), 100);
    expect(tester.takeException(), isNull);
    expect(tester.getSize(find.byType(DropdownButton<String>)).height, greaterThanOrEqualTo(44));
  });

}
