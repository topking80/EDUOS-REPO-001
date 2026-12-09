import 'package:flutter/material.dart';

import 'eduos_tokens.dart';

/// Centralized, replaceable school-brand tokens. District deployments should
/// load approved tenant branding from a trusted configuration endpoint.
@immutable
class EduOsBrandTheme extends ThemeExtension<EduOsBrandTheme> {
  const EduOsBrandTheme({
    this.primary = EduOsThemes.goldLight.primary,
    this.secondary = EduOsThemes.goldLight.accent,
    this.accent = EduOsThemes.goldLight.accent,
    this.surface = EduOsThemes.goldLight.surface,
    this.ink = EduOsThemes.goldLight.text,
  });

  final Color primary;
  final Color secondary;
  final Color accent;
  final Color surface;
  final Color ink;

  @override
  EduOsBrandTheme copyWith({
    Color? primary,
    Color? secondary,
    Color? accent,
    Color? surface,
    Color? ink,
  }) => EduOsBrandTheme(
        primary: primary ?? this.primary,
        secondary: secondary ?? this.secondary,
        accent: accent ?? this.accent,
        surface: surface ?? this.surface,
        ink: ink ?? this.ink,
      );

  @override
  EduOsBrandTheme lerp(ThemeExtension<EduOsBrandTheme>? other, double t) {
    if (other is! EduOsBrandTheme) return this;
    return EduOsBrandTheme(
      primary: Color.lerp(primary, other.primary, t)!,
      secondary: Color.lerp(secondary, other.secondary, t)!,
      accent: Color.lerp(accent, other.accent, t)!,
      surface: Color.lerp(surface, other.surface, t)!,
      ink: Color.lerp(ink, other.ink, t)!,
    );
  }
}

extension EduOsBrandThemeContext on BuildContext {
  EduOsBrandTheme get eduBrand =>
      Theme.of(this).extension<EduOsBrandTheme>() ?? const EduOsBrandTheme();
}
