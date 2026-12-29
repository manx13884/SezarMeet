import 'dart:math' as math;
import 'dart:ui' as ui;
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

/// Exact constants mirrored 1:1 from `app/public/js/whiteboard.js`.
class InkZeroConstants {
  static const List<double> sizePresets = [1.5, 2.6, 4.2, 7.0, 12.0];
  static const List<String> sizeLabels = ['XS', 'S', 'M', 'L', 'XL'];
  static const List<double> eraserSizes = [8.0, 14.0, 22.0, 34.0, 50.0];
  static const List<Color> highlighterColors = [
    Color(0xFFFDE047),
    Color(0xFF4ADE80),
    Color(0xFF38BDF8),
    Color(0xFFF472B6),
    Color(0xFFFB923C),
    Color(0xFFC084FC),
  ];
  static const List<double> highlighterSizes = [4.5, 7.0, 10.5];
  static const Color chalkWhite = Color(0xFFF5F7FA);
  static const Color inkBlack = Color(0xFF181C24);
  static const Color penRed = Color(0xFFDC2626);
  static const Color penGreen = Color(0xFF16A34A);
  static const double laserLifetimeSec = 0.9;
  static const int maxDcBytes = 12000;
}

enum InkTool { pen1, pen2, pen3, highlighter, eraser, laser, pan, select }
enum InkSmoothMode { smooth, ultra, raw }
enum InkGridMode { dots, lines, none }

/// Single coalesced stylus sample (kept as flat doubles — zero FFI hop on hot path).
class PenSample {
  final double x;
  final double y;
  final double pressure;
  final double tiltX;
  final double tiltY;
  final int timestampUs;
  final bool isEraser;

  const PenSample({
    required this.x,
    required this.y,
    this.pressure = 0.5,
    this.tiltX = 0.0,
    this.tiltY = 0.0,
    required this.timestampUs,
    this.isEraser = false,
  });
}

class _LowPassFilter {
  double? _prev;
  double filter(double value, double alpha) {
    final p = _prev;
    if (p == null) {
      _prev = value;
      return value;
    }
    final out = alpha * value + (1.0 - alpha) * p;
    _prev = out;
    return out;
  }

  void reset() => _prev = null;
}

/// 2D One-Euro stabilizer matching InkZero's `OneEuroFilter2D`.
class OneEuroFilter2D {
  double minCutoff;
  double beta;
  final double dCutoff;

  final _LowPassFilter _x = _LowPassFilter();
  final _LowPassFilter _y = _LowPassFilter();
  final _LowPassFilter _dx = _LowPassFilter();
  final _LowPassFilter _dy = _LowPassFilter();
  double? _lastTsSec;
  double? _lastX;
  double? _lastY;

  OneEuroFilter2D({this.minCutoff = 1.6, this.beta = 0.04, this.dCutoff = 1.0});

  double _alpha(double cutoff, double dt) {
    final tau = 1.0 / (2.0 * math.pi * cutoff);
    return 1.0 / (1.0 + tau / math.max(dt, 1e-4));
  }

  Offset filter(double x, double y, int timestampUs) {
    final ts = timestampUs / 1e6;
    final prevTs = _lastTsSec;
    if (prevTs == null || _lastX == null || _lastY == null) {
      _lastTsSec = ts;
      _lastX = x;
      _lastY = y;
      return Offset(_x.filter(x, 1.0), _y.filter(y, 1.0));
    }
    final dt = math.max(1e-4, ts - prevTs);
    final rawDx = (x - _lastX!) / dt;
    final rawDy = (y - _lastY!) / dt;
    final aD = _alpha(dCutoff, dt);
    final edx = _dx.filter(rawDx, aD);
    final edy = _dy.filter(rawDy, aD);
    final speed = math.sqrt(edx * edx + edy * edy);
    final cutoff = minCutoff + beta * speed;
    final a = _alpha(cutoff, dt);
    _lastTsSec = ts;
    _lastX = x;
    _lastY = y;
    return Offset(_x.filter(x, a), _y.filter(y, a));
  }

