import 'dart:io';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sezarmeet_app/core/sezar_core_bridge.dart';
import 'package:sezarmeet_app/modals/admin_modal.dart';
import 'package:sezarmeet_app/modals/room_modals.dart';
import 'package:sezarmeet_app/screens/lobby_screen.dart';
import 'package:sezarmeet_app/theme/sezar_theme.dart';
import 'package:sezarmeet_app/widgets/incoming_ring_overlay.dart';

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
  test('Dart FFI bridge calls real Rust core library and matches JS SAS vector', () async {
    final soPath = _findCoreLib();
    expect(soPath, isNotNull, reason: 'Run cargo build --lib (debug or release) first');
    final bridge = SezarCoreBridge.open(overridePath: soPath!);
    expect(bridge.isAvailable, isTrue);

    final gen = await bridge.call('crypto.gen_passphrase');
    expect(gen['ok'], isTrue);
    expect((gen['data']['passphrase'] as String).length, greaterThanOrEqualTo(24));

    final sas = await bridge.call('crypto.sas', {
      'room': 'interop-room',
      'passphrase': 'sezarmeet-interop-test-passphrase-2026',
    });
    expect(sas['ok'], isTrue);
    expect(sas['data']['sas'], '0110-0EBF-5978-7426');
  });

  testWidgets('3-section Hub enforces creator-only RBAC and displays exact v4.0.0 actions', (tester) async {
    tester.view.physicalSize = const Size(1280, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    const me = LobbyUser(id: 'usr_alice', username: 'alice', displayName: 'Alice Dev', role: 'admin');
    const peers = [
      HubPeer(id: 'usr_bob', username: 'bob', displayName: 'Bob Ops', online: true),
      HubPeer(id: 'usr_carol', username: 'carol', displayName: 'Carol QA', online: false),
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
      HubRoom(
        id: 'other-room',
        name: 'Other Team Room',
        kind: 'webinar',
        visibility: 'open',
        createdBy: 'usr_bob',
        members: ['usr_bob'],
        maxParticipants: 10,
      ),
    ];

    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.light(),
        darkTheme: SezarTheme.dark(),
        themeMode: ThemeMode.dark,
        home: LobbyScreen(
          themeMode: SezarThemeMode.dark,
          onThemeModeChanged: (_) {},
          initialServerConnected: true,
          initialUser: me,
          initialPeers: peers,
          initialRooms: rooms,
          initialP2pEnabled: true,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('CONTACTS / DIRECT CALL'), findsOneWidget);
    expect(find.text('GROUP CALL'), findsOneWidget);
    expect(find.text('GROUP WEBINAR ROOMS'), findsOneWidget);
    expect(find.text('P2P 1:1'), findsOneWidget);
    expect(find.text('Copy Invite'), findsNWidgets(2));
    expect(find.text('Join Webinar'), findsNWidgets(2));
    expect(find.text('@bob · online'), findsOneWidget);
    expect(find.text('Users'), findsOneWidget);
  });

  testWidgets('IncomingRingOverlay shows strictly Accept Audio for audio requests and Accept Video for video requests', (tester) async {
    const audioCall = IncomingCallData(
      callId: 'c1',
      room: 'r1',
      roomName: 'Alice call',
      callerName: 'Alice Admin',
      engine: 'livekit',
      transportMode: 'auto',
      video: false,
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: Scaffold(
          body: Stack(
            children: [
              IncomingRingOverlay(call: audioCall, onAccept: () {}, onDecline: () {}),
            ],
          ),
        ),
      ),
    );
    expect(find.text('Accept Audio'), findsOneWidget);
    expect(find.text('Accept Video'), findsNothing);
    expect(find.text('Decline'), findsOneWidget);

    const videoCall = IncomingCallData(
      callId: 'c2',
      room: 'r2',
      roomName: 'Alice video',
      callerName: 'Alice Admin',
      engine: 'turn',
      transportMode: 'tls',
      video: true,
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: Scaffold(
          body: Stack(
            children: [
              IncomingRingOverlay(call: videoCall, onAccept: () {}, onDecline: () {}),
            ],
          ),
        ),
      ),
    );
    expect(find.text('Accept Video'), findsOneWidget);
    expect(find.text('Accept Audio'), findsNothing);
  });

  testWidgets('AdminModal renders users table, hides Delete on self, shows Reset PW', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: Builder(
          builder: (ctx) => Scaffold(
            body: Center(
              child: ElevatedButton(
                onPressed: () {
                  showAdminModal(
                    ctx,
                    currentUserId: 'usr_a',
                    initialUsers: const [
                      AdminUserRow(id: 'usr_a', username: 'alice', displayName: 'Alice Admin', role: 'admin', online: true),
                      AdminUserRow(id: 'usr_b', username: 'bob', displayName: 'Bob Ops', role: 'user', online: false),
                    ],
                    initialPairingCode: 'SEZAR-V3TST',
                    onCreateUser: (_, _, _, _) async => null,
                    onResetPassword: (_, _) async => null,
                    onDeleteUser: (_) async => null,
                    onRotatePairing: () async => ('NEW-CODE', null),
                    onRefresh: () async => (<AdminUserRow>[], 'SEZAR-V3TST'),
                  );
                },
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();

    expect(find.text('Admin · Users & Access'), findsOneWidget);
    expect(find.text('SEZAR-V3TST'), findsOneWidget);
    expect(find.text('Reset PW'), findsNWidgets(2));
    // Delete only shown for Bob, NOT for self (Alice)!
    expect(find.text('Delete'), findsOneWidget);
  });
}
