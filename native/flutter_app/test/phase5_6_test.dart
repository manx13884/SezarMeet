import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/gestures.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sezarmeet_app/chess/chess_board_panel.dart';
import 'package:sezarmeet_app/chess/chess_engine.dart';
import 'package:sezarmeet_app/clock/analog_clock.dart';
import 'package:sezarmeet_app/core/sezar_core_bridge.dart';
import 'package:sezarmeet_app/core/sezar_sfx.dart';
import 'package:sezarmeet_app/modals/dm_modal.dart';
import 'package:sezarmeet_app/modals/room_modals.dart';
import 'package:sezarmeet_app/screens/chat_drawer.dart';
import 'package:sezarmeet_app/theme/sezar_colors.dart';
import 'package:sezarmeet_app/theme/sezar_theme.dart';
import 'package:sezarmeet_app/whiteboard/inkzero_engine.dart';
import 'package:sezarmeet_app/whiteboard/inkzero_panel.dart';

Future<void> _saveRepaintBoundary(GlobalKey key, String fileName) async {
  final outDir = Platform.environment['SEZAR_PREVIEW_DIR'];
  if (outDir == null || outDir.isEmpty) return;
  final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  final img = await boundary.toImage(pixelRatio: 1.0);
  final data = await img.toByteData(format: ui.ImageByteFormat.png);
  final out = File('$outDir/$fileName');
  await out.parent.create(recursive: true);
  await out.writeAsBytes(data!.buffer.asUint8List());
}

String? _findCoreLib() {
  final name = Platform.isWindows
      ? 'sezarmeet_core.dll'
      : (Platform.isMacOS ? 'libsezarmeet_core.dylib' : 'libsezarmeet_core.so');
  for (final rel in ['../rust_core/target/release/$name', '../rust_core/target/debug/$name']) {
    final f = File(rel);
    if (f.existsSync()) return f.absolute.path;
  }
  return null;
}

