import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:material_ui/material_ui.dart';
import '../theme/sezar_colors.dart';

/// Custom 1:1 circular user avatar with optional `#22c55e` online stroke ring.
class SezarAvatar extends StatelessWidget {
  final String displayName;
  final double size;
  final bool online;
  final String? base64Data;
  final Color? fallbackTint;

  const SezarAvatar({
    super.key,
    required this.displayName,
    this.size = 34,
    this.online = false,
    this.base64Data,
    this.fallbackTint,
  });

  String get _initial {
    final trimmed = displayName.trim();
    if (trimmed.isEmpty) return '?';
    return trimmed.characters.first.toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    Uint8List? imgBytes;
    if (base64Data != null && base64Data!.isNotEmpty) {
      try {
        imgBytes = base64Decode(base64Data!);
      } catch (_) {}
    }

    return Container(
      width: size,
      height: size,
      padding: EdgeInsets.all(online ? 1.5 : 0),
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        border: Border.all(
          color: online ? c.onlineRing : c.border,
          width: online ? 2.0 : 1.0,
        ),
      ),
      child: ClipOval(
        child: imgBytes != null
            ? Image.memory(imgBytes, fit: BoxFit.cover, gaplessPlayback: true)
            : Container(
                color: fallbackTint ?? c.bgElevated,
                alignment: Alignment.center,
                child: Text(
                  _initial,
                  style: TextStyle(
                    color: c.text,
                    fontSize: size * 0.39,
                    fontWeight: FontWeight.w700,
                    height: 1,
                  ),
                ),
              ),
      ),
    );
  }
}

/// Custom 1:1 numeric stepper (`- 10 +`) matching `Edit Webinar Room` modal.
class SezarStepper extends StatelessWidget {
  final int value;
  final int min;
  final int max;
  final ValueChanged<int> onChanged;

  const SezarStepper({
    super.key,
    required this.value,
    required this.min,
    required this.max,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return Container(
      height: 33,
      decoration: BoxDecoration(
        color: c.bgElevated,
        borderRadius: BorderRadius.circular(SezarColors.radiusSm),
        border: Border.all(color: c.border),
      ),
      child: Row(
        children: [
          _StepBtn(
            label: '−',
            enabled: value > min,
            onTap: () => onChanged((value - 1).clamp(min, max)),
          ),
          Expanded(
            child: Center(
              child: Text(
                '$value',
                style: TextStyle(color: c.text, fontSize: 12.0, fontWeight: FontWeight.w600),
              ),
            ),
          ),
          _StepBtn(
            label: '+',
            enabled: value < max,
            onTap: () => onChanged((value + 1).clamp(min, max)),
          ),
        ],
      ),
    );
  }
}

class _StepBtn extends StatefulWidget {
  final String label;
  final bool enabled;
  final VoidCallback onTap;
  const _StepBtn({required this.label, required this.enabled, required this.onTap});

  @override
  State<_StepBtn> createState() => _StepBtnState();
}

class _StepBtnState extends State<_StepBtn> {
  bool _hovered = false;
  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return Opacity(
      opacity: widget.enabled ? 1.0 : 0.4,
      child: MouseRegion(
        cursor: widget.enabled ? SystemMouseCursors.click : SystemMouseCursors.basic,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.enabled ? widget.onTap : null,
          child: Container(
            width: 32,
            height: double.infinity,
            decoration: BoxDecoration(
              color: _hovered && widget.enabled ? c.bgHover : Colors.transparent,
              borderRadius: BorderRadius.circular(SezarColors.radiusSm),
            ),
            alignment: Alignment.center,
            child: Text(widget.label, style: TextStyle(color: c.textMuted, fontSize: 14.0)),
          ),
        ),
      ),
    );
  }
}

/// Custom 1:1 checkbox matching `v40_webinar_modal.png` (teal filled check box).
class SezarCheckbox extends StatelessWidget {
  final bool value;
  final ValueChanged<bool> onChanged;

  const SezarCheckbox({super.key, required this.value, required this.onChanged});

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => onChanged(!value),
        child: Container(
          width: 17,
          height: 17,
          decoration: BoxDecoration(
            color: value ? c.accent : Colors.transparent,
            borderRadius: BorderRadius.circular(4),
            border: Border.all(color: value ? c.accent : c.border, width: 1.4),
          ),
          alignment: Alignment.center,
          child: value
              ? CustomPaint(size: const Size(10, 8), painter: _CheckPainter(c.accentOn))
              : null,
        ),
      ),
    );
  }
}

