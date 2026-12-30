import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui;
import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

/// Exact constants mirrored 1:1 from `app/public/js/whiteboard.js`.
class InkZeroConstants {
  static const List<double> sizePresets = [1.5, 2.6, 4.2, 7.0, 12.0];
  static const List<String> sizeLabels = ['XS', 'S', 'M', 'L', 'XL'];
  static const List<double> eraserSizes = [8.0, 14.0, 22.0, 34.0, 50.0];
  static const List<Color> penPalette = [
    Color(0xFFF5F7FA),
    Color(0xFF181C24),
    Color(0xFFDC2626),
    Color(0xFF16A34A),
    Color(0xFF2563EB),
    Color(0xFFD97706),
    Color(0xFF9333EA),
    Color(0xFF0D9488),
  ];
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
enum InkShapeType { none, line, arrow, rect, ellipse }
enum InkSmoothMode { smooth, ultra, raw }
enum InkGridMode { dots, lines, none }

/// Single coalesced stylus sample (flat doubles — zero FFI hop on hot path).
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

  PenSample translated(double dx, double dy) => PenSample(
        x: x + dx,
        y: y + dy,
        pressure: pressure,
        tiltX: tiltX,
        tiltY: tiltY,
        timestampUs: timestampUs,
        isEraser: isEraser,
      );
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
  final InkShapeType shape;
  final bool dashed;

  InkStroke({
    required this.id,
    required this.points,
    required this.color,
    required this.baseWidth,
    this.isHighlighter = false,
    this.shape = InkShapeType.none,
    this.dashed = false,
  });

  InkStroke translated(double dx, double dy) => InkStroke(
        id: id,
        points: [for (final p in points) p.translated(dx, dy)],
        color: color,
        baseWidth: baseWidth,
        isHighlighter: isHighlighter,
        shape: shape,
        dashed: dashed,
      );

  Rect bounds() {
    if (points.isEmpty) return Rect.zero;
    double minX = points.first.x;
    double maxX = points.first.x;
    double minY = points.first.y;
    double maxY = points.first.y;
    for (final p in points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return Rect.fromLTRB(minX, minY, maxX, maxY).inflate(baseWidth + 6);
  }

  Map<String, dynamic> toWireJson({required int page}) => {
        't': 'wb:stroke',
        'page': page,
        'stroke': {
          'id': id,
          'color': '#${(color.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0')}',
          'width': baseWidth,
          'highlighter': isHighlighter,
          'shape': shape.name,
          'dashed': dashed,
          'pts': [
            for (final p in points)
              [
                double.parse(p.x.toStringAsFixed(1)),
                double.parse(p.y.toStringAsFixed(1)),
                double.parse(p.pressure.toStringAsFixed(2)),
              ],
          ],
        },
      };

  static InkStroke? fromWireJson(Map<String, dynamic> raw) {
    final id = raw['id']?.toString() ?? 'r_${DateTime.now().microsecondsSinceEpoch}';
    final hex = raw['color']?.toString() ?? '#f5f7fa';
    Color col = InkZeroConstants.chalkWhite;
    if (hex.startsWith('#') && hex.length == 7) {
      final parsed = int.tryParse(hex.substring(1), radix: 16);
      if (parsed != null) col = Color(0xFF000000 | parsed);
    }
    final width = (raw['width'] as num?)?.toDouble() ?? InkZeroConstants.sizePresets[2];
    final isHl = raw['highlighter'] == true;
    final dashed = raw['dashed'] == true;
    final shapeName = raw['shape']?.toString() ?? 'none';
    final shape = InkShapeType.values.firstWhere(
      (s) => s.name == shapeName,
      orElse: () => InkShapeType.none,
    );
    final rawPts = (raw['pts'] as List?) ?? const [];
    final pts = <PenSample>[];
    int ts = 0;
    for (final p in rawPts) {
      if (p is List && p.length >= 2) {
        final x = (p[0] as num?)?.toDouble() ?? 0.0;
        final y = (p[1] as num?)?.toDouble() ?? 0.0;
        final pr = p.length >= 3 ? ((p[2] as num?)?.toDouble() ?? 0.5) : 0.5;
        pts.add(PenSample(x: x, y: y, pressure: pr.clamp(0.05, 1.0), timestampUs: ts));
        ts += 5000;
      }
    }
    if (pts.isEmpty) return null;
    return InkStroke(
      id: id,
      points: pts,
      color: col,
      baseWidth: width,
      isHighlighter: isHl,
      shape: shape,
      dashed: dashed,
    );
  }
}

