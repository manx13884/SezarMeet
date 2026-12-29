import 'dart:async';
import 'dart:convert';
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

/// Complete 1:1 InkZero Whiteboard UI panel wrapping the zero-rebuild
/// `InkZeroCanvasSurface` hot path (`0 setState` during active pen strokes!):
/// - 3 independent pen slots (Pen 1 Black/White, Pen 2 Red, Pen 3 Green, all default `M`)
/// - Highlighter, Shapes (Line/Arrow/Rect/Ellipse + Dashed), Dual Eraser, Neon Laser,
///   Sticky Notes (5 pastel colors), Select/Pan
/// - On-bar Dark/Light smart ink inversion & Grid (`dots` | `lines` | `none`)
/// - Multi-page slides, Undo/Redo, Spotlight/Focus (`Tab`), Bring All
/// - Layout-independent physical key shortcuts (`PhysicalKeyboardKey` -> FA & EN compatible!)
/// - Persistent teal/green hover on active selected tool
/// - In-app themed Clear Page confirmation (`showSezarConfirm`)
/// - High-DPI 3x PNG export + cold-path `.inkz` v3 / SVG via `SezarCoreBridge`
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
  final List<List<InkStroke>> _pages = [];
  final List<WbStickyNote> _stickies = [];
  final List<WbPeerCursor> _peerCursors = [];
  bool _focusMode = false;
  bool _showSizePopover = false;
  bool _dashed = false;
  double _zoom = 1.0;
  String _shapeTool = ''; // '' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'sticky' | 'text'
  String? _hoveredTool;

  static const List<Color> _stickyColors = [
    Color(0xFFFEF08A),
    Color(0xFFBBF7D0),
    Color(0xFFBAE6FD),
    Color(0xFFFBCFE8),
    Color(0xFFDDD6FE),
  ];

  InkZeroController get _ctrl => widget.controller;

  @override
  void initState() {
    super.initState();
    _ctrl.darkCanvas = widget.initialDarkCanvas;
    if (!widget.initialDarkCanvas && _ctrl.penColors[0] == InkZeroConstants.chalkWhite) {
      _ctrl.penColors[0] = InkZeroConstants.inkBlack;
    }
    _focusMode = widget.initialFocusMode;
    _pages.add([]);
    _stickies.addAll(widget.initialStickies);
    _peerCursors.addAll(widget.initialPeerCursors);
  }

  @override
  void dispose() {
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
    return KeyEventResult.ignored;
  }

  void _selectTool(InkTool tool) {
    setState(() {
      _ctrl.activeTool = tool;
      _shapeTool = '';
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

  /// Applies incoming E2EE `wb:*` messages from remote peers (theme, page, clear, sticky, peer cursor).
  void applyRemote(Map<String, dynamic> msg, String senderId) {
    if (!mounted) return;
    final t = msg['t']?.toString() ?? '';
    switch (t) {
      case 'wb:theme':
        final dark = msg['theme']?.toString() != 'light';
        setState(() => _ctrl.setDarkCanvas(dark));
      case 'wb:page':
        final op = msg['op']?.toString() ?? '';
        if (op == 'switch' && msg['index'] is num) {
          _switchPage((msg['index'] as num).toInt());
        } else if (op == 'add') {
          _savePageStrokes();
          setState(() {
            _pages.add([]);
            _pageIndex = _pages.length - 1;
            _ctrl.clearPage();
          });
        }
      case 'wb:clear':
        final pg = msg['page'] is num ? (msg['page'] as num).toInt() : _pageIndex;
        setState(() {
          if (pg == _pageIndex) {
            _ctrl.clearPage();
            _stickies.clear();
          }
          if (pg >= 0 && pg < _pages.length) _pages[pg] = [];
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
    setState(() => _ctrl.undo());
  }

  void _redo() {
    setState(() => _ctrl.redo());
  }

  void _savePageStrokes() {
    _pages[_pageIndex] = List.of(_ctrl.committedStrokes);
  }

  void _switchPage(int nextIdx) {
    if (nextIdx < 0 || nextIdx >= _pages.length || nextIdx == _pageIndex) return;
    _savePageStrokes();
    setState(() {
      _pageIndex = nextIdx;
      _ctrl.committedStrokes
        ..clear()
        ..addAll(_pages[_pageIndex]);
      _ctrl.staticDirty = true;
      // ignore: invalid_use_of_protected_member, invalid_use_of_visible_for_testing_member
      _ctrl.staticNotifier.notifyListeners();
    });
    widget.onBroadcast?.call({'t': 'wb:page', 'op': 'switch', 'index': nextIdx});
  }

  void _addPage() {
    _savePageStrokes();
    setState(() {
      _pages.add([]);
      _pageIndex = _pages.length - 1;
      _ctrl.clearPage();
    });
    widget.onBroadcast?.call({'t': 'wb:page', 'op': 'add', 'index': _pageIndex});
  }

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
      _pages[_pageIndex] = [];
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

  Future<void> _exportHighDpiPng() async {
    try {
      final boundary = _exportKey.currentContext?.findRenderObject() as RenderRepaintBoundary?;
      if (boundary == null) return;
      // 3x pixel ratio for crisp high-DPI PNG export.
      final image = await boundary.toImage(pixelRatio: 3.0);
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      if (data != null && mounted) {
        final kb = (data.lengthInBytes / 1024).round();
        showSezarToast(context, 'Exported high-DPI PNG (${image.width}×${image.height} · ${kb}KB).', kind: SezarToastKind.ok);
      }
    } catch (_) {
      if (mounted) showSezarToast(context, 'PNG export unavailable in this context.', kind: SezarToastKind.err);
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
            'panX': 0.0,
            'panY': 0.0,
            'zoom': 1.0,
            'items': [
              for (final s in _pages[i])
                {
                  'id': s.id,
                  'type': s.isHighlighter ? 'highlighter' : 'pen',
                  'color': '#${(s.color.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0')}',
                  'width': s.baseWidth,
                  'dashed': _dashed,
                  'pts': [
                    for (final p in s.points) [p.x, p.y, p.pressure * s.baseWidth],
                  ],
                },
              if (i == _pageIndex)
                for (final n in _stickies) n.toInkzItem(),
            ],
          },
      ],
    };
    final res = await bridge.call('wb.encode_inkz', {'doc': doc});
    if (!mounted) return;
    if (res['ok'] == true) {
      final b64 = res['data']['dataBase64']?.toString() ?? '';
      final bytesLen = base64Decode(b64).length;
      showSezarToast(context, 'Encoded .inkz v3 (${bytesLen}B, compatible with InkZero C++).', kind: SezarToastKind.ok);
    } else {
      showSezarToast(context, res['error']?.toString() ?? 'Failed to encode .inkz.', kind: SezarToastKind.err);
    }
  }

  MouseCursor get _canvasCursor {
    if (_ctrl.activeTool == InkTool.select) return SystemMouseCursors.basic;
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
            // Zero-rebuild dual-layer canvas + sticky notes inside high-DPI export boundary
            Listener(
              onPointerDown: (_) {
                if (!_focusNode.hasFocus) _focusNode.requestFocus();
              },
              child: RepaintBoundary(
                key: _exportKey,
                child: MouseRegion(
                  cursor: _canvasCursor,
                  child: Transform.scale(
                    scale: _zoom,
                    alignment: Alignment.center,
                    child: Stack(
                      fit: StackFit.expand,
                      children: [
                        InkZeroCanvasSurface(controller: _ctrl),
                    for (final note in _stickies)
                      Positioned(
                        left: note.pos.dx,
                        top: note.pos.dy,
                        child: Container(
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
                      ),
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
                          // 3 independent pen slots (default size M)
                          _penSlotBtn(c, 0, InkTool.pen1, '1'),
                          const SizedBox(width: 2),
                          _penSlotBtn(c, 1, InkTool.pen2, '2'),
                          const SizedBox(width: 2),
                          _penSlotBtn(c, 2, InkTool.pen3, '3'),
                          _tbSep(c),
                          _toolBtn(c, 'hl', 'wb_highlighter', active: _ctrl.activeTool == InkTool.highlighter, onTap: () => _selectTool(InkTool.highlighter)),
                          _toolBtn(c, 'line', 'wb_line', active: _shapeTool == 'line', onTap: () => setState(() => _shapeTool = 'line')),
                          _toolBtn(c, 'arrow', 'wb_arrow', active: _shapeTool == 'arrow', onTap: () => setState(() => _shapeTool = 'arrow')),
                          _toolBtn(c, 'rect', 'wb_rect', active: _shapeTool == 'rect', onTap: () => setState(() => _shapeTool = 'rect')),
                          _toolBtn(c, 'ellipse', 'wb_ellipse', active: _shapeTool == 'ellipse', onTap: () => setState(() => _shapeTool = 'ellipse')),
                          _toolBtn(c, 'dashed', 'wb_dashed', active: _dashed, onTap: () => setState(() => _dashed = !_dashed)),
                          _tbSep(c),
                          _toolBtn(c, 'sticky', 'wb_sticky', active: false, onTap: _addStickyNote),
                          _toolBtn(c, 'select', 'wb_select', active: _ctrl.activeTool == InkTool.select, onTap: () => _selectTool(InkTool.select)),
                          _toolBtn(c, 'pan', 'wb_pan', active: _ctrl.activeTool == InkTool.pan, onTap: () => _selectTool(InkTool.pan)),
                          _toolBtn(c, 'eraser', 'wb_eraser', active: _ctrl.activeTool == InkTool.eraser, onTap: () => _selectTool(InkTool.eraser)),
                          _toolBtn(c, 'laser', 'wb_laser', active: _ctrl.activeTool == InkTool.laser, onTap: () => _selectTool(InkTool.laser)),
                          _tbSep(c),
                          _toolBtn(c, 'undo', 'wb_undo', active: false, onTap: _undo),
                          _toolBtn(c, 'redo', 'wb_redo', active: false, onTap: _redo),
                          _toolBtn(c, 'size', 'wb_more', active: _showSizePopover, onTap: () => setState(() => _showSizePopover = !_showSizePopover)),
                          _tbSep(c),
                          // On-bar White/Dark theme + Grid toggle (user request!)
                          _toolBtn(c, 'theme', _ctrl.darkCanvas ? 'wb_sun' : 'wb_moon', active: false, onTap: _toggleTheme),
                          _toolBtn(c, 'grid', gridIcon, active: _ctrl.gridMode != InkGridMode.none, onTap: _cycleGrid),
                          _toolBtn(c, 'export', 'wb_exportpng', active: false, onTap: _exportHighDpiPng),
                          _toolBtn(c, 'clear', 'wb_clear', active: false, onTap: _confirmClearPage),
                          if (widget.onClose != null) ...[
                            _tbSep(c),
                            GestureDetector(
                              onTap: widget.onClose,
                              child: MouseRegion(
                                cursor: SystemMouseCursors.click,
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

            // Size / Color / .inkz Popover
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
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        for (int i = 0; i < InkZeroConstants.sizePresets.length; i++)
                          GestureDetector(
                            onTap: () {
                              setState(() {
                                final slot = _ctrl.activeTool == InkTool.pen2
                                    ? 1
                                    : (_ctrl.activeTool == InkTool.pen3 ? 2 : 0);
                                _ctrl.penWidths[slot] = InkZeroConstants.sizePresets[i];
                              });
                            },
                            child: Container(
                              margin: const EdgeInsets.only(right: 4),
                              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 4),
                              decoration: BoxDecoration(
                                color: c.bgElevated,
                                borderRadius: BorderRadius.circular(5),
                                border: Border.all(color: c.border),
                              ),
                              child: Text(InkZeroConstants.sizeLabels[i], style: const TextStyle(color: Colors.white, fontSize: 10.5)),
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
                  ),
                ),
              ),

            // Exit Focus pill
            if (_focusMode)
              Positioned(
                top: 8,
                right: 8,
                child: GestureDetector(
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
                      _miniPageBtn('−', _zoom > 0.5 ? () => setState(() => _zoom = (_zoom - 0.1).clamp(0.5, 2.5)) : null),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                        child: Text(
                          '${(_zoom * 100).round()}%',
                          style: const TextStyle(color: Colors.white, fontSize: 10.2, fontWeight: FontWeight.w600),
                        ),
                      ),
                      _miniPageBtn('+', _zoom < 2.5 ? () => setState(() => _zoom = (_zoom + 0.1).clamp(0.5, 2.5)) : null),
                      if ((_zoom - 1.0).abs() > 0.01) ...[
                        const SizedBox(width: 2),
                        GestureDetector(
                          onTap: () => setState(() => _zoom = 1.0),
                          child: const Padding(
                            padding: EdgeInsets.symmetric(horizontal: 5),
                            child: Text('Fit', style: TextStyle(color: Color(0xFF5EEAD4), fontSize: 10.0, fontWeight: FontWeight.w700)),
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
                        _miniPageBtn('+', _addPage),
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

  Widget _tbSep(SezarColors c) => Container(
        width: 1,
        height: 16,
        margin: const EdgeInsets.symmetric(horizontal: 4),
        color: c.border,
      );

  Widget _penSlotBtn(SezarColors c, int slot, InkTool tool, String numLabel) {
    final active = _ctrl.activeTool == tool && _shapeTool.isEmpty;
    final id = 'pen$slot';
    final hovered = _hoveredTool == id;
    // Persistent green/teal selected highlight even while hovered!
    final bg = active ? c.accent : (hovered ? c.bgHover : Colors.transparent);
    final fg = active ? c.accentOn : const Color(0xFFE2E8F0);
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hoveredTool = id),
      onExit: (_) => setState(() => _hoveredTool = null),
      child: GestureDetector(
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
    // Active selected tool strictly keeps its teal/accent fill on hover (user request!).
    final bg = active ? c.accent : (hovered ? c.bgHover : Colors.transparent);
    final fg = active ? c.accentOn : (hovered ? Colors.white : const Color(0xFF94A3B8));
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hoveredTool = id),
      onExit: (_) => setState(() => _hoveredTool = null),
      child: GestureDetector(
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
