import 'package:material_ui/material_ui.dart';
import '../core/sezar_window_channel.dart';
import '../theme/sezar_colors.dart';
import 'sezar_icon.dart';

/// Exact 1:1 frameless titlebar matching Electron's `.titlebar` (`--bg-titlebar`, 32px height).
/// Connects directly to `SezarWindowChannel` (`sezarmeet/window`) so minimize, maximize/restore,
/// close, drag-to-move, and double-click-to-maximize ALWAYS work across every screen.
class SezarTitleBar extends StatefulWidget {
  final String brand;
  final bool? isMaximized;
  final VoidCallback? onMinimize;
  final VoidCallback? onToggleMaximize;
  final VoidCallback? onClose;

  const SezarTitleBar({
    super.key,
    this.brand = 'SezarMeet',
    this.isMaximized,
    this.onMinimize,
    this.onToggleMaximize,
    this.onClose,
  });

  @override
  State<SezarTitleBar> createState() => _SezarTitleBarState();
}

class _SezarTitleBarState extends State<SezarTitleBar> {
  @override
  void initState() {
    super.initState();
    SezarWindowChannel.ensureInitialized();
    SezarWindowChannel.setTitle(widget.brand);
  }

  @override
  void didUpdateWidget(covariant SezarTitleBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.brand != widget.brand) {
      SezarWindowChannel.setTitle(widget.brand);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return ValueListenableBuilder<bool>(
      valueListenable: SezarWindowChannel.isMaximized,
      builder: (context, nativeMax, _) {
        final maximized = widget.isMaximized ?? nativeMax;
        return Container(
          height: 32,
          decoration: BoxDecoration(
            color: c.bgTitlebar,
            border: Border(bottom: BorderSide(color: c.borderSubtle)),
          ),
          child: Row(
            children: [
              // Native drag region + double-click maximize/restore
              Expanded(
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onPanStart: (_) => SezarWindowChannel.startDrag(),
                  onDoubleTap: widget.onToggleMaximize ?? SezarWindowChannel.toggleMaximize,
                  child: Row(
                    children: [
                      const SizedBox(width: 10),
                      Image.asset('assets/branding/tray.png', width: 14, height: 14),
                      const SizedBox(width: 7),
                      Flexible(
                        child: Text(
                          widget.brand,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: c.textMuted,
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              _WinCtrlBtn(
                tooltip: 'Minimize',
                iconName: 'ui_01_win-min-btn',
                onTap: widget.onMinimize ?? SezarWindowChannel.minimize,
              ),
              _WinCtrlBtn(
                tooltip: maximized ? 'Restore' : 'Maximize',
                iconName: 'ui_02_win-max-btn',
                isRestore: maximized,
                onTap: widget.onToggleMaximize ?? SezarWindowChannel.toggleMaximize,
              ),
              _WinCtrlBtn(
                tooltip: 'Close',
                iconName: 'ui_03_win-close-btn',
                danger: true,
                onTap: widget.onClose ?? SezarWindowChannel.close,
              ),
            ],
          ),
        );
      },
    );
  }
}

class _WinCtrlBtn extends StatefulWidget {
  final String tooltip;
  final String iconName;
  final bool danger;
  final bool isRestore;
  final VoidCallback onTap;

  const _WinCtrlBtn({
    required this.tooltip,
    required this.iconName,
    this.danger = false,
    this.isRestore = false,
    required this.onTap,
  });

  @override
  State<_WinCtrlBtn> createState() => _WinCtrlBtnState();
}

class _WinCtrlBtnState extends State<_WinCtrlBtn> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final bg = _hovered
        ? (widget.danger ? c.danger : c.bgHover)
        : Colors.transparent;
    final fg = _hovered && widget.danger ? Colors.white : (_hovered ? c.text : c.textMuted);
    return Tooltip(
      message: widget.tooltip,
      waitDuration: const Duration(milliseconds: 500),
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.onTap,
          child: Container(
            width: 44,
            height: 32,
            color: bg,
            alignment: Alignment.center,
            child: widget.isRestore
                ? CustomPaint(size: const Size(11, 11), painter: _RestoreIconPainter(fg))
                : SezarIcon(widget.iconName, size: 12, color: fg),
          ),
        ),
      ),
    );
  }
}

class _RestoreIconPainter extends CustomPainter {
  final Color color;
  const _RestoreIconPainter(this.color);

  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = color
      ..strokeWidth = 1.15
      ..style = PaintingStyle.stroke;
    // Back square
    canvas.drawRect(Rect.fromLTWH(2.5, 0.5, size.width - 3, size.height - 3), p);
    // Front square
    canvas.drawRect(Rect.fromLTWH(0.5, 2.5, size.width - 3, size.height - 3), p);
  }

  @override
  bool shouldRepaint(covariant _RestoreIconPainter old) => old.color != color;
}