  void reset() {
    _x.reset();
    _y.reset();
    _dx.reset();
    _dy.reset();
    _lastTsSec = null;
    _lastX = null;
    _lastY = null;
  }
}

class InkStroke {
  final String id;
  final List<PenSample> points;
  final Color color;
  final double baseWidth;
  final bool isHighlighter;

  InkStroke({
    required this.id,
    required this.points,
    required this.color,
    required this.baseWidth,
    this.isHighlighter = false,
  });
}

class LaserPoint {
  final Offset pos;
  final int timestampUs;
  const LaserPoint(this.pos, this.timestampUs);
}

/// Zero-latency Dart-only InkZero controller:
/// - `staticNotifier` fires ONLY on commit/undo/clear/theme/grid/zoom settle (rebuilds `ui.Picture` cache).
/// - `liveNotifier` fires on pointer samples (repaints ONLY the thin wet-ink `CustomPainter` layer).
/// - Zero `setState()` calls occur on widget trees during active pen drawing.
class InkZeroController {
  final ChangeNotifier staticNotifier = ChangeNotifier();
  final ChangeNotifier liveNotifier = ChangeNotifier();

  final List<InkStroke> committedStrokes = <InkStroke>[];
  final List<InkStroke> _redoStack = <InkStroke>[];
  final List<LaserPoint> laserTrail = <LaserPoint>[];

  final OneEuroFilter2D _filter = OneEuroFilter2D();
  final List<PenSample> activePoints = <PenSample>[];
  Offset? predictedPoint;
  Offset? cursorPos;
  bool isDrawing = false;
  int _strokeSeq = 0;

  // Defaults per user UX spec:
  // Pen 1: Black on light / White on dark; Pen 2: vibrant red; Pen 3: vibrant green; all size M (index 2).
  bool darkCanvas = true;
  InkGridMode gridMode = InkGridMode.dots;
  InkSmoothMode smoothMode = InkSmoothMode.smooth;
  InkTool activeTool = InkTool.pen1;
  List<double> penWidths = [
    InkZeroConstants.sizePresets[2],
    InkZeroConstants.sizePresets[2],
    InkZeroConstants.sizePresets[2],
  ];
  List<Color> penColors = [
    InkZeroConstants.chalkWhite,
    InkZeroConstants.penRed,
    InkZeroConstants.penGreen,
  ];
  Color highlighterColor = InkZeroConstants.highlighterColors[0];
  double highlighterWidth = InkZeroConstants.highlighterSizes[1];

  // Cached static layer picture — rebuilt strictly when staticDirty is true.
  ui.Picture? cachedStaticPicture;
  Size cachedSize = Size.zero;
  bool staticDirty = true;

  // Native coalesced pen channel (wired on Windows to `GetPointerPenInfoHistory` for flutter#198864).
  static const EventChannel _nativePenChannel = EventChannel('com.sezarmeet/stylus_history');

  int get rebuildCountForTest => _staticRebuilds;
  int _staticRebuilds = 0;

  /// Purely notifies listeners without recreating ChangeNotifier.
  void _notifyStatic() {
    staticDirty = true;
    // ignore: invalid_use_of_protected_member, invalid_use_of_visible_for_testing_member
    staticNotifier.notifyListeners();
  }

  void _notifyLive() {
    // ignore: invalid_use_of_protected_member, invalid_use_of_visible_for_testing_member
    liveNotifier.notifyListeners();
  }

  Color activeStrokeColor() {
    switch (activeTool) {
      case InkTool.pen1:
        return penColors[0];
      case InkTool.pen2:
        return penColors[1];
      case InkTool.pen3:
        return penColors[2];
      case InkTool.highlighter:
        return highlighterColor;
      default:
        return penColors[0];
    }
  }

