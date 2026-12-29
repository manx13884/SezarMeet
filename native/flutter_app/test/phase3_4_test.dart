import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sezarmeet_app/core/sezar_core_bridge.dart';
import 'package:sezarmeet_app/modals/room_diagnostics_modals.dart';
import 'package:sezarmeet_app/modals/screen_picker_modal.dart';
import 'package:sezarmeet_app/screens/room_screen.dart';
import 'package:sezarmeet_app/theme/sezar_theme.dart';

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

List<RoomParticipant> _samplePeers(int count) {
  const names = [
    'Alice',
    'Bob',
    'Sara',
    'Reza',
    'Mina',
    'Daniel',
    'Nadia',
    'Kian',
    'Leila',
    'Omid',
  ];
  return [
    for (int i = 0; i < count; i++)
      RoomParticipant(
        identity: 'p$i',
        name: names[i % names.length],
        role: i == 0 ? 'host' : 'guest',
        isLocal: i == 0,
        micMuted: i % 3 == 2,
        camOn: false,
        speaking: i == 1,
        handRaised: i == 2,
      ),
  ];
}

List<CaptureSourceItem> _sampleSources() => const [
      CaptureSourceItem(id: 'screen:1', name: 'Entire Screen 1 (1920×1080)', kind: 'screen'),
      CaptureSourceItem(id: 'screen:2', name: 'Secondary Monitor (2560×1440)', kind: 'screen'),
      CaptureSourceItem(id: 'window:10', name: 'VS Code — SezarMeet', kind: 'window'),
      CaptureSourceItem(id: 'window:11', name: 'SezarMeet Native', kind: 'window', isSelfWindow: true),
      CaptureSourceItem(id: 'window:12', name: 'Terminal — Server Logs', kind: 'window'),
      CaptureSourceItem(id: 'window:13', name: 'Design System — Figma', kind: 'window'),
    ];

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

  testWidgets('RoomScreen renders 4-peer & 10-peer grids, popovers, Board, and Clock', (tester) async {
    tester.view.physicalSize = const Size(1280, 720);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final key4 = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: RepaintBoundary(
          key: key4,
          child: RoomScreen(
            session: const RoomSessionConfig(
              roomId: 'team-room',
              displayName: 'Alice',
              serverUrl: 'https://webinar.example.com',
              engine: 'livekit',
              transportMode: 'auto',
              roomKey: 'test-room-key-123456',
              e2eeKeySize: 256,
              sasCode: '0110-0EBF-5978-7426',
              localIdentity: 'p0',
              isHost: true,
            ),
            themeMode: SezarThemeMode.dark,
            onThemeModeChanged: (_) {},
            onLeave: () {},
            initialParticipants: _samplePeers(4),
            initialStats: const RoomStatsData(
              rttMs: 28,
              transportLabel: 'LiveKit UDP',
              selectedMode: 'auto',
              engine: 'livekit',
              cipher: 'AES-256-GCM',
              packetLossPct: 0.0,
              uplinkKbps: 900,
              downlinkKbps: 2700,
            ),
            initialClockOpen: false,
            initialParticipantsDrawer: true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('team-room'), findsOneWidget);
    expect(find.text('4 / 10'), findsOneWidget);
    expect(find.text('28 ms'), findsOneWidget);
    await tester.runAsync(() => _saveRepaintBoundary(key4, 'flutter_p3_room_grid4.png'));

    // Toggle Whiteboard (InkZero slot) and Analog Clock inside RoomScreen
    await tester.tap(find.text('Board'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Clock'));
    await tester.pump();
    expect(find.text('Clock'), findsOneWidget);

    // Render 10-peer grid (5x2 on 1280px wide viewport)
    final key10 = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: RepaintBoundary(
          key: key10,
          child: RoomScreen(
            session: const RoomSessionConfig(
              roomId: 'all-hands-10',
              displayName: 'Alice',
              serverUrl: 'https://webinar.example.com',
              engine: 'livekit',
              transportMode: 'auto',
              roomKey: 'test-room-key-123456',
              e2eeKeySize: 128,
              sasCode: '0110-0EBF-5978-7426',
              localIdentity: 'p0',
              isHost: true,
            ),
            themeMode: SezarThemeMode.dark,
            onThemeModeChanged: (_) {},
            onLeave: () {},
            initialParticipants: _samplePeers(10),
            initialStats: const RoomStatsData(
              rttMs: 42,
              transportLabel: 'TURN TCP',
              selectedMode: 'tcp',
              engine: 'turn',
              cipher: 'AES-128-GCM',
              packetLossPct: 0.2,
              uplinkKbps: 260,
              downlinkKbps: 2340,
            ),
            initialNetworkError: 'Network blocked TURN relay (TLS). Check your firewall or switch protocol.',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('10 / 10'), findsOneWidget);
    expect(find.text('Omid'), findsOneWidget);
    await tester.runAsync(() => _saveRepaintBoundary(key10, 'flutter_p3_room_grid10.png'));
  });

  testWidgets('SecurityModal shows dynamic AES-128/256-GCM and StatsModal renders metrics', (tester) async {
    tester.view.physicalSize = const Size(980, 540);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final diagKey = GlobalKey();
    await tester.pumpWidget(
      RepaintBoundary(
        key: diagKey,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: SezarTheme.dark(),
          home: Scaffold(
            backgroundColor: const Color(0xFF0A0D12),
            body: Center(
              child: Builder(
                builder: (ctx) => Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    ElevatedButton(
                      onPressed: () => showSecurityModal(ctx, sasCode: '0110-0EBF-5978-7426', keySize: 128),
                      child: const Text('Open Security'),
                    ),
                    const SizedBox(height: 8),
                    ElevatedButton(
                      onPressed: () => showStatsModal(
                        ctx,
                        stats: const RoomStatsData(
                          rttMs: 31,
                          transportLabel: 'TURNS TLS',
                          selectedMode: 'tls',
                          engine: 'turn',
                          cipher: 'AES-128-GCM',
                          packetLossPct: 0.1,
                          uplinkKbps: 650,
                          downlinkKbps: 1300,
                        ),
                      ),
                      child: const Text('Open Stats'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open Security'));
    await tester.pumpAndSettle();
    expect(find.text('0110-0EBF-5978-7426'), findsOneWidget);
    expect(find.textContaining('AES-128-GCM'), findsOneWidget);
    await tester.runAsync(() => _saveRepaintBoundary(diagKey, 'flutter_p3_security_stats.png'));
  });

  testWidgets('ScreenPickerModal switches tabs, quality presets, and returns pick', (tester) async {
    tester.view.physicalSize = const Size(920, 600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    ScreenPickerResult? picked;
    final key = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: RepaintBoundary(
          key: key,
          child: Scaffold(
            backgroundColor: const Color(0xFF0A0D12),
            body: Center(
              child: ScreenPickerModalCard(
                sources: _sampleSources(),
                initialQuality: 'high',
                onPick: (r) => picked = r,
                onClose: () {},
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('1440p · 60fps · 4.5 Mbps'), findsOneWidget);
    await tester.tap(find.text('Windows'));
    await tester.pumpAndSettle();
    expect(find.text('Shielded'), findsOneWidget);
    await tester.runAsync(() => _saveRepaintBoundary(key, 'flutter_p4_screen_picker.png'));

    await tester.tap(find.text('Low'));
    await tester.pumpAndSettle();
    expect(find.text('720p · 15fps · 800 kbps'), findsOneWidget);
    await tester.tap(find.text('VS Code — SezarMeet'));
    await tester.pumpAndSettle();
    expect(picked, isNull);
    await tester.tap(find.text('Start Sharing'));
    await tester.pumpAndSettle();
    expect(picked, isNotNull);
    expect(picked!.quality, 'low');
    expect(picked!.source.id, 'window:10');
    expect(picked!.includeAudio, true);
  });

  testWidgets('Mirror Shield renders brand veil, quick chips, and Peek preview', (tester) async {
    tester.view.physicalSize = const Size(1280, 720);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final key = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        theme: SezarTheme.dark(),
        home: RepaintBoundary(
          key: key,
          child: RoomScreen(
            session: const RoomSessionConfig(
              roomId: 'design-review',
              displayName: 'Alice',
              serverUrl: 'https://webinar.example.com',
              engine: 'livekit',
              transportMode: 'auto',
              roomKey: 'test-room-key-123456',
              e2eeKeySize: 256,
              sasCode: '0110-0EBF-5978-7426',
              localIdentity: 'p0',
              isHost: true,
              initialMirrorShield: 'brand',
            ),
            themeMode: SezarThemeMode.dark,
            onThemeModeChanged: (_) {},
            onLeave: () {},
            initialParticipants: _samplePeers(3),
            initialScreenSharing: true,
            initialScreenShareSelf: true,
            initialScreenShareLabel: 'You are sharing · SezarMeet Native',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Peek preview'), findsOneWidget);
    expect(find.text('Mirror shield:'), findsOneWidget);
    await tester.runAsync(() => _saveRepaintBoundary(key, 'flutter_p4_mirror_shield.png'));

    await tester.tap(find.text('Peek preview'));
    await tester.pumpAndSettle();
    expect(find.text('Peek preview'), findsNothing);
  });

  test('Dart FFI calls Phase 3/4 Rust core commands over sezarmeet_core', () async {
    final soPath = _findCoreLib();
    expect(soPath, isNotNull, reason: 'sezarmeet_core library must be built (debug or release)');
    final bridge = SezarCoreBridge.open(overridePath: soPath!);

    final q = await bridge.call('media.set_screen_quality', {'quality': 'high'});
    expect(q['ok'], true);
    expect(q['data']['preset']['width'], 2560);
    expect(q['data']['preset']['frameRate'], 60);

    final ms = await bridge.call('media.set_mirror_shield', {'mode': 'brand'});
    expect(ms['ok'], true);
    expect(ms['data']['mode'], 'brand');

    final lb = await bridge.call('media.loopback_status');
    expect(lb['ok'], true);
    expect(
      lb['data']['backend'],
      Platform.isWindows ? 'wasapi-process-loopback' : 'pipewire-pulse',
    );

    final st = await bridge.call('media.stats');
    expect(st['ok'], true);
    expect(st['data']['cipher'], anyOf('AES-128-GCM', 'AES-256-GCM'));

    bridge.dispose();
  });
}
