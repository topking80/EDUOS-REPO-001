import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'app/app_controller.dart';
import 'app/app_scope.dart';
import 'core/device_profile.dart';
import 'core/models.dart';
import 'branding/eduos_brand_theme.dart';
import 'branding/eduos_tokens.dart';
import 'ui/device_sign_in_screen.dart';
import 'ui/lock_screen.dart';
import 'ui/shell.dart';
import 'ui/sign_in_screen.dart';
import 'ui/viewer_home_screen.dart';

void main(List<String> args) {
  WidgetsFlutterBinding.ensureInitialized();
  final controller = AppController(device: DeviceProfile.fromLaunch(args))..start();
  runApp(EduOsApp(controller: controller));
}

/// Parses a #rrggbb school colour from the branding API.
Color? parseHex(String? hex) {
  final m = RegExp(r'^#?([0-9a-fA-F]{6})$').firstMatch(hex ?? '');
  return m == null ? null : Color(0xFF000000 | int.parse(m.group(1)!, radix: 16));
}

class EduOsApp extends StatelessWidget {
  const EduOsApp({super.key, required this.controller});

  final AppController controller;

  @override
  Widget build(BuildContext context) {
    return AppScope(
      controller: controller,
      child: ListenableBuilder(
        listenable: controller,
        builder: (context, _) {
          final tv = controller.isTv;
          final display = controller.brand?.display ?? const DisplayPrefs();
          ThemeData themed(Brightness brightness, {bool highContrast = false}) =>
              eduosTheme(controller.brand, brightness: brightness, highContrast: highContrast || display.highContrast, tv: tv);
          return MaterialApp(
            // Locks are a navigation boundary, not just a replacement home.
            // Drop pushed screens and dialogs immediately on lock/unlock.
            key: ValueKey(controller.locked),
            title: 'EduOS',
            debugShowCheckedModeBanner: false,
            // TV remotes: OK / select and game-pad A press the focused control.
            shortcuts: tv ? tvShortcuts : null,
            theme: themed(Brightness.light),
            darkTheme: themed(Brightness.dark),
            highContrastTheme: themed(Brightness.light, highContrast: true),
            highContrastDarkTheme: themed(Brightness.dark, highContrast: true),
            themeMode: switch (controller.brand?.appearance) { 'dark' => ThemeMode.dark, 'device' => ThemeMode.system, _ => ThemeMode.light },
            builder: (context, child) {
              // TV: larger text. Everyone: their own display settings, on top of the device's.
              final mq = MediaQuery.of(context);
              final scale = (tv ? 1.25 : 1.0) * display.textScale;
              return ActivityWatcher(
                controller: controller,
                child: MediaQuery(
                  data: mq.copyWith(
                    textScaler: scale == 1.0 ? mq.textScaler : TextScaler.linear(mq.textScaler.scale(1.0) * scale),
                    highContrast: mq.highContrast || display.highContrast,
                    disableAnimations: mq.disableAnimations || display.reduceMotion,
                  ),
                  child: child ?? const SizedBox.shrink(),
                ),
              );
            },
            home: switch (controller.stage) {
              AppStage.starting => const Scaffold(body: Center(child: CircularProgressIndicator())),
              AppStage.needsServer => const ServerSetupScreen(),
              AppStage.signedOut when controller.device.usesDeviceSignIn => const DeviceSignInScreen(),
              AppStage.signedOut || AppStage.offline => const SignInScreen(),
              AppStage.signedIn when controller.locked => const LockScreen(),
              AppStage.signedIn when controller.isViewer => const ViewerHomeScreen(),
              AppStage.signedIn => const Shell(),
            },
          );
        },
      ),
    );
  }
}

