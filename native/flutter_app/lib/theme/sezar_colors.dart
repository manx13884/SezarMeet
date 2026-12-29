import 'package:material_ui/material_ui.dart';

/// Exact 1:1 color and surface tokens mirrored from `app/public/styles.css`
/// and `native/contracts/design_tokens.json` (`v4.0.0`).
@immutable
class SezarColors extends ThemeExtension<SezarColors> {
  final Color bgBase;
  final Color bgPanel;
  final Color bgElevated;
  final Color bgHover;
  final Color bgTitlebar;
  final Color bgVideo;
  final Color surfaceGlass;
  final Color surfacePopover;
  final Color overlayBg;
  final Color border;
  final Color borderSubtle;
  final Color text;
  final Color textMuted;
  final Color textDim;
  final Color accent;
  final Color accentHover;
  final Color accentOn;
  final Color accentText;
  final Color accentSoft;
  final Color accentBorder;
  final Color danger;
  final Color dangerHover;
  final Color dangerText;
  final Color dangerSoft;
  final Color warn;
  final Color warnText;
  final Color warnSoft;
  final Color scrollThumb;
  final Color scrollThumbHover;
  final Color codeBg;
  final Color onlineRing;
  final bool isDark;

  const SezarColors({
    required this.bgBase,
    required this.bgPanel,
    required this.bgElevated,
    required this.bgHover,
    required this.bgTitlebar,
    required this.bgVideo,
    required this.surfaceGlass,
    required this.surfacePopover,
    required this.overlayBg,
    required this.border,
    required this.borderSubtle,
    required this.text,
    required this.textMuted,
    required this.textDim,
    required this.accent,
    required this.accentHover,
    required this.accentOn,
    required this.accentText,
    required this.accentSoft,
    required this.accentBorder,
    required this.danger,
    required this.dangerHover,
    required this.dangerText,
    required this.dangerSoft,
    required this.warn,
    required this.warnText,
    required this.warnSoft,
    required this.scrollThumb,
    required this.scrollThumbHover,
    required this.codeBg,
    required this.onlineRing,
    required this.isDark,
  });

  static const SezarColors dark = SezarColors(
    bgBase: Color(0xFF0A0D13),
    bgPanel: Color(0xFF111621),
    bgElevated: Color(0xFF171E2C),
    bgHover: Color(0xFF212B3F),
    bgTitlebar: Color(0xFF070A0F),
    bgVideo: Color(0xFF080B10),
    surfaceGlass: Color.fromRGBO(17, 22, 33, 0.94),
    surfacePopover: Color.fromRGBO(17, 22, 33, 0.98),
    overlayBg: Color.fromRGBO(5, 8, 14, 0.78),
    border: Color(0xFF253046),
    borderSubtle: Color.fromRGBO(148, 163, 184, 0.12),
    text: Color(0xFFE8EDF5),
    textMuted: Color(0xFF98A6BC),
    textDim: Color(0xFF66758D),
    accent: Color(0xFF14B8A6),
    accentHover: Color(0xFF0D9488),
    accentOn: Color(0xFF04201C),
    accentText: Color(0xFF5EEAD4),
    accentSoft: Color.fromRGBO(20, 184, 166, 0.14),
    accentBorder: Color.fromRGBO(20, 184, 166, 0.42),
    danger: Color(0xFFE5484D),
    dangerHover: Color(0xFFCC363B),
    dangerText: Color(0xFFFDA4AF),
    dangerSoft: Color.fromRGBO(229, 72, 77, 0.15),
    warn: Color(0xFFF59E0B),
    warnText: Color(0xFFFCD34D),
    warnSoft: Color.fromRGBO(245, 158, 11, 0.15),
    scrollThumb: Color(0xFF2B364D),
    scrollThumbHover: Color(0xFF415170),
    codeBg: Color.fromRGBO(255, 255, 255, 0.07),
    onlineRing: Color(0xFF22C55E),
    isDark: true,
  );

