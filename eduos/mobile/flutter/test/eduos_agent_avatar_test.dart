import 'package:eduos_mobile_branding/branding/eduos_agent_avatar.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:flutter_test/flutter_test.dart';

class _MissingRive extends CachingAssetBundle {
  @override
  Future<ByteData> load(String key) async {
    if (key.endsWith('.riv')) throw StateError(key);
    return rootBundle.load(key);
  }
}

Widget _host({required AssetBundle bundle, required Widget child}) =>
    DefaultAssetBundle(
      bundle: bundle,
      child: Directionality(
          textDirection: TextDirection.ltr, child: Center(child: child)),
    );

void main() {
  test('numbers stay within the authored input ranges', () {
    expect([-2.0, .4, 2.0].map(clampAgentIntensity), [0, .4, 1]);
    expect([-101.0, -4.0, 101.0].map(clampAgentLook), [-100, -4, 100]);
  });

  testWidgets('switching agents selects the matching fallback and label',
      (tester) async {
    final bundle = _MissingRive();
    final errors = <Object>[];
    for (final agent in EduOsAgentIdentity.values) {
      final elizabeth = agent == EduOsAgentIdentity.elizabeth;
      final spec = eduOsAgentSpecFor(agent);
      expect(
          spec.artboard, elizabeth ? eduOsElizabethArtboard : eduOsLeoArtboard);
      await tester.pumpWidget(_host(
        bundle: bundle,
        child: EduOsAgentAvatar(agent: agent, onAssetUnavailable: errors.add),
      ));
      await tester.pump();
      expect((errors.single as StateError).message, spec.asset);
      errors.clear();
      final svg = tester.widget<SvgPicture>(find.byType(SvgPicture));
      expect((svg.bytesLoader as SvgAssetLoader).assetName,
          elizabeth ? eduOsElizabethFallbackSvg : eduOsLeoFallbackSvg);
      expect(
          find.bySemanticsLabel(elizabeth
              ? 'Elizabeth, language analysis assistant'
              : 'Leo, instructional feedback assistant'),
          findsOneWidget);
    }
  });

  testWidgets('both motion preferences and backgrounding freeze the pulse',
      (tester) async {
    final bundle = _MissingRive();
    Future<void> show(MediaQueryData data) => tester.pumpWidget(
          _host(
              bundle: bundle,
              child: MediaQuery(
                data: data,
                child: const EduOsAgentAvatar(agent: EduOsAgentIdentity.leo),
              )),
        );
    double scale() => tester
        .widget<ScaleTransition>(find.byType(ScaleTransition))
        .scale
        .value;
    const tick = Duration(milliseconds: 300);
    await show(const MediaQueryData());
    await tester.pump(tick);
    expect(scale(), greaterThan(1));
    for (final data in const [
      MediaQueryData(disableAnimations: true),
      MediaQueryData(accessibleNavigation: true),
    ]) {
      await show(data);
      final paused = scale();
      await tester.pump(tick);
      expect(scale(), paused);
    }
    await show(const MediaQueryData());
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    final paused = scale();
    await tester.pump(tick);
    expect(scale(), paused);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    await tester.pump(tick);
    expect(scale(), isNot(paused));
  });

  testWidgets('rapid repeated actions expose the current state',
      (tester) async {
    final bundle = _MissingRive();
    var sequence = 0;
    for (final action in [
      EduOsAgentAction.activate,
      EduOsAgentAction.complete
    ]) {
      for (var i = 0; i < 2; i++) {
        await tester.pumpWidget(_host(
          bundle: bundle,
          child: EduOsAgentAvatar(
            agent: EduOsAgentIdentity.elizabeth,
            action: action,
            actionSequence: ++sequence,
            intensity: 3,
            lookX: -120,
            lookY: 120,
          ),
        ));
        final status =
            action == EduOsAgentAction.activate ? 'active' : 'complete';
        expect(
            find.bySemanticsLabel(
                'Elizabeth, language analysis assistant, $status'),
            findsOneWidget);
      }
    }
  });
}