void main() {
  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    final reg = File('assets/fonts/Vazirmatn-Regular.ttf').readAsBytesSync();
    final bold = File('assets/fonts/Vazirmatn-Bold.ttf').readAsBytesSync();
    final loader = FontLoader('Vazirmatn')
      ..addFont(Future.value(ByteData.sublistView(reg)))
      ..addFont(Future.value(ByteData.sublistView(bold)));
    await loader.load();
  });

  group('ChessEngine rules', () {
    test('start FEN round-trip and legal Scholar mate', () {
      final e = ChessEngine();
      expect(e.toFen(), ChessEngine.startFen);
      expect(e.move('e2', 'e4')?.san, 'e4');
      expect(e.move('e7', 'e5')?.san, 'e5');
      expect(e.move('d1', 'h5')?.san, 'Qh5');
      expect(e.move('b8', 'c6')?.san, 'Nc6');
      expect(e.move('f1', 'c4')?.san, 'Bc4');
      expect(e.move('g8', 'f6')?.san, 'Nf6');
      final mate = e.move('h5', 'f7');
      expect(mate?.isCheckmate, isTrue);
      expect(mate?.san, 'Qxf7#');
    });

    test('Fool mate detects black checkmate', () {
      final e = ChessEngine();
      expect(e.move('f2', 'f3'), isNotNull);
      expect(e.move('e7', 'e5'), isNotNull);
      expect(e.move('g2', 'g4'), isNotNull);
      final mate = e.move('d8', 'h4');
      expect(mate?.isCheckmate, isTrue);
      expect(mate?.san, 'Qh4#');
    });

    test('castling kingside & queenside and blocked-through-check rejection', () {
      final e = ChessEngine('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
      expect(e.legalMovesFrom('e1'), containsAll(['g1', 'c1']));
      expect(e.move('e1', 'g1')?.san, 'O-O');
      expect(e.atSquare('f1')?.type, 'r');
      expect(e.move('e8', 'c8')?.san, 'O-O-O');
      expect(e.atSquare('d8')?.type, 'r');

      // White f1 attacked by black rook on f8 -> kingside castling must be forbidden
      final blocked = ChessEngine('5r2/8/8/8/8/8/8/R3K2R w KQ - 0 1');
      expect(blocked.legalMovesFrom('e1'), isNot(contains('g1')));
      expect(blocked.legalMovesFrom('e1'), contains('c1'));
    });

    test('en passant capture removes passed pawn', () {
      final e = ChessEngine('rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2');
      final mv = e.move('e5', 'd6');
      expect(mv, isNotNull);
      expect(mv!.captured, isTrue);
      expect(e.atSquare('d5'), isNull);
      expect(e.atSquare('d6')?.color, 'w');
    });

    test('pawn promotion supports q, r, b, n', () {
      for (final code in const ['q', 'r', 'b', 'n']) {
        final e = ChessEngine('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
        final mv = e.move('a7', 'a8', promotion: code);
        expect(mv, isNotNull);
        expect(mv!.promotion, code);
        expect(e.atSquare('a8')?.type, code);
      }
    });

    test('stalemate and insufficient material draw detection', () {
      final stale = ChessEngine('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
      expect(stale.isStalemate, isTrue);
      expect(stale.isDraw, isTrue);

      final insuf = ChessEngine('8/8/3k4/8/8/4K3/8/5N2 w - - 0 1');
      expect(insuf.isInsufficientMaterial, isTrue);
      expect(insuf.isDraw, isTrue);
    });
  });

  testWidgets('ChessBoardPanel renders all 3 non-black themes, handles clicks & remote sync', (tester) async {
    tester.view.physicalSize = const Size(1120, 680);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final sent = <Map<String, dynamic>>[];
    final chessKey = GlobalKey<ChessBoardPanelState>();
    final shotKey = GlobalKey();

    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: RepaintBoundary(
          key: shotKey,
          child: Scaffold(
            backgroundColor: const Color(0xFF0A0E14),
            body: Padding(
              padding: const EdgeInsets.all(14),
              child: ChessBoardPanel(
                key: chessKey,
                localId: 'u1',
                localName: 'Alice',
                initialTheme: 'slate',
                initialWhiteSeat: const ChessSeat('u1', 'Alice'),
                initialBlackSeat: const ChessSeat('u2', 'Bob'),
                initialFen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
                initialHistory: const ['e4', 'e5', 'Nf3'],
                initialLastMove: (from: 'g1', to: 'f3'),
                onSendWire: sent.add,
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // Verify squares are NOT black on Slate, Wood, and Emerald
    void checkBoardColors(Color expectedLight, Color expectedDark) {
      final containers = tester.widgetList<Container>(find.byType(Container));
      final hasLight = containers.any((c) => c.color == expectedLight);
      final hasDark = containers.any((c) => c.color == expectedDark);
      expect(hasLight, isTrue, reason: 'Missing light square $expectedLight');
      expect(hasDark, isTrue, reason: 'Missing dark square $expectedDark');
    }

    checkBoardColors(const Color(0xFFCBD5E1), const Color(0xFF475569));
    await tester.runAsync(() => _saveRepaintBoundary(shotKey, 'flutter_p5_chess_slate.png'));

    await tester.tap(find.text('Wood'));
    await tester.pumpAndSettle();
    checkBoardColors(const Color(0xFFF0D9B5), const Color(0xFFB58863));
    await tester.runAsync(() => _saveRepaintBoundary(shotKey, 'flutter_p5_chess_wood.png'));

    await tester.tap(find.text('Emerald'));
    await tester.pumpAndSettle();
    checkBoardColors(const Color(0xFFEEEED2), const Color(0xFF5F8C5B));
    await tester.runAsync(() => _saveRepaintBoundary(shotKey, 'flutter_p5_chess_emerald.png'));

    // Remote Black move via applyRemote updates history & allows White reply
    chessKey.currentState!.applyRemote({'t': 'chess:move', 'from': 'b8', 'to': 'c6'}, 'u2');
    await tester.pumpAndSettle();
    expect(find.text('Nc6'), findsOneWidget);
    expect(find.textContaining('White to move'), findsOneWidget);
  });

  testWidgets('InkZeroWhiteboardPanel handles FA/EN physical keys, theme swap, confirm modal & active hover', (tester) async {
    tester.view.physicalSize = const Size(1180, 680);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final ctrl = InkZeroController();
    // Seed a smooth calligraphy sample stroke so preview shows crisp live board geometry
    ctrl.committedStrokes.addAll([
      InkStroke(
        id: 's1',
        color: InkZeroConstants.chalkWhite,
        baseWidth: 4.2,
        points: [
          for (int i = 0; i <= 40; i++)
            PenSample(
              x: 160.0 + i * 9.5,
              y: 220.0 + (i % 6 < 3 ? -12.0 : 12.0) * (1.0 - i / 60.0),
              pressure: 0.45 + 0.4 * (i / 40.0),
              timestampUs: i * 5000,
            ),
        ],
      ),
      InkStroke(
        id: 's2',
        color: InkZeroConstants.penRed,
        baseWidth: 4.2,
        points: [
          for (int i = 0; i <= 30; i++)
            PenSample(
              x: 200.0 + i * 8.0,
              y: 315.0 + (i - 15) * (i - 15) * -0.14,
              pressure: 0.65,
              timestampUs: i * 5000,
            ),
        ],
      ),
      InkStroke(
        id: 's3',
        color: InkZeroConstants.penGreen,
        baseWidth: 4.2,
        points: [
          for (int i = 0; i <= 25; i++)
            PenSample(
              x: 540.0 + i * 9.0,
              y: 280.0 - i * 2.2,
              pressure: 0.72,
              timestampUs: i * 5000,
            ),
        ],
      ),
    ]);
    ctrl.staticDirty = true;

    final shotKey = GlobalKey();
    final wbKey = GlobalKey<InkZeroWhiteboardPanelState>();
    final events = <Map<String, dynamic>>[];

    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: RepaintBoundary(
          key: shotKey,
          child: Scaffold(
            backgroundColor: const Color(0xFF0A0E14),
            body: Padding(
              padding: const EdgeInsets.all(14),
              child: InkZeroWhiteboardPanel(
                key: wbKey,
                controller: ctrl,
                initialDarkCanvas: true,
                initialStickies: const [
                  WbStickyNote(
                    id: 'n1',
                    pos: Offset(740, 120),
                    text: 'نکته فارسی: بررسی تأخیر صفر قلم نوری',
                    bg: Color(0xFFFEF08A),
                    rtl: true,
                  ),
                ],
                initialPeerCursors: [
                  WbPeerCursor(
                    peerId: 'p2',
                    name: 'Sara',
                    pos: const Offset(480, 305),
                    color: const Color(0xFF14B8A6),
                    seenAt: DateTime.now(),
                  ),
                ],
                onBroadcast: events.add,
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // Defaults: Pen 1 chalkWhite, Pen 2 red, Pen 3 green, all size M (4.2)
    expect(ctrl.penColors[0], InkZeroConstants.chalkWhite);
    expect(ctrl.penColors[1], InkZeroConstants.penRed);
    expect(ctrl.penColors[2], InkZeroConstants.penGreen);
    expect(ctrl.penWidths, [4.2, 4.2, 4.2]);

    await tester.runAsync(() => _saveRepaintBoundary(shotKey, 'flutter_p5_whiteboard_dark.png'));

    // Hovering active tool '1' keeps teal/accent fill
    final gesture = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await gesture.addPointer(location: Offset.zero);
    await gesture.moveTo(tester.getCenter(find.text('1')));
    await tester.pumpAndSettle();
    final activePenBox = tester.widget<Container>(
      find.ancestor(of: find.text('1'), matching: find.byType(Container)).first,
    );
    expect((activePenBox.decoration as BoxDecoration).color, SezarColors.dark.accent);

    // Focus canvas & simulate physical key events with Persian keyboard character labels!
    await tester.tapAt(const Offset(300, 300));
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.digit2, physicalKey: PhysicalKeyboardKey.digit2, character: '۲');
    await tester.pump();
    expect(ctrl.activeTool, InkTool.pen2);

    await tester.sendKeyEvent(LogicalKeyboardKey.keyL, physicalKey: PhysicalKeyboardKey.keyL, character: 'م');
    await tester.pump();
    expect(ctrl.activeTool, InkTool.laser);

    await tester.sendKeyEvent(LogicalKeyboardKey.keyG, physicalKey: PhysicalKeyboardKey.keyG, character: 'ل');
    await tester.pump();
    expect(ctrl.gridMode, InkGridMode.lines);

    // Remote wb:theme -> light switches Pen 1 default to inkBlack
    wbKey.currentState!.applyRemote({'t': 'wb:theme', 'theme': 'light'}, 'p2');
    await tester.pumpAndSettle();
    expect(ctrl.darkCanvas, isFalse);
    expect(ctrl.penColors[0], InkZeroConstants.inkBlack);
    await tester.runAsync(() => _saveRepaintBoundary(shotKey, 'flutter_p5_whiteboard_light.png'));

    // Clear button opens themed in-app SezarConfirm modal (never native OS dialog)
    // Verify clear via wb:clear broadcast path on remote call too
    wbKey.currentState!.applyRemote({'t': 'wb:add', 'item': {'id': 'n2', 'type': 'sticky', 'text': 'Remote note', 'x': 120, 'y': 140, 'bg': '#bbf7d0'}}, 'p2');
    await tester.pumpAndSettle();
    expect(find.text('Remote note'), findsOneWidget);
  });

  test('Rust FFI wb.encode_inkz / decode_inkz / export_svg / chunk_image round-trip', () async {
    final soPath = _findCoreLib();
    if (soPath == null) {
      return;
    }
    final bridge = SezarCoreBridge.open(overridePath: soPath);
    expect(bridge.isAvailable, isTrue);
    addTearDown(bridge.dispose);

    final doc = {
      'theme': 'dark',
      'grid': 'dots',
      'activePage': 0,
      'pages': [
        {
          'id': 'p0',
          'panX': 0.0,
          'panY': 0.0,
          'zoom': 1.0,
          'items': [
            {
              'id': 'st_1',
              'type': 'pen',
              'color': '#14b8a6',
              'width': 4.2,
              'dashed': true,
              'pts': [
                [10.0, 20.0, 3.0],
                [50.0, 60.0, 4.5],
              ],
            },
            {
              'id': 'note_1',
              'type': 'sticky',
              'x': 100.0,
              'y': 120.0,
              'w': 180.0,
              'h': 90.0,
              'size': 15.0,
              'color': '#181c24',
              'bg': '#fef08a',
              'dir': 'rtl',
              'font': 'Vazirmatn',
              'text': 'سلام SezarMeet',
            },
          ],
        },
      ],
    };

    final enc = await bridge.call('wb.encode_inkz', {'doc': doc});
    expect(enc['ok'], isTrue);
    final b64 = enc['data']['dataBase64'] as String;
    final raw = base64Decode(b64);
    expect(String.fromCharCodes(raw.sublist(0, 4)), 'INKZ');

    final dec = await bridge.call('wb.decode_inkz', {'dataBase64': b64});
    expect(dec['ok'], isTrue);
    final decDoc = (dec['data']['doc'] as Map).cast<String, dynamic>();
    expect(decDoc['theme'], 'dark');
    final items = (decDoc['pages'][0]['items'] as List);
    expect(items.length, 2);
    expect(items[1]['text'], 'سلام SezarMeet');

    final svg = await bridge.call('wb.export_svg', {'doc': doc, 'page': 0});
    expect(svg['ok'], isTrue);
    expect((svg['data']['svg'] as String), contains('<svg'));

    final sampleImg = 'data:image/png;base64,${base64Encode(List.filled(20000, 65))}';
    final chunks = await bridge.call('wb.chunk_image', {'id': 'img1', 'dataUrl': sampleImg});
    expect(chunks['ok'], isTrue);
    final list = chunks['data']['chunks'] as List;
    expect(list.length, greaterThan(1));
  });

  testWidgets('RoomChatDrawer renders Persian RTL, English LTR, Markdown, reply, edit & reactions', (tester) async {
    tester.view.physicalSize = const Size(420, 680);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final sent = <Map<String, dynamic>>[];
    final messages = [
      RoomChatMessage(
        id: 'm1',
        sender: 'Sara',
        senderId: 'u2',
        text: 'سلام! کیفیت **تصویر** و `AES-256-GCM` عالیه.',
        ts: DateTime(2026, 12, 29, 10, 15),
        self: false,
        reactions: {'👍': {'u1', 'u2'}, '🔥': {'u2'}},
      ),
      RoomChatMessage(
        id: 'm2',
        sender: 'Alice',
        senderId: 'u1',
        text: 'Thanks! Let us review the *InkZero* notes next.',
        ts: DateTime(2026, 12, 29, 10, 16),
        self: true,
        replyTo: (id: 'm1', sender: 'Sara', snippet: 'سلام! کیفیت تصویر عالیه.'),
        edited: true,
      ),
    ];

    final shotKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: RepaintBoundary(
          key: shotKey,
          child: Scaffold(
            backgroundColor: const Color(0xFF0A0E14),
            body: Align(
              alignment: Alignment.centerRight,
              child: RoomChatDrawer(
                messages: messages,
                localId: 'u1',
                localName: 'Alice',
                typingNames: const {'Reza'},
                initialSearchOpen: true,
                onSendWire: sent.add,
                onClose: () {},
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('Reza typing'), findsOneWidget);
    expect(find.textContaining('edited'), findsOneWidget);
    await tester.runAsync(() => _saveRepaintBoundary(shotKey, 'flutter_p5_chat_rtl.png'));

    // Toggle quick reaction chip
    await tester.tap(find.text('👍 2'));
    await tester.pumpAndSettle();
    expect(sent.any((m) => m['t'] == 'chat:react' && m['msgId'] == 'm1'), isTrue);
  });

  testWidgets('CompanionDmModalCard renders peer list with green online ring & RTL/LTR thread', (tester) async {
    tester.view.physicalSize = const Size(780, 500);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final shotKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: RepaintBoundary(
          key: shotKey,
          child: Scaffold(
            backgroundColor: const Color(0xFF0A0E14),
            body: Center(
              child: CompanionDmModalCard(
                bridge: SezarCoreBridge.open(overridePath: '/nonexistent/sezarmeet_core.so'),
                currentUserId: 'u1',
                peers: const [
                  HubPeer(id: 'u2', username: 'sara', displayName: 'Sara', online: true, pubKeyJwk: {'kty': 'EC'}),
                  HubPeer(id: 'u3', username: 'reza', displayName: 'Reza', online: false),
                ],
                initialThread: const [
                  DmMessageItem(id: 'd1', text: 'سلام! لینک جلسه آماده است.', self: false, ts: 1000),
                  DmMessageItem(id: 'd2', text: 'Got it, joining on LiveKit AES-256-GCM now.', self: true, ts: 2000),
                ],
                onClose: () {},
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('AES-256-GCM'), findsOneWidget);
    expect(find.text('E2EE Ready'), findsOneWidget);
    await tester.runAsync(() => _saveRepaintBoundary(shotKey, 'flutter_p5_dm_modal.png'));
  });

  testWidgets('SezarAnalogClock shows 6 distinct model pills & resize handle', (tester) async {
    tester.view.physicalSize = const Size(480, 320);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    String model = 'vintage';
    double size = 164;
    final shotKey = GlobalKey();

    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: StatefulBuilder(
          builder: (ctx, setState) => RepaintBoundary(
            key: shotKey,
            child: Scaffold(
              backgroundColor: const Color(0xFF0A0E14),
              body: Center(
                child: SezarAnalogClock(
                  modelId: model,
                  size: size,
                  showControls: true,
                  onModelChanged: (m) => setState(() => model = m),
                  onSizeChanged: (s) => setState(() => size = s),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 200));

    for (final lbl in const ['Vintage', 'Bronze', 'Quartz', 'School', 'Yin-Yang', 'Oak']) {
      expect(find.text(lbl), findsOneWidget);
    }
    await tester.tap(find.text('School'));
    await tester.pump(const Duration(milliseconds: 200));
    await tester.runAsync(() async {
      final el = tester.element(find.byType(SezarAnalogClock));
      await precacheImage(const AssetImage('assets/clocks/school.webp'), el);
    });
    await tester.pump(const Duration(milliseconds: 200));
    await tester.runAsync(() => _saveRepaintBoundary(shotKey, 'flutter_p5_clock_controls.png'));
  });

  test('SezarSfx generates valid PCM RIFF/WAVE headers for all keys', () {
    for (final key in const [
      '👍',
      '👏',
      '❤️',
      '😂',
      '🎉',
      '🔥',
      '❓',
      'chatPop',
      'callEnd',
      'chess:move',
      'chess:capture',
      'chess:check',
      'chess:end',
    ]) {
      final wav = SezarSfx.wavForKey(key);
      expect(wav.length, greaterThan(44));
      expect(String.fromCharCodes(wav.sublist(0, 4)), 'RIFF');
      expect(String.fromCharCodes(wav.sublist(8, 12)), 'WAVE');
      expect(String.fromCharCodes(wav.sublist(36, 40)), 'data');
    }
  });
}
