import 'dart:async';
import 'dart:math' as math;
import 'package:material_ui/material_ui.dart';

/// Exact 6 physical analog wall clock models matching `app/public/js/clock.js`.
class ClockModelSpec {
  final String id;
  final String label;
  final String shortLabel;
  final String asset;
  final bool defaultSweep;
  final bool defaultSecond;
  final Color capColor;
  final Color handColor;
  final Color secondColor;
  final bool batonHands;

  const ClockModelSpec({
    required this.id,
    required this.label,
    required this.shortLabel,
    required this.asset,
    required this.defaultSweep,
    required this.defaultSecond,
    required this.capColor,
    required this.handColor,
    required this.secondColor,
    this.batonHands = false,
  });

  static const List<ClockModelSpec> all = [
    ClockModelSpec(
      id: 'vintage',
      label: 'Vintage Crackle',
      shortLabel: 'Vintage',
      asset: 'assets/clocks/vintage.webp',
      defaultSweep: true,
      defaultSecond: true,
      capColor: Color(0xFF94A3B8),
      handColor: Color(0xFF0D0E11),
      secondColor: Color(0xFF0F1115),
    ),
    ClockModelSpec(
      id: 'bronze',
      label: 'Antique Bronze',
      shortLabel: 'Bronze',
      asset: 'assets/clocks/bronze.webp',
      defaultSweep: true,
      defaultSecond: false,
      capColor: Color(0xFFD97706),
      handColor: Color(0xFF101114),
      secondColor: Color(0xFFB45309),
    ),
    ClockModelSpec(
      id: 'quartz',
      label: 'Classic Quartz',
      shortLabel: 'Quartz',
      asset: 'assets/clocks/quartz.webp',
      defaultSweep: false,
      defaultSecond: true,
      capColor: Color(0xFF18181B),
      handColor: Color(0xFF111216),
      secondColor: Color(0xFFDC2626),
    ),
    ClockModelSpec(
      id: 'school',
      label: 'Classic School',
      shortLabel: 'School',
      asset: 'assets/clocks/school.webp',
      defaultSweep: false,
      defaultSecond: false,
      capColor: Color(0xFF111827),
      handColor: Color(0xFF111827),
      secondColor: Color(0xFFDC2626),
      batonHands: true,
    ),
    ClockModelSpec(
      id: 'yinyang',
      label: 'Yin-Yang Gold',
      shortLabel: 'Yin-Yang',
      asset: 'assets/clocks/yinyang.webp',
      defaultSweep: true,
      defaultSecond: true,
      capColor: Color(0xFFF59E0B),
      handColor: Color(0xFFCA8A04),
      secondColor: Color(0xFFFDE68A),
    ),
    ClockModelSpec(
      id: 'oak',
      label: 'Minimal Oak Wood',
      shortLabel: 'Oak',
      asset: 'assets/clocks/oak.webp',
      defaultSweep: true,
      defaultSecond: false,
      capColor: Color(0xFF111827),
      handColor: Color(0xFFF8FAFC),
      secondColor: Color(0xFFE2E8F0),
      batonHands: true,
    ),
  ];

  static ClockModelSpec byId(String id) =>
      all.firstWhere((m) => m.id == id, orElse: () => all.first);
}

/// Draggable, resizable photorealistic analog wall clock overlay with smart
/// low-CPU scheduling (1Hz tick or minute-boundary update when second hand is hidden)
/// and on-widget 6-style switcher + resize handle.
class SezarAnalogClock extends StatefulWidget {
  final String modelId;
  final double size;
  final bool? sweep;
  final bool? showSecond;
  final Offset position;
  final ValueChanged<Offset>? onPositionChanged;
  final ValueChanged<double>? onSizeChanged;
  final ValueChanged<String>? onModelChanged;
  final bool showControls;

  const SezarAnalogClock({
    super.key,
    this.modelId = 'vintage',
    this.size = 164,
    this.sweep,
    this.showSecond,
    this.position = const Offset(20, 60),
    this.onPositionChanged,
    this.onSizeChanged,
    this.onModelChanged,
    this.showControls = false,
  });

  @override
  State<SezarAnalogClock> createState() => _SezarAnalogClockState();
}

class _SezarAnalogClockState extends State<SezarAnalogClock> {
  Timer? _timer;
  DateTime _now = DateTime.now();
  bool _hovered = false;

  ClockModelSpec get _spec => ClockModelSpec.byId(widget.modelId);
  bool get _sweep => widget.sweep ?? _spec.defaultSweep;
  bool get _showSecond => widget.showSecond ?? _spec.defaultSecond;

  @override
  void initState() {
    super.initState();
    _schedule();
  }

