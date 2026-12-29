/// Complete pure-Dart chess rules engine matching `chess.js` rules for
/// SezarMeet's 2-player E2EE Chess Table:
/// - Legal move generation for all 6 piece types
/// - Castling (kingside & queenside, empty path + non-attacked transit squares)
/// - En passant capture
/// - Pawn promotion (`q`, `r`, `b`, `n`)
/// - Check, Checkmate, Stalemate, 50-move draw, Insufficient material draw
/// - SAN notation & full FEN import/export
class ChessPiece {
  final String color; // 'w' | 'b'
  final String type; // 'p' | 'n' | 'b' | 'r' | 'q' | 'k'
  const ChessPiece(this.color, this.type);
  String get key => '$color$type';
}

class ChessMove {
  final String from;
  final String to;
  final String? promotion;
  final String san;
  final bool captured;
  final bool isCheck;
  final bool isCheckmate;

  const ChessMove({
    required this.from,
    required this.to,
    this.promotion,
    required this.san,
    this.captured = false,
    this.isCheck = false,
    this.isCheckmate = false,
  });
}

class ChessEngine {
  static const List<String> files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  static const List<String> ranks = ['8', '7', '6', '5', '4', '3', '2', '1'];
  static const String startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  // Row 0 = rank 8, Row 7 = rank 1; Col 0 = file a, Col 7 = file h
  late List<List<ChessPiece?>> _board;
  String _turn = 'w';
  String _castling = 'KQkq';
  String? _enPassant;
  int _halfMove = 0;
  int _fullMove = 1;

  ChessEngine([String fen = startFen]) {
    loadFen(fen);
  }

  String get turn => _turn;
  String? get enPassant => _enPassant;
  String get castling => _castling;

  ChessPiece? pieceAt(int r, int c) => _board[r][c];
  ChessPiece? atSquare(String sq) {
    final rc = _parseSq(sq);
    if (rc == null) return null;
    return _board[rc.$1][rc.$2];
  }

  static (int, int)? _parseSq(String sq) {
    if (sq.length != 2) return null;
    final c = files.indexOf(sq[0]);
    final r = ranks.indexOf(sq[1]);
    if (c < 0 || r < 0) return null;
    return (r, c);
  }

  static String _fmtSq(int r, int c) => '${files[c]}${ranks[r]}';
  static bool _inBounds(int r, int c) => r >= 0 && r < 8 && c >= 0 && c < 8;
  static String _opp(String col) => col == 'w' ? 'b' : 'w';

  void reset() => loadFen(startFen);

  void loadFen(String fen) {
    final parts = fen.trim().split(RegExp(r'\s+'));
    if (parts.length < 4) throw FormatException('Invalid FEN: $fen');
    final rows = parts[0].split('/');
    if (rows.length != 8) throw FormatException('Invalid FEN ranks: $fen');
    _board = List.generate(8, (_) => List<ChessPiece?>.filled(8, null));
    for (int r = 0; r < 8; r++) {
      int c = 0;
      for (int i = 0; i < rows[r].length; i++) {
        final ch = rows[r][i];
        final digit = int.tryParse(ch);
        if (digit != null) {
          c += digit;
        } else {
          final isWhite = ch == ch.toUpperCase();
          _board[r][c] = ChessPiece(isWhite ? 'w' : 'b', ch.toLowerCase());
          c += 1;
        }
      }
    }
    _turn = parts[1] == 'b' ? 'b' : 'w';
    _castling = parts[2] == '-' ? '' : parts[2];
    _enPassant = parts[3] == '-' ? null : parts[3];
    _halfMove = parts.length > 4 ? (int.tryParse(parts[4]) ?? 0) : 0;
    _fullMove = parts.length > 5 ? (int.tryParse(parts[5]) ?? 1) : 1;
  }

