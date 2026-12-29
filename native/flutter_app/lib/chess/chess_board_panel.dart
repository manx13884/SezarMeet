import 'dart:async';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:material_ui/material_ui.dart';
import '../core/sezar_sfx.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';
import '../widgets/sezar_controls.dart';
import '../widgets/sezar_select.dart';
import 'chess_engine.dart';

class ChessSeat {
  final String id;
  final String name;
  const ChessSeat(this.id, this.name);
}

class ChessResult {
  final String winner; // 'w' | 'b' | 'draw'
  final String reason;
  const ChessResult(this.winner, this.reason);
}

/// Complete 1:1 port of `E2EEChess` (`app/public/js/chess.js`):
/// - Exact Staunton vector SVG pieces extracted verbatim from `chess.js`
/// - All 3 board themes (`slate`, `wood`, `emerald`) strictly verified non-black!
/// - Clock presets (`∞`, `3+2`, `5+0`, `10+0`), seats, Flip, Sound, Draw, Resign, New Game
/// - Exact `chess:*` E2EE DataChannel sync contract
class ChessBoardPanel extends StatefulWidget {
  final String localId;
  final String localName;
  final ValueChanged<Map<String, dynamic>> onSendWire;
  final String initialTheme; // 'slate' | 'wood' | 'emerald'
  final String initialFen;
  final List<String> initialHistory;
  final ChessSeat? initialWhiteSeat;
  final ChessSeat? initialBlackSeat;
  final ({String from, String to})? initialLastMove;

  const ChessBoardPanel({
    super.key,
    required this.localId,
    required this.localName,
    required this.onSendWire,
    this.initialTheme = 'slate',
    this.initialFen = ChessEngine.startFen,
    this.initialHistory = const [],
    this.initialWhiteSeat,
    this.initialBlackSeat,
    this.initialLastMove,
  });

  @override
  State<ChessBoardPanel> createState() => ChessBoardPanelState();
}

class ChessBoardPanelState extends State<ChessBoardPanel> {
  static const Map<String, ({int baseMs, int incMs})> _clockPresets = {
    'none': (baseMs: 0, incMs: 0),
    '3+2': (baseMs: 180000, incMs: 2000),
    '5+0': (baseMs: 300000, incMs: 0),
    '10+0': (baseMs: 600000, incMs: 0),
  };

