import 'package:material_ui/material_ui.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';

/// Custom 1:1 status chip matching `.status-chip` in `styles.css`.
enum SezarChipVariant { neutral, ok, err, warn }

class SezarStatusChip extends StatelessWidget {
  final String label;
  final SezarChipVariant variant;
  final bool tiny;

  const SezarStatusChip({
    super.key,
    required this.label,
    this.variant = SezarChipVariant.neutral,
    this.tiny = false,
  });

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final Color bg;
    final Color border;
    final Color fg;
    switch (variant) {
      case SezarChipVariant.ok:
        bg = c.accentSoft;
        border = c.accentBorder;
        fg = c.accentText;
      case SezarChipVariant.err:
        bg = c.dangerSoft;
        border = c.danger.withValues(alpha: 0.40);
        fg = c.dangerText;
      case SezarChipVariant.warn:
        bg = c.warnSoft;
        border = c.warn.withValues(alpha: 0.40);
        fg = c.warnText;
      case SezarChipVariant.neutral:
        bg = c.bgElevated;
        border = c.border;
        fg = c.textMuted;
    }

    return Container(
      padding: EdgeInsets.symmetric(horizontal: tiny ? 7 : 9, vertical: tiny ? 2 : 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: border),
      ),
      child: Text(
        label,
        style: TextStyle(
          color: fg,
          fontSize: tiny ? 10.5 : 11.0,
          fontWeight: FontWeight.w500,
          height: 1.25,
        ),
      ),
    );
  }
}

/// Custom 1:1 surface panel matching `.panel` in `styles.css`.
class SezarPanel extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;

  const SezarPanel({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(14),
  });

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return Container(
      padding: padding,
      decoration: BoxDecoration(
        color: c.bgPanel,
        borderRadius: BorderRadius.circular(SezarColors.radiusLg),
        border: Border.all(color: c.border),
      ),
      child: child,
    );
  }
}

enum SezarButtonVariant { primary, secondary, danger, ghost }

/// Zero-native-chrome button matching `.btn` / `.btn-primary` / `.btn-secondary`.
class SezarButton extends StatefulWidget {
  final Widget child;
  final VoidCallback? onPressed;
  final SezarButtonVariant variant;
  final bool compact;
  final bool active;

  const SezarButton({
    super.key,
    required this.child,
    this.onPressed,
    this.variant = SezarButtonVariant.secondary,
    this.compact = false,
    this.active = false,
  });

  @override
  State<SezarButton> createState() => _SezarButtonState();
}

