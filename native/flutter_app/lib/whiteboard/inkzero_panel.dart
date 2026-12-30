import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import '../core/sezar_core_bridge.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';
import '../widgets/sezar_controls.dart';
import '../widgets/sezar_extra_controls.dart';
import '../widgets/sezar_icon.dart';
import '../widgets/sezar_toast.dart';
import 'inkzero_engine.dart';

class WbStickyNote {
  final String id;
  final Offset pos;
  final Size size;
  final String text;
  final Color bg;
  final bool rtl;

  const WbStickyNote({
    required this.id,
    required this.pos,
    this.size = const Size(168, 96),
    required this.text,
    this.bg = const Color(0xFFFEF08A),
    this.rtl = false,
  });

  WbStickyNote copyWith({Offset? pos, String? text, Color? bg}) => WbStickyNote(
        id: id,
        pos: pos ?? this.pos,
        size: size,
        text: text ?? this.text,
        bg: bg ?? this.bg,
        rtl: rtl,
      );

  Map<String, dynamic> toInkzItem() => {
        'id': id,
        'type': 'sticky',
        'x': pos.dx,
        'y': pos.dy,
        'w': size.width,
        'h': size.height,
        'size': 15.0,
        'color': '#181c24',
        'bg': '#${(bg.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0')}',
        'dir': rtl ? 'rtl' : 'auto',
        'font': 'Vazirmatn',
        'text': text,
      };
}

class WbPeerCursor {
  final String peerId;
  final String name;
  final Offset pos;
  final Color color;
  final DateTime seenAt;

  WbPeerCursor({
    required this.peerId,
    required this.name,
    required this.pos,
    required this.color,
    required this.seenAt,
  });
}

class _WbPageData {
  List<InkStroke> strokes = [];
  List<InkStroke> redo = [];
  List<WbStickyNote> stickies = [];
}

/// Complete 1:1 InkZero Whiteboard UI panel wrapping the zero-rebuild
/// `InkZeroCanvasSurface` hot path (`0 setState` during active pen strokes!):
/// - 3 independent pen slots (Pen 1 Black/White, Pen 2 Red, Pen 3 Green, all default `M`)
/// - Real Highlighter, Shapes (Line/Arrow/Rect/Ellipse + Dashed), Dual Eraser (with size ring),
///   Auto-fading Neon Laser, Draggable/Deletable Sticky Notes, Select+Drag, Pan+Wheel Zoom
/// - On-bar Dark/Light smart ink inversion & Grid (`dots` | `lines` | `none`)
/// - Multi-page slides with per-page Undo/Redo & Delete Page
/// - Full E2EE peer sync (`wb:stroke`, `wb:del`, `wb:add`, `wb:clear`, `wb:page`, `wb:theme`, `wb:cursor`)
/// - Layout-independent physical key shortcuts (`PhysicalKeyboardKey` -> FA & EN compatible!)
/// - Color palette, smoothing mode (`Smooth | Ultra | Raw`), Eraser size in popover
/// - Real high-DPI 3x PNG & `.inkz v3` file export via `SezarCoreBridge`
class InkZeroWhiteboardPanel extends StatefulWidget {
  final InkZeroController controller;
  final SezarCoreBridge? bridge;
  final ValueChanged<Map<String, dynamic>>? onBroadcast;
  final bool initialDarkCanvas;
  final bool initialFocusMode;
  final List<WbStickyNote> initialStickies;
  final List<WbPeerCursor> initialPeerCursors;
  final VoidCallback? onClose;

  const InkZeroWhiteboardPanel({
    super.key,
    required this.controller,
    this.bridge,
    this.onBroadcast,
    this.initialDarkCanvas = true,
    this.initialFocusMode = false,
    this.initialStickies = const [],
    this.initialPeerCursors = const [],
    this.onClose,
  });

  @override
  State<InkZeroWhiteboardPanel> createState() => InkZeroWhiteboardPanelState();
}

class InkZeroWhiteboardPanelState extends State<InkZeroWhiteboardPanel> {
  final GlobalKey _exportKey = GlobalKey();
  final FocusNode _focusNode = FocusNode();

  int _pageIndex = 0;
  final List<_WbPageData> _pages = [];
  final List<WbPeerCursor> _peerCursors = [];
  bool _focusMode = false;
  bool _showSizePopover = false;
  double _zoom = 1.0;
  Offset _pan = Offset.zero;
  String? _hoveredTool;
  String? _hoveredStickyId;
  int _lastCursorBroadcastMs = 0;

  static const List<Color> _stickyColors = [
    Color(0xFFFEF08A),
    Color(0xFFBBF7D0),
    Color(0xFFBAE6FD),
    Color(0xFFFBCFE8),
    Color(0xFFDDD6FE),
  ];

  InkZeroController get _ctrl => widget.controller;
  List<WbStickyNote> get _stickies => _pages[_pageIndex].stickies;