  // Exact Staunton SVG bodies mirrored verbatim from `app/public/js/chess.js`.
  static const Map<String, String> _pieceSvg = {
    'wk': '<g fill="#f8fafc" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.6V6M20 8h5" fill="none"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/><path d="M12.5 37c5.5 3.5 14.5 3.5 20 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-2.5-7.5-12-10.5-16-4-3 6 6 10.5 6 10.5v7"/><path d="M12.5 30c5.5-3 14.5-3 20 0M12.5 33.5c5.5-3 14.5-3 20 0M12.5 37c5.5-3 14.5-3 20 0" fill="none"/></g>',
    'wq': '<g fill="#f8fafc" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2"/><circle cx="14" cy="9" r="2"/><circle cx="22.5" cy="8" r="2"/><circle cx="31" cy="9" r="2"/><circle cx="39" cy="12" r="2"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/><path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none"/></g>',
    'wr': '<g fill="#f8fafc" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"/><path d="M34 14l-3 3H14l-3-3"/><path d="M31 17v12.5H14V17"/><path d="M31 29.5l1.5 2.5h-20l1.5-2.5"/><path d="M11 14h23" fill="none"/></g>',
    'wb': '<g fill="#f8fafc" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 36c3.4-1 10.1.4 13.5-2 3.4 2.4 10.1 1 13.5 2 0 0 1.6.5 3 2-.7 1-1.6 1-3 .5-3.4-1-10.1.5-13.5-1-3.4 1.5-10.1 0-13.5 1-1.4.5-2.3.5-3-.5 1.4-1.5 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><circle cx="22.5" cy="8" r="2.5"/><path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" fill="none"/></g>',
    'wn': '<g fill="#f8fafc" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/><path d="M24 18c.4 2.9-5.5 7.4-8 9-3 2-2.8 4.3-5 4-1-.9 1.4-3 0-3-1 0 .2 1.2-1 2-1 0-4 1-4-4 0-2 6-12 6-12s1.9-1.9 2-3.5c-.7-1-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.8-2 2.5-3c1 0 1 3 1 3"/><circle cx="9.5" cy="25.5" r=".8" fill="#1e293b"/><ellipse cx="14.9" cy="15.8" rx=".6" ry="1.4" transform="rotate(30 14.9 15.8)" fill="#1e293b"/></g>',
    'wp': '<g fill="#f8fafc" stroke="#1e293b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 9a4 4 0 0 0-3.2 6.4 6.5 6.5 0 0 0-2.8 5.4c0 2 .9 3.8 2.4 5-3 1-7.4 5.5-7.4 13.2h22c0-7.7-4.4-12.2-7.4-13.2 1.5-1.2 2.4-3 2.4-5 0-2.3-1.1-4.2-2.8-5.4A4 4 0 0 0 22.5 9z"/></g>',
    'bk': '<g fill="#18212f" stroke="#cbd5e1" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.6V6M20 8h5" fill="none" stroke="#18212f" stroke-width="2.4"/><path d="M22.5 11.6V6M20 8h5" fill="none" stroke="#cbd5e1" stroke-width="1.2"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" stroke="#18212f"/><path d="M12.5 37c5.5 3.5 14.5 3.5 20 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-2.5-7.5-12-10.5-16-4-3 6 6 10.5 6 10.5v7"/><path d="M12.5 30c5.5-3 14.5-3 20 0M12.5 33.5c5.5-3 14.5-3 20 0M12.5 37c5.5-3 14.5-3 20 0" fill="none"/></g>',
    'bq': '<g fill="#18212f" stroke="#cbd5e1" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2"/><circle cx="14" cy="9" r="2"/><circle cx="22.5" cy="8" r="2"/><circle cx="31" cy="9" r="2"/><circle cx="39" cy="12" r="2"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/><path d="M11 30c3.5-1 19-1 23 0M12 33.5c6-1 15-1 21 0" fill="none"/></g>',
    'br': '<g fill="#18212f" stroke="#cbd5e1" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12.5 32l1.5-2.5h17l1.5 2.5h-20zM12 36v-4h21v4H12z"/><path d="M14 29.5v-13h17v13H14z"/><path d="M14 16.5L11 14h23l-3 2.5H14zM11 14V9h4v2h5V9h5v2h5V9h4v5H11z"/><path d="M12 35.5h21M13 31.5h19M14 29.5h17M14 16.5h17M11 14h23" fill="none"/></g>',
    'bb': '<g fill="#18212f" stroke="#cbd5e1" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 36c3.4-1 10.1.4 13.5-2 3.4 2.4 10.1 1 13.5 2 0 0 1.6.5 3 2-.7 1-1.6 1-3 .5-3.4-1-10.1.5-13.5-1-3.4 1.5-10.1 0-13.5 1-1.4.5-2.3.5-3-.5 1.4-1.5 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><circle cx="22.5" cy="8" r="2.5"/><path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" fill="none"/></g>',
    'bn': '<g fill="#18212f" stroke="#cbd5e1" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/><path d="M24 18c.4 2.9-5.5 7.4-8 9-3 2-2.8 4.3-5 4-1-.9 1.4-3 0-3-1 0 .2 1.2-1 2-1 0-4 1-4-4 0-2 6-12 6-12s1.9-1.9 2-3.5c-.7-1-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.8-2 2.5-3c1 0 1 3 1 3"/><circle cx="9.5" cy="25.5" r=".8" fill="#cbd5e1" stroke="none"/><ellipse cx="14.9" cy="15.8" rx=".6" ry="1.4" transform="rotate(30 14.9 15.8)" fill="#cbd5e1" stroke="none"/></g>',
    'bp': '<g fill="#18212f" stroke="#cbd5e1" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 9a4 4 0 0 0-3.2 6.4 6.5 6.5 0 0 0-2.8 5.4c0 2 .9 3.8 2.4 5-3 1-7.4 5.5-7.4 13.2h22c0-7.7-4.4-12.2-7.4-13.2 1.5-1.2 2.4-3 2.4-5 0-2.3-1.1-4.2-2.8-5.4A4 4 0 0 0 22.5 9z"/></g>',
  };