class LaserPoint {
  final Offset pos;
  final int timestampUs;
  const LaserPoint(this.pos, this.timestampUs);
}

/// Zero-latency Dart-only InkZero controller:
/// - `staticNotifier` fires ONLY on commit/undo/clear/theme/grid/zoom/pan settle.
/// - `liveNotifier` fires on pointer samples (repaints ONLY the thin wet-ink layer).
/// - ZERO `setState()` calls occur on widget trees during active pen drawing.
/// - Supports freehand pressure ink, smooth midpoint Bézier curves, shapes (`line`,
///   `arrow`, `rect`, `ellipse` + dashed), dual eraser, auto-fading neon laser,
///   pan/zoom inverse transform, select+drag, and remote E2EE sync callbacks.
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
  Offset? _shapeStart;
  Offset? _shapeCurrent;
  bool isDrawing = false;
  bool _isPanning = false;
  Offset _panStartScreen = Offset.zero;
  Offset _panStartOffset = Offset.zero;
  String? selectedStrokeId;
  Offset? _selectLastPos;
  int _strokeSeq = 0;
  Timer? _laserDecayTimer;
  int _lastLaserNowUs = 0;

  // Callbacks to keep InkZeroPanel decoupled from the 200Hz hot path
  void Function(InkStroke stroke)? onStrokeCommitted;
  void Function(String strokeId)? onStrokeErased;
  void Function(Offset pos)? onPanChanged;
  void Function(Offset worldPos)? onCursorMoved;
  void Function(double deltaZoom, Offset focalLocal)? onWheelZoom;
  VoidCallback? onTransformSettled;

  // Defaults per user UX spec:
  // Pen 1: Black on light / White on dark; Pen 2: vibrant red; Pen 3: vibrant green; all size M (index 2).
  bool darkCanvas = true;
  InkGridMode gridMode = InkGridMode.dots;
  InkSmoothMode smoothMode = InkSmoothMode.smooth;
  InkTool activeTool = InkTool.pen1;
  InkShapeType activeShape = InkShapeType.none;
  bool dashed = false;
  int eraserSizeIndex = 2;
  Offset panOffset = Offset.zero;
  double zoom = 1.0;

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

  // Reusable paint & path objects to eliminate GC allocations on the 200Hz hot path.
  static final Paint _sharedStrokePaint = Paint()
    ..strokeCap = StrokeCap.round
    ..strokeJoin = StrokeJoin.round
    ..style = PaintingStyle.stroke;
  static final Path _sharedPath = Path();

  // Native coalesced pen channel (wired on Windows to `GetPointerPenInfoHistory` for flutter#198864).
  static const EventChannel _nativePenChannel = EventChannel('com.sezarmeet/stylus_history');

  int get rebuildCountForTest => _staticRebuilds;
  int _staticRebuilds = 0;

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

  double get activeEraserRadius => InkZeroConstants.eraserSizes[eraserSizeIndex.clamp(0, InkZeroConstants.eraserSizes.length - 1)] * 0.6;

  void setDarkCanvas(bool dark) {
    if (darkCanvas == dark) return;
    darkCanvas = dark;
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
    if (tool != InkTool.select) selectedStrokeId = null;
    _notifyLive();
    _notifyStatic();
  }

  void setShape(InkShapeType shape) {
    activeShape = shape;
    if (shape != InkShapeType.none) selectedStrokeId = null;
    _notifyLive();
  }

  void setPenColor(int slot, Color color) {
    if (slot < 0 || slot >= penColors.length) return;
    penColors[slot] = color;
    _notifyLive();
  }

  void setHighlighterColor(Color color) {
    highlighterColor = color;
    _notifyLive();
  }

  void setSmoothMode(InkSmoothMode mode) {
    smoothMode = mode;
  }

  void addRemoteStroke(InkStroke stroke) {
    if (committedStrokes.any((s) => s.id == stroke.id)) return;
    committedStrokes.add(stroke);
    _notifyStatic();
  }

  void removeStrokeById(String id) {
    final before = committedStrokes.length;
    committedStrokes.removeWhere((s) => s.id == id);
    if (committedStrokes.length != before) {
      if (selectedStrokeId == id) selectedStrokeId = null;
      _notifyStatic();
    }
  }

  void _ensureLaserDecayTimer() {
    if (_laserDecayTimer != null) return;
    _laserDecayTimer = Timer.periodic(const Duration(milliseconds: 20), (t) {
      if (laserTrail.isEmpty) {
        t.cancel();
        _laserDecayTimer = null;
        return;
      }
      _lastLaserNowUs += 20000;
      _pruneLaser(_lastLaserNowUs);
      _notifyLive();
      if (laserTrail.isEmpty) {
        t.cancel();
        _laserDecayTimer = null;
      }
    });
  }

  void onPointerDown(PenSample raw, {bool forcePan = false, Offset? screenPos}) {
    cursorPos = Offset(raw.x, raw.y);
    onCursorMoved?.call(cursorPos!);

    if (forcePan || activeTool == InkTool.pan) {
      _isPanning = true;
      _panStartScreen = screenPos ?? Offset(raw.x, raw.y);
      _panStartOffset = panOffset;
      return;
    }

    if (activeTool == InkTool.laser && !raw.isEraser) {
      _lastLaserNowUs = raw.timestampUs;
      laserTrail.add(LaserPoint(Offset(raw.x, raw.y), raw.timestampUs));
      _ensureLaserDecayTimer();
      _notifyLive();
      return;
    }

    if (raw.isEraser || activeTool == InkTool.eraser) {
      _eraseNear(Offset(raw.x, raw.y));
      _notifyLive();
      return;
    }

    if (activeTool == InkTool.select && activeShape == InkShapeType.none) {
      final hit = _hitTestStroke(Offset(raw.x, raw.y));
      selectedStrokeId = hit?.id;
      _selectLastPos = Offset(raw.x, raw.y);
      _notifyStatic();
      return;
    }

    if (activeShape != InkShapeType.none) {
      isDrawing = true;
      _shapeStart = Offset(raw.x, raw.y);
      _shapeCurrent = _shapeStart;
      _notifyLive();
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

  void onPointerMoveBatch(List<PenSample> samples, {Offset? screenPos}) {
    if (samples.isEmpty) return;
    if (_isPanning) {
      final sp = screenPos ?? Offset(samples.last.x, samples.last.y);
      final dx = sp.dx - _panStartScreen.dx;
      final dy = sp.dy - _panStartScreen.dy;
      panOffset = Offset(_panStartOffset.dx + dx, _panStartOffset.dy + dy);
      onPanChanged?.call(panOffset);
      return;
    }
    for (final raw in samples) {
      final pos = Offset(raw.x, raw.y);
      cursorPos = pos;
      if (activeTool == InkTool.laser && !raw.isEraser) {
        _lastLaserNowUs = raw.timestampUs;
        laserTrail.add(LaserPoint(pos, raw.timestampUs));
        _ensureLaserDecayTimer();
        continue;
      }
      if (raw.isEraser || activeTool == InkTool.eraser) {
        _eraseNear(pos);
        continue;
      }
      if (activeTool == InkTool.select && activeShape == InkShapeType.none && selectedStrokeId != null && _selectLastPos != null) {
        final dx = pos.dx - _selectLastPos!.dx;
        final dy = pos.dy - _selectLastPos!.dy;
        _selectLastPos = pos;
        final idx = committedStrokes.indexWhere((s) => s.id == selectedStrokeId);
        if (idx >= 0) {
          committedStrokes[idx] = committedStrokes[idx].translated(dx, dy);
          _notifyStatic();
        }
        continue;
      }
      if (!isDrawing) continue;
      if (activeShape != InkShapeType.none) {
        _shapeCurrent = pos;
        continue;
      }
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
    onCursorMoved?.call(cursorPos!);
    if (!_isPanning && activeShape == InkShapeType.none && activeTool != InkTool.eraser) {
      _pruneLaser(samples.last.timestampUs);
      _updateWetInkPrediction();
    }
    _notifyLive();
  }

  void onPointerUp() {
    if (_isPanning) {
      _isPanning = false;
      onTransformSettled?.call();
      return;
    }
    if (activeTool == InkTool.select && activeShape == InkShapeType.none) {
      _selectLastPos = null;
      return;
    }
    if (!isDrawing) return;
    isDrawing = false;
    predictedPoint = null;

    if (activeShape != InkShapeType.none && _shapeStart != null && _shapeCurrent != null) {
      final s = _shapeStart!;
      final e = _shapeCurrent!;
      _shapeStart = null;
      _shapeCurrent = null;
      if ((e - s).distance >= 2.0) {
        final stroke = InkStroke(
          id: 's_${DateTime.now().microsecondsSinceEpoch}_${++_strokeSeq}',
          points: [
            PenSample(x: s.dx, y: s.dy, pressure: 0.6, timestampUs: 0),
            PenSample(x: e.dx, y: e.dy, pressure: 0.6, timestampUs: 1000),
          ],
          color: activeStrokeColor(),
          baseWidth: activeStrokeWidth(),
          shape: activeShape,
          dashed: dashed,
        );
        committedStrokes.add(stroke);
        _redoStack.clear();
        _notifyStatic();
        onStrokeCommitted?.call(stroke);
      }
      _notifyLive();
      return;
    }

    if (activePoints.isNotEmpty) {
      final stroke = InkStroke(
        id: 's_${DateTime.now().microsecondsSinceEpoch}_${++_strokeSeq}',
        points: List<PenSample>.from(activePoints),
        color: activeStrokeColor(),
        baseWidth: activeStrokeWidth(),
        isHighlighter: activeTool == InkTool.highlighter,
        dashed: dashed,
      );
      committedStrokes.add(stroke);
      _redoStack.clear();
      activePoints.clear();
      _notifyStatic();
      onStrokeCommitted?.call(stroke);
    }
    _notifyLive();
  }

  InkStroke? _hitTestStroke(Offset p) {
    for (int i = committedStrokes.length - 1; i >= 0; i--) {
      if (committedStrokes[i].bounds().contains(p)) {
        return committedStrokes[i];
      }
    }
    return null;
  }

  void _eraseNear(Offset p) {
    final radius = activeEraserRadius;
    final r2 = radius * radius;
    final removedIds = <String>[];
    committedStrokes.removeWhere((s) {
      bool hit;
      if (s.shape != InkShapeType.none) {
        hit = s.bounds().inflate(radius * 0.5).contains(p);
      } else {
        hit = s.points.any((pt) {
          final dx = pt.x - p.dx;
          final dy = pt.y - p.dy;
          return dx * dx + dy * dy <= r2;
        });
      }
      if (hit) removedIds.add(s.id);
      return hit;
    });
    if (removedIds.isNotEmpty) {
      _notifyStatic();
      for (final id in removedIds) {
        onStrokeErased?.call(id);
      }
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
        _filter.minCutoff = 2.2;
        _filter.beta = 0.055;
        return _filter.filter(raw.x, raw.y, raw.timestampUs);
    }
  }

  /// Curvature-damped wet-ink prediction (~10ms lookahead) for zero-feel stylus latency.
  void _updateWetInkPrediction() {
    if (smoothMode == InkSmoothMode.raw) {
      predictedPoint = null;
      return;
    }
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
    if (mag1 < 0.4 || mag2 < 0.4) {
      predictedPoint = null;
      return;
    }
    final cosAngle = ((v1x * v2x + v1y * v2y) / (mag1 * mag2)).clamp(-1.0, 1.0);
    final damping = math.max(0.0, cosAngle) * 0.72;
    final dt = math.max(1.0, (p2.timestampUs - p1.timestampUs) / 1000.0);
    final scale = (10.0 / dt).clamp(0.0, 1.35) * damping;
    predictedPoint = Offset(p2.x + v2x * scale, p2.y + v2y * scale);
  }

  void _pruneLaser(int nowUs) {
    final cutoffUs = nowUs - (InkZeroConstants.laserLifetimeSec * 1e6).round();
    laserTrail.removeWhere((p) => p.timestampUs < cutoffUs);
  }

  bool get canUndo => committedStrokes.isNotEmpty;
  bool get canRedo => _redoStack.isNotEmpty;

  InkStroke? undo() {
    if (committedStrokes.isEmpty) return null;
    final s = committedStrokes.removeLast();
    _redoStack.add(s);
    selectedStrokeId = null;
    _notifyStatic();
    return s;
  }

  InkStroke? redo() {
    if (_redoStack.isEmpty) return null;
    final s = _redoStack.removeLast();
    committedStrokes.add(s);
    _notifyStatic();
    return s;
  }

  void replacePageStrokes(List<InkStroke> strokes, List<InkStroke> redo) {
    committedStrokes
      ..clear()
      ..addAll(strokes);
    _redoStack
      ..clear()
      ..addAll(redo);
    selectedStrokeId = null;
    _notifyStatic();
  }

  List<InkStroke> copyRedoStack() => List.of(_redoStack);

  void clearPage() {
    if (committedStrokes.isEmpty && _redoStack.isEmpty) return;
    committedStrokes.clear();
    _redoStack.clear();
    selectedStrokeId = null;
    _notifyStatic();
  }

  void rebuildStaticPicture(Size size) {
    if (!staticDirty && cachedStaticPicture != null && cachedSize == size) return;
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder, Offset.zero & size);

    final bg = darkCanvas ? const Color(0xFF0E131D) : const Color(0xFFFFFFFF);
    canvas.drawRect(Offset.zero & size, Paint()..color = bg);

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

    for (final s in committedStrokes) {
      Color drawColor = s.color;
      if (!darkCanvas && drawColor == InkZeroConstants.chalkWhite) {
        drawColor = InkZeroConstants.inkBlack;
      } else if (darkCanvas && drawColor == InkZeroConstants.inkBlack) {
        drawColor = InkZeroConstants.chalkWhite;
      }
      if (s.shape != InkShapeType.none && s.points.length >= 2) {
        _paintShape(
          canvas,
          Offset(s.points.first.x, s.points.first.y),
          Offset(s.points.last.x, s.points.last.y),
          s.shape,
          drawColor,
          s.baseWidth,
          s.dashed,
        );
      } else {
        _paintStroke(canvas, s.points, drawColor, s.baseWidth, s.isHighlighter, s.dashed, null);
      }
      if (s.id == selectedStrokeId) {
        final selPaint = Paint()
          ..color = const Color(0xFF14B8A6)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.4;
        canvas.drawRect(s.bounds(), selPaint);
      }
    }

    cachedStaticPicture?.dispose();
    cachedStaticPicture = recorder.endRecording();
    cachedSize = size;
    staticDirty = false;
    _staticRebuilds++;
  }

  static void _drawDashedPath(Canvas canvas, Path path, Paint paint) {
    for (final metric in path.computeMetrics()) {
      double dist = 0.0;
      const dashLen = 10.0;
      const gapLen = 6.0;
      while (dist < metric.length) {
        final next = math.min(dist + dashLen, metric.length);
        canvas.drawPath(metric.extractPath(dist, next), paint);
        dist += dashLen + gapLen;
      }
    }
  }

  static void _paintShape(
    Canvas canvas,
    Offset start,
    Offset end,
    InkShapeType shape,
    Color color,
    double width,
    bool dashed,
  ) {
    final pnt = _sharedStrokePaint
      ..color = color
      ..strokeWidth = math.max(1.2, width)
      ..style = PaintingStyle.stroke;
    _sharedPath.reset();
    switch (shape) {
      case InkShapeType.line:
        _sharedPath.moveTo(start.dx, start.dy);
        _sharedPath.lineTo(end.dx, end.dy);
      case InkShapeType.arrow:
        _sharedPath.moveTo(start.dx, start.dy);
        _sharedPath.lineTo(end.dx, end.dy);
        final angle = math.atan2(end.dy - start.dy, end.dx - start.dx);
        final headLen = math.max(10.0, width * 3.2);
        _sharedPath.moveTo(end.dx, end.dy);
        _sharedPath.lineTo(end.dx - headLen * math.cos(angle - 0.45), end.dy - headLen * math.sin(angle - 0.45));
        _sharedPath.moveTo(end.dx, end.dy);
        _sharedPath.lineTo(end.dx - headLen * math.cos(angle + 0.45), end.dy - headLen * math.sin(angle + 0.45));
      case InkShapeType.rect:
        _sharedPath.addRect(Rect.fromPoints(start, end));
      case InkShapeType.ellipse:
        _sharedPath.addOval(Rect.fromPoints(start, end));
      case InkShapeType.none:
        return;
    }
    if (dashed) {
      _drawDashedPath(canvas, _sharedPath, pnt);
    } else {
      canvas.drawPath(_sharedPath, pnt);
    }
  }

  static void _paintStroke(
    Canvas canvas,
    List<PenSample> pts,
    Color color,
    double baseWidth,
    bool isHighlighter,
    bool dashed,
    Offset? predicted,
  ) {
    if (pts.isEmpty) return;
    if (isHighlighter) {
      Rect bounds = Rect.fromLTWH(pts.first.x, pts.first.y, 1, 1);
      for (final p in pts) {
        bounds = bounds.expandToInclude(Rect.fromCircle(center: Offset(p.x, p.y), radius: baseWidth));
      }
      if (predicted != null) {
        bounds = bounds.expandToInclude(Rect.fromCircle(center: predicted, radius: baseWidth));
      }
      canvas.saveLayer(bounds.inflate(baseWidth), Paint()..color = color.withValues(alpha: 0.36));
      final pnt = _sharedStrokePaint
        ..color = color.withValues(alpha: 1.0)
        ..strokeWidth = baseWidth * 2.0
        ..style = PaintingStyle.stroke;
      _buildSmoothPath(pts, predicted);
      canvas.drawPath(_sharedPath, pnt);
      canvas.restore();
      return;
    }

    if (pts.length == 1) {
      final dot = _sharedStrokePaint
        ..color = color
        ..style = PaintingStyle.fill;
      canvas.drawCircle(Offset(pts[0].x, pts[0].y), math.max(0.6, baseWidth * pts[0].pressure * 0.5), dot);
      return;
    }

    // Fast path for dashed strokes or uniform pressure: single smooth Bézier path draw call
    if (dashed) {
      final pnt = _sharedStrokePaint
        ..color = color
        ..strokeWidth = math.max(1.0, baseWidth)
        ..style = PaintingStyle.stroke;
      _buildSmoothPath(pts, predicted);
      _drawDashedPath(canvas, _sharedPath, pnt);
      return;
    }

    final paint = _sharedStrokePaint
      ..color = color
      ..style = PaintingStyle.stroke;

    // Check if pressure actually varies meaningfully (mouse = constant 0.5 -> 1 drawPath call!)
    final firstP = pts.first.pressure;
    bool varied = false;
    for (int i = 1; i < pts.length; i++) {
      if ((pts[i].pressure - firstP).abs() > 0.04) {
        varied = true;
        break;
      }
    }
    if (!varied) {
      paint.strokeWidth = math.max(0.8, baseWidth * (0.35 + 0.85 * firstP));
      _buildSmoothPath(pts, predicted);
      canvas.drawPath(_sharedPath, paint);
      return;
    }

    // Pressure-sensitive stylus ink: smooth midpoint quadratic curves per segment
    for (int i = 1; i < pts.length; i++) {
      final a = pts[i - 1];
      final b = pts[i];
      paint.strokeWidth = math.max(0.8, baseWidth * (0.35 + 0.85 * ((a.pressure + b.pressure) * 0.5)));
      if (i < pts.length - 1) {
        final next = pts[i + 1];
        final mid1x = (a.x + b.x) * 0.5;
        final mid1y = (a.y + b.y) * 0.5;
        final mid2x = (b.x + next.x) * 0.5;
        final mid2y = (b.y + next.y) * 0.5;
        _sharedPath.reset();
        _sharedPath.moveTo(mid1x, mid1y);
        _sharedPath.quadraticBezierTo(b.x, b.y, mid2x, mid2y);
        canvas.drawPath(_sharedPath, paint);
      } else {
        canvas.drawLine(Offset(a.x, a.y), Offset(b.x, b.y), paint);
      }
    }
    if (predicted != null) {
      final last = pts.last;
      paint.strokeWidth = math.max(0.8, baseWidth * (0.35 + 0.85 * last.pressure));
      canvas.drawLine(Offset(last.x, last.y), predicted, paint);
    }
  }

  static void _buildSmoothPath(List<PenSample> pts, Offset? predicted) {
    _sharedPath.reset();
    _sharedPath.moveTo(pts.first.x, pts.first.y);
    if (pts.length == 2) {
      _sharedPath.lineTo(pts[1].x, pts[1].y);
    } else {
      for (int i = 1; i < pts.length - 1; i++) {
        final b = pts[i];
        final next = pts[i + 1];
        _sharedPath.quadraticBezierTo(b.x, b.y, (b.x + next.x) * 0.5, (b.y + next.y) * 0.5);
      }
      _sharedPath.lineTo(pts.last.x, pts.last.y);
    }
    if (predicted != null) {
      _sharedPath.lineTo(predicted.dx, predicted.dy);
    }
  }

  static EventChannel get nativePenHistoryChannel => _nativePenChannel;

  void dispose() {
    _laserDecayTimer?.cancel();
    _laserDecayTimer = null;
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
    if (controller.isDrawing &&
        controller.activeShape != InkShapeType.none &&
        controller._shapeStart != null &&
        controller._shapeCurrent != null) {
      InkZeroController._paintShape(
        canvas,
        controller._shapeStart!,
        controller._shapeCurrent!,
        controller.activeShape,
        controller.activeStrokeColor(),
        controller.activeStrokeWidth(),
        controller.dashed,
      );
    } else if (controller.isDrawing && controller.activePoints.isNotEmpty) {
      InkZeroController._paintStroke(
        canvas,
        controller.activePoints,
        controller.activeStrokeColor(),
        controller.activeStrokeWidth(),
        controller.activeTool == InkTool.highlighter,
        controller.dashed,
        controller.predictedPoint,
      );
    }

    // Eraser radius indicator ring
    if (controller.activeTool == InkTool.eraser && controller.cursorPos != null) {
      final ring = Paint()
        ..color = controller.darkCanvas ? const Color(0xAAFFFFFF) : const Color(0xAA0F172A)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.3;
      canvas.drawCircle(controller.cursorPos!, controller.activeEraserRadius, ring);
    }

    // Tapered neon laser comet trail
    final trail = controller.laserTrail;
    if (trail.length == 1) {
      final lastTs = controller._lastLaserNowUs > 0 ? controller._lastLaserNowUs : trail.first.timestampUs;
      final ageSec = (lastTs - trail.first.timestampUs) / 1e6;
      final t = (1.0 - ageSec / InkZeroConstants.laserLifetimeSec).clamp(0.0, 1.0);
      if (t > 0) {
        canvas.drawCircle(trail.first.pos, 5.5 * t, Paint()..color = const Color(0x88FF2D55));
        canvas.drawCircle(trail.first.pos, 2.2 * t, Paint()..color = const Color(0xFFFFFFFF));
      }
    } else if (trail.length >= 2) {
      final lastTs = controller._lastLaserNowUs > 0 ? controller._lastLaserNowUs : trail.last.timestampUs;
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
/// Automatically subscribes to Windows `GetPointerPenInfoHistory` (`com.sezarmeet/stylus_history`)
/// when available so coalesced 200Hz+ pen batches render with zero latency.
class InkZeroCanvasSurface extends StatefulWidget {
  final InkZeroController controller;
  final List<Widget> overlayChildren;
  const InkZeroCanvasSurface({
    super.key,
    required this.controller,
    this.overlayChildren = const [],
  });

  @override
  State<InkZeroCanvasSurface> createState() => _InkZeroCanvasSurfaceState();
}

class _InkZeroCanvasSurfaceState extends State<InkZeroCanvasSurface> {
  StreamSubscription<dynamic>? _penSub;
  bool _nativePenActive = false;

  @override
  void initState() {
    super.initState();
    _subscribeNativeStylus();
  }

  void _subscribeNativeStylus() {
    // Windows-only native Win32 stylus coalescing channel (GetPointerPenInfoHistory).
    if (defaultTargetPlatform != TargetPlatform.windows) return;
    try {
      _penSub = InkZeroController.nativePenHistoryChannel
          .receiveBroadcastStream()
          .listen(_handleNativePenBatch, onError: (_) {});
    } catch (_) {}
  }

  Offset _screenToWorld(Offset local, Size size) {
    final c = widget.controller;
    final center = Offset(size.width * 0.5, size.height * 0.5);
    final z = c.zoom <= 0.01 ? 1.0 : c.zoom;
    return (local - center - c.panOffset) / z + center;
  }

  void _handleNativePenBatch(dynamic event) {
    if (!mounted || event is! List || event.isEmpty) return;
    final box = context.findRenderObject() as RenderBox?;
    if (box == null || !box.attached) return;
    final size = box.size;
    final samples = <PenSample>[];
    Offset? lastLocal;
    for (final raw in event) {
      if (raw is! Map) continue;
      final sx = (raw['x'] as num?)?.toDouble() ?? 0.0;
      final sy = (raw['y'] as num?)?.toDouble() ?? 0.0;
      final local = box.globalToLocal(Offset(sx, sy));
      lastLocal = local;
      final world = _screenToWorld(local, size);
      samples.add(PenSample(
        x: world.dx,
        y: world.dy,
        pressure: ((raw['pressure'] as num?)?.toDouble() ?? 0.5).clamp(0.05, 1.0),
        tiltX: (raw['tiltX'] as num?)?.toDouble() ?? 0.0,
        tiltY: (raw['tiltY'] as num?)?.toDouble() ?? 0.0,
        timestampUs: (raw['timestampUs'] as num?)?.toInt() ?? 0,
        isEraser: raw['isEraser'] == true,
      ));
    }
    if (samples.isNotEmpty) {
      _nativePenActive = true;
      widget.controller.onPointerMoveBatch(samples, screenPos: lastLocal);
    }
  }

  @override
  void dispose() {
    _penSub?.cancel().catchError((_) {});
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    return LayoutBuilder(
      builder: (context, constraints) {
        final size = Size(constraints.maxWidth, constraints.maxHeight);
        return Listener(
          behavior: HitTestBehavior.opaque,
          onPointerSignal: (event) {
            if (event is PointerScrollEvent) {
              c.onWheelZoom?.call(event.scrollDelta.dy > 0 ? -0.1 : 0.1, event.localPosition);
            }
          },
          onPointerDown: (e) {
            _nativePenActive = false;
            final isMiddle = (e.buttons & kMiddleMouseButton) != 0;
            final world = _screenToWorld(e.localPosition, size);
            c.onPointerDown(
              PenSample(
                x: world.dx,
                y: world.dy,
                pressure: e.pressureMax > 0 ? (e.pressure / e.pressureMax).clamp(0.05, 1.0) : 0.5,
                tiltX: e.tilt,
                timestampUs: e.timeStamp.inMicroseconds,
                isEraser: e.kind == ui.PointerDeviceKind.invertedStylus,
              ),
              forcePan: isMiddle,
              screenPos: e.localPosition,
            );
          },
          onPointerMove: (e) {
            // When Windows coalesced stylus stream is active for this stroke, avoid duplicate samples.
            if (_nativePenActive &&
                (e.kind == ui.PointerDeviceKind.stylus || e.kind == ui.PointerDeviceKind.invertedStylus)) {
              return;
            }
            final world = _screenToWorld(e.localPosition, size);
            c.onPointerMoveBatch(
              [
                PenSample(
                  x: world.dx,
                  y: world.dy,
                  pressure: e.pressureMax > 0 ? (e.pressure / e.pressureMax).clamp(0.05, 1.0) : 0.5,
                  tiltX: e.tilt,
                  timestampUs: e.timeStamp.inMicroseconds,
                  isEraser: e.kind == ui.PointerDeviceKind.invertedStylus,
                ),
              ],
              screenPos: e.localPosition,
            );
          },
          onPointerHover: (e) {
            final world = _screenToWorld(e.localPosition, size);
            c.cursorPos = world;
            c.onCursorMoved?.call(world);
            if (c.activeTool == InkTool.eraser) c._notifyLive();
          },
          onPointerUp: (_) {
            _nativePenActive = false;
            c.onPointerUp();
          },
          onPointerCancel: (_) {
            _nativePenActive = false;
            c.onPointerUp();
          },
          child: Container(
            color: c.darkCanvas ? const Color(0xFF0E131D) : const Color(0xFFFFFFFF),
            child: Transform.translate(
              offset: c.panOffset,
              child: Transform.scale(
                scale: c.zoom,
                alignment: Alignment.center,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    RepaintBoundary(
                      child: CustomPaint(
                        painter: _StaticBoardPainter(c),
                        isComplex: true,
                        willChange: false,
                      ),
                    ),
                    RepaintBoundary(
                      child: CustomPaint(
                        painter: _LiveInkPainter(c),
                        isComplex: false,
                        willChange: true,
                      ),
                    ),
                    ...widget.overlayChildren,
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
