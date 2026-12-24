import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:eduos_mobile_branding/branding/eduos_roster_character.dart';
import 'package:rive/rive.dart' hide Image;

class TestAssetBundle extends CachingAssetBundle {
  final Map<String, ByteData> _assets = {};
  void addAsset(String key, ByteData data) { _assets[key] = data; }
  @override
  Future<ByteData> load(String key) async {
    if (_assets.containsKey(key)) return _assets[key]!;
    return rootBundle.load(key);
  }
}

void main() {
  final samplesMissing = !Directory('/workspace/rive-roster-work/firstgen_riv/').existsSync();
  final nativeMissing = Platform.isLinux && !File('shared_lib/build/bin/debug/librive_text.so').existsSync();
  final String? riveSkip = samplesMissing || nativeMissing ? 'needs local first-generation .riv samples and the Rive native text library' : null;

  setUpAll(() async { if (!samplesMissing && !nativeMissing) await RiveFile.initialize(); });

  test('Roster characters metadata and names', () {
    const expectedNames = ['Anna','Aurora','Bia','Castle','Christie','David','EDEN','Edison','Elizabeth','Helios','Help-Desk','Juan','Leo','Plato','Rue','Vulcan'];
    final names = EduOsRosterCharacter.values.map((e) => e.displayName).toList();
    expect(names, expectedNames);
  });

  testWidgets('Label checks', (WidgetTester tester) async {
    await tester.pumpWidget(const MaterialApp(home: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, action: EduOsRosterAction.greet)));
    expect(find.bySemanticsLabel('Anna, greeting'), findsOneWidget);
    await tester.pumpWidget(const MaterialApp(home: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, action: EduOsRosterAction.reviewReady)));
    expect(find.bySemanticsLabel('Anna, ready for human review'), findsOneWidget);
    await tester.pumpWidget(const MaterialApp(home: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, semanticLabel: 'Helper', action: EduOsRosterAction.greet)));
    expect(find.bySemanticsLabel('Helper, greeting'), findsOneWidget);
  });

  testWidgets('.riv absent -> still Image shown and onAssetUnavailable called', (WidgetTester tester) async {
    bool unavailable = false;
    await tester.pumpWidget(MaterialApp(home: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, onAssetUnavailable: () => unavailable = true)));
    await tester.pumpAndSettle();
    expect(find.byType(Image), findsOneWidget);
    expect(unavailable, isTrue);
  });

  test('Real files check', skip: riveSkip, () async {
    final dir = Directory('/workspace/rive-roster-work/firstgen_riv/');
    final files = dir.listSync().whereType<File>();
    for (final file in files) {
      final bytes = await file.readAsBytes();
      final riveFile = RiveFile.import(ByteData.view(bytes.buffer));
      final character = EduOsRosterCharacter.values.firstWhere((e) => e.rivAssetPath.endsWith(file.path.split('/').last));
      final artboard = riveFile.artboardByName(character.artboardName);
      expect(artboard, isNotNull);
      final animations = artboard!.animations.whereType<LinearAnimation>().toList();
      expect(animations.length, 18);
      final expectedDurations = [120, 60, 72, 60, 120, 60, 120, 60, 120, 60, 90, 60, 60, 60, 72, 60, 78, 60];
      for (int i = 0; i < animations.length; i++) {
        expect((animations[i].duration / animations[i].fps * 60).round(), expectedDurations[i]);
      }
    }
  });

  testWidgets('Native Rive load failure -> still Image shown and onAssetUnavailable called', (WidgetTester tester) async {
    final bundle = TestAssetBundle();
    bundle.addAsset('assets/branding/eduos_roster_anna.riv', ByteData(16)); // 16 zero bytes (garbage)
    
    bool unavailable = false;
    await tester.pumpWidget(DefaultAssetBundle(bundle: bundle, child: MaterialApp(home: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, onAssetUnavailable: () => unavailable = true))));
    await tester.pumpAndSettle();
    
    expect(tester.takeException(), isNull);
    expect(find.byType(Image), findsOneWidget);
    expect(find.byType(Rive), findsNothing);
    expect(unavailable, isTrue);
  });

  test('All stills load', () async {
    for (final character in EduOsRosterCharacter.values) {
      final data = await rootBundle.load(character.webpAssetPath);
      expect(data.lengthInBytes, greaterThan(0));
    }
  });

  testWidgets('Widget with real Rive', skip: riveSkip != null, (WidgetTester tester) async {
    final file = File('/workspace/rive-roster-work/firstgen_riv/eduos_roster_anna.riv');
    final bytes = await tester.runAsync(() => file.readAsBytes());
    final bundle = TestAssetBundle();
    bundle.addAsset('assets/branding/eduos_roster_anna.riv', ByteData.view(bytes!.buffer));
    
    await tester.pumpWidget(DefaultAssetBundle(bundle: bundle, child: const MaterialApp(home: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, action: EduOsRosterAction.greet))));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.byType(Rive), findsOneWidget);
    final artboard = tester.widget<Rive>(find.byType(Rive)).artboard;
    
    await tester.pumpWidget(DefaultAssetBundle(bundle: bundle, child: const MaterialApp(home: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, action: EduOsRosterAction.reviewReady))));
    expect(find.byType(Rive), findsOneWidget);
    expect(identical(tester.widget<Rive>(find.byType(Rive)).artboard, artboard), isTrue);
    await tester.pump(const Duration(milliseconds: 100));
    
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await tester.pump();
    await tester.pumpWidget(DefaultAssetBundle(bundle: bundle, child: const MaterialApp(home: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, action: EduOsRosterAction.work))));
    expect(artboard.isPlaying, isFalse);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    expect(artboard.isPlaying, isTrue);
    await tester.pump(const Duration(milliseconds: 100));
    
    // Test animations disable
    await tester.pumpWidget(DefaultAssetBundle(bundle: bundle, child: const MaterialApp(home: MediaQuery(data: MediaQueryData(disableAnimations: true), child: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, action: EduOsRosterAction.greet)))));
    await tester.pump(const Duration(milliseconds: 100));
    
    await tester.pumpWidget(const SizedBox());
  }, timeout: const Timeout(Duration(seconds: 30)));
}