  static const SezarColors light = SezarColors(
    bgBase: Color(0xFFEEF2F6),
    bgPanel: Color(0xFFFFFFFF),
    bgElevated: Color(0xFFF5F7FA),
    bgHover: Color(0xFFE6EBF2),
    bgTitlebar: Color(0xFFE3E8F0),
    bgVideo: Color(0xFF0F172A),
    surfaceGlass: Color.fromRGBO(255, 255, 255, 0.96),
    surfacePopover: Color.fromRGBO(255, 255, 255, 0.99),
    overlayBg: Color.fromRGBO(15, 23, 42, 0.46),
    border: Color(0xFFCBD5E1),
    borderSubtle: Color.fromRGBO(15, 23, 42, 0.08),
    text: Color(0xFF0F172A),
    textMuted: Color(0xFF475569),
    textDim: Color(0xFF64748B),
    accent: Color(0xFF0D9488),
    accentHover: Color(0xFF0F766E),
    accentOn: Color(0xFFFFFFFF),
    accentText: Color(0xFF0F766E),
    accentSoft: Color.fromRGBO(13, 148, 136, 0.11),
    accentBorder: Color.fromRGBO(13, 148, 136, 0.36),
    danger: Color(0xFFDC2626),
    dangerHover: Color(0xFFB91C1C),
    dangerText: Color(0xFFB91C1C),
    dangerSoft: Color.fromRGBO(220, 38, 38, 0.10),
    warn: Color(0xFFD97706),
    warnText: Color(0xFFB45309),
    warnSoft: Color.fromRGBO(217, 119, 6, 0.12),
    scrollThumb: Color(0xFFCBD5E1),
    scrollThumbHover: Color(0xFF94A3B8),
    codeBg: Color.fromRGBO(15, 23, 42, 0.06),
    onlineRing: Color(0xFF22C55E),
    isDark: false,
  );

  // Exact geometry tokens from styles.css
  static const double radiusSm = 6.0;
  static const double radiusMd = 9.0;
  static const double radiusLg = 12.0;

