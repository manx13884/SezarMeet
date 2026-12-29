import 'package:material_ui/material_ui.dart';
import 'sezar_colors.dart';

enum SezarThemeMode { system, dark, light }

class SezarTheme {
  static const String uiFont = 'Vazirmatn';
  static const List<String> monoFallback = [
    'SFMono-Regular',
    'Menlo',
    'Monaco',
    'Consolas',
    'monospace',
  ];

  static ThemeData dark() => _build(SezarColors.dark, Brightness.dark);
  static ThemeData light() => _build(SezarColors.light, Brightness.light);

  static ThemeData _build(SezarColors c, Brightness brightness) {
    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      fontFamily: uiFont,
      scaffoldBackgroundColor: c.bgBase,
      canvasColor: c.bgPanel,
      splashFactory: NoSplash.splashFactory,
      highlightColor: Colors.transparent,
      hoverColor: c.bgHover,
      focusColor: c.accentSoft,
      colorScheme: ColorScheme(
        brightness: brightness,
        primary: c.accent,
        onPrimary: c.accentOn,
        secondary: c.bgElevated,
        onSecondary: c.text,
        error: c.danger,
        onError: Colors.white,
        surface: c.bgPanel,
        onSurface: c.text,
        outline: c.border,
      ),
      textTheme: TextTheme(
        bodyMedium: TextStyle(color: c.text, fontSize: 12.5, height: 1.44, fontFamily: uiFont),
        bodySmall: TextStyle(color: c.textMuted, fontSize: 11.0, height: 1.4, fontFamily: uiFont),
        titleLarge: TextStyle(color: c.text, fontSize: 15.0, fontWeight: FontWeight.w600, letterSpacing: -0.15, fontFamily: uiFont),
        titleMedium: TextStyle(color: c.text, fontSize: 13.0, fontWeight: FontWeight.w600, fontFamily: uiFont),
        labelLarge: TextStyle(color: c.text, fontSize: 12.0, fontWeight: FontWeight.w600, fontFamily: uiFont),
      ),
      scrollbarTheme: ScrollbarThemeData(
        thickness: const WidgetStatePropertyAll(6.0),
        radius: const Radius.circular(999),
        thumbVisibility: const WidgetStatePropertyAll(false),
        thumbColor: WidgetStateProperty.resolveWith((states) {
          if (states.contains(WidgetState.hovered) || states.contains(WidgetState.dragged)) {
            return c.scrollThumbHover;
          }
          return c.scrollThumb;
        }),
      ),
      tooltipTheme: TooltipThemeData(
        decoration: BoxDecoration(
          color: c.surfacePopover,
          borderRadius: BorderRadius.circular(SezarColors.radiusSm),
          border: Border.all(color: c.border),
          boxShadow: c.shadowSm,
        ),
        textStyle: TextStyle(color: c.text, fontSize: 11.0, fontFamily: uiFont),
        waitDuration: const Duration(milliseconds: 260),
      ),
      extensions: [c],
    );
  }

  /// Detects RTL direction from the first strong character (matches HTML `dir="auto"`).
  static TextDirection detectDirection(String text) {
    for (final rune in text.runes) {
      if ((rune >= 0x0590 && rune <= 0x08FF) || (rune >= 0xFB1D && rune <= 0xFEFC)) {
        return TextDirection.rtl;
      }
      if ((rune >= 0x0041 && rune <= 0x005A) || (rune >= 0x0061 && rune <= 0x007A)) {
        return TextDirection.ltr;
      }
    }
    return TextDirection.ltr;
  }
}