  @override
  void initState() {
    super.initState();
    _ctrl.darkCanvas = widget.initialDarkCanvas;
    if (!widget.initialDarkCanvas && _ctrl.penColors[0] == InkZeroConstants.chalkWhite) {
      _ctrl.penColors[0] = InkZeroConstants.inkBlack;
    }
    _focusMode = widget.initialFocusMode;
    final firstPage = _WbPageData()..stickies.addAll(widget.initialStickies);
    _pages.add(firstPage);
    _peerCursors.addAll(widget.initialPeerCursors);

    // Wire zero-lag hot-path callbacks
    _ctrl.onStrokeCommitted = (stroke) {
      widget.onBroadcast?.call(stroke.toWireJson(page: _pageIndex));
    };
    _ctrl.onStrokeErased = (strokeId) {
      widget.onBroadcast?.call({'t': 'wb:del', 'page': _pageIndex, 'id': strokeId});
    };
    _ctrl.onPanChanged = (nextPan) {
      if (mounted) setState(() => _pan = nextPan);
    };
    _ctrl.onWheelZoom = (delta, _) {
      if (!mounted) return;
      final next = (_zoom + delta).clamp(0.5, 2.5);
      _ctrl.zoom = next;
      setState(() => _zoom = next);
    };
    _ctrl.onCursorMoved = (pos) {
      if (widget.onBroadcast == null) return;
      final nowMs = DateTime.now().millisecondsSinceEpoch;
      if (nowMs - _lastCursorBroadcastMs < 50) return; // max 20Hz cursor updates
      _lastCursorBroadcastMs = nowMs;
      widget.onBroadcast?.call({
        't': 'wb:cursor',
        'x': double.parse(pos.dx.toStringAsFixed(1)),
        'y': double.parse(pos.dy.toStringAsFixed(1)),
      });
    };
  }

  @override
  void dispose() {
    _ctrl.onStrokeCommitted = null;
    _ctrl.onStrokeErased = null;
    _ctrl.onPanChanged = null;
    _ctrl.onWheelZoom = null;
    _ctrl.onCursorMoved = null;
    _focusNode.dispose();
    super.dispose();
  }

  /// Layout-independent shortcut handler (works identically on Persian `fa` & English `en` layouts).
  KeyEventResult _handlePhysicalKey(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
    final pk = event.physicalKey;
    final isCtrl = HardwareKeyboard.instance.isControlPressed || HardwareKeyboard.instance.isMetaPressed;

    if (isCtrl && pk == PhysicalKeyboardKey.keyZ) {
      _undo();
      return KeyEventResult.handled;
    }
    if (isCtrl && pk == PhysicalKeyboardKey.keyY) {
      _redo();
      return KeyEventResult.handled;
    }
    if (pk == PhysicalKeyboardKey.tab) {
      setState(() => _focusMode = !_focusMode);
      return KeyEventResult.handled;
    }
    if (pk == PhysicalKeyboardKey.digit1) {
      _selectTool(InkTool.pen1);
      return KeyEventResult.handled;
    }
    if (pk == PhysicalKeyboardKey.digit2) {
      _selectTool(InkTool.pen2);
      return KeyEventResult.handled;
    }
    if (pk == PhysicalKeyboardKey.digit3) {
      _selectTool(InkTool.pen3);
      return KeyEventResult.handled;
    }
    if (pk == PhysicalKeyboardKey.keyP) {
      _selectTool(InkTool.pen1);
      return KeyEventResult.handled;
    }
    if (pk == PhysicalKeyboardKey.keyH) {
      _selectTool(InkTool.highlighter);
      return KeyEventResult.handled;
    }
    if (pk == PhysicalKeyboardKey.keyE) {
      _selectTool(InkTool.eraser);
      return KeyEventResult.handled;
    }
    if (pk == PhysicalKeyboardKey.keyL) {
      _selectTool(InkTool.laser);
      return KeyEventResult.handled;
    }
    if (pk == PhysicalKeyboardKey.keyV) {
      _selectTool(InkTool.select);
      return KeyEventResult.handled;
    }
    if (pk == PhysicalKeyboardKey.keyG) {
      _cycleGrid();
      return KeyEventResult.handled;
    }
    if (pk == PhysicalKeyboardKey.space) {
      _selectTool(InkTool.pan);
      return KeyEventResult.handled;
    }
    if (pk == PhysicalKeyboardKey.delete || pk == PhysicalKeyboardKey.backspace) {
      if (_ctrl.selectedStrokeId != null) {
        final sid = _ctrl.selectedStrokeId!;
        _ctrl.removeStrokeById(sid);
        widget.onBroadcast?.call({'t': 'wb:del', 'page': _pageIndex, 'id': sid});
        setState(() {});
        return KeyEventResult.handled;
      }
    }
    return KeyEventResult.ignored;
  }

  void _selectTool(InkTool tool) {
    setState(() {
      _ctrl.setTool(tool);
      _ctrl.setShape(InkShapeType.none);
    });
  }

  void _selectShape(InkShapeType shape) {
    setState(() {
      if (_ctrl.activeTool == InkTool.eraser || _ctrl.activeTool == InkTool.pan || _ctrl.activeTool == InkTool.select || _ctrl.activeTool == InkTool.laser) {
        _ctrl.setTool(InkTool.pen1);
      }
      _ctrl.setShape(_ctrl.activeShape == shape ? InkShapeType.none : shape);
    });
  }

  void _toggleTheme() {
    setState(() => _ctrl.setDarkCanvas(!_ctrl.darkCanvas));
    widget.onBroadcast?.call({'t': 'wb:theme', 'theme': _ctrl.darkCanvas ? 'dark' : 'light'});
  }

  void _cycleGrid() {
    setState(() {
      final next = switch (_ctrl.gridMode) {
        InkGridMode.dots => InkGridMode.lines,
        InkGridMode.lines => InkGridMode.none,
        InkGridMode.none => InkGridMode.dots,
      };
      _ctrl.setGridMode(next);
    });
  }