  @override
  void didUpdateWidget(covariant SezarAnalogClock oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.modelId != widget.modelId ||
        oldWidget.sweep != widget.sweep ||
        oldWidget.showSecond != widget.showSecond) {
      _schedule();
    }
  }

  void _schedule() {
    _timer?.cancel();
    // Ultra-low CPU: sweep at ~30fps only when second hand is visible; otherwise 250ms/1000ms.
    final interval = (_sweep && _showSecond)
        ? const Duration(milliseconds: 33)
        : (_showSecond ? const Duration(milliseconds: 250) : const Duration(seconds: 1));
    _timer = Timer.periodic(interval, (_) {
      if (!mounted) return;
      final next = DateTime.now();
      if (!_showSecond && next.minute == _now.minute && next.hour == _now.hour) return;
      setState(() => _now = next);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final sz = widget.size.clamp(88.0, 380.0);
    final showBar = widget.showControls || _hovered;
    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          GestureDetector(
            onPanUpdate: (d) {
              widget.onPositionChanged?.call(widget.position + d.delta);
            },
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                Container(
                  width: sz,
                  height: sz,
                  decoration: const BoxDecoration(
                    shape: BoxShape.circle,
                    boxShadow: [
                      BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.38), blurRadius: 18, offset: Offset(0, 8)),
                    ],
                  ),
                  child: ClipOval(
                    child: Stack(
                      fit: StackFit.expand,
                      children: [
                        Image.asset(_spec.asset, fit: BoxFit.cover),
                        RepaintBoundary(
                          child: CustomPaint(
                            painter: _ClockHandsPainter(
                              spec: _spec,
                              now: _now,
                              sweep: _sweep,
                              showSecond: _showSecond,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                if (showBar && widget.onSizeChanged != null)
                  Positioned(
                    right: -2,
                    bottom: -2,
                    child: GestureDetector(
                      onPanUpdate: (d) => widget.onSizeChanged!((sz + d.delta.dx).clamp(88.0, 380.0)),
                      child: MouseRegion(
                        cursor: SystemMouseCursors.resizeUpLeftDownRight,
                        child: Container(
                          width: 18,
                          height: 18,
                          decoration: BoxDecoration(
                            color: const Color(0xE6131720),
                            shape: BoxShape.circle,
                            border: Border.all(color: const Color(0xFF14B8A6)),
                          ),
                          child: CustomPaint(
                            size: const Size(18, 18),
                            painter: _ResizeHandlePainter(),
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          if (showBar && widget.onModelChanged != null) ...[
            const SizedBox(height: 6),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
              decoration: BoxDecoration(
                color: const Color(0xE6131720),
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: const Color(0x40FFFFFF)),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  for (final m in ClockModelSpec.all)
                    GestureDetector(
                      onTap: () => widget.onModelChanged!(m.id),
                      child: Container(
                        margin: const EdgeInsets.symmetric(horizontal: 2),
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                        decoration: BoxDecoration(
                          color: m.id == widget.modelId ? const Color(0xFF14B8A6) : Colors.transparent,
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          m.shortLabel,
                          style: TextStyle(
                            color: m.id == widget.modelId ? const Color(0xFF05201D) : Colors.white70,
                            fontSize: 9.0,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _ClockHandsPainter extends CustomPainter {
  final ClockModelSpec spec;
  final DateTime now;
  final bool sweep;
  final bool showSecond;

  _ClockHandsPainter({
    required this.spec,
    required this.now,
    required this.sweep,
    required this.showSecond,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final c = Offset(size.width / 2, size.height / 2);
    final r = size.width / 2;
    final sec = sweep ? now.second + now.millisecond / 1000.0 : now.second.toDouble();
    final min = now.minute + sec / 60.0;
    final hr = (now.hour % 12) + min / 60.0;

    void drawHand(double angleRad, double length, double width, double tail, Color color) {
      canvas.save();
      canvas.translate(c.dx, c.dy);
      canvas.rotate(angleRad);
      // Soft drop shadow
      final shadow = Paint()
        ..color = const Color.fromRGBO(0, 0, 0, 0.32)
        ..strokeWidth = width
        ..strokeCap = StrokeCap.round;
      canvas.drawLine(Offset(1.0, tail + 1.5), Offset(1.0, -length + 1.5), shadow);
      final paint = Paint()
        ..color = color
        ..strokeWidth = width
        ..strokeCap = spec.batonHands ? StrokeCap.square : StrokeCap.round;
      canvas.drawLine(Offset(0, tail), Offset(0, -length), paint);
      canvas.restore();
    }

    drawHand(hr * math.pi / 6.0, r * 0.48, r * 0.045, r * 0.06, spec.handColor);
    drawHand(min * math.pi / 30.0, r * 0.72, r * 0.032, r * 0.08, spec.handColor);
    if (showSecond) {
      drawHand(sec * math.pi / 30.0, r * 0.80, r * 0.015, r * 0.16, spec.secondColor);
    }

    canvas.drawCircle(c, r * 0.056, Paint()..color = const Color(0xFF181B20));
    canvas.drawCircle(c, r * 0.036, Paint()..color = spec.capColor);
  }

  @override
  bool shouldRepaint(covariant _ClockHandsPainter old) =>
      old.now != now || old.spec.id != spec.id || old.showSecond != showSecond || old.sweep != sweep;
}

class _ResizeHandlePainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = const Color(0xFF5EEAD4)
      ..strokeWidth = 1.4
      ..strokeCap = StrokeCap.round
      ..style = PaintingStyle.stroke;
    canvas.drawLine(const Offset(5.5, 5.5), const Offset(12.0, 12.0), p);
    canvas.drawLine(const Offset(8.5, 12.0), const Offset(12.0, 12.0), p);
    canvas.drawLine(const Offset(12.0, 8.5), const Offset(12.0, 12.0), p);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