class _CheckPainter extends CustomPainter {
  final Color color;
  _CheckPainter(this.color);

  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = color
      ..strokeWidth = 1.9
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..style = PaintingStyle.stroke;
    final path = Path()
      ..moveTo(1, size.height * 0.55)
      ..lineTo(size.width * 0.38, size.height - 1)
      ..lineTo(size.width - 1, 1);
    canvas.drawPath(path, p);
  }

  @override
  bool shouldRepaint(covariant _CheckPainter old) => old.color != color;
}

/// Custom themed prompt dialog (zero OS/browser prompt()).
Future<String?> showSezarPrompt(
  BuildContext context, {
  required String title,
  String? message,
  String? hint,
  String initialValue = '',
  bool obscureText = false,
  String confirmLabel = 'Save',
}) {
  return showDialog<String>(
    context: context,
    barrierColor: SezarColors.of(context).overlayBg,
    builder: (_) => _SezarPromptDialog(
      title: title,
      message: message,
      hint: hint,
      initialValue: initialValue,
      obscureText: obscureText,
      confirmLabel: confirmLabel,
    ),
  );
}

class _SezarPromptDialog extends StatefulWidget {
  final String title;
  final String? message;
  final String? hint;
  final String initialValue;
  final bool obscureText;
  final String confirmLabel;

  const _SezarPromptDialog({
    required this.title,
    this.message,
    this.hint,
    required this.initialValue,
    required this.obscureText,
    required this.confirmLabel,
  });

  @override
  State<_SezarPromptDialog> createState() => _SezarPromptDialogState();
}

class _SezarPromptDialogState extends State<_SezarPromptDialog> {
  late final TextEditingController _ctrl = TextEditingController(text: widget.initialValue);

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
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
              Text(widget.title, style: Theme.of(context).textTheme.titleMedium),
              if (widget.message != null) ...[
                const SizedBox(height: 6),
                Text(widget.message!, style: TextStyle(color: c.textMuted, fontSize: 11.5)),
              ],
              const SizedBox(height: 10),
              TextField(
                controller: _ctrl,
                obscureText: widget.obscureText,
                autofocus: true,
                onSubmitted: (v) => Navigator.of(context).pop(v),
                style: TextStyle(color: c.text, fontSize: 12.5),
                cursorColor: c.accent,
                decoration: InputDecoration(
                  hintText: widget.hint,
                  hintStyle: TextStyle(color: c.textDim, fontSize: 12.0),
                  filled: true,
                  fillColor: c.bgElevated,
                  isDense: true,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                    borderSide: BorderSide(color: c.border),
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                    borderSide: BorderSide(color: c.accent),
                  ),
                ),
              ),
              const SizedBox(height: 14),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  MouseRegion(
                    cursor: SystemMouseCursors.click,
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: () => Navigator.of(context).pop(null),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                        decoration: BoxDecoration(
                          color: c.bgElevated,
                          borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                          border: Border.all(color: c.border),
                        ),
                        child: Text('Cancel', style: TextStyle(color: c.text, fontSize: 11.5, fontWeight: FontWeight.w600)),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  MouseRegion(
                    cursor: SystemMouseCursors.click,
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: () => Navigator.of(context).pop(_ctrl.text),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                        decoration: BoxDecoration(
                          color: c.accent,
                          borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                        ),
                        child: Text(widget.confirmLabel, style: TextStyle(color: c.accentOn, fontSize: 11.5, fontWeight: FontWeight.w600)),
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Custom 1:1 modal shell matching `.modal` (`v40_webinar_modal.png` & `v30_admin_modal.png`).
class SezarModalShell extends StatelessWidget {
  final String title;
  final double maxWidth;
  final Widget child;
  final VoidCallback? onClose;

  const SezarModalShell({
    super.key,
    required this.title,
    required this.child,
    this.maxWidth = 490,
    this.onClose,
  });

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return Dialog(
      backgroundColor: c.bgPanel,
      elevation: 0,
      insetPadding: const EdgeInsets.all(20),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(SezarColors.radiusLg),
        side: BorderSide(color: c.border),
      ),
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: maxWidth, maxHeight: 720),
        child: Padding(
          padding: const EdgeInsets.all(18),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      title,
                      style: TextStyle(
                        color: c.text,
                        fontSize: 13.5,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  _ModalCloseBtn(onTap: onClose ?? () => Navigator.of(context).pop()),
                ],
              ),
              const SizedBox(height: 12),
              Flexible(child: SingleChildScrollView(child: child)),
            ],
          ),
        ),
      ),
    );
  }
}

class _ModalCloseBtn extends StatefulWidget {
  final VoidCallback onTap;
  const _ModalCloseBtn({required this.onTap});

  @override
  State<_ModalCloseBtn> createState() => _ModalCloseBtnState();
}