/// The person's built-in palette (surfaces and text) with the school's colours
/// (primary and accent), matching the web app.
ThemeData eduosTheme(Brand? brand, {required Brightness brightness, bool highContrast = false, bool tv = false}) {
  final palettes = brightness == Brightness.dark ? EduOsThemes.builtIn : EduOsThemes.builtInLight;
  final p = palettes[brand?.themeId] ?? palettes[EduOsThemes.defaultThemeId]!;
  final colors = EduOsBrandTheme(
    primary: parseHex(brand?.primaryHex) ?? p.primary,
    accent: parseHex(brand?.accentHex) ?? p.accent,
    secondary: p.accent,
    surface: p.background,
    ink: p.text,
  );
  // High contrast: secondary text becomes body text, and faint lines become muted ones.
  final muted = highContrast ? p.text : p.muted;
  final line = highContrast ? p.muted : p.line;
  final scheme = ColorScheme.fromSeed(seedColor: colors.primary, brightness: brightness, contrastLevel: highContrast ? 1.0 : 0.0).copyWith(
    surface: p.background,
    onSurface: p.text,
    onSurfaceVariant: muted,
    surfaceContainerLowest: p.surface,
    surfaceContainerLow: p.surface,
    surfaceContainer: p.surface,
    surfaceContainerHigh: p.surface2,
    surfaceContainerHighest: p.surface2,
    outline: p.muted,
    outlineVariant: line,
    error: p.danger,
    onError: p.background,
  );
  return readingSpaced(ThemeData(
    colorScheme: scheme,
    scaffoldBackgroundColor: p.background,
    extensions: [colors],
    useMaterial3: true,
    // 10-foot UI: roomier controls and a strong focus highlight.
    visualDensity: tv ? VisualDensity.comfortable : null,
    focusColor: tv ? scheme.primary.withValues(alpha: 0.28) : null,
  ), brand?.display.readingSpacing ?? false);
}

/// Remote-control keys on Android TV / Fire TV, on top of Flutter's defaults.
final tvShortcuts = <ShortcutActivator, Intent>{
  ...WidgetsApp.defaultShortcuts,
  const SingleActivator(LogicalKeyboardKey.select): const ActivateIntent(),
  const SingleActivator(LogicalKeyboardKey.gameButtonA): const ActivateIntent(),
  const SingleActivator(LogicalKeyboardKey.mediaPlayPause): const ActivateIntent(),
};

/// Feeds taps, clicks and key presses to the screen-lock idle timer, and
/// locks when the app goes to the background (if a PIN is set).
class ActivityWatcher extends StatefulWidget {
  const ActivityWatcher({super.key, required this.controller, required this.child});
  final AppController controller;
  final Widget child;

  @override
  State<ActivityWatcher> createState() => _ActivityWatcherState();
}

class _ActivityWatcherState extends State<ActivityWatcher> with WidgetsBindingObserver {
  bool _onKey(KeyEvent _) {
    widget.controller.noteActivity();
    return false;
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    HardwareKeyboard.instance.addHandler(_onKey);
  }

  @override
  void dispose() {
    HardwareKeyboard.instance.removeHandler(_onKey);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused || state == AppLifecycleState.hidden) widget.controller.onBackgrounded();
  }

  @override
  Widget build(BuildContext context) => Listener(
        behavior: HitTestBehavior.translucent,
        onPointerDown: (_) => widget.controller.noteActivity(),
        onPointerSignal: (_) => widget.controller.noteActivity(),
        child: widget.child,
      );
}

/// db/187 reading spacing: WCAG 1.4.12 text-spacing values on every text style
/// (line height 1.5, letter spacing 0.12em, word spacing 0.16em).
ThemeData readingSpaced(ThemeData theme, bool on) {
  if (!on) return theme;
  TextStyle? s(TextStyle? x) {
    if (x == null) return null;
    final size = x.fontSize ?? 14;
    return x.copyWith(height: 1.5, letterSpacing: size * 0.12, wordSpacing: size * 0.16);
  }
  final t = theme.textTheme;
  return theme.copyWith(textTheme: t.copyWith(
    displayLarge: s(t.displayLarge), displayMedium: s(t.displayMedium), displaySmall: s(t.displaySmall),
    headlineLarge: s(t.headlineLarge), headlineMedium: s(t.headlineMedium), headlineSmall: s(t.headlineSmall),
    titleLarge: s(t.titleLarge), titleMedium: s(t.titleMedium), titleSmall: s(t.titleSmall),
    bodyLarge: s(t.bodyLarge), bodyMedium: s(t.bodyMedium), bodySmall: s(t.bodySmall),
    labelLarge: s(t.labelLarge), labelMedium: s(t.labelMedium), labelSmall: s(t.labelSmall),
  ));
}
