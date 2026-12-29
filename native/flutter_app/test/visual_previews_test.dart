import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sezarmeet_app/modals/admin_modal.dart';
import 'package:sezarmeet_app/modals/room_modals.dart';
import 'package:sezarmeet_app/screens/lobby_screen.dart';
import 'package:sezarmeet_app/theme/sezar_theme.dart';
import 'package:sezarmeet_app/widgets/incoming_ring_overlay.dart';

void main() {
  final outDir = Platform.environment['SEZAR_PREVIEW_DIR'];

  Future<void> loadRealFonts() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    final reg = File('assets/fonts/Vazirmatn-Regular.ttf').readAsBytesSync();
    final bold = File('assets/fonts/Vazirmatn-Bold.ttf').readAsBytesSync();
    final loader = FontLoader('Vazirmatn')
      ..addFont(Future.value(ByteData.sublistView(reg)))
      ..addFont(Future.value(ByteData.sublistView(bold)));
    await loader.load();
  }

  setUpAll(() async {
    await loadRealFonts();
  });

  Future<void> capture(WidgetTester tester, GlobalKey key, String filename) async {
    if (outDir == null || outDir.isEmpty) return;
    await tester.runAsync(() async {
      final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      final img = await boundary.toImage(pixelRatio: 1.0);
      final bytes = await img.toByteData(format: ui.ImageByteFormat.png);
      await File('$outDir/$filename').writeAsBytes(bytes!.buffer.asUint8List());
    });
  }

  const me = LobbyUser(id: 'usr_alice', username: 'alice', displayName: 'Alice Dev', role: 'host');
  const peers = [
    HubPeer(id: 'usr_admin', username: 'admin', displayName: 'Admin Boss', online: false),
    HubPeer(id: 'usr_bob', username: 'bob', displayName: 'Bob Ops', online: true),
    HubPeer(id: 'usr_carol', username: 'carol', displayName: 'Carol QA', online: false),
    HubPeer(id: 'usr_dave', username: 'dave', displayName: 'Dave PM', online: false),
  ];
  const rooms = [
    HubRoom(
      id: 'core-eng',
      name: 'Core Eng Call',
      kind: 'group_call',
      createdBy: 'usr_alice',
      members: ['usr_alice', 'usr_bob', 'usr_carol'],
    ),
    HubRoom(
      id: 'weekly-sync',
      name: 'Weekly Team Sync',
      description: 'Product & E2EE demo',
      kind: 'webinar',
      visibility: 'open',
      createdBy: 'usr_alice',
      members: ['usr_alice', 'usr_bob'],
      maxParticipants: 10,
    ),
  ];

  testWidgets('Render Flutter Lobby Dark & Light + Webinar Modal + Admin + Incoming Ring', (tester) async {
    tester.view.physicalSize = const Size(1240, 880);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    // 1. Dark Lobby
    var key = GlobalKey();
    await tester.pumpWidget(
      RepaintBoundary(
        key: key,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: SezarTheme.light(),
          darkTheme: SezarTheme.dark(),
          themeMode: ThemeMode.dark,
          home: const LobbyScreen(
            themeMode: SezarThemeMode.dark,
            onThemeModeChanged: _noop,
            initialServerConnected: true,
            initialUser: me,
            initialPeers: peers,
            initialRooms: rooms,
            initialP2pEnabled: true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await capture(tester, key, 'flutter_p2_lobby_dark.png');

    // 2. Light Lobby
    key = GlobalKey();
    await tester.pumpWidget(
      RepaintBoundary(
        key: key,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: SezarTheme.light(),
          darkTheme: SezarTheme.dark(),
          themeMode: ThemeMode.light,
          home: const LobbyScreen(
            themeMode: SezarThemeMode.light,
            onThemeModeChanged: _noop,
            initialServerConnected: true,
            initialUser: me,
            initialPeers: peers,
            initialRooms: rooms,
            initialP2pEnabled: true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await capture(tester, key, 'flutter_p2_lobby_light.png');

    // 3. Incoming Video Call Ring Overlay
    key = GlobalKey();
    await tester.pumpWidget(
      RepaintBoundary(
        key: key,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: SezarTheme.dark(),
          home: const LobbyScreen(
            themeMode: SezarThemeMode.dark,
            onThemeModeChanged: _noop,
            initialServerConnected: true,
            initialUser: me,
            initialPeers: peers,
            initialRooms: rooms,
            initialP2pEnabled: true,
            initialIncomingCall: IncomingCallData(
              callId: 'c1',
              room: 'weekly-sync',
              roomName: 'Weekly Team Sync',
              callerName: 'Alice Admin',
              engine: 'livekit',
              transportMode: 'auto',
              video: true,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await capture(tester, key, 'flutter_p2_incoming_ring.png');

    // 4. Webinar Modal over Dark Lobby (opened via post-frame callback)
    key = GlobalKey();
    await tester.pumpWidget(
      RepaintBoundary(
        key: key,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: SezarTheme.dark(),
          home: _AutoOpenModal(
            open: (ctx) => showRoomEditorModal(
              ctx,
              isGroupCall: false,
              peers: peers,
              livekitEnabled: true,
              turnEnabled: true,
              serverMaxParticipants: 10,
              editing: rooms[1],
            ),
            child: const LobbyScreen(
              themeMode: SezarThemeMode.dark,
              onThemeModeChanged: _noop,
              initialServerConnected: true,
              initialUser: me,
              initialPeers: peers,
              initialRooms: rooms,
              initialP2pEnabled: true,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await capture(tester, key, 'flutter_p2_webinar_modal.png');

    // 5. Admin Modal over Dark Lobby
    key = GlobalKey();
    await tester.pumpWidget(
      RepaintBoundary(
        key: key,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: SezarTheme.dark(),
          home: _AutoOpenModal(
            open: (ctx) => showAdminModal(
              ctx,
              currentUserId: 'usr_a',
              initialUsers: const [
                AdminUserRow(id: 'usr_a', username: 'alice', displayName: 'Alice Admin', role: 'admin', online: true),
                AdminUserRow(id: 'usr_b', username: 'bob', displayName: 'Bob Ops', role: 'user', online: false),
                AdminUserRow(id: 'usr_c', username: 'carol', displayName: 'Carol QA', role: 'user', online: false),
              ],
              initialPairingCode: 'SEZAR-V3TST',
              onCreateUser: (_, _, _, _) async => null,
              onResetPassword: (_, _) async => null,
              onDeleteUser: (_) async => null,
              onRotatePairing: () async => ('NEW', null),
              onRefresh: () async => (<AdminUserRow>[], 'SEZAR-V3TST'),
            ),
            child: const LobbyScreen(
              themeMode: SezarThemeMode.dark,
              onThemeModeChanged: _noop,
              initialServerConnected: true,
              initialUser: LobbyUser(id: 'usr_a', username: 'alice', displayName: 'Alice Admin', role: 'admin'),
              initialPeers: peers,
              initialRooms: rooms,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await capture(tester, key, 'flutter_p2_admin_modal.png');
  });
}

class _AutoOpenModal extends StatefulWidget {
  final Widget child;
  final void Function(BuildContext) open;
  const _AutoOpenModal({required this.child, required this.open});

  @override
  State<_AutoOpenModal> createState() => _AutoOpenModalState();
}

class _AutoOpenModalState extends State<_AutoOpenModal> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) widget.open(context);
    });
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

void _noop(SezarThemeMode _) {}
