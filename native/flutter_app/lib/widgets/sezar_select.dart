import 'package:material_ui/material_ui.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';

/// Custom 1:1 dropdown (`SezarSelect`) replacing native OS `<select>` menus.
class SezarSelectOption<T> {
  final T value;
  final String label;
  final String? group;
  final String? subtitle;

  const SezarSelectOption({
    required this.value,
    required this.label,
    this.group,
    this.subtitle,
  });
}

class SezarSelect<T> extends StatefulWidget {
  final T value;
  final List<SezarSelectOption<T>> options;
  final ValueChanged<T> onChanged;
  final String? placeholder;
  final bool compact;

  const SezarSelect({
    super.key,
    required this.value,
    required this.options,
    required this.onChanged,
    this.placeholder,
    this.compact = false,
  });

  @override
  State<SezarSelect<T>> createState() => _SezarSelectState<T>();
}

class _SezarSelectState<T> extends State<SezarSelect<T>> {
  final LayerLink _link = LayerLink();
  OverlayEntry? _overlay;
  bool _open = false;
  bool _hovered = false;

  void _toggle() => _open ? _close() : _show();

  void _close() {
    _overlay?.remove();
    _overlay = null;
    if (mounted) setState(() => _open = false);
  }

  void _show() {
    final c = SezarColors.of(context);
    final box = context.findRenderObject() as RenderBox?;
    final width = box?.size.width ?? 220.0;
    String? lastGroup;

    _overlay = OverlayEntry(
      builder: (ctx) => Stack(
        children: [
          Positioned.fill(
            child: GestureDetector(
              behavior: HitTestBehavior.translucent,
              onTap: _close,
            ),
          ),
          CompositedTransformFollower(
            link: _link,
            showWhenUnlinked: false,
            offset: Offset(0, (box?.size.height ?? 32) + 4),
            child: Material(
              color: Colors.transparent,
              child: Container(
                width: width.clamp(160.0, 380.0),
                constraints: const BoxConstraints(maxHeight: 280),
                decoration: BoxDecoration(
                  color: c.surfacePopover,
                  borderRadius: BorderRadius.circular(SezarColors.radiusMd),
                  border: Border.all(color: c.border),
                  boxShadow: c.shadowSm,
                ),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(SezarColors.radiusMd),
                  child: Scrollbar(
                    child: ListView(
                      shrinkWrap: true,
                      padding: const EdgeInsets.all(4),
                      children: [
                        for (final opt in widget.options) ...[
                          if (opt.group != null && opt.group != lastGroup) ...[
                            Builder(builder: (_) {
                              lastGroup = opt.group;
                              return Padding(
                                padding: const EdgeInsets.fromLTRB(8, 6, 8, 2),
                                child: Text(
                                  opt.group!.toUpperCase(),
                                  style: TextStyle(
                                    color: c.textDim,
                                    fontSize: 9.5,
                                    fontWeight: FontWeight.w700,
                                    letterSpacing: 0.6,
                                  ),
                                ),
                              );
                            }),
                          ],
                          _SelectMenuItem(
                            label: opt.label,
                            subtitle: opt.subtitle,
                            selected: opt.value == widget.value,
                            onTap: () {
                              widget.onChanged(opt.value);
                              _close();
                            },
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
    Overlay.of(context).insert(_overlay!);
    setState(() => _open = true);
  }

  @override
  void dispose() {
    _overlay?.remove();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final selected = widget.options.cast<SezarSelectOption<T>?>().firstWhere(
          (o) => o?.value == widget.value,
          orElse: () => null,
        );
    final missingLabel = (selected == null && widget.value != null && widget.value.toString().isNotEmpty && widget.value.toString() != 'default')
        ? '${widget.value} (unavailable)'
        : null;
    return CompositedTransformTarget(
      link: _link,
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: _toggle,
          child: Container(
            padding: EdgeInsets.symmetric(
              horizontal: widget.compact ? 8 : 10,
              vertical: widget.compact ? 5 : 7,
            ),
            decoration: BoxDecoration(
              color: _hovered ? c.bgHover : c.bgElevated,
              borderRadius: BorderRadius.circular(SezarColors.radiusSm),
              border: Border.all(color: _open ? c.accent : c.border),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    selected?.label ?? missingLabel ?? widget.placeholder ?? 'Select…',
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: selected == null ? (missingLabel != null ? c.warnText : c.textDim) : c.text,
                      fontSize: widget.compact ? 11.0 : 12.0,
                      fontFamily: SezarTheme.uiFont,
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                CustomPaint(
                  size: const Size(10, 6),
                  painter: _ChevronPainter(c.textMuted, up: _open),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _SelectMenuItem extends StatefulWidget {
  final String label;
  final String? subtitle;
  final bool selected;
  final VoidCallback onTap;

  const _SelectMenuItem({
    required this.label,
    this.subtitle,
    required this.selected,
    required this.onTap,
  });

  @override
  State<_SelectMenuItem> createState() => _SelectMenuItemState();
}

class _SelectMenuItemState extends State<_SelectMenuItem> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final bg = widget.selected
        ? c.accentSoft
        : (_hovered ? c.bgHover : Colors.transparent);
    final fg = widget.selected ? c.accentText : c.text;
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(SezarColors.radiusSm),
            border: Border.all(
              color: widget.selected ? c.accentBorder : Colors.transparent,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                widget.label,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(color: fg, fontSize: 11.5, fontWeight: widget.selected ? FontWeight.w600 : FontWeight.w400),
              ),
              if (widget.subtitle != null)
                Text(widget.subtitle!, style: TextStyle(color: c.textDim, fontSize: 10.0)),
            ],
          ),
        ),
      ),
    );
  }
}

class _ChevronPainter extends CustomPainter {
  final Color color;
  final bool up;
  _ChevronPainter(this.color, {this.up = false});

  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = color
      ..strokeWidth = 1.6
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..style = PaintingStyle.stroke;
    final path = Path();
    if (up) {
      path.moveTo(1, size.height - 1);
      path.lineTo(size.width / 2, 1);
      path.lineTo(size.width - 1, size.height - 1);
    } else {
      path.moveTo(1, 1);
      path.lineTo(size.width / 2, size.height - 1);
      path.lineTo(size.width - 1, 1);
    }
    canvas.drawPath(path, p);
  }

  @override
  bool shouldRepaint(covariant _ChevronPainter old) => old.color != color || old.up != up;
}

/// Custom 1:1 segmented tab switcher matching `.seg-tabs` / `.seg-tab`.
class SezarSegTabs<T> extends StatelessWidget {
  final T value;
  final List<(T value, String label, bool enabled)> items;
  final ValueChanged<T> onChanged;

  const SezarSegTabs({
    super.key,
    required this.value,
    required this.items,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: c.bgElevated,
        borderRadius: BorderRadius.circular(SezarColors.radiusMd),
        border: Border.all(color: c.border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final item in items)
            Expanded(
              child: _SegTabItem(
                label: item.$2,
                active: item.$1 == value,
                enabled: item.$3,
                onTap: item.$3 ? () => onChanged(item.$1) : null,
              ),
            ),
        ],
      ),
    );
  }
}

class _SegTabItem extends StatefulWidget {
  final String label;
  final bool active;
  final bool enabled;
  final VoidCallback? onTap;

  const _SegTabItem({
    required this.label,
    required this.active,
    required this.enabled,
    this.onTap,
  });

  @override
  State<_SegTabItem> createState() => _SegTabItemState();
}

class _SegTabItemState extends State<_SegTabItem> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final bg = widget.active
        ? c.accentSoft
        : (_hovered && widget.enabled ? c.bgHover : Colors.transparent);
    final fg = widget.active ? c.accentText : (widget.enabled ? c.textMuted : c.textDim);
    return Opacity(
      opacity: widget.enabled ? 1.0 : 0.45,
      child: MouseRegion(
        cursor: widget.enabled ? SystemMouseCursors.click : SystemMouseCursors.basic,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          onTap: widget.onTap,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(SezarColors.radiusSm),
              border: Border.all(color: widget.active ? c.accentBorder : Colors.transparent),
            ),
            child: Text(
              widget.label,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                color: fg,
                fontSize: 11.5,
                fontWeight: widget.active ? FontWeight.w600 : FontWeight.w500,
              ),
            ),
          ),
        ),
      ),
    );
  }
}