  double activeStrokeWidth() {
    switch (activeTool) {
      case InkTool.pen1:
        return penWidths[0];
      case InkTool.pen2:
        return penWidths[1];
      case InkTool.pen3:
        return penWidths[2];
      case InkTool.highlighter:
        return highlighterWidth;
      default:
        return penWidths[0];
    }
  }

  void setDarkCanvas(bool dark) {
    if (darkCanvas == dark) return;
    darkCanvas = dark;
    // Smart default swap on Pen 1 if user hasn't customized away from black/white
    if (penColors[0] == InkZeroConstants.chalkWhite && !dark) {
      penColors[0] = InkZeroConstants.inkBlack;
    } else if (penColors[0] == InkZeroConstants.inkBlack && dark) {
      penColors[0] = InkZeroConstants.chalkWhite;
    }
    _notifyStatic();
    _notifyLive();
  }

  void setGridMode(InkGridMode mode) {
    if (gridMode == mode) return;
    gridMode = mode;
    _notifyStatic();
  }

  void setTool(InkTool tool) {
    activeTool = tool;
    _notifyLive();
  }

  void onPointerDown(PenSample raw) {
    cursorPos = Offset(raw.x, raw.y);
    if (activeTool == InkTool.laser && !raw.isEraser) {
      laserTrail.add(LaserPoint(Offset(raw.x, raw.y), raw.timestampUs));
      _notifyLive();
      return;
    }
    if (raw.isEraser || activeTool == InkTool.eraser) {
      _eraseNear(Offset(raw.x, raw.y));
      return;
    }
    isDrawing = true;
    activePoints.clear();
    predictedPoint = null;
    _filter.reset();
    final filtered = _applySmoothing(raw);
    activePoints.add(PenSample(
      x: filtered.dx,
      y: filtered.dy,
      pressure: raw.pressure.clamp(0.05, 1.0),
      tiltX: raw.tiltX,
      tiltY: raw.tiltY,
      timestampUs: raw.timestampUs,
    ));
    _notifyLive();
  }

  void onPointerMoveBatch(List<PenSample> samples) {
    if (samples.isEmpty) return;
    for (final raw in samples) {
      cursorPos = Offset(raw.x, raw.y);
      if (activeTool == InkTool.laser && !raw.isEraser) {
        laserTrail.add(LaserPoint(Offset(raw.x, raw.y), raw.timestampUs));
        continue;
      }
      if (raw.isEraser || activeTool == InkTool.eraser) {
        _eraseNear(Offset(raw.x, raw.y));
        continue;
      }
      if (!isDrawing) continue;
      final filtered = _applySmoothing(raw);
      activePoints.add(PenSample(
        x: filtered.dx,
        y: filtered.dy,
        pressure: raw.pressure.clamp(0.05, 1.0),
        tiltX: raw.tiltX,
        tiltY: raw.tiltY,
        timestampUs: raw.timestampUs,
      ));
    }
    _pruneLaser(samples.last.timestampUs);
    _updateWetInkPrediction();
    _notifyLive();
  }

  void onPointerUp() {
    if (!isDrawing) return;
    isDrawing = false;
    predictedPoint = null;
    if (activePoints.isNotEmpty) {
      committedStrokes.add(InkStroke(
        id: 's_${++_strokeSeq}',
        points: List<PenSample>.from(activePoints),
        color: activeStrokeColor(),
        baseWidth: activeStrokeWidth(),
        isHighlighter: activeTool == InkTool.highlighter,
      ));
      _redoStack.clear();
      activePoints.clear();
      _notifyStatic();
    }
    _notifyLive();
  }