class _ModalCloseBtnState extends State<_ModalCloseBtn> {
  bool _hovered = false;
  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTap,
        child: Container(
          width: 32,
          height: 32,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: _hovered ? c.bgHover : Colors.transparent,
            borderRadius: BorderRadius.circular(SezarColors.radiusSm),
          ),
          child: Text('×', style: TextStyle(color: _hovered ? c.text : c.textMuted, fontSize: 18, height: 1)),
        ),
      ),
    );
  }
}

/// Custom 1:1 range slider replacing native OS sliders.
class SezarRange extends StatelessWidget {
  final double value;
  final double min;
  final double max;
  final ValueChanged<double> onChanged;

  const SezarRange({
    super.key,
    required this.value,
    required this.min,
    required this.max,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return LayoutBuilder(
      builder: (ctx, box) {
        final w = box.maxWidth.clamp(40.0, 2000.0);
        final frac = ((value - min) / (max - min)).clamp(0.0, 1.0);
        void update(double dx) {
          final next = min + (dx / w).clamp(0.0, 1.0) * (max - min);
          onChanged(next);
        }

        return GestureDetector(
          onHorizontalDragUpdate: (d) => update(d.localPosition.dx),
          onTapDown: (d) => update(d.localPosition.dx),
          child: SizedBox(
            height: 20,
            child: Stack(
              alignment: Alignment.centerLeft,
              children: [
                Container(
                  height: 4,
                  decoration: BoxDecoration(
                    color: c.bgHover,
                    borderRadius: BorderRadius.circular(999),
                  ),
                ),
                Container(
                  width: w * frac,
                  height: 4,
                  decoration: BoxDecoration(
                    color: c.accent,
                    borderRadius: BorderRadius.circular(999),
                  ),
                ),
                Positioned(
                  left: (w * frac - 6).clamp(0.0, w - 12),
                  child: Container(
                    width: 12,
                    height: 12,
                    decoration: BoxDecoration(
                      color: c.accent,
                      shape: BoxShape.circle,
                      border: Border.all(color: c.bgPanel, width: 1.5),
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}

/// Custom 1:1 search input box.
class SezarSearch extends StatelessWidget {
  final TextEditingController controller;
  final String hint;
  final ValueChanged<String>? onChanged;

  const SezarSearch({
    super.key,
    required this.controller,
    this.hint = 'Search…',
    this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
      decoration: BoxDecoration(
        color: c.bgElevated,
        borderRadius: BorderRadius.circular(SezarColors.radiusSm),
        border: Border.all(color: c.border),
      ),
      child: Row(
        children: [
          Text('⌕', style: TextStyle(color: c.textDim, fontSize: 13)),
          const SizedBox(width: 6),
          Expanded(
            child: TextField(
              controller: controller,
              onChanged: onChanged,
              style: TextStyle(color: c.text, fontSize: 12.0),
              cursorColor: c.accent,
              decoration: InputDecoration(
                isDense: true,
                contentPadding: EdgeInsets.zero,
                border: InputBorder.none,
                hintText: hint,
                hintStyle: TextStyle(color: c.textDim, fontSize: 11.5),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Custom right-click / popover context menu (`showSezarContextMenu`).
Future<T?> showSezarContextMenu<T>(
  BuildContext context, {
  required Offset globalPosition,
  required List<(T value, String label, bool danger)> items,
}) {
  final c = SezarColors.of(context);
  final completer = Completer<T?>();
  late final OverlayEntry entry;
  void close([T? val]) {
    if (!completer.isCompleted) completer.complete(val);
    entry.remove();
  }

  entry = OverlayEntry(
    builder: (_) => Stack(
      children: [
        Positioned.fill(
          child: GestureDetector(behavior: HitTestBehavior.translucent, onTap: () => close(null)),
        ),
        Positioned(
          left: globalPosition.dx,
          top: globalPosition.dy,
          child: Material(
            color: Colors.transparent,
            child: Container(
              constraints: const BoxConstraints(minWidth: 150, maxWidth: 240),
              padding: const EdgeInsets.all(4),
              decoration: BoxDecoration(
                color: c.surfacePopover,
                borderRadius: BorderRadius.circular(SezarColors.radiusMd),
                border: Border.all(color: c.border),
                boxShadow: c.shadowSm,
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (final it in items)
                    GestureDetector(
                      onTap: () => close(it.$1),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
                        decoration: BoxDecoration(borderRadius: BorderRadius.circular(SezarColors.radiusSm)),
                        child: Text(
                          it.$2,
                          style: TextStyle(color: it.$3 ? c.dangerText : c.text, fontSize: 11.5),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ],
    ),
  );
  Overlay.of(context).insert(entry);
  return completer.future;
}
