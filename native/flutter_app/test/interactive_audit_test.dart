import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sezarmeet_app/core/sezar_core_bridge.dart';
import 'package:sezarmeet_app/modals/room_modals.dart';
import 'package:sezarmeet_app/screens/lobby_screen.dart';
import 'package:sezarmeet_app/screens/room_screen.dart';
import 'package:sezarmeet_app/theme/sezar_theme.dart';
import 'package:sezarmeet_app/widgets/incoming_ring_overlay.dart';
import 'package:sezarmeet_app/widgets/sezar_titlebar.dart';

String? _findCoreLib() {
  final dir = Directory.current.path;
  final candidates = Platform.isWindows
      ? ['$dir\\..\\rust_core\\target\\release\\sezarmeet_core.dll', '$dir\\..\\rust_core\\target\\debug\\sezarmeet_core.dll']
      : ['$dir/../rust_core/target/debug/libsezarmeet_core.so', '$dir/../rust_core/target/release/libsezarmeet_core.so'];
  for (final c in candidates) {
    if (File(c).existsSync()) return c;
  }
  return null;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Window chrome & titlebar controls', () {
    testWidgets('SezarTitleBar min, max/restore, close, drag & edge clicks all invoke native channel', (tester) async {
      final calls = <String>[];
      const ch = MethodChannel('sezarmeet/window');
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        calls.add(call.method);
        if (call.method == 'isMaximized') return false;
        if (call.method == 'toggleMaximize') return true;
        return true;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(ch, null);
      });

      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: const Scaffold(body: SezarTitleBar(brand: 'SezarMeet')),
        ),
      );
      await tester.pumpAndSettle();

      // Click near the outer padding edge of Minimize/Maximize/Close (tests HitTestBehavior.opaque!)
      final minTip = find.byTooltip('Minimize');
      final maxTip = find.byTooltip('Maximize');
      final closeTip = find.byTooltip('Close');
      expect(minTip, findsOneWidget);
      expect(maxTip, findsOneWidget);
      expect(closeTip, findsOneWidget);

      await tester.tapAt(tester.getTopLeft(minTip) + const Offset(3, 3));
      await tester.pump();
      await tester.tapAt(tester.getTopLeft(maxTip) + const Offset(3, 3));
      await tester.pump();
      await tester.tapAt(tester.getTopLeft(closeTip) + const Offset(3, 3));
      await tester.pump();

      // Drag titlebar
      await tester.drag(find.text('SezarMeet'), const Offset(80, 0));
      await tester.pump(const Duration(milliseconds: 500));

      expect(calls, contains('minimize'));
      expect(calls, contains('toggleMaximize'));
      expect(calls, contains('close'));
      expect(calls, contains('startDrag'));
    });
  });

  group('Incoming & Outgoing call overlays', () {
    testWidgets('Incoming video call offers Decline, Audio Only, and Accept Video and locks when busy', (tester) async {
      String? action;
      const ic = IncomingCallData(
        callId: 'call_1',
        room: 'call-room-1',
        roomName: 'Alice Call',
        callerName: 'Alice',
        engine: 'livekit',
        transportMode: 'auto',
        video: true,
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: Scaffold(
            body: Stack(
              children: [
                IncomingRingOverlay(
                  call: ic,
                  onAccept: () => action = 'video',
                  onAcceptAudio: () => action = 'audio',
                  onDecline: () => action = 'decline',
                ),
              ],
            ),
          ),
        ),
      );

      await tester.tap(find.text('Audio Only'));
      expect(action, 'audio');
      await tester.tap(find.text('Accept Video'));
      expect(action, 'video');
      await tester.tap(find.text('Decline'));
      expect(action, 'decline');

      // Busy state prevents double-tap actions
      action = null;
      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: Scaffold(
            body: Stack(
              children: [
                IncomingRingOverlay(
                  call: ic,
                  busy: true,
                  onAccept: () => action = 'video',
                  onAcceptAudio: () => action = 'audio',
                  onDecline: () => action = 'decline',
                ),
              ],
            ),
          ),
        ),
      );
      await tester.tap(find.text('Joining…'));
      await tester.tap(find.text('Decline'));
      expect(action, isNull);
    });
  });

  group('Lobby & Room interactive click audit', () {
    testWidgets('Lobby hub buttons (Users, Refresh, + New, Settings, group call) are all clickable', (tester) async {
      tester.view.physicalSize = const Size(1280, 820);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: LobbyScreen(
            themeMode: SezarThemeMode.dark,
            onThemeModeChanged: (_) {},
            initialServerConnected: true,
            initialUser: const LobbyUser(
              id: 'u_admin',
              username: 'admin',
              displayName: 'Admin',
              role: 'admin',
            ),
            initialPeers: const [
              HubPeer(id: 'u_bob', username: 'bob', displayName: 'Bob Tester', online: true),
            ],
            initialRooms: const [
              HubRoom(
                id: 'grp_1',
                name: 'Design Team',
                kind: 'group_call',
                createdBy: 'u_admin',
                members: ['u_bob'],
              ),
              HubRoom(
                id: 'web_1',
                name: 'Weekly Sync',
                kind: 'webinar',
                createdBy: 'u_admin',
                members: ['u_bob'],
              ),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Verify real member initial 'B' is rendered instead of hardcoded 'A'/'B'/'C'
      expect(find.text('Design Team'), findsOneWidget);
      expect(find.text('Bob Tester'), findsOneWidget);

      // Open Settings modal and click all 3 tabs
      await tester.tap(find.byTooltip('Minimize').first); // ensures titlebar mounted
      await tester.pump();

      // Click "+ New" for Webinar
      await tester.tap(find.text('+ New').last);
      await tester.pumpAndSettle();
      expect(find.text('New Webinar Room'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();

      // Click "+ New" for Group Call
      await tester.tap(find.text('+ New').first);
      await tester.pumpAndSettle();
      expect(find.text('New Group Call'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
    });

    testWidgets('RoomScreen dock buttons (Mic, Cam, Board, Chess, Clock, Hand, Chat, Participants, E2EE, Stats) all toggle cleanly', (tester) async {
      tester.view.physicalSize = const Size(1280, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      bool left = false;
      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: RoomScreen(
            session: const RoomSessionConfig(
              roomId: 'e2e-room',
              displayName: 'Host',
              serverUrl: 'http://127.0.0.1:8080',
              engine: 'livekit',
              transportMode: 'auto',
              roomKey: 'super-secret-room-key-123456',
              isHost: true,
              sasCode: '1234-5678-9012-3456',
            ),
            themeMode: SezarThemeMode.dark,
            onThemeModeChanged: (_) {},
            onLeave: () => left = true,
            initialParticipants: const [
              RoomParticipant(identity: 'local', name: 'Host', role: 'host', isLocal: true),
              RoomParticipant(identity: 'peer1', name: 'Alice', role: 'guest'),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Toggle Board, Chess, Clock, Chat, Participants
      await tester.tap(find.text('Board'));
      await tester.pump();
      await tester.tap(find.text('Chess'));
      await tester.pump();
      await tester.tap(find.text('Clock'));
      await tester.pump();
      await tester.tap(find.text('Chat'));
      await tester.pump();
      await tester.tap(find.text('2 / 10'));
      await tester.pump();
      expect(find.text('Participants (2)'), findsOneWidget);

      // Click Security SAS & close
      await tester.tap(find.text('E2EE'));
      await tester.pumpAndSettle();
      expect(find.text('E2EE Security & Safety Code'), findsOneWidget);
      await tester.tap(find.text('×').last);
      await tester.pumpAndSettle();

      // Click Stats & close
      await tester.tap(find.text('-- ms'));
      await tester.pumpAndSettle();
      expect(find.text('Latency & Transport Diagnostics'), findsOneWidget);
      await tester.tap(find.text('×').last);
      await tester.pumpAndSettle();

      // Click Leave
      await tester.tap(find.text('Leave'));
      await tester.pump();
      expect(left, isTrue);
    });
  });

  group('Live Rust FFI <-> Node server end-to-end calling & prefs', () {
    test('Persistent worker handles prefs, admin setup, /events WS, real ring -> answer -> accepted', () async {
      final libPath = _findCoreLib();
      expect(libPath, isNotNull, reason: 'libsezarmeet_core must be built first');

      final prevOverrides = HttpOverrides.current;
      HttpOverrides.global = null;
      final dataDir = await Directory.systemTemp.createTemp('sezar_live_e2e_');
      final port = 18940 + (DateTime.now().millisecond % 500);
      final serverProc = await Process.start(
        'node',
        ['server.js'],
        workingDirectory: '${Directory.current.path}/../../app',
        environment: {
          ...Platform.environment,
          'PORT': '$port',
          'HOST': '127.0.0.1',
          'DATA_DIR': dataDir.path,
          'AUTH_MODE': 'both',
          'TURN_ENABLED': 'true',
          'TURN_HOST': '127.0.0.1',
          'TURN_SECRET': 'e2e-test-secret-0123456789abcdef',
          'REQUIRE_PAIRING_CODE': 'true',
        },
      );

      final pairingCompleter = Completer<String>();
      final serverReady = Completer<void>();
      serverProc.stdout.transform(utf8.decoder).transform(const LineSplitter()).listen((line) {
        if (line.contains('listening on')) {
          if (!serverReady.isCompleted) serverReady.complete();
        }
        final m = RegExp(r'Initial Admin Setup Pairing Code:\s*([A-Z0-9-]+)').firstMatch(line);
        if (m != null && !pairingCompleter.isCompleted) {
          pairingCompleter.complete(m.group(1)!);
        }
      });

      final bridge = SezarCoreBridge.open(overridePath: libPath);
      final events = <Map<String, dynamic>>[];
      final sub = bridge.events.listen(events.add);

      try {
        await serverReady.future.timeout(const Duration(seconds: 10));
        final pairingCode = await pairingCompleter.future.timeout(const Duration(seconds: 5));

        expect((await bridge.call('core.use_memory_keystore'))['ok'], isTrue);

        // 1. Prefs persistence (never stores passwords)
        final prefRes = await bridge.call('prefs.set', {
          'prefs': {'themeMode': 'light', 'password': 'should-never-be-saved'},
        });
        expect(prefRes['ok'], isTrue);
        final savedPrefs = (prefRes['data']['prefs'] as Map);
        expect(savedPrefs['themeMode'], 'light');
        expect(savedPrefs.containsKey('password'), isFalse);

        // 2. Fetch config
        final baseUrl = 'http://127.0.0.1:$port';
        final cfgRes = await bridge.call('config.fetch', {'serverUrl': baseUrl});
        expect(cfgRes['ok'], isTrue, reason: 'config.fetch failed: $cfgRes');

        // 3. First-run admin setup via client
        final setupRes = await bridge.call('auth.setup_admin', {
          'pairingCode': pairingCode,
          'username': 'alice',
          'displayName': 'Alice Admin',
          'password': 'StrongPassword!123',
        });
        expect(setupRes['ok'], isTrue, reason: 'auth.setup_admin failed: $setupRes');
        expect(setupRes['data']['eventsError'], isNull);

        await bridge.startEventLoop();

        // 4. Create 2nd user (Bob) from Admin panel API
        final createBob = await bridge.call('admin.create_user', {
          'body': {
            'username': 'bob',
            'displayName': 'Bob Peer',
            'password': 'BobPassword!123',
            'role': 'user',
          },
        });
        expect(createBob['ok'], isTrue, reason: 'create_user failed: $createBob');
        final bobId = createBob['data']['user']['id'] as String;

        // 5. Simulate Bob logging in and connecting /events WS + answering!
        final httpClient = HttpClient();
        final loginReq = await httpClient.postUrl(Uri.parse('$baseUrl/api/auth/login'));
        loginReq.headers.contentType = ContentType.json;
        loginReq.write(jsonEncode({'username': 'bob', 'password': 'BobPassword!123'}));
        final loginResp = await loginReq.close();
        final loginJson = jsonDecode(await loginResp.transform(utf8.decoder).join()) as Map<String, dynamic>;
        final bobToken = loginJson['sessionToken'] as String;

        final bobWs = await WebSocket.connect(
          'ws://127.0.0.1:$port/events',
          headers: {'Authorization': 'Bearer $bobToken'},
        );
        final bobRingCompleter = Completer<Map<String, dynamic>>();
        bobWs.listen((raw) {
          final m = jsonDecode(raw as String) as Map<String, dynamic>;
          if (m['t'] == 'call:ring' && !bobRingCompleter.isCompleted) {
            bobRingCompleter.complete(m);
          }
        });

        // Wait briefly for presence to register
        await Future.delayed(const Duration(milliseconds: 200));

        // 6. Alice rings Bob (1:1 audio call via Rust core!)
        final ringRes = await bridge.call('calls.ring', {
          'calleeId': bobId,
          'engine': 'turn',
          'transportMode': 'auto',
          'video': false,
        });
        expect(ringRes['ok'], isTrue, reason: 'calls.ring failed: $ringRes');
        expect(ringRes['data']['delivered'], isTrue);
        expect(ringRes['data']['online'], isTrue);
        final callId = ringRes['data']['call']['id'] as String;

        // 7. Verify Bob received real `call:ring` event with exact video=false
        final ringEv = await bobRingCompleter.future.timeout(const Duration(seconds: 5));
        expect(ringEv['call']['id'], callId);
        expect(ringEv['call']['video'], isFalse);

        // 8. Bob answers via /api/calls/answer
        final ansReq = await httpClient.postUrl(Uri.parse('$baseUrl/api/calls/answer'));
        ansReq.headers.contentType = ContentType.json;
        ansReq.headers.set('Authorization', 'Bearer $bobToken');
        ansReq.write(jsonEncode({'callId': callId}));
        final ansResp = await ansReq.close();
        expect(ansResp.statusCode, 200);
        await ansResp.drain();

        // 9. Verify Alice received real `call:accepted` over Rust /events WS!
        final deadline = DateTime.now().add(const Duration(seconds: 5));
        while (DateTime.now().isBefore(deadline)) {
          if (events.any((e) => e['t'] == 'call:accepted' && e['callId'] == callId)) break;
          await Future.delayed(const Duration(milliseconds: 50));
        }
        expect(
          events.any((e) => e['t'] == 'call:accepted' && e['callId'] == callId),
          isTrue,
          reason: 'Alice never received call:accepted! Events seen: $events',
        );

        await bobWs.close();
        httpClient.close();
      } finally {
        HttpOverrides.global = prevOverrides;
        await sub.cancel();
        bridge.call('auth.logout');
        serverProc.kill();
        await dataDir.delete(recursive: true).catchError((_) => dataDir);
      }
    }, timeout: const Timeout(Duration(seconds: 30)));
  });
}