  List<BoxShadow> get shadow => isDark
      ? const [BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.46), blurRadius: 32, offset: Offset(0, 12))]
      : const [BoxShadow(color: Color.fromRGBO(15, 23, 42, 0.14), blurRadius: 30, offset: Offset(0, 12))];

  List<BoxShadow> get shadowSm => isDark
      ? const [BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.28), blurRadius: 14, offset: Offset(0, 4))]
      : const [BoxShadow(color: Color.fromRGBO(15, 23, 42, 0.09), blurRadius: 12, offset: Offset(0, 4))];

  static SezarColors of(BuildContext context) {
    return Theme.of(context).extension<SezarColors>() ?? dark;
  }

  @override
  SezarColors copyWith({
    Color? bgBase,
    Color? bgPanel,
    Color? bgElevated,
    Color? bgHover,
    Color? bgTitlebar,
    Color? bgVideo,
    Color? surfaceGlass,
    Color? surfacePopover,
    Color? overlayBg,
    Color? border,
    Color? borderSubtle,
    Color? text,
    Color? textMuted,
    Color? textDim,
    Color? accent,
    Color? accentHover,
    Color? accentOn,
    Color? accentText,
    Color? accentSoft,
    Color? accentBorder,
    Color? danger,
    Color? dangerHover,
    Color? dangerText,
    Color? dangerSoft,
    Color? warn,
    Color? warnText,
    Color? warnSoft,
    Color? scrollThumb,
    Color? scrollThumbHover,
    Color? codeBg,
    Color? onlineRing,
    bool? isDark,
  }) {
    return SezarColors(
      bgBase: bgBase ?? this.bgBase,
      bgPanel: bgPanel ?? this.bgPanel,
      bgElevated: bgElevated ?? this.bgElevated,
      bgHover: bgHover ?? this.bgHover,
      bgTitlebar: bgTitlebar ?? this.bgTitlebar,
      bgVideo: bgVideo ?? this.bgVideo,
      surfaceGlass: surfaceGlass ?? this.surfaceGlass,
      surfacePopover: surfacePopover ?? this.surfacePopover,
      overlayBg: overlayBg ?? this.overlayBg,
      border: border ?? this.border,
      borderSubtle: borderSubtle ?? this.borderSubtle,
      text: text ?? this.text,
      textMuted: textMuted ?? this.textMuted,
      textDim: textDim ?? this.textDim,
      accent: accent ?? this.accent,
      accentHover: accentHover ?? this.accentHover,
      accentOn: accentOn ?? this.accentOn,
      accentText: accentText ?? this.accentText,
      accentSoft: accentSoft ?? this.accentSoft,
      accentBorder: accentBorder ?? this.accentBorder,
      danger: danger ?? this.danger,
      dangerHover: dangerHover ?? this.dangerHover,
      dangerText: dangerText ?? this.dangerText,
      dangerSoft: dangerSoft ?? this.dangerSoft,
      warn: warn ?? this.warn,
      warnText: warnText ?? this.warnText,
      warnSoft: warnSoft ?? this.warnSoft,
      scrollThumb: scrollThumb ?? this.scrollThumb,
      scrollThumbHover: scrollThumbHover ?? this.scrollThumbHover,
      codeBg: codeBg ?? this.codeBg,
      onlineRing: onlineRing ?? this.onlineRing,
      isDark: isDark ?? this.isDark,
    );
  }

  @override
  SezarColors lerp(ThemeExtension<SezarColors>? other, double t) {
    if (other is! SezarColors) return this;
    return SezarColors(
      bgBase: Color.lerp(bgBase, other.bgBase, t)!,
      bgPanel: Color.lerp(bgPanel, other.bgPanel, t)!,
      bgElevated: Color.lerp(bgElevated, other.bgElevated, t)!,
      bgHover: Color.lerp(bgHover, other.bgHover, t)!,
      bgTitlebar: Color.lerp(bgTitlebar, other.bgTitlebar, t)!,
      bgVideo: Color.lerp(bgVideo, other.bgVideo, t)!,
      surfaceGlass: Color.lerp(surfaceGlass, other.surfaceGlass, t)!,
      surfacePopover: Color.lerp(surfacePopover, other.surfacePopover, t)!,
      overlayBg: Color.lerp(overlayBg, other.overlayBg, t)!,
      border: Color.lerp(border, other.border, t)!,
      borderSubtle: Color.lerp(borderSubtle, other.borderSubtle, t)!,
      text: Color.lerp(text, other.text, t)!,
      textMuted: Color.lerp(textMuted, other.textMuted, t)!,
      textDim: Color.lerp(textDim, other.textDim, t)!,
      accent: Color.lerp(accent, other.accent, t)!,
      accentHover: Color.lerp(accentHover, other.accentHover, t)!,
      accentOn: Color.lerp(accentOn, other.accentOn, t)!,
      accentText: Color.lerp(accentText, other.accentText, t)!,
      accentSoft: Color.lerp(accentSoft, other.accentSoft, t)!,
      accentBorder: Color.lerp(accentBorder, other.accentBorder, t)!,
      danger: Color.lerp(danger, other.danger, t)!,
      dangerHover: Color.lerp(dangerHover, other.dangerHover, t)!,
      dangerText: Color.lerp(dangerText, other.dangerText, t)!,
      dangerSoft: Color.lerp(dangerSoft, other.dangerSoft, t)!,
      warn: Color.lerp(warn, other.warn, t)!,
      warnText: Color.lerp(warnText, other.warnText, t)!,
      warnSoft: Color.lerp(warnSoft, other.warnSoft, t)!,
      scrollThumb: Color.lerp(scrollThumb, other.scrollThumb, t)!,
      scrollThumbHover: Color.lerp(scrollThumbHover, other.scrollThumbHover, t)!,
      codeBg: Color.lerp(codeBg, other.codeBg, t)!,
      onlineRing: Color.lerp(onlineRing, other.onlineRing, t)!,
      isDark: t < 0.5 ? isDark : other.isDark,
    );
  }
}