  /// Applies incoming E2EE `wb:*` messages from remote peers (strokes, shapes, erase, theme, page, clear, sticky, cursor).
  void applyRemote(Map<String, dynamic> msg, String senderId) {
    if (!mounted) return;
    final t = msg['t']?.toString() ?? '';
    switch (t) {
      case 'wb:theme':
        final dark = msg['theme']?.toString() != 'light';
        setState(() => _ctrl.setDarkCanvas(dark));
      case 'wb:stroke':
        final rawStroke = msg['stroke'];
        if (rawStroke is Map) {
          final stroke = InkStroke.fromWireJson(rawStroke.cast<String, dynamic>());
          if (stroke != null) {
            final pg = msg['page'] is num ? (msg['page'] as num).toInt() : _pageIndex;
            if (pg == _pageIndex) {
              _ctrl.addRemoteStroke(stroke);
            } else if (pg >= 0 && pg < _pages.length) {
              if (!_pages[pg].strokes.any((s) => s.id == stroke.id)) {
                _pages[pg].strokes.add(stroke);
              }
            }
          }
        }
      case 'wb:del':
        final id = msg['id']?.toString() ?? '';
        final pg = msg['page'] is num ? (msg['page'] as num).toInt() : _pageIndex;
        if (id.isEmpty) return;
        if (pg == _pageIndex) {
          _ctrl.removeStrokeById(id);
          setState(() => _stickies.removeWhere((n) => n.id == id));
        } else if (pg >= 0 && pg < _pages.length) {
          _pages[pg].strokes.removeWhere((s) => s.id == id);
          _pages[pg].stickies.removeWhere((n) => n.id == id);
        }
      case 'wb:page':
        final op = msg['op']?.toString() ?? '';
        if (op == 'switch' && msg['index'] is num) {
          _switchPage((msg['index'] as num).toInt(), broadcast: false);
        } else if (op == 'add') {
          _addPage(broadcast: false);
        } else if (op == 'delete' && msg['index'] is num) {
          _deletePageAt((msg['index'] as num).toInt(), broadcast: false);
        }
      case 'wb:clear':
        final pg = msg['page'] is num ? (msg['page'] as num).toInt() : _pageIndex;
        setState(() {
          if (pg == _pageIndex) {
            _ctrl.clearPage();
            _stickies.clear();
          }
          if (pg >= 0 && pg < _pages.length) {
            _pages[pg].strokes.clear();
            _pages[pg].redo.clear();
            _pages[pg].stickies.clear();
          }
        });
      case 'wb:add':
        final item = msg['item'];
        if (item is Map && item['type'] == 'sticky') {
          final id = item['id']?.toString() ?? 'st_r_${DateTime.now().microsecondsSinceEpoch}';
          final text = item['text']?.toString() ?? '';
          final x = (item['x'] as num?)?.toDouble() ?? 60.0;
          final y = (item['y'] as num?)?.toDouble() ?? 60.0;
          final rtl = item['dir'] == 'rtl' || RegExp(r'[\u0600-\u06FF]').hasMatch(text);
          Color bg = _stickyColors.first;
          final rawBg = item['bg']?.toString() ?? '';
          if (rawBg.startsWith('#') && rawBg.length == 7) {
            final parsed = int.tryParse(rawBg.substring(1), radix: 16);
            if (parsed != null) bg = Color(0xFF000000 | parsed);
          }
          if (!_stickies.any((n) => n.id == id)) {
            setState(() => _stickies.add(WbStickyNote(id: id, pos: Offset(x, y), text: text, bg: bg, rtl: rtl)));
          }
        }
      case 'wb:cursor':
        final x = (msg['x'] as num?)?.toDouble() ?? 0.0;
        final y = (msg['y'] as num?)?.toDouble() ?? 0.0;
        final name = msg['name']?.toString() ?? senderId;
        final colorHex = msg['color']?.toString() ?? '#14b8a6';
        final parsed = colorHex.startsWith('#') && colorHex.length == 7
            ? int.tryParse(colorHex.substring(1), radix: 16)
            : null;
        final col = parsed != null ? Color(0xFF000000 | parsed) : const Color(0xFF14B8A6);
        setState(() {
          _peerCursors.removeWhere((p) => p.peerId == senderId);
          _peerCursors.add(WbPeerCursor(
            peerId: senderId,
            name: name,
            pos: Offset(x, y),
            color: col,
            seenAt: DateTime.now(),
          ));
        });
    }
  }

  void _undo() {
    final removed = _ctrl.undo();
    if (removed != null) {
      widget.onBroadcast?.call({'t': 'wb:del', 'page': _pageIndex, 'id': removed.id});
    }
    setState(() {});
  }

  void _redo() {
    final restored = _ctrl.redo();
    if (restored != null) {
      widget.onBroadcast?.call(restored.toWireJson(page: _pageIndex));
    }
    setState(() {});
  }

  void _savePageStrokes() {
    _pages[_pageIndex].strokes = List.of(_ctrl.committedStrokes);
    _pages[_pageIndex].redo = _ctrl.copyRedoStack();
  }