  String toFen() {
    final rankStrs = <String>[];
    for (int r = 0; r < 8; r++) {
      final buf = StringBuffer();
      int empty = 0;
      for (int c = 0; c < 8; c++) {
        final p = _board[r][c];
        if (p == null) {
          empty += 1;
        } else {
          if (empty > 0) {
            buf.write(empty);
            empty = 0;
          }
          buf.write(p.color == 'w' ? p.type.toUpperCase() : p.type);
        }
      }
      if (empty > 0) buf.write(empty);
      rankStrs.add(buf.toString());
    }
    final cast = _castling.isEmpty ? '-' : _castling;
    final ep = _enPassant ?? '-';
    return '${rankStrs.join('/')} $_turn $cast $ep $_halfMove $_fullMove';
  }

  (int, int)? findKing(String color) {
    for (int r = 0; r < 8; r++) {
      for (int c = 0; c < 8; c++) {
        final p = _board[r][c];
        if (p != null && p.color == color && p.type == 'k') return (r, c);
      }
    }
    return null;
  }

  bool isSquareAttacked(int tr, int tc, String byColor) {
    // Pawns
    final pDir = byColor == 'w' ? 1 : -1;
    for (final dc in const [-1, 1]) {
      final sr = tr + pDir;
      final sc = tc + dc;
      if (_inBounds(sr, sc)) {
        final p = _board[sr][sc];
        if (p != null && p.color == byColor && p.type == 'p') return true;
      }
    }
    // Knights
    const kOffsets = [(-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)];
    for (final d in kOffsets) {
      final sr = tr + d.$1;
      final sc = tc + d.$2;
      if (_inBounds(sr, sc)) {
        final p = _board[sr][sc];
        if (p != null && p.color == byColor && p.type == 'n') return true;
      }
    }
    // King
    for (int dr = -1; dr <= 1; dr++) {
      for (int dc = -1; dc <= 1; dc++) {
        if (dr == 0 && dc == 0) continue;
        final sr = tr + dr;
        final sc = tc + dc;
        if (_inBounds(sr, sc)) {
          final p = _board[sr][sc];
          if (p != null && p.color == byColor && p.type == 'k') return true;
        }
      }
    }
    // Sliders: Rook/Queen
    for (final d in const [(-1, 0), (1, 0), (0, -1), (0, 1)]) {
      int sr = tr + d.$1;
      int sc = tc + d.$2;
      while (_inBounds(sr, sc)) {
        final p = _board[sr][sc];
        if (p != null) {
          if (p.color == byColor && (p.type == 'r' || p.type == 'q')) return true;
          break;
        }
        sr += d.$1;
        sc += d.$2;
      }
    }
    // Sliders: Bishop/Queen
    for (final d in const [(-1, -1), (-1, 1), (1, -1), (1, 1)]) {
      int sr = tr + d.$1;
      int sc = tc + d.$2;
      while (_inBounds(sr, sc)) {
        final p = _board[sr][sc];
        if (p != null) {
          if (p.color == byColor && (p.type == 'b' || p.type == 'q')) return true;
          break;
        }
        sr += d.$1;
        sc += d.$2;
      }
    }
    return false;
  }

  bool inCheck([String? color]) {
    final c = color ?? _turn;
    final k = findKing(c);
    if (k == null) return false;
    return isSquareAttacked(k.$1, k.$2, _opp(c));
  }

  List<String> legalMovesFrom(String sq) {
    final rc = _parseSq(sq);
    if (rc == null) return const [];
    final p = _board[rc.$1][rc.$2];
    if (p == null || p.color != _turn) return const [];
    final targets = <String>[];
    for (final m in _pseudoMovesFor(rc.$1, rc.$2, p)) {
      if (_isMoveLegal(rc.$1, rc.$2, m.$1, m.$2)) {
        targets.add(_fmtSq(m.$1, m.$2));
      }
    }
    return targets;
  }

  bool hasAnyLegalMove() {
    for (int r = 0; r < 8; r++) {
      for (int c = 0; c < 8; c++) {
        final p = _board[r][c];
        if (p != null && p.color == _turn) {
          for (final m in _pseudoMovesFor(r, c, p)) {
            if (_isMoveLegal(r, c, m.$1, m.$2)) return true;
          }
        }
      }
    }
    return false;
  }