class _SezarButtonState extends State<SezarButton> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final disabled = widget.onPressed == null;
    Color bg;
    Color fg;
    Color border;

    switch (widget.variant) {
      case SezarButtonVariant.primary:
        bg = _hovered ? c.accentHover : c.accent;
        fg = c.accentOn;
        border = Colors.transparent;
      case SezarButtonVariant.danger:
        bg = _hovered ? c.dangerHover : c.danger;
        fg = Colors.white;
        border = Colors.transparent;
      case SezarButtonVariant.ghost:
        // Active green/accent selection MUST persist under hover (per user UX spec!)
        bg = widget.active ? c.accentSoft : (_hovered ? c.bgHover : Colors.transparent);
        fg = widget.active ? c.accentText : c.textMuted;
        border = widget.active ? c.accentBorder : Colors.transparent;
      case SezarButtonVariant.secondary:
        bg = widget.active ? c.accentSoft : (_hovered ? c.bgHover : c.bgElevated);
        fg = widget.active ? c.accentText : c.text;
        border = widget.active ? c.accentBorder : c.border;
    }

    return Opacity(
      opacity: disabled ? 0.46 : 1.0,
      child: MouseRegion(
        cursor: disabled ? SystemMouseCursors.basic : SystemMouseCursors.click,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.onPressed,
          child: Container(
            padding: EdgeInsets.symmetric(
              horizontal: widget.compact ? 9 : 12,
              vertical: widget.compact ? 5 : 7,
            ),
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(SezarColors.radiusSm),
              border: Border.all(color: border),
            ),
            child: DefaultTextStyle(
              style: TextStyle(
                color: fg,
                fontSize: widget.compact ? 11.0 : 12.0,
                fontWeight: FontWeight.w600,
                fontFamily: SezarTheme.uiFont,
              ),
              child: IconTheme(
                data: IconThemeData(color: fg, size: widget.compact ? 14 : 15),
                child: widget.child,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Custom 1:1 text input matching `.input` with auto-RTL support.
class SezarInput extends StatefulWidget {
  final TextEditingController controller;
  final String? hint;
  final bool obscureText;
  final bool mono;
  final bool readOnly;
  final ValueChanged<String>? onSubmitted;
  final ValueChanged<String>? onChanged;

  const SezarInput({
    super.key,
    required this.controller,
    this.hint,
    this.obscureText = false,
    this.mono = false,
    this.readOnly = false,
    this.onSubmitted,
    this.onChanged,
  });

  @override
  State<SezarInput> createState() => _SezarInputState();
}

class _SezarInputState extends State<SezarInput> {
  final FocusNode _focus = FocusNode();
  bool _focused = false;
  bool _revealed = false;

  @override
  void initState() {
    super.initState();
    _focus.addListener(() => setState(() => _focused = _focus.hasFocus));
  }

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final dir = widget.mono || widget.obscureText
        ? TextDirection.ltr
        : SezarTheme.detectDirection(widget.controller.text);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
      decoration: BoxDecoration(
        color: c.bgElevated,
        borderRadius: BorderRadius.circular(SezarColors.radiusSm),
        border: Border.all(color: _focused ? c.accent : c.border),
      ),
      child: Row(
        children: [
          Expanded(
            child: TextField(
              controller: widget.controller,
              focusNode: _focus,
              obscureText: widget.obscureText && !_revealed,
              readOnly: widget.readOnly,
              textDirection: dir,
              onSubmitted: widget.onSubmitted,
              onChanged: (v) {
                setState(() {});
                widget.onChanged?.call(v);
              },
              style: TextStyle(
                color: c.text,
                fontSize: widget.mono ? 11.5 : 12.5,
                fontFamily: widget.mono ? null : SezarTheme.uiFont,
                fontFamilyFallback: widget.mono ? SezarTheme.monoFallback : null,
              ),
              cursorColor: c.accent,
              decoration: InputDecoration(
                isDense: true,
                contentPadding: EdgeInsets.zero,
                border: InputBorder.none,
                hintText: widget.hint,
                hintStyle: TextStyle(color: c.textDim, fontSize: 12.0),
              ),
            ),
          ),
          if (widget.obscureText)
            MouseRegion(
              cursor: SystemMouseCursors.click,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => setState(() => _revealed = !_revealed),
                child: Padding(
                  padding: const EdgeInsets.only(left: 6),
                  child: CustomPaint(
                    size: const Size(15, 15),
                    painter: _EyeIconPainter(color: _revealed ? c.accentText : c.textDim, slashed: _revealed),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _EyeIconPainter extends CustomPainter {
  final Color color;
  final bool slashed;
  const _EyeIconPainter({required this.color, required this.slashed});

  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = color
      ..strokeWidth = 1.4
      ..strokeCap = StrokeCap.round
      ..style = PaintingStyle.stroke;
    final w = size.width;
    final h = size.height;
    final path = Path()
      ..moveTo(1.2, h / 2)
      ..quadraticBezierTo(w / 2, h * 0.08, w - 1.2, h / 2)
      ..quadraticBezierTo(w / 2, h * 0.92, 1.2, h / 2);
    canvas.drawPath(path, p);
    canvas.drawCircle(Offset(w / 2, h / 2), h * 0.16, p);
    if (slashed) {
      canvas.drawLine(Offset(2, h - 2), Offset(w - 2, 2), p);
    }
  }

  @override
  bool shouldRepaint(covariant _EyeIconPainter old) => old.color != color || old.slashed != slashed;
}

/// Custom pill toggle switch (zero OS switch chrome).
class SezarSwitch extends StatelessWidget {
  final bool value;
  final ValueChanged<bool> onChanged;

  const SezarSwitch({super.key, required this.value, required this.onChanged});

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => onChanged(!value),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 140),
          width: 34,
          height: 19,
          padding: const EdgeInsets.all(2),
          decoration: BoxDecoration(
            color: value ? c.accent : c.bgHover,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: value ? c.accent : c.border),
          ),
          alignment: value ? Alignment.centerRight : Alignment.centerLeft,
          child: Container(
            width: 13,
            height: 13,
            decoration: BoxDecoration(
              color: value ? c.accentOn : c.textMuted,
              shape: BoxShape.circle,
            ),
          ),
        ),
      ),
    );
  }
}

/// Custom themed modal confirmation dialog (never OS/browser confirm()).
Future<bool> showSezarConfirm(
  BuildContext context, {
  required String title,
  required String message,
  String confirmLabel = 'Confirm',
  String cancelLabel = 'Cancel',
  bool danger = false,
}) async {
  final res = await showDialog<bool>(
    context: context,
    barrierColor: SezarColors.of(context).overlayBg,
    builder: (ctx) {
      final c = SezarColors.of(ctx);
      return Dialog(
        backgroundColor: c.bgPanel,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(SezarColors.radiusLg),
          side: BorderSide(color: c.border),
        ),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 380),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(title, style: Theme.of(ctx).textTheme.titleMedium),
                const SizedBox(height: 8),
                Text(message, style: TextStyle(color: c.textMuted, fontSize: 12.0)),
                const SizedBox(height: 14),
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    SezarButton(
                      compact: true,
                      onPressed: () => Navigator.of(ctx).pop(false),
                      child: Text(cancelLabel),
                    ),
                    const SizedBox(width: 8),
                    SezarButton(
                      compact: true,
                      variant: danger ? SezarButtonVariant.danger : SezarButtonVariant.primary,
                      onPressed: () => Navigator.of(ctx).pop(true),
                      child: Text(confirmLabel),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
    },
  );
  return res ?? false;
}