  void _switchPage(int nextIdx, {bool broadcast = true}) {
    if (nextIdx < 0 || nextIdx >= _pages.length || nextIdx == _pageIndex) return;
    _savePageStrokes();
    setState(() {
      _pageIndex = nextIdx;
      _ctrl.replacePageStrokes(_pages[_pageIndex].strokes, _pages[_pageIndex].redo);
    });
    if (broadcast) {
      widget.onBroadcast?.call({'t': 'wb:page', 'op': 'switch', 'index': nextIdx});
    }
  }

  void _addPage({bool broadcast = true}) {
    _savePageStrokes();
    setState(() {
      _pages.add(_WbPageData());
      _pageIndex = _pages.length - 1;
      _ctrl.replacePageStrokes(const [], const []);
    });
    if (broadcast) {
      widget.onBroadcast?.call({'t': 'wb:page', 'op': 'add', 'index': _pageIndex});
    }
  }

  void _deletePageAt(int idx, {bool broadcast = true}) {
    if (_pages.length <= 1 || idx < 0 || idx >= _pages.length) return;
    setState(() {
      _pages.removeAt(idx);
      if (_pageIndex >= _pages.length) _pageIndex = _pages.length - 1;
      _ctrl.replacePageStrokes(_pages[_pageIndex].strokes, _pages[_pageIndex].redo);
    });
    if (broadcast) {
      widget.onBroadcast?.call({'t': 'wb:page', 'op': 'delete', 'index': idx});
    }
  }

  void _deleteCurrentPage() => _deletePageAt(_pageIndex, broadcast: true);

  Future<void> _confirmClearPage() async {
    final ok = await showSezarConfirm(
      context,
      title: 'Clear Whiteboard Page',
      message: 'Remove all strokes and notes on page ${_pageIndex + 1}? You cannot undo after clearing peers.',
      confirmLabel: 'Clear Page',
      danger: true,
    );
    if (!ok || !mounted) return;
    setState(() {
      _ctrl.clearPage();
      _stickies.clear();
      _pages[_pageIndex].strokes.clear();
      _pages[_pageIndex].redo.clear();
    });
    widget.onBroadcast?.call({'t': 'wb:clear', 'page': _pageIndex});
    showSezarToast(context, 'Page cleared.', kind: SezarToastKind.info);
  }

  Future<void> _addStickyNote() async {
    final txt = await showSezarPrompt(
      context,
      title: 'Add Sticky Note',
      hint: 'Write note (FA/EN supported)…',
      confirmLabel: 'Place Note',
    );
    if (txt == null || txt.trim().isEmpty || !mounted) return;
    final rtl = RegExp(r'[\u0600-\u06FF]').hasMatch(txt);
    final note = WbStickyNote(
      id: 'st_${DateTime.now().microsecondsSinceEpoch}',
      pos: Offset(60.0 + (_stickies.length % 4) * 28, 74.0 + (_stickies.length % 4) * 24),
      text: txt.trim(),
      bg: _stickyColors[_stickies.length % _stickyColors.length],
      rtl: rtl,
    );
    setState(() => _stickies.add(note));
    widget.onBroadcast?.call({'t': 'wb:add', 'page': _pageIndex, 'item': note.toInkzItem()});
  }

  Directory _resolveExportDir() {
    final envDir = Platform.environment['SEZAR_EXPORT_DIR'];
    if (envDir != null && envDir.isNotEmpty) return Directory(envDir);
    if (Platform.isWindows) {
      final home = Platform.environment['USERPROFILE'];
      if (home != null) {
        final dl = Directory('$home\\Downloads');
        if (dl.existsSync()) return dl;
      }
    } else {
      final home = Platform.environment['HOME'];
      if (home != null) {
        final dl = Directory('$home/Downloads');
        if (dl.existsSync()) return dl;
      }
    }
    return Directory.systemTemp;
  }

  Future<void> _exportHighDpiPng() async {
    try {
      final boundary = _exportKey.currentContext?.findRenderObject() as RenderRepaintBoundary?;
      if (boundary == null) return;
      final image = await boundary.toImage(pixelRatio: 3.0);
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      if (data == null) return;
      final dir = _resolveExportDir();
      await dir.create(recursive: true);
      final ts = DateTime.now().millisecondsSinceEpoch;
      final sep = Platform.pathSeparator;
      final outPath = '${dir.path}${sep}sezarmeet-board-p${_pageIndex + 1}-$ts.png';
      final bytes = data.buffer.asUint8List();
      await File(outPath).writeAsBytes(bytes);
      final kb = (bytes.length / 1024).round();
      if (mounted) {
        showSezarToast(
          context,
          'Saved PNG (${image.width}×${image.height} · ${kb}KB) → $outPath',
          kind: SezarToastKind.ok,
        );
      }
    } catch (e) {
      if (mounted) showSezarToast(context, 'PNG export failed: $e', kind: SezarToastKind.err);
    }
  }

