import 'dart:async';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:eduos_mobile_branding/branding/eduos_roster_character.dart';
import 'package:rive/rive.dart' hide Image;

class TestAssetBundle extends CachingAssetBundle {
  final Map<String, ByteData> _assets = {};
  final bool omitRive;
  TestAssetBundle({this.omitRive = false});
  void addAsset(String key, ByteData data) { _assets[key] = data; }
  @override
  Future<ByteData> load(String key) async {
    if (_assets.containsKey(key)) return _assets[key]!;
    if (omitRive && key.endsWith('.riv')) throw FlutterError('Fixture omits $key');
    return rootBundle.load(key);
  }
}

class DeferredRiveBundle extends TestAssetBundle {
  final Completer<ByteData> rive = Completer<ByteData>();

  @override
  Future<ByteData> load(String key) {
    if (key.endsWith('.riv')) return rive.future;
    return super.load(key);
  }
}

void main() {
  final nativeMissing = Platform.isLinux && !File('shared_lib/build/bin/debug/librive_text.so').existsSync();
  final String? riveSkip = nativeMissing ? 'needs the Rive native text library' : null;

  setUpAll(() async {
    if (Platform.environment['EDUOS_REQUIRE_RIVE_NATIVE'] == '1') {
      expect(nativeMissing, isFalse,
          reason: 'UI-03 native import/playback tests must run on hosted Linux');
    }
    if (!nativeMissing) await RiveFile.initialize();
  });

  test('Roster characters metadata and names', () {
    const expectedNames = ['Anna','Aurora','Bia','Castle','Christie','David','EDEN','Edison','Elizabeth','Helios','Help-Desk','Juan','Leo','Plato','Rue','Vulcan'];
    final names = EduOsRosterCharacter.values.map((e) => e.displayName).toList();
    expect(names, expectedNames);
  });

  testWidgets('Label checks', (WidgetTester tester) async {
    await tester.pumpWidget(DefaultAssetBundle(bundle: TestAssetBundle(omitRive: true), child: const MaterialApp(home: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, action: EduOsRosterAction.greet))));
    expect(find.bySemanticsLabel('Anna, greeting'), findsOneWidget);
    await tester.pumpWidget(DefaultAssetBundle(bundle: TestAssetBundle(omitRive: true), child: const MaterialApp(home: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, action: EduOsRosterAction.reviewReady))));
    expect(find.bySemanticsLabel('Anna, ready for human review'), findsOneWidget);
    await tester.pumpWidget(DefaultAssetBundle(bundle: TestAssetBundle(omitRive: true), child: const MaterialApp(home: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, semanticLabel: 'Helper', action: EduOsRosterAction.greet))));
    expect(find.bySemanticsLabel('Helper, greeting'), findsOneWidget);
  });

  testWidgets('.riv absent -> still Image shown and onAssetUnavailable called', (WidgetTester tester) async {
    bool unavailable = false;
    await tester.pumpWidget(DefaultAssetBundle(bundle: TestAssetBundle(omitRive: true), child: MaterialApp(home: EduOsRosterCharacterView(character: EduOsRosterCharacter.anna, onAssetUnavailable: () => unavailable = true))));
    await tester.pumpAndSettle();
    expect(find.byType(Image), findsOneWidget);
    expect(unavailable, isTrue);
  });

  test('Real files check', skip: riveSkip, () async {
    for (final character in EduOsRosterCharacter.values) {
      final bytes = await rootBundle.load(character.rivAssetPath);
      final riveFile = RiveFile.import(bytes, loadCdnAssets: false);
      final artboard = riveFile.artboardByName(character.artboardName);
      expect(artboard, isNotNull);
      final animations = artboard!.animations.whereType<LinearAnimation>().toList();
      expect(animations.length, 20);
      final expectedDurations = [120, 60, 72, 60, 120, 60, 120, 60, 120, 60, 90, 60, 60, 60, 72, 60, 78, 60, 420, 60];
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

  for (final failure in ['missing', 'corrupt', 'wrong artboard']) {
    testWidgets('Replacement Rive bundle: $failure shows still immediately',
        skip: riveSkip != null, (WidgetTester tester) async {
      final character = EduOsRosterCharacter.anna;
      final bytes = (await tester.runAsync(() => rootBundle.load(character.rivAssetPath)))!;
      final wrongBytes = await tester.runAsync(() => rootBundle.load(EduOsRosterCharacter.aurora.rivAssetPath));
      final valid = TestAssetBundle()..addAsset(character.rivAssetPath, bytes);
      final replacement = DeferredRiveBundle();
      var unavailable = 0;

      Widget view(AssetBundle bundle) => DefaultAssetBundle(
        bundle: bundle,
        child: MaterialApp(home: EduOsRosterCharacterView(
          character: character,
          action: EduOsRosterAction.greet,
          onAssetUnavailable: () => unavailable++,
        )),
      );

      await tester.pumpWidget(view(valid));
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.byType(Rive), findsOneWidget);

      await tester.pumpWidget(view(replacement));
      expect(find.byType(Rive), findsOneWidget);
      if (failure == 'missing') {
        replacement.rive.completeError(FlutterError('Fixture omits Rive'));
      } else {
        replacement.rive.complete(failure == 'corrupt' ? ByteData(16) : wrongBytes!);
      }
      await tester.pump();
      await tester.pump();
      expect(tester.takeException(), isNull);
      expect(find.byType(Rive), findsNothing);
      expect(find.byType(Image), findsOneWidget);
      expect(find.bySemanticsLabel('Anna, greeting'), findsOneWidget);
      expect(unavailable, 1);

      await tester.pumpWidget(view(valid));
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.byType(Rive), findsOneWidget);
      expect(unavailable, 1);
      await tester.pumpWidget(const SizedBox());
    });
  }

  testWidgets('Late failed bundle does not replace a newer valid Rive',
      skip: riveSkip != null, (WidgetTester tester) async {
    final character = EduOsRosterCharacter.anna;
    final bytes = (await tester.runAsync(() => rootBundle.load(character.rivAssetPath)))!;
    final old = TestAssetBundle()..addAsset(character.rivAssetPath, bytes);
    final delayed = DeferredRiveBundle();
    final latest = TestAssetBundle()..addAsset(character.rivAssetPath, bytes);
    var unavailable = 0;

    Widget view(AssetBundle bundle) => DefaultAssetBundle(
      bundle: bundle,
      child: MaterialApp(home: EduOsRosterCharacterView(
        character: character,
        onAssetUnavailable: () => unavailable++,
      )),
    );

    await tester.pumpWidget(view(old));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.byType(Rive), findsOneWidget);
    await tester.pumpWidget(view(delayed));
    await tester.pumpWidget(view(latest));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.byType(Rive), findsOneWidget);
    final artboard = tester.widget<Rive>(find.byType(Rive)).artboard;
    delayed.rive.completeError(FlutterError('Superseded fixture'));
    await tester.pump();
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(identical(tester.widget<Rive>(find.byType(Rive)).artboard, artboard), isTrue);
    expect(unavailable, 0);
    await tester.pumpWidget(const SizedBox());
  });

  test('All runtime assets are bundled with a RIVE header', () async {
    for (final character in EduOsRosterCharacter.values) {
      final data = await rootBundle.load(character.rivAssetPath);
      expect(data.lengthInBytes, greaterThan(4));
      expect(String.fromCharCodes(data.buffer.asUint8List(data.offsetInBytes, 4)), 'RIVE');
    }
  });

  test('All stills load', () async {
    for (final character in EduOsRosterCharacter.values) {
      final data = await rootBundle.load(character.webpAssetPath);
      expect(data.lengthInBytes, greaterThan(0));
    }
  });

  testWidgets('Widget with real Rive', skip: riveSkip != null, (WidgetTester tester) async {
    final bytes = await tester.runAsync(() => rootBundle.load(EduOsRosterCharacter.anna.rivAssetPath));
    final bundle = TestAssetBundle();
    bundle.addAsset('assets/branding/eduos_roster_anna.riv', bytes!);
    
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