  bool get isCheckmate => inCheck() && !hasAnyLegalMove();
  bool get isStalemate => !inCheck() && !hasAnyLegalMove();

  bool get isInsufficientMaterial {
    final minors = <String>[];
    for (int r = 0; r < 8; r++) {
      for (int c = 0; c < 8; c++) {
        final p = _board[r][c];
        if (p == null || p.type == 'k') continue;
        if (p.type == 'p' || p.type == 'r' || p.type == 'q') return false;
        minors.add(p.type);
      }
    }
    return minors.length <= 1;
  }

  bool get isDraw => isStalemate || _halfMove >= 100 || isInsufficientMaterial;
  bool get isGameOver => isCheckmate || isDraw;

  List<(int, int)> _pseudoMovesFor(int r, int c, ChessPiece p) {
    final out = <(int, int)>[];
    switch (p.type) {
      case 'p':
        final dir = p.color == 'w' ? -1 : 1;
        final startRow = p.color == 'w' ? 6 : 1;
        if (_inBounds(r + dir, c) && _board[r + dir][c] == null) {
          out.add((r + dir, c));
          if (r == startRow && _board[r + 2 * dir][c] == null) {
            out.add((r + 2 * dir, c));
          }
        }
        for (final dc in const [-1, 1]) {
          final nr = r + dir;
          final nc = c + dc;
          if (!_inBounds(nr, nc)) continue;
          final target = _board[nr][nc];
          if (target != null && target.color != p.color) {
            out.add((nr, nc));
          } else if (_enPassant == _fmtSq(nr, nc)) {
            out.add((nr, nc));
          }
        }
      case 'n':
        for (final d in const [(-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)]) {
          final nr = r + d.$1;
          final nc = c + d.$2;
          if (_inBounds(nr, nc) && _board[nr][nc]?.color != p.color) out.add((nr, nc));
        }
      case 'b':
      case 'r':
      case 'q':
        final dirs = <(int, int)>[
          if (p.type == 'b' || p.type == 'q') ...const [(-1, -1), (-1, 1), (1, -1), (1, 1)],
          if (p.type == 'r' || p.type == 'q') ...const [(-1, 0), (1, 0), (0, -1), (0, 1)],
        ];
        for (final d in dirs) {
          int nr = r + d.$1;
          int nc = c + d.$2;
          while (_inBounds(nr, nc)) {
            final t = _board[nr][nc];
            if (t == null) {
              out.add((nr, nc));
            } else {
              if (t.color != p.color) out.add((nr, nc));
              break;
            }
            nr += d.$1;
            nc += d.$2;
          }
        }
      case 'k':
        for (int dr = -1; dr <= 1; dr++) {
          for (int dc = -1; dc <= 1; dc++) {
            if (dr == 0 && dc == 0) continue;
            final nr = r + dr;
            final nc = c + dc;
            if (_inBounds(nr, nc) && _board[nr][nc]?.color != p.color) out.add((nr, nc));
          }
        }
        // Castling
        if (!inCheck(p.color)) {
          final row = p.color == 'w' ? 7 : 0;
          if (r == row && c == 4) {
            final ks = p.color == 'w' ? 'K' : 'k';
            final qs = p.color == 'w' ? 'Q' : 'q';
            if (_castling.contains(ks) &&
                _board[row][5] == null &&
                _board[row][6] == null &&
                !isSquareAttacked(row, 5, _opp(p.color)) &&
                !isSquareAttacked(row, 6, _opp(p.color))) {
              out.add((row, 6));
            }
            if (_castling.contains(qs) &&
                _board[row][3] == null &&
                _board[row][2] == null &&
                _board[row][1] == null &&
                !isSquareAttacked(row, 3, _opp(p.color)) &&
                !isSquareAttacked(row, 2, _opp(p.color))) {
              out.add((row, 2));
            }
          }
        }
    }
    return out;
  }

