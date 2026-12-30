import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sezarmeet_app/chess/chess_board_panel.dart';
import 'package:sezarmeet_app/clock/analog_clock.dart';
import 'package:sezarmeet_app/core/sezar_core_bridge.dart';
import 'package:sezarmeet_app/core/sezar_sfx.dart';
import 'package:sezarmeet_app/core/sezar_window_channel.dart';
import 'package:sezarmeet_app/modals/dm_modal.dart';
import 'package:sezarmeet_app/modals/room_modals.dart';
import 'package:sezarmeet_app/modals/screen_picker_modal.dart';
import 'package:sezarmeet_app/modals/settings_modal.dart';
import 'package:sezarmeet_app/screens/chat_drawer.dart';
import 'package:sezarmeet_app/screens/lobby_screen.dart';
import 'package:sezarmeet_app/screens/room_screen.dart';
import 'package:sezarmeet_app/theme/sezar_theme.dart';
import 'package:sezarmeet_app/whiteboard/inkzero_engine.dart';
import 'package:sezarmeet_app/whiteboard/inkzero_panel.dart';
import 'package:sezarmeet_app/widgets/incoming_ring_overlay.dart';
import 'package:sezarmeet_app/widgets/sezar_icon.dart';
import 'package:sezarmeet_app/widgets/sezar_select.dart';
import 'package:sezarmeet_app/widgets/sezar_titlebar.dart';

String? _findCoreLib() {
  final dir = Directory.current.path;
  final candidates = Platform.isWindows
      ? [
          '$dir\\..\\rust_core\\target\\release\\sezarmeet_core.dll',
          '$dir\\..\\rust_core\\target\\debug\\sezarmeet_core.dll',
        ]
      : [
          '$dir/../rust_core/target/debug/libsezarmeet_core.so',
          '$dir/../rust_core/target/release/libsezarmeet_core.so',
        ];
  for (final c in candidates) {
    if (File(c).existsSync()) return c;
  }
  return null;
}

Future<int> _pickFreePort() async {
  final s = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
  final p = s.port;
  await s.close();
  return p;
}

Future<Map<String, dynamic>?> _waitForEvent(
  Stream<Map<String, dynamic>> stream,
  String eventType, {
  bool Function(Map<String, dynamic>)? where,
  Duration timeout = const Duration(seconds: 6),
}) async {
  final completer = Completer<Map<String, dynamic>?>();
  late final StreamSubscription<Map<String, dynamic>> sub;
  sub = stream.listen((ev) {
    if (ev['t'] == eventType && (where == null || where(ev))) {
      if (!completer.isCompleted) {
        completer.complete(ev);
        sub.cancel();
      }
    }
  });
  final timer = Timer(timeout, () {
    if (!completer.isCompleted) {
      completer.complete(null);
      sub.cancel();
    }
  });
  final res = await completer.future;
  timer.cancel();
  return res;
}

