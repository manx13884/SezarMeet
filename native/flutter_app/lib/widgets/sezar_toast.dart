import 'package:material_ui/material_ui.dart';
import '../theme/sezar_colors.dart';

enum SezarToastKind { info, ok, err }

/// Non-OS themed floating toast notification helper.
void showSezarToast(
  BuildContext context,
  String message, {
  SezarToastKind kind = SezarToastKind.info,
  Duration duration = const Duration(seconds: 3),
}) {
  final overlay = Overlay.maybeOf(context);
  if (overlay == null) return;
  final c = SezarColors.of(context);
  final Color border;
  final Color fg;
  switch (kind) {
    case SezarToastKind.ok:
      border = c.accentBorder;
      fg = c.accentText;
    case SezarToastKind.err:
      border = c.danger.withValues(alpha: 0.48);
      fg = c.dangerText;
    case SezarToastKind.info:
      border = c.border;
      fg = c.text;
  }

  late final OverlayEntry entry;
  entry = OverlayEntry(
    builder: (_) => Positioned(
      right: 16,
      bottom: 16,
      child: Material(
        color: Colors.transparent,
        child: Container(
          constraints: const BoxConstraints(maxWidth: 360),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          decoration: BoxDecoration(
            color: c.surfacePopover,
            borderRadius: BorderRadius.circular(SezarColors.radiusMd),
            border: Border.all(color: border),
            boxShadow: c.shadowSm,
          ),
          child: Text(message, style: TextStyle(color: fg, fontSize: 12.0)),
        ),
      ),
    ),
  );
  overlay.insert(entry);
  Future.delayed(duration, () {
    try {
      entry.remove();
    } catch (_) {}
  });
}