  void _eraseNear(Offset p) {
    final radius = InkZeroConstants.eraserSizes[2] * 0.6;
    final r2 = radius * radius;
    final before = committedStrokes.length;
    committedStrokes.removeWhere((s) => s.points.any((pt) {
          final dx = pt.x - p.dx;
          final dy = pt.y - p.dy;
          return dx * dx + dy * dy <= r2;
        }));
    if (committedStrokes.length != before) {
      _notifyStatic();
    }
  }

  Offset _applySmoothing(PenSample raw) {
    switch (smoothMode) {
      case InkSmoothMode.raw:
        return Offset(raw.x, raw.y);
      case InkSmoothMode.ultra:
        _filter.minCutoff = 1.1;
        _filter.beta = 0.025;
        return _filter.filter(raw.x, raw.y, raw.timestampUs);
      case InkSmoothMode.smooth:
        _filter.minCutoff = 1.8;
        _filter.beta = 0.045;
        return _filter.filter(raw.x, raw.y, raw.timestampUs);
    }
  }

  /// Curvature-damped wet-ink prediction (~8ms lookahead) to reduce perceived stylus latency.
  void _updateWetInkPrediction() {
    final n = activePoints.length;
    if (n < 3) {
      predictedPoint = null;
      return;
    }
    final p0 = activePoints[n - 3];
    final p1 = activePoints[n - 2];
    final p2 = activePoints[n - 1];
    final v1x = p1.x - p0.x;
    final v1y = p1.y - p0.y;
    final v2x = p2.x - p1.x;
    final v2y = p2.y - p1.y;
    final mag1 = math.sqrt(v1x * v1x + v1y * v1y);
    final mag2 = math.sqrt(v2x * v2x + v2y * v2y);
    if (mag1 < 0.5 || mag2 < 0.5) {
      predictedPoint = null;
      return;
    }
    final cosAngle = ((v1x * v2x + v1y * v2y) / (mag1 * mag2)).clamp(-1.0, 1.0);
    // Dampen prediction sharply on tight corners so ink never overshoots.
    final damping = math.max(0.0, cosAngle) * 0.65;
    final dt = math.max(1.0, (p2.timestampUs - p1.timestampUs) / 1000.0);
    final scale = (8.0 / dt).clamp(0.0, 1.2) * damping;
    predictedPoint = Offset(p2.x + v2x * scale, p2.y + v2y * scale);
  }

  void _pruneLaser(int nowUs) {
    final cutoffUs = nowUs - (InkZeroConstants.laserLifetimeSec * 1e6).round();
    laserTrail.removeWhere((p) => p.timestampUs < cutoffUs);
  }

  void undo() {
    if (committedStrokes.isEmpty) return;
    _redoStack.add(committedStrokes.removeLast());
    _notifyStatic();
  }

  void redo() {
    if (_redoStack.isEmpty) return;
    committedStrokes.add(_redoStack.removeLast());
    _notifyStatic();
  }

  void clearPage() {
    if (committedStrokes.isEmpty) return;
    committedStrokes.clear();
    _redoStack.clear();
    _notifyStatic();
  }

  void rebuildStaticPicture(Size size) {
    if (!staticDirty && cachedStaticPicture != null && cachedSize == size) return;
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder, Offset.zero & size);

    // Background
    final bg = darkCanvas ? const Color(0xFF0E131D) : const Color(0xFFFFFFFF);
    canvas.drawRect(Offset.zero & size, Paint()..color = bg);

    // Grid
    if (gridMode == InkGridMode.dots) {
      final dotPaint = Paint()
        ..color = darkCanvas ? const Color(0x2894A3B8) : const Color(0x3364748B);
      const step = 28.0;
      for (double y = step; y < size.height; y += step) {
        for (double x = step; x < size.width; x += step) {
          canvas.drawCircle(Offset(x, y), 1.0, dotPaint);
        }
      }
    } else if (gridMode == InkGridMode.lines) {
      final linePaint = Paint()
        ..color = darkCanvas ? const Color(0x1894A3B8) : const Color(0x1F64748B)
        ..strokeWidth = 1.0;
      const step = 28.0;
      for (double y = step; y < size.height; y += step) {
        canvas.drawLine(Offset(0, y), Offset(size.width, y), linePaint);
      }
      for (double x = step; x < size.width; x += step) {
        canvas.drawLine(Offset(x, 0), Offset(x, size.height), linePaint);
      }
    }