  Future<void> _exportInkzColdPath() async {
    final bridge = widget.bridge;
    if (bridge == null || !bridge.isAvailable) {
      showSezarToast(context, 'Rust codec unavailable.', kind: SezarToastKind.err);
      return;
    }
    _savePageStrokes();
    final doc = {
      'theme': _ctrl.darkCanvas ? 'dark' : 'light',
      'grid': _ctrl.gridMode.name,
      'activePage': _pageIndex,
      'pages': [
        for (int i = 0; i < _pages.length; i++)
          {
            'id': 'page_$i',
            'panX': i == _pageIndex ? _pan.dx : 0.0,
            'panY': i == _pageIndex ? _pan.dy : 0.0,
            'zoom': i == _pageIndex ? _zoom : 1.0,
            'items': [
              for (final s in _pages[i].strokes)
                {
                  'id': s.id,
                  'type': s.shape != InkShapeType.none
                      ? s.shape.name
                      : (s.isHighlighter ? 'highlighter' : 'pen'),
                  'color': '#${(s.color.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0')}',
                  'width': s.baseWidth,
                  'dashed': s.dashed,
                  'pts': [
                    for (final p in s.points) [p.x, p.y, p.pressure * s.baseWidth],
                  ],
                },
              for (final n in _pages[i].stickies) n.toInkzItem(),
            ],
          },
      ],
    };
    final res = await bridge.call('wb.encode_inkz', {'doc': doc});
    if (!mounted) return;
    if (res['ok'] == true) {
      final b64 = res['data']['dataBase64']?.toString() ?? '';
      final bytes = base64Decode(b64);
      final dir = _resolveExportDir();
      await dir.create(recursive: true);
      final ts = DateTime.now().millisecondsSinceEpoch;
      final outPath = '${dir.path}${Platform.pathSeparator}sezarmeet-board-$ts.inkz';
      await File(outPath).writeAsBytes(bytes);
      if (mounted) {
        showSezarToast(context, 'Saved .inkz v3 (${bytes.length}B) → $outPath', kind: SezarToastKind.ok);
      }
    } else {
      showSezarToast(context, res['error']?.toString() ?? 'Failed to encode .inkz.', kind: SezarToastKind.err);
    }
  }

  MouseCursor get _canvasCursor {
    if (_ctrl.activeTool == InkTool.select && _ctrl.activeShape == InkShapeType.none) {
      return SystemMouseCursors.basic;
    }
    if (_ctrl.activeTool == InkTool.pan) return SystemMouseCursors.grab;
    return SystemMouseCursors.precise;
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final gridIcon = switch (_ctrl.gridMode) {
      InkGridMode.dots => 'wb_griddots',
      InkGridMode.lines => 'wb_grid',
      InkGridMode.none => 'wb_gridoff',
    };
    final activeSlot = _ctrl.activeTool == InkTool.pen2
        ? 1
        : (_ctrl.activeTool == InkTool.pen3 ? 2 : 0);

    return Focus(
      focusNode: _focusNode,
      autofocus: false,
      onKeyEvent: _handlePhysicalKey,
      child: Container(
        decoration: BoxDecoration(
          color: _ctrl.darkCanvas ? const Color(0xFF0F131A) : const Color(0xFFF8FAFC),
          borderRadius: BorderRadius.circular(SezarColors.radiusMd),
          border: Border.all(color: c.border),
        ),
        clipBehavior: Clip.antiAlias,
        child: Stack(
          fit: StackFit.expand,
          children: [
            // Zero-rebuild dual-layer canvas + draggable sticky notes inside high-DPI export boundary
            Listener(
              onPointerDown: (_) {
                if (!_focusNode.hasFocus) _focusNode.requestFocus();
                if (_showSizePopover) setState(() => _showSizePopover = false);
              },
              child: RepaintBoundary(
                key: _exportKey,
                child: MouseRegion(
                  cursor: _canvasCursor,
                  child: InkZeroCanvasSurface(
                    controller: _ctrl,
                    overlayChildren: [
                      for (int i = 0; i < _stickies.length; i++)
                        _buildStickyWidget(_stickies[i], i),
                      // Remote peer cursor labels
                      for (final pc in _peerCursors)
                        Positioned(
                          left: pc.pos.dx,
                          top: pc.pos.dy,
                          child: IgnorePointer(
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Container(
                                  width: 8,
                                  height: 8,
                                  decoration: BoxDecoration(
                                    color: pc.color,
                                    shape: BoxShape.circle,
                                    border: Border.all(color: Colors.white, width: 1.2),
                                  ),
                                ),
                                const SizedBox(width: 4),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                  decoration: BoxDecoration(
                                    color: pc.color,
                                    borderRadius: BorderRadius.circular(999),
                                  ),
                                  child: Text(
                                    pc.name,
                                    style: const TextStyle(color: Colors.white, fontSize: 9.5, fontWeight: FontWeight.w700),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),

            // Floating InkZero Toolbar (hidden only in Focus mode)
            if (!_focusMode)
              Positioned(
                top: 8,
                left: 8,
                right: 8,
                child: Center(
                  child: SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                      decoration: BoxDecoration(
                        color: const Color(0xF2131720),
                        borderRadius: BorderRadius.circular(SezarColors.radiusMd),
                        border: Border.all(color: c.border),
                        boxShadow: const [BoxShadow(color: Color(0x55000000), blurRadius: 14, offset: Offset(0, 4))],
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          _penSlotBtn(c, 0, InkTool.pen1, '1'),
                          const SizedBox(width: 2),
                          _penSlotBtn(c, 1, InkTool.pen2, '2'),
                          const SizedBox(width: 2),
                          _penSlotBtn(c, 2, InkTool.pen3, '3'),
                          _tbSep(c),
                          _toolBtn(c, 'hl', 'wb_highlighter', active: _ctrl.activeTool == InkTool.highlighter && _ctrl.activeShape == InkShapeType.none, onTap: () => _selectTool(InkTool.highlighter)),
                          _toolBtn(c, 'line', 'wb_line', active: _ctrl.activeShape == InkShapeType.line, onTap: () => _selectShape(InkShapeType.line)),
                          _toolBtn(c, 'arrow', 'wb_arrow', active: _ctrl.activeShape == InkShapeType.arrow, onTap: () => _selectShape(InkShapeType.arrow)),
                          _toolBtn(c, 'rect', 'wb_rect', active: _ctrl.activeShape == InkShapeType.rect, onTap: () => _selectShape(InkShapeType.rect)),
                          _toolBtn(c, 'ellipse', 'wb_ellipse', active: _ctrl.activeShape == InkShapeType.ellipse, onTap: () => _selectShape(InkShapeType.ellipse)),
                          _toolBtn(c, 'dashed', 'wb_dashed', active: _ctrl.dashed, onTap: () => setState(() => _ctrl.dashed = !_ctrl.dashed)),
                          _tbSep(c),
                          _toolBtn(c, 'sticky', 'wb_sticky', active: false, onTap: _addStickyNote),
                          _toolBtn(c, 'select', 'wb_select', active: _ctrl.activeTool == InkTool.select && _ctrl.activeShape == InkShapeType.none, onTap: () => _selectTool(InkTool.select)),
                          _toolBtn(c, 'pan', 'wb_pan', active: _ctrl.activeTool == InkTool.pan, onTap: () => _selectTool(InkTool.pan)),
                          _toolBtn(c, 'eraser', 'wb_eraser', active: _ctrl.activeTool == InkTool.eraser, onTap: () => _selectTool(InkTool.eraser)),
                          _toolBtn(c, 'laser', 'wb_laser', active: _ctrl.activeTool == InkTool.laser, onTap: () => _selectTool(InkTool.laser)),
                          _tbSep(c),
                          _toolBtn(c, 'undo', 'wb_undo', active: false, onTap: _undo),
                          _toolBtn(c, 'redo', 'wb_redo', active: false, onTap: _redo),
                          _toolBtn(c, 'size', 'wb_more', active: _showSizePopover, onTap: () => setState(() => _showSizePopover = !_showSizePopover)),
                          _tbSep(c),
                          _toolBtn(c, 'theme', _ctrl.darkCanvas ? 'wb_sun' : 'wb_moon', active: false, onTap: _toggleTheme),
                          _toolBtn(c, 'grid', gridIcon, active: _ctrl.gridMode != InkGridMode.none, onTap: _cycleGrid),
                          _toolBtn(c, 'export', 'wb_exportpng', active: false, onTap: _exportHighDpiPng),
                          _toolBtn(c, 'clear', 'wb_clear', active: false, onTap: _confirmClearPage),
                          if (widget.onClose != null) ...[
                            _tbSep(c),
                            MouseRegion(
                              cursor: SystemMouseCursors.click,
                              child: GestureDetector(
                                behavior: HitTestBehavior.opaque,
                                onTap: widget.onClose,
                                child: Container(
                                  height: 26,
                                  padding: const EdgeInsets.symmetric(horizontal: 8),
                                  alignment: Alignment.center,
                                  decoration: BoxDecoration(
                                    color: const Color(0x28E5484D),
                                    borderRadius: BorderRadius.circular(5),
                                    border: Border.all(color: const Color(0x66E5484D)),
                                  ),
                                  child: const Text('Close', style: TextStyle(color: Color(0xFFFDA4AF), fontSize: 10.2, fontWeight: FontWeight.w700)),
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
                ),
              ),

            // Rich Size / Color / Smoothing / Eraser / Export Popover
            if (_showSizePopover && !_focusMode)
              Positioned(
                top: 48,
                left: 0,
                right: 0,
                child: Center(
                  child: Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: const Color(0xFA131720),
                      borderRadius: BorderRadius.circular(SezarColors.radiusMd),
                      border: Border.all(color: c.border),
                      boxShadow: const [BoxShadow(color: Color(0x66000000), blurRadius: 16, offset: Offset(0, 6))],
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Text('SIZE', style: TextStyle(color: Color(0xFF94A3B8), fontSize: 9.5, fontWeight: FontWeight.w700)),
                            const SizedBox(width: 8),
                            for (int i = 0; i < InkZeroConstants.sizePresets.length; i++)
                              GestureDetector(
                                behavior: HitTestBehavior.opaque,
                                onTap: () {
                                  setState(() {
                                    if (_ctrl.activeTool == InkTool.eraser) {
                                      _ctrl.eraserSizeIndex = i;
                                    } else {
                                      _ctrl.penWidths[activeSlot] = InkZeroConstants.sizePresets[i];
                                    }
                                  });
                                },
                                child: Container(
                                  margin: const EdgeInsets.only(right: 4),
                                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                                  decoration: BoxDecoration(
                                    color: ((_ctrl.activeTool == InkTool.eraser
                                            ? _ctrl.eraserSizeIndex == i
                                            : (_ctrl.penWidths[activeSlot] - InkZeroConstants.sizePresets[i]).abs() < 0.1))
                                        ? c.accent
                                        : c.bgElevated,
                                    borderRadius: BorderRadius.circular(5),
                                    border: Border.all(color: c.border),
                                  ),
                                  child: Text(
                                    InkZeroConstants.sizeLabels[i],
                                    style: TextStyle(
                                      color: ((_ctrl.activeTool == InkTool.eraser
                                              ? _ctrl.eraserSizeIndex == i
                                              : (_ctrl.penWidths[activeSlot] - InkZeroConstants.sizePresets[i]).abs() < 0.1))
                                          ? c.accentOn
                                          : Colors.white,
                                      fontSize: 10.2,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Text('COLOR', style: TextStyle(color: Color(0xFF94A3B8), fontSize: 9.5, fontWeight: FontWeight.w700)),
                            const SizedBox(width: 8),
                            for (final col in (_ctrl.activeTool == InkTool.highlighter
                                ? InkZeroConstants.highlighterColors
                                : InkZeroConstants.penPalette))
                              GestureDetector(
                                behavior: HitTestBehavior.opaque,
                                onTap: () {
                                  setState(() {
                                    if (_ctrl.activeTool == InkTool.highlighter) {
                                      _ctrl.setHighlighterColor(col);
                                    } else {
                                      _ctrl.setPenColor(activeSlot, col);
                                    }
                                  });
                                },
                                child: Container(
                                  width: 18,
                                  height: 18,
                                  margin: const EdgeInsets.only(right: 5),
                                  decoration: BoxDecoration(
                                    color: col,
                                    shape: BoxShape.circle,
                                    border: Border.all(
                                      color: (_ctrl.activeTool == InkTool.highlighter
                                              ? _ctrl.highlighterColor == col
                                              : _ctrl.penColors[activeSlot] == col)
                                          ? c.accent
                                          : Colors.white54,
                                      width: (_ctrl.activeTool == InkTool.highlighter
                                              ? _ctrl.highlighterColor == col
                                              : _ctrl.penColors[activeSlot] == col)
                                          ? 2.2
                                          : 1.0,
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Text('INK', style: TextStyle(color: Color(0xFF94A3B8), fontSize: 9.5, fontWeight: FontWeight.w700)),
                            const SizedBox(width: 8),
                            for (final m in const [
                              (InkSmoothMode.raw, 'Raw'),
                              (InkSmoothMode.smooth, 'Smooth'),
                              (InkSmoothMode.ultra, 'Ultra'),
                            ])
                              GestureDetector(
                                behavior: HitTestBehavior.opaque,
                                onTap: () => setState(() => _ctrl.setSmoothMode(m.$1)),
                                child: Container(
                                  margin: const EdgeInsets.only(right: 4),
                                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                                  decoration: BoxDecoration(
                                    color: _ctrl.smoothMode == m.$1 ? c.accentSoft : c.bgElevated,
                                    borderRadius: BorderRadius.circular(5),
                                    border: Border.all(
                                      color: _ctrl.smoothMode == m.$1 ? c.accent : c.border,
                                    ),
                                  ),
                                  child: Text(
                                    m.$2,
                                    style: TextStyle(
                                      color: _ctrl.smoothMode == m.$1 ? c.accentText : Colors.white70,
                                      fontSize: 10.0,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ),
                              ),
                            const SizedBox(width: 6),
                            SezarButton(
                              compact: true,
                              onPressed: _exportInkzColdPath,
                              child: const Text('Save .inkz'),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ),

            // Exit Focus pill
            if (_focusMode)
              Positioned(
                top: 8,
                right: 8,
                child: MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () => setState(() => _focusMode = false),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                      decoration: BoxDecoration(
                        color: const Color(0xE6131720),
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: c.accent),
                      ),
                      child: Text('Exit Focus (Tab)', style: TextStyle(color: c.accentText, fontSize: 10.5, fontWeight: FontWeight.w600)),
                    ),
                  ),
                ),
              ),

            // Bottom-left Zoom Controls (- 100% + Fit)
            if (!_focusMode)
              Positioned(
                bottom: 8,
                left: 8,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 3),
                  decoration: BoxDecoration(
                    color: const Color(0xE6131720),
                    borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                    border: Border.all(color: c.border),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _miniPageBtn('−', _zoom > 0.5 ? () => setState(() {
                        _zoom = (_zoom - 0.1).clamp(0.5, 2.5);
                        _ctrl.zoom = _zoom;
                      }) : null),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                        child: Text(
                          '${(_zoom * 100).round()}%',
                          style: const TextStyle(color: Colors.white, fontSize: 10.2, fontWeight: FontWeight.w600),
                        ),
                      ),
                      _miniPageBtn('+', _zoom < 2.5 ? () => setState(() {
                        _zoom = (_zoom + 0.1).clamp(0.5, 2.5);
                        _ctrl.zoom = _zoom;
                      }) : null),
                      if ((_zoom - 1.0).abs() > 0.01 || _pan != Offset.zero) ...[
                        const SizedBox(width: 2),
                        MouseRegion(
                          cursor: SystemMouseCursors.click,
                          child: GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            onTap: () => setState(() {
                              _zoom = 1.0;
                              _pan = Offset.zero;
                              _ctrl.zoom = 1.0;
                              _ctrl.panOffset = Offset.zero;
                            }),
                            child: const Padding(
                              padding: EdgeInsets.symmetric(horizontal: 5),
                              child: Text('Fit', style: TextStyle(color: Color(0xFF5EEAD4), fontSize: 10.0, fontWeight: FontWeight.w700)),
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),

            // Bottom Page Bar
            if (!_focusMode)
              Positioned(
                bottom: 8,
                left: 0,
                right: 0,
                child: Center(
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                    decoration: BoxDecoration(
                      color: const Color(0xE6131720),
                      borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                      border: Border.all(color: c.border),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        _miniPageBtn('‹', _pageIndex > 0 ? () => _switchPage(_pageIndex - 1) : null),
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                          child: Text(
                            '${_pageIndex + 1} / ${_pages.length}',
                            style: const TextStyle(color: Colors.white, fontSize: 10.5, fontWeight: FontWeight.w600),
                          ),
                        ),
                        _miniPageBtn('›', _pageIndex < _pages.length - 1 ? () => _switchPage(_pageIndex + 1) : null),
                        _miniPageBtn('+', () => _addPage()),
                        if (_pages.length > 1) _miniPageBtn('×', _deleteCurrentPage),
                      ],
                    ),
                  ),
                ),
              ),

            // E2EE status chip
            if (!_focusMode)
              Positioned(
                bottom: 8,
                right: 8,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: const Color(0xE6131720),
                    borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                    border: Border.all(color: c.border),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SezarIcon('wb_lock', size: 10, color: c.accentText),
                      const SizedBox(width: 4),
                      Text('InkZero E2EE', style: TextStyle(color: c.accentText, fontSize: 10.0, fontWeight: FontWeight.w600)),
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildStickyWidget(WbStickyNote note, int index) {
    final hovered = _hoveredStickyId == note.id;
    return Positioned(
      left: note.pos.dx,
      top: note.pos.dy,
      child: MouseRegion(
        onEnter: (_) => setState(() => _hoveredStickyId = note.id),
        onExit: (_) => setState(() => _hoveredStickyId = null),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onPanUpdate: (d) {
            setState(() {
              _stickies[index] = note.copyWith(pos: note.pos + d.delta / _zoom);
            });
          },
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              Container(
                width: note.size.width,
                constraints: BoxConstraints(minHeight: note.size.height),
                padding: const EdgeInsets.all(9),
                decoration: BoxDecoration(
                  color: note.bg,
                  borderRadius: BorderRadius.circular(7),
                  border: Border.all(color: const Color(0x330F172A)),
                  boxShadow: const [BoxShadow(color: Color(0x28000000), blurRadius: 8, offset: Offset(0, 3))],
                ),
                child: Directionality(
                  textDirection: note.rtl ? TextDirection.rtl : TextDirection.ltr,
                  child: Text(
                    note.text,
                    style: const TextStyle(
                      color: Color(0xFF0F172A),
                      fontSize: 12.0,
                      height: 1.4,
                      fontFamily: SezarTheme.uiFont,
                    ),
                  ),
                ),
              ),
              if (hovered)
                Positioned(
                  right: -6,
                  top: -6,
                  child: MouseRegion(
                    cursor: SystemMouseCursors.click,
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: () {
                        setState(() => _stickies.removeAt(index));
                        widget.onBroadcast?.call({'t': 'wb:del', 'page': _pageIndex, 'id': note.id});
                      },
                      child: Container(
                        width: 18,
                        height: 18,
                        decoration: const BoxDecoration(color: Color(0xFFE5484D), shape: BoxShape.circle),
                        alignment: Alignment.center,
                        child: const Text('×', style: TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w700, height: 1)),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _tbSep(SezarColors c) => Container(
        width: 1,
        height: 16,
        margin: const EdgeInsets.symmetric(horizontal: 4),
        color: c.border,
      );

  Widget _penSlotBtn(SezarColors c, int slot, InkTool tool, String numLabel) {
    final active = _ctrl.activeTool == tool && _ctrl.activeShape == InkShapeType.none;
    final id = 'pen$slot';
    final hovered = _hoveredTool == id;
    final bg = active ? c.accent : (hovered ? c.bgHover : Colors.transparent);
    final fg = active ? c.accentOn : const Color(0xFFE2E8F0);
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hoveredTool = id),
      onExit: (_) => setState(() => _hoveredTool = null),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => _selectTool(tool),
        child: Container(
          height: 26,
          padding: const EdgeInsets.symmetric(horizontal: 5),
          decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(5)),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 10,
                height: 10,
                decoration: BoxDecoration(
                  color: _ctrl.penColors[slot],
                  shape: BoxShape.circle,
                  border: Border.all(color: active ? c.accentOn : Colors.white70, width: 1.4),
                ),
              ),
              const SizedBox(width: 2),
              Text(numLabel, style: TextStyle(color: fg, fontSize: 9.5, fontWeight: FontWeight.w700)),
            ],
          ),
        ),
      ),
    );
  }

  Widget _toolBtn(
    SezarColors c,
    String id,
    String icon, {
    required bool active,
    required VoidCallback onTap,
  }) {
    final hovered = _hoveredTool == id;
    final bg = active ? c.accent : (hovered ? c.bgHover : Colors.transparent);
    final fg = active ? c.accentOn : (hovered ? Colors.white : const Color(0xFF94A3B8));
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hoveredTool = id),
      onExit: (_) => setState(() => _hoveredTool = null),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          width: 26,
          height: 26,
          alignment: Alignment.center,
          decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(5)),
          child: SezarIcon(icon, size: 13, color: fg),
        ),
      ),
    );
  }

  Widget _miniPageBtn(String label, VoidCallback? onTap) => MouseRegion(
        cursor: onTap != null ? SystemMouseCursors.click : SystemMouseCursors.basic,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: Opacity(
            opacity: onTap != null ? 1.0 : 0.35,
            child: SizedBox(
              width: 20,
              height: 19,
              child: Center(child: Text(label, style: const TextStyle(color: Colors.white70, fontSize: 13))),
            ),
          ),
        ),
      );
}