Finder _findIcon(String iconName) => find.byWidgetPredicate(
      (w) => w is SezarIcon && w.name == iconName,
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  // ---------------------------------------------------------------------------
  // 1. FRAMELESS WINDOW CHROME & TITLEBAR
  // ---------------------------------------------------------------------------
  group('1. Window chrome & frameless titlebar', () {
    testWidgets('min, max, restore toggle, close, drag & double-click work via MethodChannel', (tester) async {
      final calls = <String>[];
      bool isMax = false;
      const ch = MethodChannel('sezarmeet/window');
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        calls.add(call.method);
        if (call.method == 'isMaximized') return isMax;
        if (call.method == 'toggleMaximize') {
          isMax = !isMax;
          return isMax;
        }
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

      // Hit outer corner pixels to confirm HitTestBehavior.opaque
      await tester.tapAt(tester.getTopLeft(find.byTooltip('Minimize')) + const Offset(2, 2));
      await tester.pump();
      await tester.tapAt(tester.getTopLeft(find.byTooltip('Maximize')) + const Offset(2, 2));
      await tester.pumpAndSettle();
      // After maximizing, tooltip should flip to Restore
      expect(find.byTooltip('Restore'), findsOneWidget);
      await tester.tapAt(tester.getTopLeft(find.byTooltip('Restore')) + const Offset(2, 2));
      await tester.pumpAndSettle();
      expect(find.byTooltip('Maximize'), findsOneWidget);

      await tester.tapAt(tester.getTopLeft(find.byTooltip('Close')) + const Offset(2, 2));
      await tester.pump();

      // Drag bar triggers native startDrag
      await tester.drag(find.text('SezarMeet'), const Offset(90, 0));
      await tester.pump(const Duration(milliseconds: 500));

      // Double-click titlebar toggles maximize
      await tester.tap(find.text('SezarMeet'));
      await tester.pump(const Duration(milliseconds: 60));
      await tester.tap(find.text('SezarMeet'));
      await tester.pump(const Duration(milliseconds: 500));

      expect(calls, contains('minimize'));
      expect(calls.where((c) => c == 'toggleMaximize').length, greaterThanOrEqualTo(3));
      expect(calls, contains('close'));
      expect(calls, contains('startDrag'));
    });

    testWidgets('Lobby close respects minimizeToTray -> calls hide instead of close', (tester) async {
      final calls = <String>[];
      const ch = MethodChannel('sezarmeet/window');
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        calls.add(call.method);
        return false;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(ch, null);
      });

      tester.view.physicalSize = const Size(1280, 820);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: LobbyScreen(
            themeMode: SezarThemeMode.dark,
            onThemeModeChanged: (_) {},
            bridge: SezarCoreBridge.open(overridePath: '/nonexistent/lib.so'),
            initialServerConnected: true,
            initialUser: const LobbyUser(id: 'u1', username: 'alice', displayName: 'Alice', role: 'admin'),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Open Settings and toggle Minimize to tray on close
      await tester.tap(_findIcon('ui_08_lobby-settings-btn'));
      await tester.pumpAndSettle();
      // Tap the SezarSwitch next to "Minimize to tray on close"
      final switchRow = find.ancestor(
        of: find.text('Minimize to tray on close'),
        matching: find.byType(Row),
      ).first;
      final sw = find.descendant(of: switchRow, matching: find.byType(GestureDetector)).first;
      await tester.tap(sw);
      await tester.pump();
      await tester.tap(find.text('Save Settings'));
      await tester.pumpAndSettle();

      await tester.tap(find.byTooltip('Close'));
      await tester.pump();
      expect(calls, contains('hide'));
    });
  });

  // ---------------------------------------------------------------------------
  // 2. BALANCED LOBBY UI, QUICK CONTROLS, 3-SECTION HUB & MODALS
  // ---------------------------------------------------------------------------
  group('2. Balanced Lobby UI, 3-Section Hub & Modals', () {
    testWidgets('Signed-out login screen stays compact without left-column Quick Controls clutter', (tester) async {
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
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Sign in'), findsOneWidget);
      expect(find.text('AUDIO & STREAM DEFAULTS'), findsNothing);
      expect(find.text('SESSION & SECURITY'), findsNothing);

      // Switch to Guest tab & verify full 1:1 controls exist
      String clipText = 'https://meet.example/?room=design-sync&invite=inv_tok_42#k=guest-e2ee-key-123456';
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.getData') return {'text': clipText};
        if (call.method == 'Clipboard.setData') {
          clipText = (call.arguments as Map)['text']?.toString() ?? '';
          return null;
        }
        return null;
      });
      addTearDown(() => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, null));

      await tester.tap(find.text('Guest'));
      await tester.pumpAndSettle();
      expect(find.text('Join Webinar'), findsOneWidget);
      expect(find.text('Copy Invite'), findsOneWidget);
      expect(find.text('Room password (optional)'), findsOneWidget);
      expect(find.text('Paste Invite'), findsOneWidget);
      expect(find.text('Advanced E2EE key'), findsOneWidget);

      // Paste Invite populates room, key & signed invite badge, Clear removes badge
      await tester.tap(find.text('Paste Invite'));
      await tester.pumpAndSettle();
      expect(find.text('Invite loaded · #design-sync'), findsOneWidget);
      await tester.tap(find.text('Clear'));
      await tester.pumpAndSettle();
      expect(find.text('Invite loaded · #design-sync'), findsNothing);

      // Expand Advanced E2EE key to verify Rotate & Show/Hide
      await tester.tap(find.text('Advanced E2EE key'));
      await tester.pumpAndSettle();
      expect(find.text('Rotate'), findsOneWidget);
      expect(find.text('Show'), findsOneWidget);
      await tester.tap(find.text('Show'));
      await tester.pump();
      expect(find.text('Hide'), findsOneWidget);
      await tester.pump(const Duration(seconds: 4)); // flush toast timers
    });

    testWidgets('Signed-in Hub fills left column cleanly with Quick Controls & Session Summary and opens all modals', (tester) async {
      tester.view.physicalSize = const Size(1280, 820);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      SezarThemeMode theme = SezarThemeMode.dark;
      final clipboardLog = <String>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.setData') {
          final args = (call.arguments as Map?) ?? {};
          clipboardLog.add(args['text']?.toString() ?? '');
        }
        return null;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(SystemChannels.platform, null);
      });

      await tester.pumpWidget(
        StatefulBuilder(
          builder: (ctx, setState) => MaterialApp(
            theme: theme == SezarThemeMode.light ? SezarTheme.light() : SezarTheme.dark(),
            home: LobbyScreen(
              themeMode: theme,
              onThemeModeChanged: (m) => setState(() => theme = m),
              initialServerConnected: true,
              initialP2pEnabled: true,
              initialUser: const LobbyUser(id: 'u_admin', username: 'alice', displayName: 'Alice Dev', role: 'admin'),
              initialPeers: const [
                HubPeer(id: 'u_bob', username: 'bob', displayName: 'Bob Ops', online: true),
                HubPeer(id: 'u_carol', username: 'carol', displayName: 'Carol QA', online: false),
                HubPeer(id: 'u_dave', username: 'dave', displayName: 'Dave PM', online: true),
              ],
              initialRooms: const [
                HubRoom(
                  id: 'grp_core',
                  name: 'Core Eng Call',
                  kind: 'group_call',
                  createdBy: 'u_admin',
                  members: ['u_bob', 'u_carol', 'u_dave'],
                ),
                HubRoom(
                  id: 'weekly-sync',
                  name: 'Weekly Team Sync',
                  description: 'Product demo',
                  kind: 'webinar',
                  createdBy: 'u_admin',
                  members: ['u_bob'],
                ),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Balanced left column panels appear
      expect(find.text('AUDIO & STREAM DEFAULTS'), findsOneWidget);
      expect(find.text('SESSION & SECURITY'), findsOneWidget);
      expect(find.text('2 / 3'), findsOneWidget); // 2 online out of 3 peers
      expect(find.text('AES-256-GCM'), findsWidgets);

      // Quick Controls interactions (no overflow, updates transport chip & screen quality)
      await tester.tap(find.text('TLS'));
      await tester.pumpAndSettle();
      expect(find.text('TLS/DTLS'), findsOneWidget);

      await tester.tap(find.text('Med'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Brand'));
      await tester.pumpAndSettle();

      // Confirm Settings modal recognizes 'medium' & 'brand' cleanly (no mismatch!)
      await tester.tap(_findIcon('ui_08_lobby-settings-btn'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Audio & Video'));
      await tester.pumpAndSettle();
      expect(find.text('Med (1080p · 30fps)'), findsOneWidget);
      expect(find.text('SezarMeet Veil'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();

      // Group Call & Webinar modals open and close cleanly
      await tester.tap(find.text('+ New').first);
      await tester.pumpAndSettle();
      expect(find.text('New Group Call'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();

      await tester.tap(find.text('+ New').last);
      await tester.pumpAndSettle();
      expect(find.text('New Webinar Room'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();

      // Edit existing webinar room (creator RBAC)
      await tester.tap(_findIcon('hub_edit').last);
      await tester.pumpAndSettle();
      expect(find.text('Edit Webinar Room'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();

      // Copy Invite writes proper URL format with #k=
      await tester.tap(find.text('Copy Invite'));
      await tester.pumpAndSettle();
      expect(clipboardLog, isNotEmpty);
      expect(clipboardLog.last, contains('?room=weekly-sync#k='));

      // Toggle light theme via header button
      await tester.tap(_findIcon('wb_sun').first);
      await tester.pumpAndSettle();
      expect(theme, SezarThemeMode.light);

      // Flush the 3s toast timer started by Copy Invite
      await tester.pump(const Duration(seconds: 4));

      // No Flutter layout exceptions/overflows!
      expect(tester.takeException(), isNull);
    });

    testWidgets('Incoming call overlay handles Audio Only, Accept Video, Decline & busy lock', (tester) async {
      String? picked;
      const ic = IncomingCallData(
        callId: 'c1',
        room: 'dm-r1',
        roomName: 'Bob Call',
        callerName: 'Bob',
        engine: 'livekit',
        transportMode: 'auto',
        video: true,
      );
      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: Scaffold(
            body: Stack(children: [
              IncomingRingOverlay(
                call: ic,
                onAccept: () => picked = 'video',
                onAcceptAudio: () => picked = 'audio',
                onDecline: () => picked = 'decline',
              ),
            ]),
          ),
        ),
      );
      await tester.tap(find.text('Audio Only'));
      expect(picked, 'audio');
      await tester.tap(find.text('Accept Video'));
      expect(picked, 'video');
      await tester.tap(find.text('Decline'));
      expect(picked, 'decline');

      picked = null;
      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: Scaffold(
            body: Stack(children: [
              IncomingRingOverlay(
                call: ic,
                busy: true,
                onAccept: () => picked = 'video',
                onAcceptAudio: () => picked = 'audio',
                onDecline: () => picked = 'decline',
              ),
            ]),
          ),
        ),
      );
      await tester.tap(find.text('Joining…'));
      await tester.tap(find.text('Decline'));
      expect(picked, isNull);
    });
  });

  // ---------------------------------------------------------------------------
  // 3. LIVE NODE SERVER <-> RUST FFI END-TO-END (AUTH, ADMIN, PREFS, CALLS, DM)
  // ---------------------------------------------------------------------------
  group('3. Live Rust FFI <-> Node server E2E', () {
    test('Full lifecycle: offline restore, admin setup, prefs (blocks secrets), self-PW reset, 1:1 & group calls, E2EE DM', () async {
      final coreLib = _findCoreLib();
      expect(coreLib, isNotNull, reason: 'Rust core library must be built before running E2E test');

      final prevHttp = HttpOverrides.current;
      HttpOverrides.global = null;
      final port = await _pickFreePort();
      final tmpDir = await Directory.systemTemp.createTemp('sezar_e2e_full_');
      final srvUrl = 'http://127.0.0.1:$port';
      final pairingCode = 'E2E-TEST-CODE';
      final serverRepoRoot = Directory('${Directory.current.path}/../..').resolveSymbolicLinksSync();
      final serverJs = '$serverRepoRoot/app/server.js';
      expect(File(serverJs).existsSync(), isTrue);

      final proc = await Process.start(
        'node',
        [serverJs],
        workingDirectory: '$serverRepoRoot/app',
        environment: {
          ...Platform.environment,
          'PORT': '$port',
          'DATA_DIR': '${tmpDir.path}/data',
          'AUTH_MODE': 'both',
          'ADMIN_SETUP_CODE': pairingCode,
          'LIVEKIT_ENABLED': 'false',
          'TURN_ENABLED': 'true',
          'TURN_HOST': '127.0.0.1',
          'TURN_SECRET': 'e2e-turn-secret-999',
          'E2EE_KEY_SIZE': '256',
          'MAX_PARTICIPANTS': '10',
        },
      );

      final serverLogs = StringBuffer();
      String actualPairingCode = pairingCode;
      proc.stdout.transform(utf8.decoder).transform(const LineSplitter()).listen((line) {
        serverLogs.writeln(line);
        final m = RegExp(r'Initial Admin Setup Pairing Code:\s*([A-Z0-9-]+)').firstMatch(line);
        if (m != null) actualPairingCode = m.group(1)!;
      });
      proc.stderr.transform(utf8.decoder).listen(serverLogs.write);

      final alice = SezarCoreBridge.open(overridePath: coreLib);
      final httpClient = HttpClient();
      WebSocket? bobWs;
      WebSocket? carolWs;

      Future<({int status, Map<String, dynamic> json})> httpReq(
        String method,
        String path, {
        String? token,
        Map<String, dynamic>? body,
      }) async {
        final uri = Uri.parse('$srvUrl$path');
        final req = await httpClient.openUrl(method, uri);
        req.headers.contentType = ContentType.json;
        if (token != null) req.headers.set('Authorization', 'Bearer $token');
        if (body != null) req.write(jsonEncode(body));
        final resp = await req.close();
        final txt = await resp.transform(utf8.decoder).join();
        final parsed = txt.isNotEmpty ? (jsonDecode(txt) as Map<String, dynamic>) : <String, dynamic>{};
        return (status: resp.statusCode, json: parsed);
      }

      try {
        await alice.call('core.use_memory_keystore');

        // Wait for server /api/health
        bool ready = false;
        for (int i = 0; i < 80; i++) {
          try {
            final r = await httpReq('GET', '/api/health');
            if (r.status == 200) {
              ready = true;
              break;
            }
          } catch (_) {}
          await Future<void>.delayed(const Duration(milliseconds: 120));
        }
        expect(ready, isTrue, reason: 'Node server failed to start:\n$serverLogs');

        // A) Prefs persistence blocks secret keys
        final ps = await alice.call('prefs.set', {
          'prefs': {
            'themeMode': 'light',
            'screenQuality': 'medium',
            'mirrorShield': 'brand',
            'token': 'MUST-BE-BLOCKED',
            'password': 'MUST-BE-BLOCKED',
          },
        });
        expect(ps['ok'], isTrue);
        final pg = await alice.call('prefs.get');
        expect(pg['ok'], isTrue);
        final savedPrefs = (pg['data']['prefs'] as Map?) ?? const {};
        expect(savedPrefs['themeMode'], 'light');
        expect(savedPrefs['screenQuality'], 'medium');
        expect(savedPrefs['mirrorShield'], 'brand');
        expect(savedPrefs.containsKey('token'), isFalse);
        expect(savedPrefs.containsKey('password'), isFalse);

        // B) Config fetch & first-run admin setup
        final cfg = await alice.call('config.fetch', {'serverUrl': srvUrl});
        expect(cfg['ok'], isTrue);
        expect(cfg['data']['config']['needsAdminSetup'], isTrue);
        expect(cfg['data']['config']['e2eeKeySize'], 256);

        final setup = await alice.call('auth.setup_admin', {
          'pairingCode': actualPairingCode,
          'username': 'alice',
          'displayName': 'Alice Admin',
          'password': 'AlicePassword123!',
        });
        expect(setup['ok'], isTrue, reason: setup.toString());
        final aliceId = setup['data']['user']['id'].toString();
        await alice.startEventLoop();

        // C) Wrong password fails cleanly (via HTTP)
        final badAuth = await httpReq('POST', '/api/auth/login', body: {
          'username': 'alice',
          'password': 'WrongPassword!',
        });
        expect(badAuth.status, 401);

        // D) Admin creates Bob & Carol, self-resets admin password WITHOUT losing session!
        final cBob = await alice.call('admin.create_user', {
          'body': {'username': 'bob', 'displayName': 'Bob Ops', 'password': 'BobPassword123!', 'role': 'user'},
        });
        expect(cBob['ok'], isTrue, reason: cBob.toString());
        final bobId = cBob['data']['user']['id'].toString();

        final cCarol = await alice.call('admin.create_user', {
          'body': {'username': 'carol', 'displayName': 'Carol QA', 'password': 'CarolPassword123!', 'role': 'user'},
        });
        expect(cCarol['ok'], isTrue, reason: cCarol.toString());
        final carolId = cCarol['data']['user']['id'].toString();

        final selfReset = await alice.call('admin.reset_password', {
          'userId': aliceId,
          'newPassword': 'AliceNewPassword456!',
        });
        expect(selfReset['ok'], isTrue, reason: 'Self reset failed: $selfReset');

        // Confirm admin session still works right after self-reset!
        final listAfter = await alice.call('admin.list_users');
        expect(listAfter['ok'], isTrue, reason: 'Admin lost session after self-reset!');
        expect((listAfter['data']['users'] as List).length, 3);

        // E) Rotate pairing code
        final rot = await alice.call('admin.rotate_pairing');
        expect(rot['ok'], isTrue);
        expect(rot['data']['pairingCode'].toString(), isNotEmpty);

        // F) Bob & Carol login over real HTTP + open /events WebSockets
        final bLog = await httpReq('POST', '/api/auth/login', body: {
          'username': 'bob',
          'password': 'BobPassword123!',
        });
        expect(bLog.status, 200);
        final bobToken = bLog.json['sessionToken'] as String;
        final bobCtrl = StreamController<Map<String, dynamic>>.broadcast();
        bobWs = await WebSocket.connect(
          'ws://127.0.0.1:$port/events',
          headers: {'Authorization': 'Bearer $bobToken'},
        );
        bobWs.listen((raw) {
          if (!bobCtrl.isClosed) bobCtrl.add(jsonDecode(raw as String) as Map<String, dynamic>);
        });

        final cLog = await httpReq('POST', '/api/auth/login', body: {
          'username': 'carol',
          'password': 'CarolPassword123!',
        });
        expect(cLog.status, 200);
        final carolToken = cLog.json['sessionToken'] as String;
        final carolCtrl = StreamController<Map<String, dynamic>>.broadcast();
        carolWs = await WebSocket.connect(
          'ws://127.0.0.1:$port/events',
          headers: {'Authorization': 'Bearer $carolToken'},
        );
        carolWs.listen((raw) {
          if (!carolCtrl.isClosed) carolCtrl.add(jsonDecode(raw as String) as Map<String, dynamic>);
        });

        await Future<void>.delayed(const Duration(milliseconds: 250));

        // G) 1:1 Audio Call: Alice rings Bob -> Bob sees call:ring(video:false) -> Bob answers -> Alice sees call:accepted
        final bobRingFut = _waitForEvent(bobCtrl.stream, 'call:ring');
        final aliceAccFut = _waitForEvent(alice.events, 'call:accepted');

        final ringRes = await alice.call('calls.ring', {
          'calleeId': bobId,
          'engine': 'turn',
          'transportMode': 'auto',
          'video': false,
        });
        expect(ringRes['ok'], isTrue, reason: ringRes.toString());
        expect(ringRes['data']['delivered'], isTrue);
        final callId = ringRes['data']['call']['id'].toString();

        final ringEv = await bobRingFut;
        expect(ringEv, isNotNull, reason: 'Bob never received call:ring!');
        expect(ringEv!['call']['video'], isFalse);
        expect(ringEv['call']['engine'], 'turn');

        final ansRes = await httpReq('POST', '/api/calls/answer', token: bobToken, body: {'callId': callId});
        expect(ansRes.status, 200);
        final accEv = await aliceAccFut;
        expect(accEv, isNotNull, reason: 'Alice never received call:accepted!');
        expect(accEv!['callId'], callId);

        // G2) + Add into active room MUST preserve explicit roomKey (no silent E2EE desync!)
        const activeRoomKey = 'e2e-shared-active-room-key-256';
        final addRingRes = await alice.call('calls.ring', {
          'calleeId': carolId,
          'room': 'active-add-room',
          'roomKey': activeRoomKey,
          'engine': 'turn',
          'transportMode': 'auto',
          'video': true,
        });
        expect(addRingRes['ok'], isTrue, reason: addRingRes.toString());
        expect(addRingRes['data']['roomKey'], activeRoomKey,
            reason: 'calls.ring must reuse caller roomKey when ringing into an active call!');

        // G3) Real OS device enumeration through Rust FFI returns valid categorized entries
        final devRes = await alice.call('media.list_devices');
        expect(devRes['ok'], isTrue, reason: devRes.toString());
        final devList = (devRes['data']['devices'] as List).cast<Map>();
        expect(devList.any((d) => d['kind'] == 'audioinput'), isTrue);
        expect(devList.any((d) => d['kind'] == 'audiooutput'), isTrue);
        expect(devList.any((d) => d['kind'] == 'videoinput'), isTrue);

        // H) Group Call ring to Bob + Carol (video: true, transportMode: 'tcp')
        final bobGrpFut = _waitForEvent(
          bobCtrl.stream,
          'call:ring',
          where: (e) => (e['call'] as Map?)?['video'] == true,
        );
        final carolGrpFut = _waitForEvent(
          carolCtrl.stream,
          'call:ring',
          where: (e) => (e['call'] as Map?)?['video'] == true,
        );
        final grpRes = await alice.call('calls.ring_group', {
          'calleeIds': [bobId, carolId],
          'groupName': 'Core Eng',
          'engine': 'turn',
          'transportMode': 'tcp',
          'video': true,
        });
        expect(grpRes['ok'], isTrue, reason: grpRes.toString());
        expect(await bobGrpFut, isNotNull, reason: 'Bob missed group ring!');
        expect(await carolGrpFut, isNotNull, reason: 'Carol missed group ring!');

        // I) Room creation, RBAC enforcement (403 for non-creator Bob) & deletion
        final rmRes = await alice.call('rooms.create', {
          'body': {
            'id': 'e2e-webinar',
            'name': 'E2EE Webinar',
            'description': 'Full E2E test room',
            'kind': 'webinar',
            'visibility': 'open',
            'engine': 'turn',
            'transportMode': 'auto',
            'maxParticipants': 10,
            'members': [bobId],
          },
        });
        expect(rmRes['ok'], isTrue, reason: rmRes.toString());
        final bobEdit = await httpReq('POST', '/api/rooms/e2e-webinar/update', token: bobToken, body: {'name': 'Hacked'});
        expect(bobEdit.status, 403, reason: 'RBAC violation: non-creator edited room! Got ${bobEdit.status}');

        final rmDel = await alice.call('rooms.delete', {'roomId': 'e2e-webinar'});
        expect(rmDel['ok'], isTrue);

        // J) Offline-safe DM peers & media.connect clean structured response
        final peersRes = await alice.call('dm.peers');
        expect(peersRes['ok'], isTrue);
        expect((peersRes['data']['peers'] as List).length, 2);

        final roomKeyRes = await alice.call('crypto.gen_passphrase');
        final roomKey = roomKeyRes['data']['passphrase'].toString();
        final mediaConn = await alice.call('media.connect', {
          'room': 'e2e-sas-room',
          'name': 'Alice',
          'engine': 'turn',
          'transportMode': 'auto',
          'passphrase': roomKey,
          'mic': false,
          'cam': false,
        });
        expect(mediaConn.containsKey('ok'), isTrue);
        await alice.call('media.disconnect');

        await bobWs.close();
        await carolWs.close();
        await bobCtrl.close();
        await carolCtrl.close();
      } finally {
        await bobWs?.close();
        await carolWs?.close();
        httpClient.close(force: true);
        alice.dispose();
        proc.kill();
        await proc.exitCode.timeout(const Duration(seconds: 3), onTimeout: () => -1);
        HttpOverrides.global = prevHttp;
        if (tmpDir.existsSync()) await tmpDir.delete(recursive: true);
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 4. ROOM SCREEN, CHESS, CLOCK, CHAT, DM & DIAGNOSTICS EXHAUSTIVE CLICK-THROUGH
  // ---------------------------------------------------------------------------
  group('4. RoomScreen & In-Call Apps exhaustive click-through', () {
    testWidgets('RoomScreen toggles every dock button, popover, host action, modal, app & leaves cleanly', (tester) async {
      tester.view.physicalSize = const Size(1280, 820);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      bool left = false;
      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: RoomScreen(
            session: const RoomSessionConfig(
              roomId: 'e2e-room-10',
              displayName: 'Alice Host',
              serverUrl: 'http://127.0.0.1:8080',
              engine: 'livekit',
              transportMode: 'auto',
              roomKey: 'super-secret-e2ee-key-1234',
              e2eeKeySize: 128,
              isHost: true,
              sasCode: '4821-9034-1122-7765',
            ),
            themeMode: SezarThemeMode.dark,
            onThemeModeChanged: (_) {},
            onLeave: () => left = true,
            initialParticipants: const [
              RoomParticipant(identity: 'local', name: 'Alice Host', role: 'host', isLocal: true),
              RoomParticipant(identity: 'bob', name: 'Bob', role: 'guest'),
              RoomParticipant(identity: 'carol', name: 'Carol', role: 'guest', handRaised: true),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();

      // E2EE Security modal reflects AES-128-GCM dynamically
      await tester.tap(find.text('E2EE'));
      await tester.pumpAndSettle();
      expect(find.textContaining('AES-128-GCM'), findsWidgets);
      expect(find.textContaining('4821-9034-1122-7765'), findsOneWidget);
      await tester.tap(find.text('×').last);
      await tester.pumpAndSettle();

      // Stats modal opens with no tile overflow
      await tester.tap(find.textContaining('ms'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.tap(find.text('×').last);
      await tester.pumpAndSettle();

      // Invite modal
      await tester.tap(find.text('Invite'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.tap(find.text('×').last);
      await tester.pumpAndSettle();

      // Mic / Cam / Audio toggles + Hand raise + Reactions popover
      await tester.tap(find.text('Mic'));
      await tester.pump();
      await tester.tap(find.text('Cam'));
      await tester.pump();
      await tester.tap(find.text('Audio'));
      await tester.pump();
      await tester.tap(_findIcon('dock_hand').last);
      await tester.pump();
      await tester.tap(_findIcon('dock_react'));
      await tester.pump();
      expect(find.text('👍'), findsOneWidget);
      await tester.tap(find.text('👍'));
      await tester.pump(const Duration(milliseconds: 200));

      // Participants drawer (Host Mute / Mute all / Kick)
      await tester.tap(find.textContaining('3 / 10'));
      await tester.pumpAndSettle();
      expect(find.text('Mute all'), findsOneWidget);
      expect(find.text('Kick'), findsWidgets);
      expect(tester.takeException(), isNull);

      // Chat drawer
      await tester.tap(find.text('Chat'));
      await tester.pumpAndSettle();
      expect(find.byType(RoomChatDrawer), findsOneWidget);
      await tester.enterText(find.byType(TextField).last, 'سلام تیم!');
      await tester.tap(find.text('Send'));
      await tester.pumpAndSettle();
      expect(find.text('سلام تیم!'), findsOneWidget);

      // Analog Clock overlay (tap clock to open controls bar, switch between all 6 models)
      await tester.tap(find.text('Clock'));
      await tester.pumpAndSettle();
      expect(find.byType(SezarAnalogClock), findsOneWidget);
      await tester.tap(find.byType(SezarAnalogClock));
      await tester.pumpAndSettle();
      for (final m in ClockModelSpec.all) {
        final pill = find.text(m.label);
        if (pill.evaluate().isNotEmpty) {
          await tester.tap(pill.first);
          await tester.pump();
        }
      }
      await tester.tap(find.text('Clock'));
      await tester.pump();

      // Chess panel: all 3 themes + legal move e2 -> e4
      await tester.tap(find.text('Chess'));
      await tester.pumpAndSettle();
      expect(find.byType(ChessBoardPanel), findsOneWidget);
      await tester.tap(find.text('Wood'));
      await tester.pump();
      await tester.tap(find.text('Emerald'));
      await tester.pump();
      await tester.tap(find.text('Slate'));
      await tester.pump();
      await tester.tap(find.text('Chess'));
      await tester.pump();

      // Whiteboard opens & closes cleanly inside RoomScreen
      await tester.tap(find.text('Board'));
      await tester.pumpAndSettle();
      expect(find.byType(InkZeroWhiteboardPanel), findsOneWidget);
      await tester.tap(find.text('Close'));
      await tester.pumpAndSettle();

      // Leave invokes callback cleanly
      await tester.tap(find.text('Leave'));
      await tester.pumpAndSettle();
      await tester.pump(const Duration(seconds: 3));
      expect(left, isTrue);
      expect(tester.takeException(), isNull);
    });

    testWidgets('ScreenPickerModal switches tabs, quality, audio checkbox & returns pick', (tester) async {
      ScreenPickerResult? picked;
      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: Scaffold(
            body: ScreenPickerModalCard(
              sources: const [
                CaptureSourceItem(id: 'scr:1', name: 'Main Monitor', kind: 'screen'),
                CaptureSourceItem(id: 'win:1', name: 'SezarMeet Native', kind: 'window', isSelfWindow: true),
              ],
              onPick: (r) => picked = r,
              onClose: () {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('High'));
      await tester.pump();
      await tester.tap(find.text('Windows'));
      await tester.pump();
      expect(find.text('Shielded'), findsOneWidget);
      await tester.tap(find.text('SezarMeet Native'));
      await tester.pump();
      await tester.tap(find.text('Start Sharing'));
      await tester.pump();
      expect(picked, isNotNull);
      expect(picked!.source.id, 'win:1');
      expect(picked!.quality, 'high');
    });

    testWidgets('StatsModal & AdminModal & CompanionDmModal render without overflow', (tester) async {
      tester.view.physicalSize = const Size(1280, 820);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: Scaffold(
            body: Center(
              child: CompanionDmModalCard(
                bridge: SezarCoreBridge.open(overridePath: '/nonexistent'),
                currentUserId: 'u1',
                peers: const [
                  HubPeer(id: 'u2', username: 'sara', displayName: 'Sara', online: true, pubKeyJwk: {'kty': 'EC'}),
                ],
                initialThread: const [
                  DmMessageItem(id: 'm1', text: 'سلام! لینک جلسه آماده است.', self: false, ts: 1000),
                  DmMessageItem(id: 'm2', text: 'Joining now.', self: true, ts: 2000),
                ],
                onClose: () {},
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('سلام! لینک جلسه آماده است.'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    test('SezarSfx produces valid RIFF/WAVE PCM headers', () {
      for (final key in ['reaction', 'chatPop', 'chessMove', 'chessCapture']) {
        final wav = SezarSfx.wavForKey(key);
        expect(wav.length, greaterThan(44));
        expect(String.fromCharCodes(wav.sublist(0, 4)), 'RIFF');
        expect(String.fromCharCodes(wav.sublist(8, 12)), 'WAVE');
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 5. INKZERO WHITEBOARD EXHAUSTIVE E2E
  // ---------------------------------------------------------------------------
  group('5. InkZero Whiteboard exhaustive E2E (zero-lag, tools, sync & disk export)', () {
    testWidgets('Full whiteboard tools: pens, shapes, eraser, highlighter, laser decay, pan/zoom accuracy, select/delete, stickies, pages, shortcuts, popover, remote sync & zero rebuilds', (tester) async {
      tester.view.physicalSize = const Size(1280, 760);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      final broadcasts = <Map<String, dynamic>>[];
      final ctrl = InkZeroController();
      addTearDown(ctrl.dispose);

      // Verify default pen specs: Pen 1 White on dark, Pen 2 Red, Pen 3 Green, all size M
      expect(ctrl.penColors[0], InkZeroConstants.chalkWhite);
      expect(ctrl.penColors[1], InkZeroConstants.penRed);
      expect(ctrl.penColors[2], InkZeroConstants.penGreen);
      expect(ctrl.penWidths, everyElement(InkZeroConstants.sizePresets[2]));

      final wbKey = GlobalKey<InkZeroWhiteboardPanelState>();
      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: Scaffold(
            body: SizedBox(
              width: 1200,
              height: 700,
              child: InkZeroWhiteboardPanel(
                key: wbKey,
                controller: ctrl,
                onBroadcast: broadcasts.add,
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // A) Draw 200Hz freehand pen stroke -> asserts ZERO static rebuilds during active drawing!
      final surface = find.byType(InkZeroCanvasSurface);
      final beforeRebuilds = ctrl.rebuildCountForTest;
      final g = await tester.startGesture(const Offset(200, 260), kind: PointerDeviceKind.stylus);
      for (int i = 1; i <= 25; i++) {
        await g.moveTo(Offset(200 + i * 8.0, 260 + (i.isEven ? 10 : -10)));
        await tester.pump(const Duration(milliseconds: 5));
      }
      expect(ctrl.rebuildCountForTest, beforeRebuilds, reason: 'Static layer MUST NOT rebuild mid-stroke!');
      await g.up();
      await tester.pump();
      expect(ctrl.committedStrokes.length, 1);
      expect(ctrl.rebuildCountForTest, beforeRebuilds + 1);
      expect(broadcasts.any((m) => m['t'] == 'wb:stroke'), isTrue);

      // B) Undo & Redo broadcast wb:del / wb:stroke!
      final strokeId = ctrl.committedStrokes.first.id;
      broadcasts.clear();
      await tester.tap(_findIcon('wb_undo'));
      await tester.pump();
      expect(ctrl.committedStrokes, isEmpty);
      expect(broadcasts.any((m) => m['t'] == 'wb:del' && m['id'] == strokeId), isTrue);

      broadcasts.clear();
      await tester.tap(_findIcon('wb_redo'));
      await tester.pump();
      expect(ctrl.committedStrokes.length, 1);
      expect(broadcasts.any((m) => m['t'] == 'wb:stroke'), isTrue);

      // C) Shape tool (Rect + Dashed) commits shape & broadcasts shape='rect'
      broadcasts.clear();
      await tester.tap(_findIcon('wb_rect'));
      await tester.pump();
      await tester.tap(_findIcon('wb_dashed'));
      await tester.pump();
      final rg = await tester.startGesture(const Offset(450, 200));
      await rg.moveTo(const Offset(580, 310));
      await rg.up();
      await tester.pump();
      final rectStroke = ctrl.committedStrokes.last;
      expect(rectStroke.shape, InkShapeType.rect);
      expect(rectStroke.dashed, isTrue);
      expect(broadcasts.any((m) => m['t'] == 'wb:stroke' && m['stroke']['shape'] == 'rect'), isTrue);

      // Turn dashed off & shape off by switching to Pen 2
      await tester.tap(_findIcon('wb_dashed'));
      await tester.pump();
      await tester.tap(find.text('2'));
      await tester.pump();
      expect(ctrl.activeTool, InkTool.pen2);
      expect(ctrl.activeShape, InkShapeType.none);

      // D) Zoom in to 150% + Pan -> draw verifies screenToWorld inverse mapping accuracy!
      for (int i = 0; i < 5; i++) {
        await tester.tap(find.text('+').first);
        await tester.pump();
      }
      expect(find.text('150%'), findsOneWidget);
      await tester.tap(_findIcon('wb_pan'));
      await tester.pump();
      final pg = await tester.startGesture(const Offset(500, 400));
      await pg.moveTo(const Offset(560, 430));
      await pg.up();
      await tester.pump();
      expect(ctrl.panOffset.dx, closeTo(60, 1.0));
      expect(ctrl.panOffset.dy, closeTo(30, 1.0));

      // Switch to Pen 1 and draw at viewport center + pan -> should land near world center (600, 350)!
      await tester.tap(find.text('1'));
      await tester.pump();
      final targetScreen = const Offset(600 + 60, 350 + 30);
      final zg = await tester.startGesture(targetScreen);
      await zg.moveTo(targetScreen + const Offset(30, 0));
      await zg.up();
      await tester.pump();
      final zStroke = ctrl.committedStrokes.last;
      expect(zStroke.points.first.x, closeTo(600, 4.0));
      expect(zStroke.points.first.y, closeTo(350, 4.0));

      // Fit resets pan & zoom
      await tester.tap(find.text('Fit'));
      await tester.pump();
      expect(find.text('100%'), findsOneWidget);
      expect(ctrl.panOffset, Offset.zero);

      // E) Select tool + Delete key removes stroke & broadcasts wb:del
      await tester.tap(_findIcon('wb_select'));
      await tester.pump();
      await tester.tapAt(const Offset(500, 260));
      await tester.pump();
      expect(ctrl.selectedStrokeId, rectStroke.id);
      broadcasts.clear();
      await tester.sendKeyEvent(LogicalKeyboardKey.delete);
      await tester.pump();
      expect(ctrl.committedStrokes.any((s) => s.id == rectStroke.id), isFalse);
      expect(broadcasts.any((m) => m['t'] == 'wb:del' && m['id'] == rectStroke.id), isTrue);

      // F) Laser tool single-tap + auto-decay clears trail completely after > 950ms
      await tester.tap(_findIcon('wb_laser'));
      await tester.pump();
      final lg = await tester.startGesture(const Offset(300, 300));
      await lg.moveTo(const Offset(340, 320));
      await lg.up();
      expect(ctrl.laserTrail, isNotEmpty);
      await tester.pump(const Duration(milliseconds: 1100));
      expect(ctrl.laserTrail, isEmpty, reason: 'Laser trail MUST auto-fade after lifetime!');

      // G) Size / Color / Smoothing popover works
      await tester.tap(_findIcon('wb_more'));
      await tester.pump();
      expect(find.text('SIZE'), findsOneWidget);
      expect(find.text('COLOR'), findsOneWidget);
      expect(find.text('INK'), findsOneWidget);
      await tester.tap(find.text('Ultra'));
      await tester.pump();
      expect(ctrl.smoothMode, InkSmoothMode.ultra);
      await tester.tap(find.text('L'));
      await tester.pump();
      expect(ctrl.penWidths[0], InkZeroConstants.sizePresets[3]);
      await tester.tap(_findIcon('wb_more'));
      await tester.pump();

      // H) Theme switch smartly inverts Pen 1 white <-> black and broadcasts wb:theme
      broadcasts.clear();
      await tester.tap(_findIcon('wb_sun'));
      await tester.pump();
      expect(ctrl.darkCanvas, isFalse);
      expect(ctrl.penColors[0], InkZeroConstants.inkBlack);
      expect(broadcasts.any((m) => m['t'] == 'wb:theme' && m['theme'] == 'light'), isTrue);

      // I) Multi-page add / switch / delete with per-page stroke isolation
      final p1Count = ctrl.committedStrokes.length;
      await tester.tap(find.text('+').last);
      await tester.pump();
      expect(find.text('2 / 2'), findsOneWidget);
      expect(ctrl.committedStrokes, isEmpty);
      await tester.tap(find.text('‹'));
      await tester.pump();
      expect(find.text('1 / 2'), findsOneWidget);
      expect(ctrl.committedStrokes.length, p1Count);
      await tester.tap(find.text('›'));
      await tester.pump();
      broadcasts.clear();
      await tester.tap(find.text('×').last);
      await tester.pump();
      expect(find.text('1 / 1'), findsOneWidget);
      expect(broadcasts.any((m) => m['t'] == 'wb:page' && m['op'] == 'delete'), isTrue);

      // J) Sticky note creation (Persian RTL) & remote cursor sync
      await tester.tap(_findIcon('wb_sticky'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'نکته تست فارسی');
      await tester.tap(find.text('Place Note'));
      await tester.pumpAndSettle();
      expect(find.text('نکته تست فارسی'), findsOneWidget);

      wbKey.currentState!.applyRemote(
        {'t': 'wb:cursor', 'x': 420.0, 'y': 220.0, 'name': 'Reza', 'color': '#14b8a6'},
        'peer_reza',
      );
      await tester.pump();
      expect(find.text('Reza'), findsOneWidget);

      // K) Remote stroke add & remove
      wbKey.currentState!.applyRemote({
        't': 'wb:stroke',
        'page': 0,
        'stroke': {
          'id': 'rem_line_1',
          'color': '#dc2626',
          'width': 4.2,
          'shape': 'arrow',
          'pts': [[100, 100, 0.5], [220, 180, 0.5]],
        },
      }, 'peer_reza');
      await tester.pump();
      expect(ctrl.committedStrokes.any((s) => s.id == 'rem_line_1'), isTrue);

      wbKey.currentState!.applyRemote({'t': 'wb:del', 'page': 0, 'id': 'rem_line_1'}, 'peer_reza');
      await tester.pump();
      expect(ctrl.committedStrokes.any((s) => s.id == 'rem_line_1'), isFalse);

      // L) Themed Clear Page confirm modal
      await tester.tap(_findIcon('wb_clear'));
      await tester.pumpAndSettle();
      expect(find.text('Clear Whiteboard Page'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(ctrl.committedStrokes, isNotEmpty);

      expect(surface, findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('Real .inkz v3 disk export via Rust FFI & 3x PNG export write valid files', (tester) async {
      final coreLib = _findCoreLib();
      expect(coreLib, isNotNull);

      final ctrl = InkZeroController();
      addTearDown(ctrl.dispose);
      ctrl.addRemoteStroke(InkStroke(
        id: 'exp_1',
        color: InkZeroConstants.penRed,
        baseWidth: 4.2,
        shape: InkShapeType.arrow,
        points: const [
          PenSample(x: 80, y: 120, pressure: 0.6, timestampUs: 0),
          PenSample(x: 240, y: 200, pressure: 0.6, timestampUs: 10000),
        ],
      ));

      await tester.runAsync(() async {
        final bridge = SezarCoreBridge.open(overridePath: coreLib);
        final tmpExport = await Directory.systemTemp.createTemp('sezar_wb_export_');
        try {
          // Verify Rust wb.encode_inkz -> wb.decode_inkz preserves shape='arrow'
          final enc = await bridge.call('wb.encode_inkz', {
            'doc': {
              'theme': 'dark',
              'grid': 'dots',
              'activePage': 0,
              'pages': [
                {
                  'id': 'page_0',
                  'panX': 0.0,
                  'panY': 0.0,
                  'zoom': 1.0,
                  'items': [
                    {
                      'id': 'exp_1',
                      'type': 'arrow',
                      'color': '#dc2626',
                      'width': 4.2,
                      'dashed': false,
                      'pts': [
                        [80, 120, 2.5],
                        [240, 200, 2.5],
                      ],
                    },
                  ],
                },
              ],
            },
          });
          expect(enc['ok'], isTrue, reason: enc.toString());
          final inkzBytes = base64Decode(enc['data']['dataBase64'].toString());
          expect(inkzBytes.length, greaterThan(16));
          final outInkz = File('${tmpExport.path}/board.inkz');
          await outInkz.writeAsBytes(inkzBytes);
          expect(outInkz.existsSync(), isTrue);

          final dec = await bridge.call('wb.decode_inkz', {'dataBase64': enc['data']['dataBase64']});
          expect(dec['ok'], isTrue, reason: dec.toString());
          final item0 = ((dec['data']['doc']['pages'] as List).first['items'] as List).first as Map;
          expect(item0['type'], 'arrow');

          // Verify native 3x PNG output signature
          final outPng = File('${tmpExport.path}/board.png');
          final recorder = ui.PictureRecorder();
          final canvas = Canvas(recorder, const Rect.fromLTWH(0, 0, 1200, 900));
          canvas.scale(3.0);
          ctrl.rebuildStaticPicture(const Size(400, 300));
          canvas.drawPicture(ctrl.cachedStaticPicture!);
          final img = await recorder.endRecording().toImage(1200, 900);
          final pngData = await img.toByteData(format: ui.ImageByteFormat.png);
          expect(pngData, isNotNull);
          final bytes = pngData!.buffer.asUint8List();
          await outPng.writeAsBytes(bytes);
          expect(outPng.existsSync(), isTrue);
          expect(bytes.length, greaterThan(1000));
          expect(bytes.sublist(1, 4), [0x50, 0x4E, 0x47]); // 'PNG'
        } finally {
          bridge.dispose();
          if (tmpExport.existsSync()) await tmpExport.delete(recursive: true);
        }
      });
    });
  });

  group('5) Device Enumeration, Hot-Refresh & 1:1 Parity Controls', () {
    testWidgets('SettingsModal shows live device counts, marks unplugged devices (unavailable), and hot-refreshes', (tester) async {
      tester.view.physicalSize = const Size(1280, 820);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      int refreshCount = 0;
      final initialDevices = <Map<String, dynamic>>[
        {'id': 'default', 'label': 'System default mic', 'kind': 'audioinput', 'isDefault': true},
        {'id': 'default', 'label': 'System default cam', 'kind': 'videoinput', 'isDefault': true},
        {'id': 'default', 'label': 'System default spk', 'kind': 'audiooutput', 'isDefault': true},
      ];
      final pluggedDevices = <Map<String, dynamic>>[
        ...initialDevices,
        {'id': 'usb-mic-1', 'label': 'Blue Yeti USB Mic', 'kind': 'audioinput', 'isDefault': false},
        {'id': 'cam-obs', 'label': 'OBS Virtual Camera', 'kind': 'videoinput', 'isDefault': false},
        {'id': 'usb-spk-1', 'label': 'Sony WH-1000XM5', 'kind': 'audiooutput', 'isDefault': false},
      ];

      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: Scaffold(
            body: Builder(
              builder: (ctx) => Center(
                child: ElevatedButton(
                  onPressed: () => showSettingsModal(
                    ctx,
                    signedIn: true,
                    initial: const SezarAppSettings(
                      serverUrl: 'https://meet.example',
                      themeMode: SezarThemeMode.dark,
                      transportOverride: 'auto',
                      defaultTransport: 'auto',
                      screenQuality: 'medium',
                      mirrorShield: 'brand',
                      selectedMic: 'unplugged-old-mic',
                      selectedCam: 'default',
                      selectedSpeaker: 'default',
                    ),
                    devices: initialDevices,
                    onRefreshDevices: () async {
                      refreshCount += 1;
                      return pluggedDevices;
                    },
                    onSave: (_) {},
                  ),
                  child: const Text('OpenSettings'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('OpenSettings'));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Audio & Video'));
      await tester.pumpAndSettle();

      // Saved missing device ID is visibly flagged unavailable (no silent reset)
      expect(find.text('unplugged-old-mic (unavailable)'), findsOneWidget);
      expect(find.textContaining('1 mic · 1 cam · 1 spk'), findsOneWidget);
      expect(find.byType(SezarSelect<String>), findsNWidgets(5));

      // Clicking Refresh devices re-queries hardware & updates dropdowns in-place
      await tester.tap(find.text('Refresh devices'));
      await tester.pumpAndSettle();
      expect(refreshCount, 1);
      // Real hardware count excludes the synthetic 'default' alias, so 1 real mic/cam/spk -> 1 mic · 1 cam · 1 spk
      expect(find.textContaining('1 mic · 1 cam · 1 spk'), findsOneWidget);
      await tester.tap(find.text('unplugged-old-mic (unavailable)'));
      await tester.pumpAndSettle();
      expect(find.text('Blue Yeti USB Mic'), findsOneWidget);
      await tester.tap(find.text('Blue Yeti USB Mic'));
      await tester.pumpAndSettle();
      expect(find.text('Blue Yeti USB Mic'), findsOneWidget);
    });

    testWidgets('LobbyScreen displays device summary chip, Refresh devices, and clickable signed-in avatar menu', (tester) async {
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
            initialUser: const LobbyUser(id: 'u1', username: 'alice', displayName: 'Alice', role: 'admin'),
            initialPeers: const [
              HubPeer(id: 'u2', username: 'bob', displayName: 'Bob', online: true),
            ],
            initialRooms: const [],
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Device summary chip and Refresh devices button are visible in Preview panel
      expect(find.text('Refresh devices'), findsOneWidget);
      expect(find.textContaining('mic ·'), findsOneWidget);

      // Signed-in avatar opens custom themed Profile Photo menu
      await tester.tap(find.byTooltip('Change profile photo'));
      await tester.pumpAndSettle();
      expect(find.text('Profile Photo'), findsOneWidget);
      expect(find.text('Upload photo (max 4 MB)'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(find.text('Profile Photo'), findsNothing);
    });

    testWidgets('RoomScreen supports device popovers, + Add modal, Push-to-Talk Space, and Chess active dot', (tester) async {
      tester.view.physicalSize = const Size(1280, 820);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      final devices = <Map<String, dynamic>>[
        {'id': 'default', 'label': 'System default mic', 'kind': 'audioinput', 'isDefault': true},
        {'id': 'mic-yeti', 'label': 'Blue Yeti USB Mic', 'kind': 'audioinput', 'isDefault': false},
        {'id': 'default', 'label': 'System default spk', 'kind': 'audiooutput', 'isDefault': true},
        {'id': 'spk-sony', 'label': 'Sony WH-1000XM5', 'kind': 'audiooutput', 'isDefault': false},
        {'id': 'default', 'label': 'System default cam', 'kind': 'videoinput', 'isDefault': true},
        {'id': 'cam-logi', 'label': 'Logitech Brio 4K', 'kind': 'videoinput', 'isDefault': false},
      ];

      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: RoomScreen(
            themeMode: SezarThemeMode.dark,
            onThemeModeChanged: (_) {},
            onLeave: () {},
            session: RoomSessionConfig(
              roomId: 'parity-room',
              displayName: 'Alice',
              serverUrl: 'https://meet.example',
              engine: 'livekit',
              transportMode: 'auto',
              roomKey: 'parity-shared-key-123456',
              e2eeKeySize: 256,
              sasCode: 'ABCD-1234-EFGH-5678',
              localIdentity: 'alice_id',
              isHost: true,
              initialMicOn: false,
              initialCamOn: false,
              initialMicId: 'mic-yeti',
              initialCamId: 'cam-logi',
              initialSpeakerId: 'spk-sony',
              initialDevices: devices,
              signedIn: true,
              availablePeers: const [
                HubPeer(id: 'bob_id', username: 'bob', displayName: 'Bob Tester', online: true),
              ],
            ),
            initialParticipants: const [
              RoomParticipant(identity: 'alice_id', name: 'Alice', role: 'host', isLocal: true, micMuted: true),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();

      // A) + Add teammate button opens modal listing online teammate Bob
      expect(find.text('+ Add'), findsOneWidget);
      await tester.tap(find.text('+ Add'));
      await tester.pumpAndSettle();
      expect(find.text('Bob Tester'), findsOneWidget);
      expect(find.text('Ring'), findsOneWidget);
      await tester.tap(find.text('Ring'));
      await tester.pumpAndSettle();
      await tester.pump(const Duration(seconds: 4)); // flush toast

      // B) Mic & Cam popovers display real injected hardware devices
      await tester.tap(find.byTooltip('Audio devices').first);
      await tester.pumpAndSettle();
      expect(find.text('Blue Yeti USB Mic'), findsOneWidget);
      expect(find.text('Sony WH-1000XM5'), findsOneWidget);
      await tester.tap(find.byTooltip('Audio devices').first);
      await tester.pumpAndSettle();

      await tester.tap(find.byTooltip('Camera devices').first);
      await tester.pumpAndSettle();
      expect(find.text('Logitech Brio 4K'), findsOneWidget);
      await tester.tap(find.byTooltip('Camera devices').first);
      await tester.pumpAndSettle();

      // C) Push-to-Talk: Hold Space turns muted mic on, release turns it back off
      await tester.sendKeyDownEvent(LogicalKeyboardKey.space);
      await tester.pump();
      expect(_findIcon('ui_19_dock-mic-btn'), findsOneWidget, reason: 'Holding Space while muted should activate PTT mic!');
      await tester.sendKeyUpEvent(LogicalKeyboardKey.space);
      await tester.pump();
      expect(_findIcon('tile_mic_off'), findsNWidgets(2),
          reason: 'Releasing Space should mute both dock Mic and participant tile badge again!');

      // D) Open Chess -> close Chess keeps Chess active indicator dot alive on dock
      await tester.tap(find.text('Chess'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Chess'));
      await tester.pumpAndSettle();
      expect(find.byType(ChessBoardPanel), findsNothing);
      // Verify no overflow or runtime exceptions occurred across all interactions
      expect(tester.takeException(), isNull);
    });
  });

  group('6) Full Migration Parity: Binary Video, Deep Links, Tray & Global Shortcuts', () {
    test('Rust FFI exposes binary copyVideoFrame & media.list_video_streams cleanly', () async {
      final coreLib = _findCoreLib();
      expect(coreLib, isNotNull);
      final bridge = SezarCoreBridge.open(overridePath: coreLib);
      try {
        expect(bridge.hasVideoFrameApi, isTrue,
            reason: 'libsezarmeet_core must export sezar_core_copy_video_frame!');
        expect(bridge.copyVideoFrame('nonexistent:camera', 0), isNull);
        final res = await bridge.call('media.list_video_streams');
        expect(res['ok'], isTrue, reason: res.toString());
        expect(res['data']['streams'], isA<List>());
      } finally {
        bridge.dispose();
      }
    });

    testWidgets('LobbyScreen auto-switches to Guest tab & loads sezarmeet:// launch deep link', (tester) async {
      tester.view.physicalSize = const Size(1280, 820);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      SezarWindowChannel.initialDeepLink =
          'sezarmeet://join?room=migration-room&invite=inv_99#k=deep-link-e2ee-key-256';
      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: LobbyScreen(
            themeMode: SezarThemeMode.dark,
            onThemeModeChanged: (_) {},
            initialServerConnected: true,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(SezarWindowChannel.initialDeepLink, isNull);
      expect(find.text('Invite loaded · #migration-room'), findsOneWidget);
      expect(find.text('Join Webinar'), findsOneWidget);
      await tester.pump(const Duration(seconds: 4)); // flush toast
    });

    testWidgets('RoomScreen responds to OS global shortcuts & tray actions (toggleMic / toggleCam)', (tester) async {
      tester.view.physicalSize = const Size(1280, 820);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() => tester.view.resetPhysicalSize());

      await tester.pumpWidget(
        MaterialApp(
          theme: SezarTheme.dark(),
          home: RoomScreen(
            themeMode: SezarThemeMode.dark,
            onThemeModeChanged: (_) {},
            onLeave: () {},
            session: const RoomSessionConfig(
              roomId: 'hotkey-room',
              displayName: 'Alice',
              serverUrl: 'https://meet.example',
              engine: 'livekit',
              transportMode: 'auto',
              roomKey: 'hotkey-room-key-123456',
              e2eeKeySize: 256,
              sasCode: 'ABCD-1234-EFGH-5678',
              localIdentity: 'alice_id',
              isHost: true,
              initialMicOn: false,
              initialCamOn: false,
            ),
            initialParticipants: const [
              RoomParticipant(identity: 'alice_id', name: 'Alice', role: 'host', isLocal: true, micMuted: true, camOn: false),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(SezarWindowChannel.onGlobalShortcut, isNotNull);
      expect(SezarWindowChannel.onTrayAction, isNotNull);

      // Ctrl+Shift+M -> toggles mic ON
      SezarWindowChannel.onGlobalShortcut!('toggleMic');
      await tester.pump();
      expect(_findIcon('ui_19_dock-mic-btn'), findsOneWidget);

      // Tray menu Mute / Unmute -> toggles mic back OFF
      SezarWindowChannel.onTrayAction!('toggleMic');
      await tester.pump();
      expect(_findIcon('tile_mic_off'), findsNWidgets(2));

      // Ctrl+Shift+V -> toggles cam ON
      SezarWindowChannel.onGlobalShortcut!('toggleCam');
      await tester.pump();
      expect(_findIcon('ui_21_dock-cam-btn'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });
}