    // Committed strokes (auto-adapt Pen 1 white<->black contrast on theme switch)
    for (final s in committedStrokes) {
      Color drawColor = s.color;
      if (!darkCanvas && drawColor == InkZeroConstants.chalkWhite) {
        drawColor = InkZeroConstants.inkBlack;
      } else if (darkCanvas && drawColor == InkZeroConstants.inkBlack) {
        drawColor = InkZeroConstants.chalkWhite;
      }
      _paintStroke(canvas, s.points, drawColor, s.baseWidth, s.isHighlighter, null);
    }

    cachedStaticPicture?.dispose();
    cachedStaticPicture = recorder.endRecording();
    cachedSize = size;
    staticDirty = false;
    _staticRebuilds++;
  }

  static void _paintStroke(
    Canvas canvas,
    List<PenSample> pts,
    Color color,
    double baseWidth,
    bool isHighlighter,
    Offset? predicted,
  ) {
    if (pts.isEmpty) return;
    if (isHighlighter) {
      // Union-masked highlighter inside dirty-rect saveLayer => zero overlap darkening!
      Rect bounds = Rect.fromLTWH(pts.first.x, pts.first.y, 1, 1);
      for (final p in pts) {
        bounds = bounds.expandToInclude(Rect.fromCircle(center: Offset(p.x, p.y), radius: baseWidth));
      }
      canvas.saveLayer(bounds.inflate(baseWidth), Paint()..color = color.withValues(alpha: 0.36));
      final pnt = Paint()
        ..color = color.withValues(alpha: 1.0)
        ..strokeWidth = baseWidth * 2.0
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round
        ..style = PaintingStyle.stroke;
      final path = Path()..moveTo(pts.first.x, pts.first.y);
      for (int i = 1; i < pts.length; i++) {
        path.lineTo(pts[i].x, pts[i].y);
      }
      if (predicted != null) path.lineTo(predicted.dx, predicted.dy);
      canvas.drawPath(path, pnt);
      canvas.restore();
      return;
    }

    final paint = Paint()
      ..color = color
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..style = PaintingStyle.stroke;

    if (pts.length == 1) {
      paint.style = PaintingStyle.fill;
      canvas.drawCircle(Offset(pts[0].x, pts[0].y), math.max(0.6, baseWidth * pts[0].pressure * 0.5), paint);
      return;
    }
    for (int i = 1; i < pts.length; i++) {
      final a = pts[i - 1];
      final b = pts[i];
      paint.strokeWidth = math.max(0.8, baseWidth * (0.35 + 0.85 * ((a.pressure + b.pressure) * 0.5)));
      canvas.drawLine(Offset(a.x, a.y), Offset(b.x, b.y), paint);
    }
    if (predicted != null) {
      final last = pts.last;
      paint.strokeWidth = math.max(0.8, baseWidth * (0.35 + 0.85 * last.pressure));
      canvas.drawLine(Offset(last.x, last.y), predicted, paint);
    }
  }

  /// Exposes platform channel name for Windows `GetPointerPenInfoHistory` hook.
  static EventChannel get nativePenHistoryChannel => _nativePenChannel;

  void dispose() {
    cachedStaticPicture?.dispose();
    staticNotifier.dispose();
    liveNotifier.dispose();
  }
}

class _StaticBoardPainter extends CustomPainter {
  final InkZeroController controller;
  _StaticBoardPainter(this.controller) : super(repaint: controller.staticNotifier);

  @override
  void paint(Canvas canvas, Size size) {
    controller.rebuildStaticPicture(size);
    final pic = controller.cachedStaticPicture;
    if (pic != null) canvas.drawPicture(pic);
  }