  bool _isMoveLegal(int fr, int fc, int tr, int tc) {
    final moving = _board[fr][fc]!;
    final captured = _board[tr][tc];
    ChessPiece? epCaptured;
    int? epRow;
    if (moving.type == 'p' && _enPassant == _fmtSq(tr, tc) && captured == null) {
      epRow = fr;
      epCaptured = _board[epRow][tc];
      _board[epRow][tc] = null;
    }
    _board[tr][tc] = moving;
    _board[fr][fc] = null;
    final safe = !inCheck(moving.color);
    _board[fr][fc] = moving;
    _board[tr][tc] = captured;
    if (epRow != null) _board[epRow][tc] = epCaptured;
    return safe;
  }

  bool needsPromotion(String from, String to) {
    final frc = _parseSq(from);
    final trc = _parseSq(to);
    if (frc == null || trc == null) return false;
    final p = _board[frc.$1][frc.$2];
    if (p == null || p.type != 'p') return false;
    return (p.color == 'w' && trc.$1 == 0) || (p.color == 'b' && trc.$1 == 7);
  }

  ChessMove? move(String from, String to, {String? promotion}) {
    final legal = legalMovesFrom(from);
    if (!legal.contains(to)) return null;
    final frc = _parseSq(from)!;
    final trc = _parseSq(to)!;
    final moving = _board[frc.$1][frc.$2]!;
    final prevTarget = _board[trc.$1][trc.$2];
    bool isCapture = prevTarget != null;
    bool isCastleK = false;
    bool isCastleQ = false;

    // En passant
    if (moving.type == 'p' && _enPassant == to && prevTarget == null) {
      _board[frc.$1][trc.$2] = null;
      isCapture = true;
    }

    // Castling rook move
    if (moving.type == 'k' && (trc.$2 - frc.$2).abs() == 2) {
      if (trc.$2 == 6) {
        _board[frc.$1][5] = _board[frc.$1][7];
        _board[frc.$1][7] = null;
        isCastleK = true;
      } else {
        _board[frc.$1][3] = _board[frc.$1][0];
        _board[frc.$1][0] = null;
        isCastleQ = true;
      }
    }

    final promo = needsPromotion(from, to) ? (promotion ?? 'q').toLowerCase() : null;
    _board[trc.$1][trc.$2] = promo != null ? ChessPiece(moving.color, promo) : moving;
    _board[frc.$1][frc.$2] = null;

    // Update en passant square
    if (moving.type == 'p' && (trc.$1 - frc.$1).abs() == 2) {
      _enPassant = _fmtSq((frc.$1 + trc.$1) ~/ 2, frc.$2);
    } else {
      _enPassant = null;
    }

    // Update castling rights
    if (moving.type == 'k') {
      _castling = _castling.replaceAll(moving.color == 'w' ? RegExp('[KQ]') : RegExp('[kq]'), '');
    }
    if (from == 'h1' || to == 'h1') _castling = _castling.replaceAll('K', '');
    if (from == 'a1' || to == 'a1') _castling = _castling.replaceAll('Q', '');
    if (from == 'h8' || to == 'h8') _castling = _castling.replaceAll('k', '');
    if (from == 'a8' || to == 'a8') _castling = _castling.replaceAll('q', '');

    _halfMove = (moving.type == 'p' || isCapture) ? 0 : _halfMove + 1;
    if (_turn == 'b') _fullMove += 1;
    _turn = _opp(_turn);

    final check = inCheck();
    final mate = check && !hasAnyLegalMove();
    String san;
    if (isCastleK) {
      san = 'O-O';
    } else if (isCastleQ) {
      san = 'O-O-O';
    } else {
      final pChar = moving.type == 'p' ? (isCapture ? files[frc.$2] : '') : moving.type.toUpperCase();
      san = '$pChar${isCapture ? 'x' : ''}$to${promo != null ? '=${promo.toUpperCase()}' : ''}';
    }
    if (mate) {
      san += '#';
    } else if (check) {
      san += '+';
    }

    return ChessMove(
      from: from,
      to: to,
      promotion: promo,
      san: san,
      captured: isCapture,
      isCheck: check,
      isCheckmate: mate,
    );
  }
}