  late ChessEngine _engine;
  late String _theme;
  ChessSeat? _white;
  ChessSeat? _black;
  String _clockPreset = '5+0';
  int _clockW = 300000;
  int _clockB = 300000;
  bool _clockRunning = false;
  Timer? _tick;
  DateTime _lastTick = DateTime.now();
  List<String> _history = [];
  ({String from, String to})? _lastMove;
  String? _selectedSq;
  List<String> _legalTargets = const [];
  bool _flipped = false;
  bool _soundOn = true;
  ChessResult? _result;
  String? _drawOfferBy;

  @override
  void initState() {
    super.initState();
    _engine = ChessEngine(widget.initialFen);
    _theme = widget.initialTheme;
    _white = widget.initialWhiteSeat;
    _black = widget.initialBlackSeat;
    _history = List.of(widget.initialHistory);
    _lastMove = widget.initialLastMove;
    _tick = Timer.periodic(const Duration(milliseconds: 250), (_) {
      if (!_clockRunning || _clockPreset == 'none' || _result != null || !mounted) return;
      final now = DateTime.now();
      final dt = now.difference(_lastTick).inMilliseconds;
      _lastTick = now;
      setState(() {
        if (_engine.turn == 'w') {
          _clockW = (_clockW - dt).clamp(0, 9999999);
          if (_clockW == 0) {
            _result = const ChessResult('b', 'Time out');
            _clockRunning = false;
            if (_soundOn) SezarSfx.play('chess:end');
            widget.onSendWire({'t': 'chess:timeout', 'loser': 'w'});
          }
        } else {
          _clockB = (_clockB - dt).clamp(0, 9999999);
          if (_clockB == 0) {
            _result = const ChessResult('w', 'Time out');
            _clockRunning = false;
            if (_soundOn) SezarSfx.play('chess:end');
            widget.onSendWire({'t': 'chess:timeout', 'loser': 'b'});
          }
        }
      });
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  ({Color light, Color dark, Color last, Color sel}) get _palette => switch (_theme) {
        'wood' => (
            light: const Color(0xFFF0D9B5),
            dark: const Color(0xFFB58863),
            last: const Color(0x8CCDCD6A),
            sel: const Color(0x8014B8A6),
          ),
        'emerald' => (
            light: const Color(0xFFEEEED2),
            dark: const Color(0xFF5F8C5B),
            last: const Color(0x7AF6F669),
            sel: const Color(0x8014B8A6),
          ),
        _ => (
            light: const Color(0xFFCBD5E1),
            dark: const Color(0xFF475569),
            last: const Color(0x6B14B8A6),
            sel: const Color(0x75F59E0B),
          ),
      };

  String? get _myColor {
    if (_white?.id == widget.localId) return 'w';
    if (_black?.id == widget.localId) return 'b';
    return null;
  }

  void _sit(String color) {
    setState(() {
      if (color == 'w') {
        _white = ChessSeat(widget.localId, widget.localName);
        if (_black?.id == widget.localId) _black = null;
      } else {
        _black = ChessSeat(widget.localId, widget.localName);
        if (_white?.id == widget.localId) _white = null;
      }
    });
    widget.onSendWire({'t': 'chess:seat', 'color': color, 'name': widget.localName});
  }

  void _stand(String color) {
    setState(() {
      if (color == 'w' && _white?.id == widget.localId) _white = null;
      if (color == 'b' && _black?.id == widget.localId) _black = null;
    });
    widget.onSendWire({'t': 'chess:leave-seat', 'color': color});
  }

  /// Applies incoming E2EE `chess:*` DataChannel messages from remote peers.
  void applyRemote(Map<String, dynamic> msg, String senderId) {
    if (!mounted) return;
    final t = msg['t']?.toString() ?? '';
    switch (t) {
      case 'chess:seat':
        final col = msg['color']?.toString() ?? '';
        final name = msg['name']?.toString() ?? 'Peer';
        setState(() {
          if (col == 'w') {
            _white = ChessSeat(senderId, name);
            if (_black?.id == senderId) _black = null;
          } else if (col == 'b') {
            _black = ChessSeat(senderId, name);
            if (_white?.id == senderId) _white = null;
          }
        });
      case 'chess:leave-seat':
        final col = msg['color']?.toString() ?? '';
        setState(() {
          if (col == 'w' && _white?.id == senderId) _white = null;
          if (col == 'b' && _black?.id == senderId) _black = null;
        });
      case 'chess:clock':
        final preset = msg['preset']?.toString() ?? '5+0';
        if (_clockPresets.containsKey(preset) && (_history.isEmpty || _result != null)) {
          setState(() {
            _clockPreset = preset;
            _clockW = _clockPresets[preset]!.baseMs;
            _clockB = _clockPresets[preset]!.baseMs;
          });
        }
      case 'chess:move':
        final from = msg['from']?.toString() ?? '';
        final to = msg['to']?.toString() ?? '';
        final promo = msg['promotion']?.toString();
        final mv = _engine.move(from, to, promotion: promo);
        if (mv != null) {
          setState(() {
            _selectedSq = null;
            _legalTargets = const [];
            _lastMove = (from: mv.from, to: mv.to);
            _history.add(mv.san);
            final clocks = msg['clocks'];
            if (clocks is Map) {
              if (clocks['w'] is num) _clockW = (clocks['w'] as num).toInt();
              if (clocks['b'] is num) _clockB = (clocks['b'] as num).toInt();
            }
            _clockRunning = msg['clockRunning'] == true;
            _lastTick = DateTime.now();
            if (mv.isCheckmate) {
              _result = ChessResult(_engine.turn == 'w' ? 'b' : 'w', 'Checkmate');
              _clockRunning = false;
              if (_soundOn) SezarSfx.play('chess:end');
            } else if (_engine.isDraw) {
              _result = ChessResult('draw', _engine.isStalemate ? 'Stalemate' : 'Draw');
              _clockRunning = false;
              if (_soundOn) SezarSfx.play('chess:end');
            } else if (mv.isCheck) {
              if (_soundOn) SezarSfx.play('chess:check');
            } else if (mv.captured) {
              if (_soundOn) SezarSfx.play('chess:capture');
            } else {
              if (_soundOn) SezarSfx.play('chess:move');
            }
          });
        } else if (msg['fen'] is String) {
          setState(() => _engine.loadFen(msg['fen'] as String));
        }
      case 'chess:reset':
        final presetKey = msg['preset']?.toString() ?? _clockPreset;
        final swap = msg['swapColors'] == true;
        final preset = _clockPresets[presetKey] ?? _clockPresets['5+0']!;
        setState(() {
          _clockPreset = _clockPresets.containsKey(presetKey) ? presetKey : _clockPreset;
          _engine.reset();
          _history.clear();
          _lastMove = null;
          _selectedSq = null;
          _legalTargets = const [];
          _result = null;
          _drawOfferBy = null;
          _clockW = preset.baseMs;
          _clockB = preset.baseMs;
          _clockRunning = false;
          if (swap) {
            final tmp = _white;
            _white = _black;
            _black = tmp;
          }
        });
      case 'chess:draw-offer':
        setState(() => _drawOfferBy = msg['by']?.toString());
      case 'chess:draw-reply':
        if (msg['accept'] == true) {
          setState(() {
            _result = const ChessResult('draw', 'Agreed draw');
            _clockRunning = false;
            _drawOfferBy = null;
          });
          if (_soundOn) SezarSfx.play('chess:end');
        } else {
          setState(() => _drawOfferBy = null);
        }
      case 'chess:resign':
        final by = msg['by']?.toString() ?? 'w';
        setState(() {
          _result = ChessResult(by == 'w' ? 'b' : 'w', 'Resignation');
          _clockRunning = false;
        });
        if (_soundOn) SezarSfx.play('chess:end');
      case 'chess:timeout':
        final loser = msg['loser']?.toString() ?? 'w';
        setState(() {
          _result = ChessResult(loser == 'w' ? 'b' : 'w', 'Time out');
          _clockRunning = false;
        });
        if (_soundOn) SezarSfx.play('chess:end');
    }
  }

  Future<String?> _pickPromotion(String color) async {
    final c = SezarColors.of(context);
    return showDialog<String>(
      context: context,
      barrierColor: const Color(0x9905080C),
      builder: (ctx) => Center(
        child: Material(
          color: Colors.transparent,
          child: Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: c.bgPanel,
              borderRadius: BorderRadius.circular(SezarColors.radiusMd),
              border: Border.all(color: c.border),
              boxShadow: const [BoxShadow(color: Color(0x77000000), blurRadius: 20)],
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('Promote Pawn', style: TextStyle(color: c.text, fontSize: 12, fontWeight: FontWeight.w700)),
                const SizedBox(height: 8),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    for (final code in const ['q', 'r', 'b', 'n'])
                      GestureDetector(
                        onTap: () => Navigator.of(ctx).pop(code),
                        child: Container(
                          width: 46,
                          height: 46,
                          margin: const EdgeInsets.symmetric(horizontal: 3),
                          padding: const EdgeInsets.all(4),
                          decoration: BoxDecoration(
                            color: c.bgElevated,
                            borderRadius: BorderRadius.circular(6),
                            border: Border.all(color: c.border),
                          ),
                          child: SvgPicture.string(
                            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45">${_pieceSvg['$color$code']!}</svg>',
                          ),
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _onSquareTap(String sq) {
    if (_result != null) return;
    final myCol = _myColor;
    // Allow free board play when seats are open (great for quick analysis), or enforce own turn when seated.
    final activeSeat = _engine.turn == 'w' ? _white : _black;
    if (activeSeat != null && myCol != _engine.turn) return;

    if (_selectedSq != null && _legalTargets.contains(sq)) {
      final movingPiece = _engine.atSquare(_selectedSq!);
      final isPromo = movingPiece != null &&
          movingPiece.type == 'p' &&
          ((movingPiece.color == 'w' && sq.endsWith('8')) ||
              (movingPiece.color == 'b' && sq.endsWith('1')));
      if (isPromo) {
        final from = _selectedSq!;
        _pickPromotion(movingPiece.color).then((choice) {
          if (choice != null && mounted) _executeMove(from, sq, promo: choice);
        });
      } else {
        _executeMove(_selectedSq!, sq);
      }
      return;
    }

    final p = _engine.atSquare(sq);
    if (p != null && p.color == _engine.turn) {
      setState(() {
        _selectedSq = sq;
        _legalTargets = _engine.legalMovesFrom(sq);
      });
    } else {
      setState(() {
        _selectedSq = null;
        _legalTargets = const [];
      });
    }
  }

  void _executeMove(String from, String to, {String? promo}) {
    final mv = _engine.move(from, to, promotion: promo);
    if (mv == null) return;
    setState(() {
      _selectedSq = null;
      _legalTargets = const [];
      _lastMove = (from: mv.from, to: mv.to);
      _history.add(mv.san);
      final preset = _clockPresets[_clockPreset]!;
      if (preset.baseMs > 0) {
        if (_engine.turn == 'b') {
          _clockW += preset.incMs;
        } else {
          _clockB += preset.incMs;
        }
        _clockRunning = true;
        _lastTick = DateTime.now();
      }
      if (mv.isCheckmate) {
        _result = ChessResult(_engine.turn == 'w' ? 'b' : 'w', 'Checkmate');
        _clockRunning = false;
        if (_soundOn) SezarSfx.play('chess:end');
      } else if (_engine.isDraw) {
        _result = ChessResult('draw', _engine.isStalemate ? 'Stalemate' : 'Draw');
        _clockRunning = false;
        if (_soundOn) SezarSfx.play('chess:end');
      } else if (mv.isCheck) {
        if (_soundOn) SezarSfx.play('chess:check');
      } else if (mv.captured) {
        if (_soundOn) SezarSfx.play('chess:capture');
      } else {
        if (_soundOn) SezarSfx.play('chess:move');
      }
    });
    widget.onSendWire({
      't': 'chess:move',
      'from': mv.from,
      'to': mv.to,
      if (mv.promotion != null) 'promotion': mv.promotion,
      'fen': _engine.toFen(),
      'clocks': {'w': _clockW, 'b': _clockB},
      'clockRunning': _clockRunning,
    });
  }

  void _resetGame({bool swapColors = false}) {
    final preset = _clockPresets[_clockPreset]!;
    setState(() {
      _engine.reset();
      _history.clear();
      _lastMove = null;
      _selectedSq = null;
      _legalTargets = const [];
      _result = null;
      _drawOfferBy = null;
      _clockW = preset.baseMs;
      _clockB = preset.baseMs;
      _clockRunning = false;
      if (swapColors) {
        final tmp = _white;
        _white = _black;
        _black = tmp;
      }
    });
    widget.onSendWire({'t': 'chess:reset', 'preset': _clockPreset, 'swapColors': swapColors});
  }

  String _fmtClock(int ms) {
    if (_clockPreset == 'none') return '∞';
    final s = (ms / 1000).ceil().clamp(0, 99999);
    return '${(s ~/ 60).toString().padLeft(2, '0')}:${(s % 60).toString().padLeft(2, '0')}';
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final pal = _palette;
    final ranks = _flipped ? ChessEngine.ranks.reversed.toList() : ChessEngine.ranks;
    final files = _flipped ? ChessEngine.files.reversed.toList() : ChessEngine.files;
    final kingInCheck = _engine.inCheck() ? _engine.findKing(_engine.turn) : null;
    final checkSq = kingInCheck != null ? '${ChessEngine.files[kingInCheck.$2]}${ChessEngine.ranks[kingInCheck.$1]}' : null;

    return Container(
      decoration: BoxDecoration(
        color: c.bgPanel,
        borderRadius: BorderRadius.circular(SezarColors.radiusMd),
        border: Border.all(color: c.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        children: [
          // Topbar
          Container(
            height: 40,
            padding: const EdgeInsets.symmetric(horizontal: 10),
            decoration: BoxDecoration(border: Border(bottom: BorderSide(color: c.border))),
            child: Row(
              children: [
                Text('E2EE Chess', style: TextStyle(color: c.text, fontSize: 12.5, fontWeight: FontWeight.w700)),
                const SizedBox(width: 10),
                SizedBox(
                  width: 228,
                  child: SezarSegTabs<String>(
                    value: _theme,
                    items: const [
                      ('slate', 'Slate', true),
                      ('wood', 'Wood', true),
                      ('emerald', 'Emerald', true),
                    ],
                    onChanged: (v) => setState(() => _theme = v),
                  ),
                ),
                const SizedBox(width: 8),
                SizedBox(
                  width: 82,
                  child: SezarSelect<String>(
                    value: _clockPreset,
                    compact: true,
                    options: const [
                      SezarSelectOption(value: 'none', label: '∞'),
                      SezarSelectOption(value: '3+2', label: '3+2'),
                      SezarSelectOption(value: '5+0', label: '5+0'),
                      SezarSelectOption(value: '10+0', label: '10+0'),
                    ],
                    onChanged: (v) {
                      if (_history.isNotEmpty && _result == null) return;
                      setState(() {
                        _clockPreset = v;
                        _clockW = _clockPresets[v]!.baseMs;
                        _clockB = _clockPresets[v]!.baseMs;
                      });
                      widget.onSendWire({'t': 'chess:clock', 'preset': v});
                    },
                  ),
                ),
                const Spacer(),
                SezarButton(
                  compact: true,
                  onPressed: () => setState(() => _flipped = !_flipped),
                  child: const Text('Flip'),
                ),
                const SizedBox(width: 5),
                SezarButton(
                  compact: true,
                  onPressed: () => setState(() => _soundOn = !_soundOn),
                  child: Text(_soundOn ? 'SFX On' : 'Muted'),
                ),
                const SizedBox(width: 5),
                SezarButton(
                  compact: true,
                  variant: _history.isNotEmpty && _result == null
                      ? SezarButtonVariant.secondary
                      : SezarButtonVariant.primary,
                  onPressed: () async {
                    if (_history.isNotEmpty && _result == null) {
                      final ok = await showSezarConfirm(
                        context,
                        title: 'Start New Game',
                        message: 'Abandon the current game and swap colors?',
                        confirmLabel: 'New Game',
                        danger: true,
                      );
                      if (!ok) return;
                    }
                    _resetGame(swapColors: true);
                  },
                  child: const Text('New Game'),
                ),
              ],
            ),
          ),

          // Main board + sidebar
          Expanded(
            child: Padding(
              padding: const EdgeInsets.all(10),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      children: [
                        _playerBar(c, _flipped ? 'w' : 'b'),
                        const SizedBox(height: 6),
                        Expanded(
                          child: Center(
                            child: AspectRatio(
                              aspectRatio: 1.0,
                              child: Container(
                                decoration: BoxDecoration(
                                  borderRadius: BorderRadius.circular(6),
                                  border: Border.all(color: c.border, width: 2),
                                  boxShadow: const [BoxShadow(color: Color(0x66000000), blurRadius: 24, offset: Offset(0, 10))],
                                ),
                                clipBehavior: Clip.antiAlias,
                                child: Column(
                                  children: [
                                    for (int ri = 0; ri < 8; ri++)
                                      Expanded(
                                        child: Row(
                                          children: [
                                            for (int fi = 0; fi < 8; fi++)
                                              _squareCell(
                                                ranks[ri],
                                                files[fi],
                                                pal,
                                                checkSq,
                                                showRankLabel: fi == 0,
                                                showFileLabel: ri == 7,
                                              ),
                                          ],
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(height: 6),
                        _playerBar(c, _flipped ? 'b' : 'w'),
                      ],
                    ),
                  ),
                  const SizedBox(width: 12),
                  // Right moves / actions sidebar
                  Container(
                    width: 210,
                    padding: const EdgeInsets.all(9),
                    decoration: BoxDecoration(
                      color: c.bgBase,
                      borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                      border: Border.all(color: c.border),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          _result != null
                              ? (_result!.winner == 'draw'
                                  ? 'Draw · ${_result!.reason}'
                                  : '${_result!.winner == 'w' ? 'White' : 'Black'} wins · ${_result!.reason}')
                              : '${_engine.turn == 'w' ? 'White' : 'Black'} to move${_engine.inCheck() ? ' · CHECK!' : ''}',
                          style: TextStyle(
                            color: _engine.inCheck() ? c.danger : c.accentText,
                            fontSize: 11.2,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        const SizedBox(height: 8),
                        Expanded(
                          child: _history.isEmpty
                              ? Text('No moves yet.', style: TextStyle(color: c.textDim, fontSize: 10.8))
                              : ListView.builder(
                                  itemCount: (_history.length / 2).ceil(),
                                  itemBuilder: (_, idx) {
                                    final wMove = _history[idx * 2];
                                    final bMove = (idx * 2 + 1) < _history.length ? _history[idx * 2 + 1] : '';
                                    return Padding(
                                      padding: const EdgeInsets.symmetric(vertical: 2),
                                      child: Row(
                                        children: [
                                          SizedBox(
                                            width: 26,
                                            child: Text('${idx + 1}.', style: TextStyle(color: c.textDim, fontSize: 10.5)),
                                          ),
                                          Expanded(
                                            child: Text(wMove, style: TextStyle(color: c.text, fontSize: 10.8, fontWeight: FontWeight.w600)),
                                          ),
                                          Expanded(
                                            child: Text(bMove, style: TextStyle(color: c.textMuted, fontSize: 10.8)),
                                          ),
                                        ],
                                      ),
                                    );
                                  },
                                ),
                        ),
                        if (_drawOfferBy != null && _drawOfferBy != _myColor) ...[
                          Row(
                            children: [
                              Expanded(
                                child: SezarButton(
                                  compact: true,
                                  variant: SezarButtonVariant.primary,
                                  onPressed: () {
                                    setState(() {
                                      _result = const ChessResult('draw', 'Agreed draw');
                                      _clockRunning = false;
                                      _drawOfferBy = null;
                                    });
                                    widget.onSendWire({'t': 'chess:draw-reply', 'accept': true});
                                  },
                                  child: const Text('Accept'),
                                ),
                              ),
                              const SizedBox(width: 4),
                              Expanded(
                                child: SezarButton(
                                  compact: true,
                                  onPressed: () {
                                    setState(() => _drawOfferBy = null);
                                    widget.onSendWire({'t': 'chess:draw-reply', 'accept': false});
                                  },
                                  child: const Text('Decline'),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                        ],
                        Row(
                          children: [
                            Expanded(
                              child: SezarButton(
                                compact: true,
                                onPressed: _result != null
                                    ? null
                                    : () {
                                        final col = _myColor ?? _engine.turn;
                                        setState(() => _drawOfferBy = col);
                                        widget.onSendWire({'t': 'chess:draw-offer', 'by': col});
                                      },
                                child: const Text('Draw'),
                              ),
                            ),
                            const SizedBox(width: 5),
                            Expanded(
                              child: SezarButton(
                                compact: true,
                                variant: SezarButtonVariant.danger,
                                onPressed: _result != null
                                    ? null
                                    : () {
                                        final by = _myColor ?? _engine.turn;
                                        setState(() {
                                          _result = ChessResult(by == 'w' ? 'b' : 'w', 'Resignation');
                                          _clockRunning = false;
                                        });
                                        if (_soundOn) SezarSfx.play('chess:end');
                                        widget.onSendWire({'t': 'chess:resign', 'by': by});
                                      },
                                child: const Text('Resign'),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _playerBar(SezarColors c, String color) {
    final seat = color == 'w' ? _white : _black;
    final activeTurn = _engine.turn == color && _result == null;
    final isMe = seat?.id == widget.localId;
    final clockMs = color == 'w' ? _clockW : _clockB;
    return Container(
      height: 34,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: activeTurn ? c.accentSoft : c.bgElevated,
        borderRadius: BorderRadius.circular(SezarColors.radiusSm),
        border: Border.all(color: activeTurn ? c.accentBorder : c.borderSubtle),
      ),
      child: Row(
        children: [
          Container(
            width: 12,
            height: 12,
            decoration: BoxDecoration(
              color: color == 'w' ? const Color(0xFFF8FAFC) : const Color(0xFF18212F),
              shape: BoxShape.circle,
              border: Border.all(color: color == 'w' ? const Color(0xFF475569) : const Color(0xFFCBD5E1)),
            ),
          ),
          const SizedBox(width: 7),
          Expanded(
            child: Text(
              seat?.name ?? (color == 'w' ? 'White (open)' : 'Black (open)'),
              overflow: TextOverflow.ellipsis,
              style: TextStyle(color: c.text, fontSize: 11.2, fontWeight: FontWeight.w600),
            ),
          ),
          if (seat == null)
            SezarButton(
              compact: true,
              onPressed: () => _sit(color),
              child: Text('Sit ${color == 'w' ? 'White' : 'Black'}', style: const TextStyle(fontSize: 10.0)),
            )
          else if (isMe)
            SezarButton(
              compact: true,
              onPressed: () => _stand(color),
              child: const Text('Stand', style: TextStyle(fontSize: 10.0)),
            ),
          const SizedBox(width: 10),
          Text(
            _fmtClock(clockMs),
            style: TextStyle(
              color: activeTurn ? c.accentText : c.text,
              fontSize: 11.5,
              fontWeight: FontWeight.w700,
              fontFamilyFallback: SezarTheme.monoFallback,
            ),
          ),
        ],
      ),
    );
  }

  Widget _squareCell(
    String rank,
    String file,
    ({Color light, Color dark, Color last, Color sel}) pal,
    String? checkSq, {
    bool showRankLabel = false,
    bool showFileLabel = false,
  }) {
    final sq = '$file$rank';
    final fi = ChessEngine.files.indexOf(file);
    final ri = ChessEngine.ranks.indexOf(rank);
    final isLight = (fi + ri) % 2 == 0;
    final labelColor = isLight ? pal.dark : pal.light;
    final piece = _engine.pieceAt(ri, fi);
    final isSelected = _selectedSq == sq;
    final isLast = _lastMove != null && (_lastMove!.from == sq || _lastMove!.to == sq);
    final isTarget = _legalTargets.contains(sq);
    final isCheck = checkSq == sq;

    return Expanded(
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        child: GestureDetector(
          onTap: () => _onSquareTap(sq),
          child: Container(
            color: isLight ? pal.light : pal.dark,
            child: Stack(
              fit: StackFit.expand,
              children: [
                if (isLast) Container(color: pal.last),
                if (isSelected) Container(color: pal.sel),
                if (isCheck)
                  Container(
                    decoration: const BoxDecoration(
                      gradient: RadialGradient(colors: [Color(0xCCE11D48), Color(0x00E11D48)]),
                    ),
                  ),
                if (piece != null)
                  Padding(
                    padding: const EdgeInsets.all(3),
                    child: SvgPicture.string(
                      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45">${_pieceSvg[piece.key]!}</svg>',
                    ),
                  ),
                if (showRankLabel)
                  Positioned(
                    top: 2,
                    left: 3,
                    child: Text(
                      rank,
                      style: TextStyle(color: labelColor, fontSize: 9.0, fontWeight: FontWeight.w800, height: 1),
                    ),
                  ),
                if (showFileLabel)
                  Positioned(
                    bottom: 2,
                    right: 3,
                    child: Text(
                      file,
                      style: TextStyle(color: labelColor, fontSize: 9.0, fontWeight: FontWeight.w800, height: 1),
                    ),
                  ),
                if (isTarget)
                  Center(
                    child: Container(
                      width: piece != null ? 36 : 12,
                      height: piece != null ? 36 : 12,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: piece != null ? Colors.transparent : const Color(0x66000000),
                        border: piece != null ? Border.all(color: const Color(0x99000000), width: 3) : null,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