  @override
  bool shouldRepaint(covariant _StaticBoardPainter oldDelegate) => oldDelegate.controller != controller;
}

class _LiveInkPainter extends CustomPainter {
  final InkZeroController controller;
  _LiveInkPainter(this.controller) : super(repaint: controller.liveNotifier);

  @override
  void paint(Canvas canvas, Size size) {
    if (controller.isDrawing && controller.activePoints.isNotEmpty) {
      InkZeroController._paintStroke(
        canvas,
        controller.activePoints,
        controller.activeStrokeColor(),
        controller.activeStrokeWidth(),
        controller.activeTool == InkTool.highlighter,
        controller.predictedPoint,
      );
    }
    // Tapered neon laser comet trail
    final trail = controller.laserTrail;
    if (trail.length >= 2) {
      final lastTs = trail.last.timestampUs;
      final glow = Paint()
        ..color = const Color(0x88FF2D55)
        ..strokeCap = StrokeCap.round
        ..style = PaintingStyle.stroke;
      final core = Paint()
        ..color = const Color(0xFFFFFFFF)
        ..strokeCap = StrokeCap.round
        ..style = PaintingStyle.stroke;
      for (int i = 1; i < trail.length; i++) {
        final ageSec = (lastTs - trail[i].timestampUs) / 1e6;
        final t = (1.0 - ageSec / InkZeroConstants.laserLifetimeSec).clamp(0.0, 1.0);
        if (t <= 0) continue;
        glow.strokeWidth = 9.0 * t;
        core.strokeWidth = 2.6 * t;
        canvas.drawLine(trail[i - 1].pos, trail[i].pos, glow);
        canvas.drawLine(trail[i - 1].pos, trail[i].pos, core);
      }
    }
  }

  @override
  bool shouldRepaint(covariant _LiveInkPainter oldDelegate) => oldDelegate.controller != controller;
}

/// Dual-layer `RepaintBoundary` InkZero canvas surface (zero widget rebuilds during ink strokes).
class InkZeroCanvasSurface extends StatelessWidget {
  final InkZeroController controller;
  const InkZeroCanvasSurface({super.key, required this.controller});

  @override
  Widget build(BuildContext context) {
    return Listener(
      behavior: HitTestBehavior.opaque,
      onPointerDown: (e) {
        controller.onPointerDown(PenSample(
          x: e.localPosition.dx,
          y: e.localPosition.dy,
          pressure: e.pressureMax > 0 ? (e.pressure / e.pressureMax).clamp(0.05, 1.0) : 0.5,
          tiltX: e.tilt,
          timestampUs: e.timeStamp.inMicroseconds,
          isEraser: e.kind == ui.PointerDeviceKind.invertedStylus,
        ));
      },
      onPointerMove: (e) {
        controller.onPointerMoveBatch([
          PenSample(
            x: e.localPosition.dx,
            y: e.localPosition.dy,
            pressure: e.pressureMax > 0 ? (e.pressure / e.pressureMax).clamp(0.05, 1.0) : 0.5,
            tiltX: e.tilt,
            timestampUs: e.timeStamp.inMicroseconds,
            isEraser: e.kind == ui.PointerDeviceKind.invertedStylus,
          ),
        ]);
      },
      onPointerUp: (_) => controller.onPointerUp(),
      onPointerCancel: (_) => controller.onPointerUp(),
      child: Stack(
        fit: StackFit.expand,
        children: [
          RepaintBoundary(
            child: CustomPaint(
              painter: _StaticBoardPainter(controller),
              isComplex: true,
              willChange: false,
            ),
          ),
          RepaintBoundary(
            child: CustomPaint(
              painter: _LiveInkPainter(controller),
              isComplex: false,
              willChange: true,
            ),
          ),
        ],
      ),
    );
  }
}
