import 'package:material_ui/material_ui.dart';
import 'package:flutter_svg/flutter_svg.dart';

/// Renders an exact 1:1 SVG icon extracted from `desktop/src/renderer/index.html`
/// or `app/public/js/whiteboard.js` into `assets/icons/`.
class SezarIcon extends StatelessWidget {
  final String name;
  final double size;
  final Color? color;

  const SezarIcon(
    this.name, {
    super.key,
    this.size = 15,
    this.color,
  });

  @override
  Widget build(BuildContext context) {
    final effectiveColor = color ?? IconTheme.of(context).color;
    return SvgPicture.asset(
      'assets/icons/$name.svg',
      width: size,
      height: size,
      colorFilter: effectiveColor != null
          ? ColorFilter.mode(effectiveColor, BlendMode.srcIn)
          : null,
    );
  }
}
