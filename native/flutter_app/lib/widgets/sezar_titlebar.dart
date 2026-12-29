import 'package:material_ui/material_ui.dart';
import '../theme/sezar_colors.dart';
import 'sezar_icon.dart';

/// Exact 1:1 frameless titlebar matching Electron's `.titlebar` (`--bg-titlebar`, 32px height).
class SezarTitleBar extends StatelessWidget {
  final String brand;
  final bool isMaximized;
  final VoidCallback? onMinimize;
  final VoidCallback? onToggleMaximize;
  final VoidCallback? onClose;

  const SezarTitleBar({
    super.key,
    this.brand = 'SezarMeet',
    this.isMaximized = false,
    this.onMinimize,
    this.onToggleMaximize,
    this.onClose,
  });

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return Container(
      height: 32,
      decoration: BoxDecoration(
        color: c.bgTitlebar,
        border: Border(bottom: BorderSide(color: c.borderSubtle)),
      ),
      child: Row(
        children: [
          const SizedBox(width: 10),
          Image.asset('assets/branding/tray.png', width: 14, height: 14),
          const SizedBox(width: 7),
          Text(
            brand,
            style: TextStyle(
              color: c.textMuted,
              fontSize: 11.5,
              fontWeight: FontWeight.w600,
            ),
          ),
          const Spacer(),
          _WinCtrlBtn(
            iconName: 'ui_01_win-min-btn',
            onTap: onMinimize,
          ),
          _WinCtrlBtn(
            iconName: 'ui_02_win-max-btn',
            onTap: onToggleMaximize,
          ),
          _WinCtrlBtn(
            iconName: 'ui_03_win-close-btn',
            danger: true,
            onTap: onClose,
          ),
        ],
      ),
    );
  }
}

class _WinCtrlBtn extends StatefulWidget {
  final String iconName;
  final bool danger;
  final VoidCallback? onTap;

  const _WinCtrlBtn({
    required this.iconName,
    this.danger = false,
    this.onTap,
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
    final fg = _hovered && widget.danger ? Colors.white : c.textMuted;
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        onTap: widget.onTap,
        child: Container(
          width: 40,
          height: 32,
          color: bg,
          alignment: Alignment.center,
          child: SezarIcon(widget.iconName, size: 12, color: fg),
        ),
      ),
    );
  }
}
