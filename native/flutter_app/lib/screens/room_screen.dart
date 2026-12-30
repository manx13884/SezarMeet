import 'dart:async';
import 'dart:convert';
import 'dart:ui' as ui;
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import '../chess/chess_board_panel.dart';
import '../clock/analog_clock.dart';
import '../core/sezar_core_bridge.dart';
import '../core/sezar_sfx.dart';
import '../core/sezar_window_channel.dart';
import '../modals/room_diagnostics_modals.dart';
import '../modals/room_modals.dart';
import '../modals/screen_picker_modal.dart';
import '../modals/settings_modal.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';
import '../whiteboard/inkzero_engine.dart';
import '../whiteboard/inkzero_panel.dart';
import '../widgets/sezar_controls.dart';
import '../widgets/sezar_extra_controls.dart';
import '../widgets/sezar_icon.dart';
import '../widgets/sezar_titlebar.dart';
import '../widgets/sezar_toast.dart';
import '../widgets/sezar_video_view.dart';
import '../widgets/video_surface.dart';
import 'chat_drawer.dart';

class RoomParticipant {
  final String identity;
  final String name;
  final String role;
  final bool isLocal;
  final bool micMuted;
  final bool camOn;
  final bool speaking;
  final bool handRaised;
  final bool e2eeError;
  final int? videoTextureId;
  final String? avatarBase64;

  const RoomParticipant({
    required this.identity,
    required this.name,
    this.role = 'guest',
    this.isLocal = false,
    this.micMuted = false,
    this.camOn = false,
    this.speaking = false,
    this.handRaised = false,
    this.e2eeError = false,
    this.videoTextureId,
    this.avatarBase64,
  });

  RoomParticipant copyWith({
    String? name,
    String? role,
    bool? micMuted,
    bool? camOn,
    bool? speaking,
    bool? handRaised,
    bool? e2eeError,
    int? videoTextureId,
    String? avatarBase64,
  }) =>
      RoomParticipant(
        identity: identity,
        name: name ?? this.name,
        role: role ?? this.role,
        isLocal: isLocal,
        micMuted: micMuted ?? this.micMuted,
        camOn: camOn ?? this.camOn,
        speaking: speaking ?? this.speaking,
        handRaised: handRaised ?? this.handRaised,
        e2eeError: e2eeError ?? this.e2eeError,
        videoTextureId: videoTextureId ?? this.videoTextureId,
        avatarBase64: avatarBase64 ?? this.avatarBase64,
      );
}

class RoomSessionConfig {
  final String roomId;
  final String displayName;
  final String serverUrl;
  final String engine; // 'livekit' | 'turn' | 'p2p'
  final String transportMode; // 'auto' | 'tcp' | 'tls'
  final String roomKey;
  final int e2eeKeySize;
  final String sasCode;
  final String localIdentity;
  final bool isHost;
  final bool locked;
  final int maxParticipants;
  final bool initialMicOn;
  final bool initialCamOn;
  final String initialScreenQuality;
  final String initialMirrorShield;
  final String initialMicId;
  final String initialCamId;
  final String initialSpeakerId;
  final List<Map<String, dynamic>> initialDevices;
  final bool signedIn;
  final List<HubPeer> availablePeers;

  const RoomSessionConfig({
    required this.roomId,
    required this.displayName,
    required this.serverUrl,
    required this.engine,
    required this.transportMode,
    required this.roomKey,
    this.e2eeKeySize = 256,
    this.sasCode = '---- ---- ---- ----',
    this.localIdentity = 'local',
    this.isHost = false,
    this.locked = false,
    this.maxParticipants = 10,
    this.initialMicOn = true,
    this.initialCamOn = false,
    this.initialScreenQuality = 'medium',
    this.initialMirrorShield = 'blur',
    this.initialMicId = 'default',
    this.initialCamId = 'default',
    this.initialSpeakerId = 'default',
    this.initialDevices = const [],
    this.signedIn = false,
    this.availablePeers = const [],
  });
}

class _FloatingReaction {
  final int id;
  final String emoji;
  final String sender;
  final double leftFrac;
  _FloatingReaction(this.id, this.emoji, this.sender, this.leftFrac);
}

/// Exact 1:1 port of `#room-screen` (`v2_room.png` + `desktop/src/renderer/index.html`)
/// with 10-peer responsive grid, Mirror Shield (`off`/`blur`/`brand`), categorized dock
/// device popovers, InkZero whiteboard slot, 6-style analog clock, and dual-engine controls.
class RoomScreen extends StatefulWidget {
  final RoomSessionConfig session;
  final SezarThemeMode themeMode;
  final ValueChanged<SezarThemeMode> onThemeModeChanged;
  final SezarCoreBridge? bridge;
  final VoidCallback onLeave;

  // Optional injected preview state for offline visual inspection / golden tests.
  final List<RoomParticipant>? initialParticipants;
  final bool initialScreenSharing;
  final bool initialScreenShareSelf;
  final String initialScreenShareLabel;
  final bool initialShowMirrorVeil;
  final bool initialWhiteboardOpen;
  final bool initialClockOpen;
  final bool initialParticipantsDrawer;
  final bool initialChatDrawer;
  final RoomStatsData? initialStats;
  final String? initialNetworkError;
  final String? initialE2eeError;

  const RoomScreen({
    super.key,
    required this.session,
    required this.themeMode,
    required this.onThemeModeChanged,
    required this.onLeave,
    this.bridge,
    this.initialParticipants,
    this.initialScreenSharing = false,
    this.initialScreenShareSelf = false,
    this.initialScreenShareLabel = 'Screen share',
    this.initialShowMirrorVeil = false,
    this.initialWhiteboardOpen = false,
    this.initialClockOpen = false,
    this.initialParticipantsDrawer = false,
    this.initialChatDrawer = false,
    this.initialStats,
    this.initialNetworkError,
    this.initialE2eeError,
  });

  @override
  State<RoomScreen> createState() => _RoomScreenState();
}

class _RoomScreenState extends State<RoomScreen> {
  late SezarCoreBridge _bridge;
  StreamSubscription<Map<String, dynamic>>? _evSub;
  Timer? _clockTimer;
  Timer? _statsTimer;
  int _elapsedSec = 0;

  late List<RoomParticipant> _participants;
  String? _pinnedIdentity;
  late bool _micOn;
  late bool _camOn;
  late bool _screenSharing;
  late bool _screenShareSelf;
  late String _screenShareLabel;
  String _screenShareIdentity = '';
  bool _desktopAudioOn = false;
  double _desktopAudioVol = 1.0;
  late String _screenQuality;
  late String _mirrorShield; // 'off' | 'blur' | 'brand'
  bool _peekPreview = false;
  bool _osExclude = false;
  late bool _showSelfShareVeil;
  late bool _locked;
  bool _handRaised = false;
  late bool _whiteboardOpen;
  bool _chessOpen = false;
  late bool _clockOpen;
  Offset _clockPos = const Offset(20, 56);
  double _clockSize = 164;
  String _clockModel = 'vintage';
  late bool _participantsDrawerOpen;
  late bool _chatDrawerOpen;
  bool _reactSfx = true;
  int _unreadChat = 0;
  String? _openPopover; // 'mic' | 'cam' | 'screen' | 'react' | null

  bool _pttActive = false;
  bool _chessActive = false;
  String _selectedMic = 'default';
  String _selectedSpeaker = 'default';
  String _selectedCam = 'default';
  List<Map<String, dynamic>> _devices = const [];

  late RoomStatsData _stats;
  String? _e2eeAlert;
  String? _networkAlert;
  final List<_FloatingReaction> _reactions = [];
  int _reactSeq = 0;
  final List<RoomChatMessage> _chatMessages = [];
  final Set<String> _typingNames = {};
  final InkZeroController _inkCtrl = InkZeroController();
  final GlobalKey<InkZeroWhiteboardPanelState> _wbKey = GlobalKey<InkZeroWhiteboardPanelState>();
  final GlobalKey<ChessBoardPanelState> _chessKey = GlobalKey<ChessBoardPanelState>();

  bool get _isPreviewOnly => widget.initialParticipants != null;

  String get _shortSas {
    final clean = widget.session.sasCode.replaceAll('-', '').trim();
    if (clean.length >= 4) return clean.substring(0, 4);
    return '----';
  }

  String get _formattedTimer {
    final m = (_elapsedSec ~/ 60).toString().padLeft(2, '0');
    final s = (_elapsedSec % 60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  @override
  void initState() {
    super.initState();
    _bridge = widget.bridge ?? SezarCoreBridge.open();
    _micOn = widget.session.initialMicOn;
    _camOn = widget.session.initialCamOn;
    _selectedMic = widget.session.initialMicId;
    _selectedCam = widget.session.initialCamId;
    _selectedSpeaker = widget.session.initialSpeakerId;
    _devices = List.of(widget.session.initialDevices);
    _screenSharing = widget.initialScreenSharing;
    _screenShareSelf = widget.initialScreenShareSelf;
    _screenShareLabel = widget.initialScreenShareLabel;
    _screenQuality = widget.session.initialScreenQuality;
    _mirrorShield = widget.session.initialMirrorShield;
    _showSelfShareVeil = widget.initialShowMirrorVeil;
    _locked = widget.session.locked;
    _whiteboardOpen = widget.initialWhiteboardOpen;
    _clockOpen = widget.initialClockOpen;
    _participantsDrawerOpen = widget.initialParticipantsDrawer;
    _chatDrawerOpen = widget.initialChatDrawer;
    _e2eeAlert = widget.initialE2eeError;
    _networkAlert = widget.initialNetworkError;

    _participants = widget.initialParticipants != null
        ? List.of(widget.initialParticipants!)
        : [
            RoomParticipant(
              identity: widget.session.localIdentity,
              name: widget.session.displayName,
              role: widget.session.isHost ? 'host' : 'guest',
              isLocal: true,
              micMuted: !_micOn,
              camOn: _camOn,
            ),
          ];

    _stats = widget.initialStats ??
        RoomStatsData(
          transportLabel: widget.session.engine == 'p2p'
              ? 'P2P Direct'
              : widget.session.engine == 'turn'
                  ? 'TURN ${widget.session.transportMode.toUpperCase()}'
                  : 'LiveKit ${widget.session.transportMode.toUpperCase()}',
          selectedMode: widget.session.transportMode,
          engine: widget.session.engine,
          cipher: widget.session.e2eeKeySize == 128 ? 'AES-128-GCM' : 'AES-256-GCM',
        );

    HardwareKeyboard.instance.addHandler(_handlePttKey);
    SezarWindowChannel.ensureInitialized();
    SezarWindowChannel.onGlobalShortcut = _handleOsShortcut;
    SezarWindowChannel.onTrayAction = _handleOsShortcut;

    if (!_isPreviewOnly) {
      _clockTimer = Timer.periodic(const Duration(seconds: 1), (_) {
        if (mounted) setState(() => _elapsedSec += 1);
      });
      if (_bridge.isAvailable) {
        _evSub = _bridge.events.listen(_handleEvent);
        _loadDevices();
        _statsTimer = Timer.periodic(const Duration(seconds: 4), (_) => _pollStats());
        _pollStats();
      }
    }
  }

  void _handleOsShortcut(String action) {
    if (!mounted) return;
    if (action == 'toggleMic') {
      _toggleMic();
    } else if (action == 'toggleCam') {
      _toggleCam();
    }
  }

  bool _handlePttKey(KeyEvent event) {
    if (!mounted || event.physicalKey != PhysicalKeyboardKey.space) return false;
    // Do not intercept Space when typing in a TextField or when Whiteboard has focus
    if (_whiteboardOpen) return false;
    final primaryFocus = FocusManager.instance.primaryFocus;
    if (primaryFocus?.context?.findAncestorWidgetOfExactType<EditableText>() != null ||
        primaryFocus?.context?.widget is EditableText) {
      return false;
    }
    if (event is KeyDownEvent && !_micOn && !_pttActive) {
      _pttActive = true;
      _toggleMic();
      return true;
    }
    if (event is KeyUpEvent && _pttActive) {
      _pttActive = false;
      if (_micOn) _toggleMic();
      return true;
    }
    return false;
  }

  @override
  void dispose() {
    if (SezarWindowChannel.onGlobalShortcut == _handleOsShortcut) {
      SezarWindowChannel.onGlobalShortcut = null;
    }
    if (SezarWindowChannel.onTrayAction == _handleOsShortcut) {
      SezarWindowChannel.onTrayAction = null;
    }
    HardwareKeyboard.instance.removeHandler(_handlePttKey);
    _evSub?.cancel();
    _clockTimer?.cancel();
    _statsTimer?.cancel();
    _inkCtrl.dispose();
    super.dispose();
  }

  Future<List<Map<String, dynamic>>> _loadDevices() async {
    if (!_bridge.isAvailable) return _devices;
    final res = await _bridge.call('media.list_devices');
    if (!mounted || res['ok'] != true) return _devices;
    final raw = (res['data']['devices'] as List?) ?? const [];
    final list = raw.map((e) => (e as Map).cast<String, dynamic>()).toList();
    setState(() {
      _devices = list;
    });
    return list;
  }

  Future<void> _pollStats() async {
    final res = await _bridge.call('media.stats');
    if (!mounted || res['ok'] != true) return;
    setState(() {
      _stats = RoomStatsData.fromJson(
        (res['data'] as Map).cast<String, dynamic>(),
        keySize: widget.session.e2eeKeySize,
      );
    });
  }

  void _handleEvent(Map<String, dynamic> ev) {
    if (!mounted) return;
    final t = ev['t']?.toString() ?? '';
    switch (t) {
      case 'media:participantJoined':
        final id = ev['identity']?.toString() ?? '';
        if (id.isEmpty || _participants.any((p) => p.identity == id)) return;
        setState(() {
          _participants = [
            ..._participants,
            RoomParticipant(
              identity: id,
              name: ev['name']?.toString() ?? 'Participant',
              role: ev['role']?.toString() ?? 'guest',
            ),
          ];
        });
      case 'media:participantLeft':
        final id = ev['identity']?.toString() ?? '';
        setState(() {
          _participants = _participants.where((p) => p.identity != id).toList();
          if (_pinnedIdentity == id) _pinnedIdentity = null;
        });
      case 'media:trackStateChanged':
        final id = ev['identity']?.toString() ?? '';
        final src = ev['source']?.toString() ?? '';
        final muted = ev['muted'] == true;
        final active = ev['active'] == true;
        setState(() {
          if (src == 'screen_share' && id != widget.session.localIdentity) {
            _screenSharing = active && !muted;
            _screenShareSelf = false;
            _screenShareIdentity = _screenSharing ? id : '';
            final peer = _participants.where((p) => p.identity == id).firstOrNull;
            _screenShareLabel = '${peer?.name ?? 'Participant'} is sharing';
          } else {
            _participants = _participants.map((p) {
              if (p.identity != id) return p;
              if (src == 'microphone') return p.copyWith(micMuted: muted);
              if (src == 'camera') return p.copyWith(camOn: active && !muted);
              return p;
            }).toList();
          }
        });
      case 'media:activeSpeakersChanged':
        final ids = ((ev['identities'] as List?) ?? const []).map((e) => e.toString()).toSet();
        setState(() {
          _participants = _participants
              .map((p) => p.copyWith(speaking: ids.contains(p.identity)))
              .toList();
        });
      case 'media:e2eeError':
        final pid = ev['participant']?.toString() ?? '';
        setState(() {
          _e2eeAlert = 'E2EE decryption failed: a participant may be using a different key.';
          _participants = _participants
              .map((p) => p.identity == pid ? p.copyWith(e2eeError: true) : p)
              .toList();
        });
      case 'media:networkError':
        setState(() {
          _networkAlert = ev['message']?.toString() ?? 'Network protocol mismatch detected.';
        });
      case 'media:hostMuted':
        if (ev['muted'] == true && _micOn) _toggleMic();
        showSezarToast(context, 'Host muted your microphone.', kind: SezarToastKind.info);
      case 'media:kicked':
        showSezarToast(context, 'You were removed by the host.', kind: SezarToastKind.err);
        _leaveRoom();
      case 'media:roomClosed':
        final reason = ev['reason']?.toString() ?? 'closed';
        if (reason == 'last_two_hangup') {
          showSezarToast(context, 'The other participant ended the call.', kind: SezarToastKind.info);
        }
        _leaveRoom();
      case 'media:escalationRequested':
        final plan = (ev['plan'] as Map?)?.cast<String, dynamic>() ?? const {};
        final reason = plan['reason']?.toString() ?? 'Escalating to LiveKit SFU…';
        showSezarToast(context, reason, kind: SezarToastKind.ok);
      case 'media:dataReceived':
        final b64 = ev['payload_b64']?.toString() ?? ev['payloadBase64']?.toString() ?? '';
        final sender = ev['sender']?.toString() ?? 'Peer';
        if (b64.isNotEmpty) {
          try {
            final msg = jsonDecode(utf8.decode(base64Decode(b64)));
            if (msg is Map) {
              final kind = msg['t']?.toString() ?? msg['type']?.toString() ?? '';
              final senderName = msg['sender']?.toString() ?? sender;
              if (kind == 'chat') {
                final text = msg['text']?.toString() ?? '';
                if (text.isNotEmpty) {
                  setState(() {
                    _typingNames.remove(senderName);
                    _chatMessages.add(RoomChatMessage(
                      id: msg['id']?.toString() ?? 'm_${DateTime.now().microsecondsSinceEpoch}',
                      sender: senderName,
                      senderId: sender,
                      text: text,
                      ts: DateTime.now(),
                      self: false,
                    ));
                    if (!_chatDrawerOpen) _unreadChat += 1;
                  });
                  SezarSfx.play('chatPop');
                }
              } else if (kind == 'chat:edit') {
                final mid = msg['msgId']?.toString() ?? '';
                setState(() {
                  for (final m in _chatMessages) {
                    if (m.id == mid && !m.deleted) {
                      m.text = msg['text']?.toString() ?? m.text;
                      m.edited = true;
                    }
                  }
                });
              } else if (kind == 'chat:del') {
                final mid = msg['msgId']?.toString() ?? '';
                setState(() {
                  for (final m in _chatMessages) {
                    if (m.id == mid) {
                      m.deleted = true;
                      m.text = '';
                      m.reactions.clear();
                    }
                  }
                });
              } else if (kind == 'chat:react') {
                final mid = msg['msgId']?.toString() ?? '';
                final em = msg['emoji']?.toString() ?? '👍';
                setState(() {
                  for (final m in _chatMessages) {
                    if (m.id == mid && !m.deleted) {
                      final s = m.reactions.putIfAbsent(em, () => <String>{});
                      if (!s.remove(sender)) {
                        s.add(sender);
                        SezarSfx.play(em);
                      } else if (s.isEmpty) {
                        m.reactions.remove(em);
                      }
                    }
                  }
                });
              } else if (kind == 'chat:typing') {
                setState(() {
                  if (msg['active'] == true) {
                    _typingNames.add(senderName);
                  } else {
                    _typingNames.remove(senderName);
                  }
                });
              } else if (kind == 'react') {
                final em = msg['emoji']?.toString() ?? '👍';
                _spawnReaction(em, senderName);
                SezarSfx.play(em);
              } else if (kind == 'hand') {
                final raised = msg['raised'] == true;
                setState(() {
                  _participants = _participants
                      .map((p) => p.identity == sender ? p.copyWith(handRaised: raised) : p)
                      .toList();
                });
                if (raised) {
                  showSezarToast(context, '$senderName raised their hand.', kind: SezarToastKind.info);
                }
              } else if (kind.startsWith('wb:')) {
                _wbKey.currentState?.applyRemote(msg.cast<String, dynamic>(), sender);
              } else if (kind.startsWith('chess:')) {
                _chessKey.currentState?.applyRemote(msg.cast<String, dynamic>(), sender);
              }
            }
          } catch (_) {}
        }
    }
  }

  Future<void> _sendRoomWire(Map<String, dynamic> payload) async {
    if (_bridge.isAvailable && !_isPreviewOnly) {
      final bytes = utf8.encode(jsonEncode(payload));
      await _bridge.call('media.send_data', {'payloadBase64': base64Encode(bytes)});
    }
  }

  Future<void> _toggleMic() async {
    final next = !_micOn;
    setState(() {
      _micOn = next;
      _participants = _participants
          .map((p) => p.isLocal ? p.copyWith(micMuted: !next) : p)
          .toList();
    });
    if (_bridge.isAvailable && !_isPreviewOnly) {
      final res = await _bridge.call('media.set_mic', {'enabled': next});
      if (mounted && res['ok'] != true) {
        setState(() {
          _micOn = !next;
          _participants = _participants
              .map((p) => p.isLocal ? p.copyWith(micMuted: next) : p)
              .toList();
        });
        showSezarToast(context, res['error']?.toString() ?? 'Microphone toggle failed.', kind: SezarToastKind.err);
      }
    }
  }

  Future<void> _toggleCam() async {
    final next = !_camOn;
    setState(() {
      _camOn = next;
      _participants = _participants
          .map((p) => p.isLocal ? p.copyWith(camOn: next) : p)
          .toList();
    });
    if (_bridge.isAvailable && !_isPreviewOnly) {
      final res = await _bridge.call('media.set_cam', {'enabled': next});
      if (mounted && res['ok'] != true) {
        setState(() {
          _camOn = !next;
          _participants = _participants
              .map((p) => p.isLocal ? p.copyWith(camOn: !next) : p)
              .toList();
        });
        showSezarToast(context, res['error']?.toString() ?? 'Camera toggle failed.', kind: SezarToastKind.err);
      }
    }
  }

  Future<void> _openScreenPickerOrStop() async {
    if (_screenSharing && _screenShareSelf) {
      setState(() {
        _screenSharing = false;
        _screenShareSelf = false;
        _showSelfShareVeil = false;
        _peekPreview = false;
      });
      if (_bridge.isAvailable && !_isPreviewOnly) {
        await _bridge.call('media.set_screen_share', {'enabled': false});
      }
      return;
    }

    List<CaptureSourceItem> sources = const [];
    if (_bridge.isAvailable && !_isPreviewOnly) {
      final res = await _bridge.call('media.list_capture_sources');
      if (res['ok'] == true) {
        final raw = (res['data']['sources'] as List?) ?? const [];
        sources = raw
            .map((e) => CaptureSourceItem.fromJson((e as Map).cast<String, dynamic>()))
            .toList();
      }
    }
    if (!mounted) return;
    final picked = await showScreenPickerModal(
      context,
      sources: sources,
      initialQuality: _screenQuality,
      initialIncludeAudio: true,
    );
    if (picked == null || !mounted) return;
    setState(() {
      _screenQuality = picked.quality;
      _screenSharing = true;
      _screenShareSelf = true;
      _screenShareLabel = 'You are sharing · ${picked.source.name}';
      _peekPreview = false;
      _whiteboardOpen = false;
      _chessOpen = false;
    });
    if (_bridge.isAvailable && !_isPreviewOnly) {
      await _bridge.call('media.set_screen_share', {
        'enabled': true,
        'sourceId': picked.source.id,
        'quality': picked.quality,
        'includeAudio': picked.includeAudio,
      });
    }
  }

  Future<void> _toggleDesktopAudio() async {
    final next = !_desktopAudioOn;
    setState(() => _desktopAudioOn = next);
    if (_bridge.isAvailable && !_isPreviewOnly) {
      await _bridge.call('media.set_desktop_audio', {
        'enabled': next,
        'volume': _desktopAudioVol,
      });
      if (next) {
        final status = await _bridge.call('media.loopback_status');
        if (mounted && status['ok'] == true) {
          final detail = status['data']['detail']?.toString() ?? 'Desktop audio active.';
          showSezarToast(context, detail, kind: SezarToastKind.ok);
        }
      }
    }
  }

  Future<void> _setScreenQuality(String q) async {
    setState(() => _screenQuality = q);
    if (_bridge.isAvailable && !_isPreviewOnly) {
      await _bridge.call('media.set_screen_quality', {'quality': q});
    }
  }

  Future<void> _setMirrorShield(String mode) async {
    setState(() {
      _mirrorShield = mode;
      _peekPreview = false;
    });
    if (_bridge.isAvailable && !_isPreviewOnly) {
      await _bridge.call('media.set_mirror_shield', {'mode': mode});
    }
  }

  Future<void> _toggleOsExclude() async {
    final next = !_osExclude;
    setState(() => _osExclude = next);
    final applied = await VideoSurfaceController.setDisplayAffinity(next);
    if (!mounted) return;
    showSezarToast(
      context,
      applied
          ? (next ? 'Window excluded from OS capture.' : 'OS capture exclusion disabled.')
          : 'OS-level exclusion active on Windows 10 2004+.',
      kind: SezarToastKind.info,
    );
  }

  void _spawnReaction(String emoji, String sender) {
    final id = ++_reactSeq;
    final left = 0.15 + ((id * 17) % 70) / 100.0;
    setState(() => _reactions.add(_FloatingReaction(id, emoji, sender, left)));
    Future.delayed(const Duration(milliseconds: 2600), () {
      if (mounted) {
        setState(() => _reactions.removeWhere((r) => r.id == id));
      }
    });
  }

  Future<void> _sendReaction(String emoji) async {
    setState(() => _openPopover = null);
    _spawnReaction(emoji, widget.session.displayName);
    SezarSfx.play(emoji);
    await _sendRoomWire({
      'type': 'react',
      'emoji': emoji,
      'sender': widget.session.displayName,
    });
  }

  Future<void> _leaveRoom() async {
    SezarSfx.play('callEnd');
    if (_bridge.isAvailable && !_isPreviewOnly) {
      await _bridge.call('media.disconnect');
    }
    widget.onLeave();
  }

  Future<void> _switchTransport(String nextTransport) async {
    if (!_bridge.isAvailable || _isPreviewOnly) return;
    final res = await _bridge.call('media.connect', {
      'room': widget.session.roomId,
      'name': widget.session.displayName,
      'engine': widget.session.engine,
      'transportMode': nextTransport,
      'passphrase': widget.session.roomKey,
      'mic': _micOn,
      'cam': _camOn,
      'micDeviceId': _selectedMic,
      'speakerDeviceId': _selectedSpeaker,
      'camDeviceId': _selectedCam,
    });
    if (!mounted) return;
    if (res['ok'] != true) {
      showSezarToast(context, res['error']?.toString() ?? 'Protocol switch failed.', kind: SezarToastKind.err);
      return;
    }
    setState(() => _networkAlert = null);
    showSezarToast(context, 'Reconnected via ${nextTransport.toUpperCase()}.', kind: SezarToastKind.ok);
    _pollStats();
  }

  void _openSettings() {
    showSettingsModal(
      context,
      initial: SezarAppSettings(
        serverUrl: widget.session.serverUrl,
        themeMode: widget.themeMode,
        transportOverride: widget.session.transportMode,
        defaultTransport: widget.session.transportMode,
        screenQuality: _screenQuality,
        mirrorShield: _mirrorShield,
        selectedMic: _selectedMic,
        selectedCam: _selectedCam,
        selectedSpeaker: _selectedSpeaker,
        osExcludeCapture: _osExclude,
        sfxEnabled: _reactSfx,
      ),
      devices: _devices,
      onRefreshDevices: _bridge.isAvailable ? _loadDevices : null,
      signedIn: widget.session.signedIn,
      onSave: (next) async {
        widget.onThemeModeChanged(next.themeMode);
        if (next.screenQuality != _screenQuality) _setScreenQuality(next.screenQuality);
        if (next.mirrorShield != _mirrorShield) _setMirrorShield(next.mirrorShield);
        if (next.selectedMic != _selectedMic && _bridge.isAvailable && !_isPreviewOnly) {
          await _bridge.call('media.set_audio_device', {'kind': 'input', 'deviceId': next.selectedMic});
        }
        if (next.selectedSpeaker != _selectedSpeaker && _bridge.isAvailable && !_isPreviewOnly) {
          await _bridge.call('media.set_audio_device', {'kind': 'output', 'deviceId': next.selectedSpeaker});
        }
        if (next.selectedCam != _selectedCam && _bridge.isAvailable && !_isPreviewOnly) {
          await _bridge.call('media.set_cam_device', {'deviceId': next.selectedCam});
        }
        if (next.osExcludeCapture != _osExclude && !_isPreviewOnly) {
          await SezarWindowChannel.setDisplayAffinity(next.osExcludeCapture);
        }
        setState(() {
          _selectedMic = next.selectedMic;
          _selectedCam = next.selectedCam;
          _selectedSpeaker = next.selectedSpeaker;
          _osExclude = next.osExcludeCapture;
          _reactSfx = next.sfxEnabled;
        });
        SezarSfx.enabled = next.sfxEnabled;
        if (_bridge.isAvailable && !_isPreviewOnly) {
          await _bridge.call('prefs.set', {
            'prefs': {
              'screenQuality': next.screenQuality,
              'mirrorShield': next.mirrorShield,
              'selectedMic': next.selectedMic,
              'selectedCam': next.selectedCam,
              'selectedSpeaker': next.selectedSpeaker,
              'sfxEnabled': next.sfxEnabled,
              'osExcludeCapture': next.osExcludeCapture,
            },
          });
        }
        if (next.transportOverride.isNotEmpty && next.transportOverride != widget.session.transportMode) {
          await _switchTransport(next.transportOverride);
        }
      },
    );
  }

  Future<void> _openAddPeopleModal() async {
    var peers = List<HubPeer>.of(widget.session.availablePeers);
    if (_bridge.isAvailable && !_isPreviewOnly) {
      final res = await _bridge.call('dm.peers');
      if (res['ok'] == true) {
        final raw = (res['data']['peers'] as List?) ?? const [];
        peers = raw.map((e) {
          final m = (e as Map).cast<String, dynamic>();
          return HubPeer(
            id: m['id']?.toString() ?? '',
            username: m['username']?.toString() ?? '',
            displayName: m['displayName']?.toString() ?? '',
            online: m['online'] == true,
            pubKeyJwk: (m['pubKeyJwk'] as Map?)?.cast<String, dynamic>(),
          );
        }).toList();
      }
    }
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      barrierColor: const Color(0xBD05080C),
      builder: (ctx) {
        final c = SezarColors.of(ctx);
        return Center(
          child: SezarModalShell(
            title: 'Add Teammate to Call',
            maxWidth: 420,
            onClose: () => Navigator.of(ctx).pop(),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  'Rings the teammate directly on ${widget.session.engine.toUpperCase()} and shares this room\'s E2EE key.',
                  style: TextStyle(color: c.textMuted, fontSize: 11.2),
                ),
                const SizedBox(height: 10),
                if (peers.isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 14),
                    child: Center(child: Text('No teammates registered.', style: TextStyle(color: c.textDim, fontSize: 11.5))),
                  )
                else
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxHeight: 240),
                    child: ListView.separated(
                      shrinkWrap: true,
                      itemCount: peers.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 6),
                      itemBuilder: (_, i) {
                        final p = peers[i];
                        return Container(
                          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 7),
                          decoration: BoxDecoration(
                            color: c.bgElevated,
                            borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                            border: Border.all(color: c.borderSubtle),
                          ),
                          child: Row(
                            children: [
                              SezarAvatar(displayName: p.displayName, size: 28, online: p.online),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(p.displayName, overflow: TextOverflow.ellipsis, style: TextStyle(color: c.text, fontSize: 12.0, fontWeight: FontWeight.w600)),
                                    Text(
                                      p.online ? '@${p.username} · online' : '@${p.username} · offline',
                                      style: TextStyle(color: p.online ? c.onlineRing : c.textDim, fontSize: 10.2),
                                    ),
                                  ],
                                ),
                              ),
                              SezarButton(
                                compact: true,
                                variant: SezarButtonVariant.primary,
                                onPressed: () async {
                                  if (_bridge.isAvailable && !_isPreviewOnly) {
                                    final rr = await _bridge.call('calls.ring', {
                                      'calleeId': p.id,
                                      'room': widget.session.roomId,
                                      'roomKey': widget.session.roomKey,
                                      'engine': widget.session.engine,
                                      'transportMode': widget.session.transportMode,
                                      'video': _camOn,
                                      if (p.pubKeyJwk != null) 'peerPubJwk': p.pubKeyJwk,
                                    });
                                    if (!mounted) return;
                                    if (rr['ok'] == true) {
                                      showSezarToast(context, 'Ringing ${p.displayName} into #${widget.session.roomId}…', kind: SezarToastKind.ok);
                                    } else {
                                      showSezarToast(context, rr['error']?.toString() ?? 'Could not ring teammate.', kind: SezarToastKind.err);
                                    }
                                  } else {
                                    showSezarToast(context, 'Ringing ${p.displayName}…', kind: SezarToastKind.ok);
                                  }
                                  if (ctx.mounted) Navigator.of(ctx).pop();
                                },
                                child: const Text('Ring'),
                              ),
                            ],
                          ),
                        );
                      },
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final hasFocus = _screenSharing || _whiteboardOpen || _chessOpen;

    return Scaffold(
      backgroundColor: c.bgBase,
      body: Stack(
        children: [
          Column(
            children: [
              SezarTitleBar(
                brand: '${widget.session.roomId} · SezarMeet',
                onClose: () async {
                  if (_bridge.isAvailable && !_isPreviewOnly) {
                    await _bridge.call('media.disconnect');
                  }
                  await SezarWindowChannel.close();
                },
              ),
              _buildTopBar(c),
              if (_e2eeAlert != null)
                _buildAlertStrip(
                  c,
                  text: _e2eeAlert!,
                  warn: false,
                  onClose: () => setState(() => _e2eeAlert = null),
                ),
              if (_networkAlert != null)
                _buildAlertStrip(
                  c,
                  text: _networkAlert!,
                  warn: true,
                  actionLabel: 'Switch Protocol',
                  onAction: _openSettings,
                  onClose: () => setState(() => _networkAlert = null),
                ),
              Expanded(
                child: Row(
                  children: [
                    Expanded(
                      child: Stack(
                        children: [
                          GestureDetector(
                            behavior: HitTestBehavior.translucent,
                            onTap: _openPopover != null ? () => setState(() => _openPopover = null) : null,
                            child: Padding(
                              padding: const EdgeInsets.all(7),
                              child: hasFocus ? _buildFocusLayout(c) : _buildGridLayout(c),
                            ),
                          ),
                          // Floating reaction bursts
                          IgnorePointer(
                            child: LayoutBuilder(
                              builder: (ctx, box) => Stack(
                                children: [
                                  for (final r in _reactions)
                                    Positioned(
                                      left: box.maxWidth * r.leftFrac,
                                      bottom: 24,
                                      child: Container(
                                        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                                        decoration: BoxDecoration(
                                          color: c.bgPanel.withValues(alpha: 0.9),
                                          borderRadius: BorderRadius.circular(999),
                                          border: Border.all(color: c.border),
                                        ),
                                        child: Row(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            Text(r.emoji, style: const TextStyle(fontSize: 14)),
                                            const SizedBox(width: 5),
                                            Text(r.sender, style: TextStyle(color: c.textMuted, fontSize: 11)),
                                          ],
                                        ),
                                      ),
                                    ),
                                ],
                              ),
                            ),
                          ),
                          if (_clockOpen)
                            Positioned(
                              left: _clockPos.dx,
                              top: _clockPos.dy,
                              child: SezarAnalogClock(
                                modelId: _clockModel,
                                size: _clockSize,
                                position: _clockPos,
                                onPositionChanged: (p) => setState(() => _clockPos = p),
                                onSizeChanged: (s) => setState(() => _clockSize = s),
                                onModelChanged: (m) => setState(() => _clockModel = m),
                                onClose: () => setState(() => _clockOpen = false),
                              ),
                            ),
                        ],
                      ),
                    ),
                    if (_participantsDrawerOpen) _buildParticipantsDrawer(c),
                    if (_chatDrawerOpen)
                      RoomChatDrawer(
                        messages: _chatMessages,
                        localId: widget.session.localIdentity,
                        localName: widget.session.displayName,
                        typingNames: _typingNames,
                        onSendWire: _sendRoomWire,
                        onClose: () => setState(() => _chatDrawerOpen = false),
                      ),
                  ],
                ),
              ),
              _buildDock(c),
            ],
          ),
          // Popover layer anchored above the dock
          if (_openPopover != null) _buildPopoverLayer(c),
          // Full-app anti-infinity-mirror privacy veil
          if (_showSelfShareVeil) _buildFullAppVeil(c),
        ],
      ),
    );
  }

  Widget _buildTopBar(SezarColors c) {
    return Container(
      height: 42,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: c.bgPanel,
        border: Border(bottom: BorderSide(color: c.border)),
      ),
      child: Row(
        children: [
          Expanded(
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 180),
                    child: Text(
                      widget.session.roomId,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(color: c.text, fontSize: 12.5, fontWeight: FontWeight.w600),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    _formattedTimer,
                    style: TextStyle(
                      color: c.textDim,
                      fontSize: 10.5,
                      fontFamilyFallback: SezarTheme.monoFallback,
                    ),
                  ),
                  const SizedBox(width: 6),
                  _pillBtn(
                    c,
                    onTap: () => setState(() {
                      _participantsDrawerOpen = !_participantsDrawerOpen;
                      if (_participantsDrawerOpen) _chatDrawerOpen = false;
                    }),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        SezarIcon('ui_15_participants-btn', size: 11, color: c.text),
                        const SizedBox(width: 4),
                        Text(
                          '${_participants.length} / ${widget.session.maxParticipants}',
                          style: TextStyle(color: c.text, fontSize: 11.0, fontWeight: FontWeight.w500),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 5),
                  _pillBtn(
                    c,
                    secure: true,
                    onTap: () => showSecurityModal(
                      context,
                      sasCode: widget.session.sasCode,
                      keySize: widget.session.e2eeKeySize,
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        SezarIcon('ui_16_e2ee-badge-btn', size: 11, color: c.accentText),
                        const SizedBox(width: 4),
                        Text('E2EE', style: TextStyle(color: c.accentText, fontSize: 11.0, fontWeight: FontWeight.w600)),
                        const SizedBox(width: 4),
                        Text(
                          _shortSas,
                          style: TextStyle(
                            color: c.accentText,
                            fontSize: 10.0,
                            fontFamilyFallback: SezarTheme.monoFallback,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (_desktopAudioOn) ...[
                    const SizedBox(width: 5),
                    Container(
                      height: 25,
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      decoration: BoxDecoration(
                        color: c.accentSoft,
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: c.accentBorder),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text('Audio', style: TextStyle(color: c.accentText, fontSize: 10.5, fontWeight: FontWeight.w600)),
                          const SizedBox(width: 6),
                          SizedBox(
                            width: 56,
                            child: SezarRange(
                              value: _desktopAudioVol * 100,
                              min: 0,
                              max: 100,
                              onChanged: (v) async {
                                setState(() => _desktopAudioVol = v / 100.0);
                                if (_bridge.isAvailable && !_isPreviewOnly) {
                                  await _bridge.call('media.set_desktop_audio', {
                                    'enabled': true,
                                    'volume': _desktopAudioVol,
                                  });
                                }
                              },
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
          const SizedBox(width: 8),
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              _pillBtn(
                c,
                onTap: () => showStatsModal(context, stats: _stats),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      _stats.rttMs != null ? '${_stats.rttMs} ms' : '-- ms',
                      style: TextStyle(
                        color: c.text,
                        fontSize: 10.2,
                        fontFamilyFallback: SezarTheme.monoFallback,
                      ),
                    ),
                    const SizedBox(width: 6),
                    Text(
                      _stats.transportLabel,
                      style: TextStyle(color: c.textMuted, fontSize: 10.5, fontWeight: FontWeight.w500),
                    ),
                  ],
                ),
              ),
              if (widget.session.isHost) ...[
                const SizedBox(width: 5),
                _pillBtn(
                  c,
                  warn: _locked,
                  onTap: () async {
                    final next = !_locked;
                    setState(() => _locked = next);
                    if (_bridge.isAvailable && !_isPreviewOnly) {
                      await _bridge.call('host.lock', {'locked': next});
                    }
                  },
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SezarIcon('wb_lock', size: 11, color: _locked ? c.warnText : c.textMuted),
                      const SizedBox(width: 4),
                      Text(
                        _locked ? 'Room: Locked' : 'Room: Open',
                        style: TextStyle(
                          color: _locked ? c.warnText : c.text,
                          fontSize: 11.0,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              if (widget.session.signedIn) ...[
                const SizedBox(width: 5),
                _pillBtn(
                  c,
                  onTap: _openAddPeopleModal,
                  child: Text('+ Add', style: TextStyle(color: c.accentText, fontSize: 11.0, fontWeight: FontWeight.w600)),
                ),
              ],
              const SizedBox(width: 5),
              _pillBtn(
                c,
                onTap: () => showRoomInviteModal(
                  context,
                  roomId: widget.session.roomId,
                  serverUrl: widget.session.serverUrl,
                  roomKey: widget.session.roomKey,
                  isHost: widget.session.isHost,
                  onCreateServerInvite: widget.session.isHost
                      ? (ttl) async {
                          final res = await _bridge.call('invites.create', {
                            'body': {
                              'room': widget.session.roomId,
                              'ttlHours': ttl,
                            },
                          });
                          if (res['ok'] != true) return null;
                          final data = res['data'];
                          if (data is Map && data['invite'] is Map) {
                            return data['invite']['token']?.toString();
                          }
                          return null;
                        }
                      : null,
                ),
                child: Text('Invite', style: TextStyle(color: c.text, fontSize: 11.0, fontWeight: FontWeight.w500)),
              ),
              const SizedBox(width: 5),
              _pillBtn(
                c,
                onTap: _openSettings,
                child: SezarIcon('ui_17_room-settings-btn', size: 12, color: c.text),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _pillBtn(
    SezarColors c, {
    required Widget child,
    required VoidCallback onTap,
    bool secure = false,
    bool warn = false,
  }) {
    final bg = secure ? c.accentSoft : (warn ? c.warnSoft : c.bgElevated);
    final br = secure ? c.accentBorder : (warn ? c.warn : c.border);
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          height: 25,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: br),
          ),
          alignment: Alignment.center,
          child: child,
        ),
      ),
    );
  }

  Widget _buildAlertStrip(
    SezarColors c, {
    required String text,
    required bool warn,
    String? actionLabel,
    VoidCallback? onAction,
    required VoidCallback onClose,
  }) {
    final fg = warn ? c.warnText : (c.isDark ? const Color(0xFFFECDD3) : c.dangerText);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        color: warn ? c.warnSoft : c.dangerSoft,
        border: Border(bottom: BorderSide(color: warn ? c.warn : c.danger)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(text, style: TextStyle(color: fg, fontSize: 11.5)),
          ),
          if (actionLabel != null && onAction != null) ...[
            const SizedBox(width: 10),
            GestureDetector(
              onTap: onAction,
              child: MouseRegion(
                cursor: SystemMouseCursors.click,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: c.bgPanel.withValues(alpha: 0.7),
                    borderRadius: BorderRadius.circular(5),
                    border: Border.all(color: warn ? c.warn : c.danger),
                  ),
                  child: Text(actionLabel, style: TextStyle(color: fg, fontSize: 10.5, fontWeight: FontWeight.w600)),
                ),
              ),
            ),
            const SizedBox(width: 10),
          ],
          GestureDetector(
            onTap: onClose,
            child: MouseRegion(
              cursor: SystemMouseCursors.click,
              child: Text('×', style: TextStyle(color: fg, fontSize: 16, fontWeight: FontWeight.w700)),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildGridLayout(SezarColors c) {
    if (_pinnedIdentity != null) {
      final pinned = _participants.where((p) => p.identity == _pinnedIdentity).firstOrNull;
      final rest = _participants.where((p) => p.identity != _pinnedIdentity).toList();
      if (pinned != null) {
        return Column(
          children: [
            Expanded(flex: 7, child: _buildTile(c, pinned, pinned: true)),
            if (rest.isNotEmpty) ...[
              const SizedBox(height: 7),
              Expanded(
                flex: 3,
                child: Row(
                  children: [
                    for (int i = 0; i < rest.length; i++) ...[
                      if (i > 0) const SizedBox(width: 7),
                      Expanded(child: _buildTile(c, rest[i])),
                    ],
                  ],
                ),
              ),
            ],
          ],
        );
      }
    }

    return LayoutBuilder(
      builder: (ctx, box) {
        final count = _participants.length;
        int cols = 1;
        int rows = 1;
        if (count == 2) {
          cols = 2;
          rows = 1;
        } else if (count <= 4) {
          cols = 2;
          rows = 2;
        } else if (count <= 6) {
          cols = box.maxWidth <= 720 ? 2 : 3;
          rows = (count / cols).ceil();
        } else if (count <= 9) {
          cols = box.maxWidth <= 720 ? 2 : 3;
          rows = (count / cols).ceil();
        } else {
          // Exact v4.0.0 10-peer breakpoints: 5x2 wide, 4x3 <=1080, 2-col <=720
          cols = box.maxWidth <= 720 ? 2 : (box.maxWidth <= 1080 ? 4 : 5);
          rows = (count / cols).ceil();
        }
        return Column(
          children: [
            for (int r = 0; r < rows; r++) ...[
              if (r > 0) const SizedBox(height: 7),
              Expanded(
                child: Row(
                  children: [
                    for (int col = 0; col < cols; col++) ...[
                      if (col > 0) const SizedBox(width: 7),
                      Expanded(
                        child: (r * cols + col) < count
                            ? _buildTile(c, _participants[r * cols + col])
                            : const SizedBox.shrink(),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ],
        );
      },
    );
  }

  Widget _buildFocusLayout(SezarColors c) {
    Widget focusContent;
    if (_screenSharing) {
      focusContent = _buildScreenSharePanel(c);
    } else if (_whiteboardOpen) {
      focusContent = InkZeroWhiteboardPanel(
        key: _wbKey,
        controller: _inkCtrl,
        bridge: _bridge,
        onBroadcast: _sendRoomWire,
        initialDarkCanvas: c.isDark,
        onClose: () => setState(() => _whiteboardOpen = false),
      );
    } else {
      focusContent = ChessBoardPanel(
        key: _chessKey,
        localId: widget.session.localIdentity,
        localName: widget.session.displayName,
        onSendWire: _sendRoomWire,
      );
    }

    return Row(
      children: [
        Expanded(child: focusContent),
        const SizedBox(width: 7),
        SizedBox(
          width: 186,
          child: ListView.separated(
            itemCount: _participants.length,
            separatorBuilder: (_, _) => const SizedBox(height: 7),
            itemBuilder: (_, i) => AspectRatio(
              aspectRatio: 16 / 10,
              child: _buildTile(c, _participants[i]),
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildScreenSharePanel(SezarColors c) {
    final shieldActive = _screenShareSelf && _mirrorShield != 'off' && !_peekPreview;
    return Container(
      decoration: BoxDecoration(
        color: const Color(0xFF05070A),
        borderRadius: BorderRadius.circular(SezarColors.radiusMd),
        border: Border.all(color: c.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Stack(
        fit: StackFit.expand,
        children: [
          Builder(
            builder: (_) {
              final fallback = VideoSurface(
                fit: BoxFit.contain,
                fallback: Container(
                  color: const Color(0xFF0B1018),
                  alignment: Alignment.center,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SezarIcon('ui_23_dock-screen-btn', size: 42, color: c.textDim),
                      const SizedBox(height: 10),
                      Text(
                        _screenShareLabel,
                        style: TextStyle(color: c.textMuted, fontSize: 12.5, fontWeight: FontWeight.w500),
                      ),
                    ],
                  ),
                ),
              );
              final sk = _screenShareSelf
                  ? 'local:screen_share'
                  : (_screenShareIdentity.isNotEmpty ? '$_screenShareIdentity:screen_share' : '');
              if (sk.isEmpty || !_bridge.hasVideoFrameApi || _isPreviewOnly) return fallback;
              return SezarVideoView(
                bridge: _bridge,
                streamKey: sk,
                fit: BoxFit.contain,
                placeholder: fallback,
              );
            },
          ),
          if (shieldActive)
            ClipRect(
              child: BackdropFilter(
                filter: ui.ImageFilter.blur(
                  sigmaX: _mirrorShield == 'blur' ? 18 : 8,
                  sigmaY: _mirrorShield == 'blur' ? 18 : 8,
                ),
                child: Container(
                  color: _mirrorShield == 'brand'
                      ? (c.isDark ? const Color(0xEB0B0F17) : const Color(0xF0F1F5F9))
                      : (c.isDark ? const Color(0xA60B0F17) : const Color(0xC2F1F5F9)),
                  alignment: Alignment.center,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 18),
                    decoration: BoxDecoration(
                      color: c.bgPanel.withValues(alpha: 0.92),
                      borderRadius: BorderRadius.circular(SezarColors.radiusLg),
                      border: Border.all(color: c.accentBorder),
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text.rich(
                          TextSpan(
                            style: TextStyle(color: c.text, fontSize: 24, fontWeight: FontWeight.w800),
                            children: [
                              const TextSpan(text: 'Sezar'),
                              TextSpan(text: 'MEET', style: TextStyle(color: c.accent)),
                            ],
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          _mirrorShield == 'blur'
                              ? 'Sharing your screen · Mirror shield active — Blur'
                              : 'Sharing your screen · Mirror shield active — SezarMeet',
                          style: TextStyle(color: c.textMuted, fontSize: 11.5),
                        ),
                        const SizedBox(height: 12),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            SezarButton(
                              compact: true,
                              onPressed: () => setState(() => _peekPreview = true),
                              child: const Text('Peek preview'),
                            ),
                            const SizedBox(width: 8),
                            SezarButton(
                              compact: true,
                              variant: SezarButtonVariant.danger,
                              onPressed: _openScreenPickerOrStop,
                              child: const Text('Stop Sharing'),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          // Top label + self quick chips
          Positioned(
            top: 8,
            left: 8,
            right: 8,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                      decoration: BoxDecoration(
                        color: const Color(0xD60C0F14),
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: c.border),
                      ),
                      child: Text(
                        _screenShareLabel,
                        style: const TextStyle(color: Colors.white, fontSize: 10.5, fontWeight: FontWeight.w500),
                      ),
                    ),
                    if (_screenShareSelf) ...[
                      const SizedBox(width: 6),
                      MouseRegion(
                        cursor: SystemMouseCursors.click,
                        child: GestureDetector(
                          onTap: _openScreenPickerOrStop,
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                            decoration: BoxDecoration(
                              color: c.danger,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: const Text(
                              'Stop Sharing',
                              style: TextStyle(color: Colors.white, fontSize: 10.2, fontWeight: FontWeight.w700),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
                if (_screenShareSelf)
                  Container(
                    padding: const EdgeInsets.all(2),
                    decoration: BoxDecoration(
                      color: const Color(0xE60C0F14),
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(color: c.border),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Padding(
                          padding: const EdgeInsets.only(left: 7, right: 4),
                          child: Text('Mirror shield:', style: TextStyle(color: c.textMuted, fontSize: 10.0, fontWeight: FontWeight.w600)),
                        ),
                        for (final chip in [('off', 'Off'), ('blur', 'Blur'), ('brand', 'SezarMeet')])
                          GestureDetector(
                            onTap: () => _setMirrorShield(chip.$1),
                            child: MouseRegion(
                              cursor: SystemMouseCursors.click,
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                decoration: BoxDecoration(
                                  color: _mirrorShield == chip.$1 ? c.accent : Colors.transparent,
                                  borderRadius: BorderRadius.circular(999),
                                ),
                                child: Text(
                                  chip.$2,
                                  style: TextStyle(
                                    color: _mirrorShield == chip.$1 ? c.accentOn : c.textMuted,
                                    fontSize: 10.0,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildTile(SezarColors c, RoomParticipant p, {bool pinned = false}) {
    return _RoomParticipantTile(
      c: c,
      p: p,
      pinned: pinned,
      bridge: _bridge,
      live: !_isPreviewOnly,
      onTogglePin: () => setState(() => _pinnedIdentity = pinned ? null : p.identity),
    );
  }

  Widget _buildParticipantsDrawer(SezarColors c) {
    return Container(
      width: 278,
      decoration: BoxDecoration(
        color: c.bgPanel,
        border: Border(left: BorderSide(color: c.border)),
      ),
      child: Column(
        children: [
          Container(
            height: 36,
            padding: const EdgeInsets.symmetric(horizontal: 10),
            decoration: BoxDecoration(border: Border(bottom: BorderSide(color: c.border))),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    'Participants (${_participants.length})',
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: c.text, fontSize: 11.5, fontWeight: FontWeight.w600),
                  ),
                ),
                const SizedBox(width: 6),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (widget.session.isHost)
                      MouseRegion(
                        cursor: SystemMouseCursors.click,
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: () async {
                            if (_bridge.isAvailable && !_isPreviewOnly) {
                              final r = await _bridge.call('host.mute_all');
                              if (!mounted) return;
                              if (r['ok'] != true) {
                                showSezarToast(context, r['error']?.toString() ?? 'Mute all failed.', kind: SezarToastKind.err);
                                return;
                              }
                            }
                            if (mounted) showSezarToast(context, 'Mute all sent.', kind: SezarToastKind.ok);
                          },
                          child: Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                            child: Text('Mute all', style: TextStyle(color: c.accentText, fontSize: 10.5, fontWeight: FontWeight.w600)),
                          ),
                        ),
                      ),
                    const SizedBox(width: 6),
                    MouseRegion(
                      cursor: SystemMouseCursors.click,
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () => setState(() => _participantsDrawerOpen = false),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
                          child: Text('×', style: TextStyle(color: c.textMuted, fontSize: 16)),
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          Expanded(
            child: ListView.separated(
              padding: const EdgeInsets.all(8),
              itemCount: _participants.length,
              separatorBuilder: (_, _) => const SizedBox(height: 5),
              itemBuilder: (_, i) {
                final p = _participants[i];
                return Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                  decoration: BoxDecoration(
                    color: c.bgElevated,
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: c.borderSubtle),
                  ),
                  child: Row(
                    children: [
                      SezarAvatar(displayName: p.name, size: 24, online: !p.micMuted, base64Data: p.avatarBase64),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Flexible(
                                  child: Text(
                                    p.isLocal ? '${p.name} (You)' : p.name,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(color: c.text, fontSize: 11.5, fontWeight: FontWeight.w500),
                                  ),
                                ),
                                if (p.handRaised) ...[
                                  const SizedBox(width: 4),
                                  const SezarIcon('dock_hand', size: 11, color: Color(0xFFF59E0B)),
                                ],
                                if (p.micMuted) ...[
                                  const SizedBox(width: 4),
                                  SezarIcon('tile_mic_off', size: 11, color: c.dangerText),
                                ],
                              ],
                            ),
                            Text(
                              '${p.role}${p.micMuted ? ' · muted' : ' · live'}',
                              style: TextStyle(color: c.textDim, fontSize: 9.8),
                            ),
                          ],
                        ),
                      ),
                      if (widget.session.isHost && !p.isLocal) ...[
                        SezarButton(
                          compact: true,
                          onPressed: p.micMuted
                              ? null
                              : () async {
                                  if (_bridge.isAvailable && !_isPreviewOnly) {
                                    final r = await _bridge.call('host.mute', {'identity': p.identity, 'muted': true});
                                    if (!mounted) return;
                                    if (r['ok'] != true) {
                                      showSezarToast(context, r['error']?.toString() ?? 'Mute failed.', kind: SezarToastKind.err);
                                    } else {
                                      showSezarToast(context, 'Muted ${p.name}.', kind: SezarToastKind.ok);
                                    }
                                  }
                                },
                          child: Text(p.micMuted ? 'Muted' : 'Mute', style: const TextStyle(fontSize: 10.0)),
                        ),
                        const SizedBox(width: 5),
                        SezarButton(
                          compact: true,
                          variant: SezarButtonVariant.danger,
                          onPressed: () async {
                            final ok = await showSezarConfirm(
                              context,
                              title: 'Remove Participant',
                              message: 'Remove ${p.name} from this call?',
                              confirmLabel: 'Remove',
                              danger: true,
                            );
                            if (!ok) return;
                            if (_bridge.isAvailable && !_isPreviewOnly) {
                              final r = await _bridge.call('host.kick', {'identity': p.identity});
                              if (!mounted) return;
                              if (r['ok'] != true) {
                                showSezarToast(context, r['error']?.toString() ?? 'Remove failed.', kind: SezarToastKind.err);
                              } else {
                                showSezarToast(context, 'Removed ${p.name}.', kind: SezarToastKind.ok);
                              }
                            }
                          },
                          child: const Text('Kick', style: TextStyle(fontSize: 10.0)),
                        ),
                      ],
                    ],
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildDock(SezarColors c) {
    return Container(
      height: 50,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: c.bgPanel,
        border: Border(top: BorderSide(color: c.border)),
      ),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            _dockSplitBtn(
              c,
              icon: _micOn ? 'ui_19_dock-mic-btn' : 'tile_mic_off',
              label: 'Mic',
              active: _micOn,
              off: !_micOn,
              onTap: _toggleMic,
              caretTooltip: 'Audio devices',
              onCaretTap: () {
                final opening = _openPopover != 'mic';
                setState(() => _openPopover = opening ? 'mic' : null);
                if (opening && _bridge.isAvailable && !_isPreviewOnly) _loadDevices();
              },
            ),
            const SizedBox(width: 5),
            _dockSplitBtn(
              c,
              icon: _camOn ? 'ui_21_dock-cam-btn' : 'ui_09_preview-placeholder',
              label: 'Cam',
              active: _camOn,
              off: !_camOn,
              onTap: _toggleCam,
              caretTooltip: 'Camera devices',
              onCaretTap: () {
                final opening = _openPopover != 'cam';
                setState(() => _openPopover = opening ? 'cam' : null);
                if (opening && _bridge.isAvailable && !_isPreviewOnly) _loadDevices();
              },
            ),
            const SizedBox(width: 5),
            _dockSplitBtn(
              c,
              icon: 'ui_23_dock-screen-btn',
              label: 'Share',
              active: _screenSharing && _screenShareSelf,
              off: false,
              onTap: _openScreenPickerOrStop,
              caretTooltip: 'Screen share options',
              onCaretTap: () => setState(() => _openPopover = _openPopover == 'screen' ? null : 'screen'),
            ),
            const SizedBox(width: 5),
            _dockBtn(c, icon: 'ui_25_dock-audio-share-btn', label: 'Audio', active: _desktopAudioOn, onTap: _toggleDesktopAudio),
            const SizedBox(width: 5),
            _dockBtn(
              c,
              icon: 'ui_26_dock-wb-btn',
              label: 'Board',
              active: _whiteboardOpen,
              onTap: () => setState(() {
                _whiteboardOpen = !_whiteboardOpen;
                if (_whiteboardOpen) _chessOpen = false;
              }),
            ),
            const SizedBox(width: 5),
            _dockBtn(
              c,
              icon: 'dock_chess',
              label: 'Chess',
              active: _chessOpen,
              dot: _chessActive && !_chessOpen,
              onTap: () => setState(() {
                _chessOpen = !_chessOpen;
                if (_chessOpen) {
                  _chessActive = true;
                  _whiteboardOpen = false;
                }
              }),
            ),
            const SizedBox(width: 5),
            _dockBtn(c, icon: 'ui_27_dock-clock-btn', label: 'Clock', active: _clockOpen, onTap: () => setState(() => _clockOpen = !_clockOpen)),
            const SizedBox(width: 5),
            _dockIconBtn(
              c,
              icon: 'dock_hand',
              active: _handRaised,
              onTap: () {
                final next = !_handRaised;
                setState(() {
                  _handRaised = next;
                  _participants = _participants
                      .map((p) => p.isLocal ? p.copyWith(handRaised: next) : p)
                      .toList();
                });
                _sendRoomWire({
                  'type': 'hand',
                  'raised': next,
                  'sender': widget.session.displayName,
                });
              },
            ),
            const SizedBox(width: 5),
            _dockIconBtn(
              c,
              icon: 'dock_react',
              active: _openPopover == 'react',
              onTap: () => setState(() => _openPopover = _openPopover == 'react' ? null : 'react'),
            ),
            const SizedBox(width: 5),
            _dockBtn(
              c,
              icon: 'ui_29_dock-chat-btn',
              label: 'Chat',
              active: _chatDrawerOpen,
              badge: _unreadChat > 0 ? '$_unreadChat' : null,
              onTap: () => setState(() {
                _chatDrawerOpen = !_chatDrawerOpen;
                if (_chatDrawerOpen) {
                  _participantsDrawerOpen = false;
                  _unreadChat = 0;
                }
              }),
            ),
            const SizedBox(width: 5),
            _dockBtn(c, icon: 'ui_30_dock-leave-btn', label: 'Leave', leave: true, onTap: _leaveRoom),
          ],
        ),
      ),
    );
  }

  Widget _dockSplitBtn(
    SezarColors c, {
    required String icon,
    required String label,
    required bool active,
    required bool off,
    required VoidCallback onTap,
    required VoidCallback onCaretTap,
    String? caretTooltip,
  }) {
    final bg = off ? c.danger : (active ? c.accentSoft : c.bgElevated);
    final br = off ? c.danger : (active ? c.accentBorder : c.border);
    final fg = off ? Colors.white : (active ? c.accentText : c.text);
    final caret = MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onCaretTap,
        child: SizedBox(
          width: 24,
          height: 32,
          child: Center(child: SezarIcon('ui_20_dock-mic-menu-btn', size: 11, color: fg)),
        ),
      ),
    );
    return Container(
      height: 32,
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: br),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          MouseRegion(
            cursor: SystemMouseCursors.click,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: onTap,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 10),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    SezarIcon(icon, size: 14, color: fg),
                    const SizedBox(width: 5),
                    Text(label, style: TextStyle(color: fg, fontSize: 11.5, fontWeight: FontWeight.w500)),
                  ],
                ),
              ),
            ),
          ),
          Container(width: 1, height: 18, color: off ? Colors.white24 : (active ? c.accentBorder : c.border)),
          caretTooltip != null ? Tooltip(message: caretTooltip, child: caret) : caret,
        ],
      ),
    );
  }

  Widget _dockBtn(
    SezarColors c, {
    required String icon,
    required String label,
    bool active = false,
    bool leave = false,
    bool dot = false,
    String? badge,
    required VoidCallback onTap,
  }) {
    final bg = leave ? c.danger : (active ? c.accentSoft : c.bgElevated);
    final br = leave ? c.danger : (active ? c.accentBorder : c.border);
    final fg = leave ? Colors.white : (active ? c.accentText : c.text);
    return Stack(
      clipBehavior: Clip.none,
      children: [
        MouseRegion(
          cursor: SystemMouseCursors.click,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: onTap,
            child: Container(
              height: 32,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              decoration: BoxDecoration(
                color: bg,
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: br),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  SezarIcon(icon, size: 14, color: fg),
                  const SizedBox(width: 5),
                  Text(label, style: TextStyle(color: fg, fontSize: 11.5, fontWeight: FontWeight.w500)),
                ],
              ),
            ),
          ),
        ),
        if (dot)
          Positioned(
            right: 1,
            top: 1,
            child: Container(
              width: 7,
              height: 7,
              decoration: BoxDecoration(color: c.accent, shape: BoxShape.circle),
            ),
          ),
        if (badge != null)
          Positioned(
            right: -4,
            top: -4,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
              decoration: BoxDecoration(color: c.accent, borderRadius: BorderRadius.circular(999)),
              child: Text(badge, style: TextStyle(color: c.accentOn, fontSize: 9.5, fontWeight: FontWeight.w700)),
            ),
          ),
      ],
    );
  }

  Widget _dockIconBtn(SezarColors c, {required String icon, bool active = false, required VoidCallback onTap}) {
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          height: 32,
          width: 34,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: active ? c.accentSoft : c.bgElevated,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: active ? c.accentBorder : c.border),
          ),
          child: SezarIcon(icon, size: 14, color: active ? c.accentText : c.text),
        ),
      ),
    );
  }

  Widget _buildPopoverLayer(SezarColors c) {
    Widget content;
    if (_openPopover == 'react') {
      content = Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
        decoration: BoxDecoration(
          color: c.bgPanel,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: c.border),
          boxShadow: const [BoxShadow(color: Color(0x66000000), blurRadius: 16, offset: Offset(0, 6))],
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (final e in const ['👍', '👏', '❤️', '😂', '🎉', '🔥', '❓'])
              MouseRegion(
                cursor: SystemMouseCursors.click,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => _sendReaction(e),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
                    child: Text(e, style: const TextStyle(fontSize: 16)),
                  ),
                ),
              ),
            const SizedBox(width: 4),
            MouseRegion(
              cursor: SystemMouseCursors.click,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => setState(() {
                  _reactSfx = !_reactSfx;
                  SezarSfx.enabled = _reactSfx;
                }),
                child: Container(
                  width: 26,
                  height: 26,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: _reactSfx ? c.accentSoft : Colors.transparent,
                  ),
                  alignment: Alignment.center,
                  child: SezarIcon('ui_28_react-sfx-toggle', size: 13, color: _reactSfx ? c.accentText : c.textDim),
                ),
              ),
            ),
          ],
        ),
      );
    } else if (_openPopover == 'screen') {
      content = _devicePopoverBox(
        c,
        children: [
          _popoverHeader(c, 'STREAM QUALITY'),
          for (final q in const [
            ('low', 'Low · 720p @ 15fps'),
            ('medium', 'Med · 1080p @ 30fps'),
            ('high', 'High · 1440p @ 60fps'),
          ])
            _popoverItem(c, q.$2, selected: _screenQuality == q.$1, onTap: () {
              _setScreenQuality(q.$1);
              setState(() => _openPopover = null);
            }),
          Divider(height: 10, color: c.borderSubtle),
          _popoverHeader(c, 'MIRROR SHIELD'),
          for (final m in const [
            ('off', 'Off'),
            ('blur', 'Blur veil'),
            ('brand', 'SezarMEET brand veil'),
          ])
            _popoverItem(c, m.$2, selected: _mirrorShield == m.$1, onTap: () {
              _setMirrorShield(m.$1);
              setState(() => _openPopover = null);
            }),
          Divider(height: 10, color: c.borderSubtle),
          _popoverItem(
            c,
            _osExclude ? 'OS Capture Exclusion: ON' : 'OS Capture Exclusion: OFF',
            selected: _osExclude,
            onTap: () {
              _toggleOsExclude();
              setState(() => _openPopover = null);
            },
          ),
        ],
      );
    } else if (_openPopover == 'mic') {
      final mics = _devices.where((d) => d['kind'] == 'audioinput').toList();
      final spks = _devices.where((d) => d['kind'] == 'audiooutput').toList();
      content = _devicePopoverBox(
        c,
        children: [
          _popoverHeader(c, 'MICROPHONE'),
          if (mics.isEmpty)
            _popoverItem(c, 'System default microphone', selected: true, onTap: () => setState(() => _openPopover = null))
          else
            for (final d in mics)
              _popoverItem(
                c,
                d['label']?.toString() ?? 'Microphone',
                selected: _selectedMic == d['id']?.toString(),
                onTap: () {
                  final id = d['id']?.toString() ?? 'default';
                  setState(() {
                    _selectedMic = id;
                    _openPopover = null;
                  });
                  if (_bridge.isAvailable && !_isPreviewOnly) {
                    _bridge.call('media.set_audio_device', {'kind': 'input', 'deviceId': id});
                  }
                },
              ),
          Divider(height: 10, color: c.borderSubtle),
          _popoverHeader(c, 'SPEAKER'),
          if (spks.isEmpty)
            _popoverItem(c, 'System default speaker', selected: true, onTap: () => setState(() => _openPopover = null))
          else
            for (final d in spks)
              _popoverItem(
                c,
                d['label']?.toString() ?? 'Speaker',
                selected: _selectedSpeaker == d['id']?.toString(),
                onTap: () {
                  final id = d['id']?.toString() ?? 'default';
                  setState(() {
                    _selectedSpeaker = id;
                    _openPopover = null;
                  });
                  if (_bridge.isAvailable && !_isPreviewOnly) {
                    _bridge.call('media.set_audio_device', {'kind': 'output', 'deviceId': id});
                  }
                },
              ),
        ],
      );
    } else {
      final cams = _devices.where((d) => d['kind'] == 'videoinput').toList();
      content = _devicePopoverBox(
        c,
        children: [
          _popoverHeader(c, 'CAMERA'),
          if (cams.isEmpty)
            _popoverItem(c, 'System default camera', selected: true, onTap: () => setState(() => _openPopover = null))
          else
            for (final d in cams)
              _popoverItem(
                c,
                d['label']?.toString() ?? 'Camera',
                selected: _selectedCam == d['id']?.toString(),
                onTap: () {
                  final id = d['id']?.toString() ?? 'default';
                  setState(() {
                    _selectedCam = id;
                    _openPopover = null;
                  });
                  if (_bridge.isAvailable && !_isPreviewOnly) {
                    _bridge.call('media.set_cam_device', {'deviceId': id});
                  }
                },
              ),
        ],
      );
    }

    return Positioned(
      bottom: 58,
      left: 0,
      right: 0,
      child: Center(child: content),
    );
  }

  Widget _devicePopoverBox(SezarColors c, {required List<Widget> children}) => Container(
        width: 248,
        padding: const EdgeInsets.all(6),
        decoration: BoxDecoration(
          color: c.surfacePopover,
          borderRadius: BorderRadius.circular(SezarColors.radiusMd),
          border: Border.all(color: c.border),
          boxShadow: const [BoxShadow(color: Color(0x70000000), blurRadius: 18, offset: Offset(0, 8))],
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: children,
        ),
      );

  Widget _popoverHeader(SezarColors c, String text) => Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        child: Text(text, style: TextStyle(color: c.textDim, fontSize: 9.5, fontWeight: FontWeight.w700, letterSpacing: 0.7)),
      );

  Widget _popoverItem(SezarColors c, String text, {required bool selected, required VoidCallback onTap}) =>
      MouseRegion(
        cursor: SystemMouseCursors.click,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
            decoration: BoxDecoration(
              color: selected ? c.accentSoft : Colors.transparent,
              borderRadius: BorderRadius.circular(5),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    text,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: selected ? c.accentText : c.text,
                      fontSize: 11.2,
                      fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                    ),
                  ),
                ),
                if (selected) Text('✓', style: TextStyle(color: c.accentText, fontSize: 11)),
              ],
            ),
          ),
        ),
      );

  Widget _buildFullAppVeil(SezarColors c) {
    return Positioned.fill(
      child: GestureDetector(
        onTap: () => setState(() => _showSelfShareVeil = false),
        child: ClipRect(
          child: BackdropFilter(
            filter: ui.ImageFilter.blur(sigmaX: 16, sigmaY: 16),
            child: Container(
              color: c.isDark ? const Color(0xEB0B0F17) : const Color(0xF0F1F5F9),
              alignment: Alignment.center,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 32, vertical: 24),
                decoration: BoxDecoration(
                  color: c.bgPanel,
                  borderRadius: BorderRadius.circular(SezarColors.radiusLg),
                  border: Border.all(color: c.accentBorder),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text.rich(
                      TextSpan(
                        style: TextStyle(color: c.text, fontSize: 32, fontWeight: FontWeight.w800),
                        children: [
                          const TextSpan(text: 'Sezar'),
                          TextSpan(text: 'MEET', style: TextStyle(color: c.accent)),
                        ],
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text('Screen share active — mirror shield protected', style: TextStyle(color: c.text, fontSize: 13.0, fontWeight: FontWeight.w500)),
                    const SizedBox(height: 4),
                    Text('Click anywhere or focus window to return', style: TextStyle(color: c.textMuted, fontSize: 11.2)),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _RoomParticipantTile extends StatefulWidget {
  final SezarColors c;
  final RoomParticipant p;
  final bool pinned;
  final SezarCoreBridge bridge;
  final bool live;
  final VoidCallback onTogglePin;

  const _RoomParticipantTile({
    required this.c,
    required this.p,
    required this.pinned,
    required this.bridge,
    required this.live,
    required this.onTogglePin,
  });

  @override
  State<_RoomParticipantTile> createState() => _RoomParticipantTileState();
}

class _RoomParticipantTileState extends State<_RoomParticipantTile> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final c = widget.c;
    final p = widget.p;
    final pinned = widget.pinned;
    final tileBg = c.isDark ? const Color(0xFF0A0D12) : const Color(0xFFE2E8F0);
    final fallbackBg = c.isDark ? const Color(0xFF0F141C) : const Color(0xFFEEF2F6);
    final showPin = pinned || _hovered;
    final fallbackWidget = VideoSurface(
      textureId: p.camOn ? p.videoTextureId : null,
      mirror: p.isLocal,
      fallback: Container(
        color: fallbackBg,
        alignment: Alignment.center,
        child: SezarAvatar(
          displayName: p.name,
          size: pinned ? 76 : 50,
          base64Data: p.avatarBase64,
          online: !p.micMuted,
        ),
      ),
    );

    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: Container(
        decoration: BoxDecoration(
          color: tileBg,
          borderRadius: BorderRadius.circular(SezarColors.radiusMd),
          border: Border.all(
            color: p.speaking ? c.accent : c.border,
            width: p.speaking ? 2.0 : 1.0,
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: Stack(
          fit: StackFit.expand,
          children: [
            if (p.camOn && widget.live && widget.bridge.hasVideoFrameApi)
              SezarVideoView(
                bridge: widget.bridge,
                streamKey: p.isLocal ? 'local:camera' : '${p.identity}:camera',
                mirror: p.isLocal,
                fit: BoxFit.cover,
                placeholder: fallbackWidget,
              )
            else
              fallbackWidget,
            if (p.handRaised)
              Positioned(
                top: 6,
                left: 6,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                  decoration: BoxDecoration(
                    color: const Color(0x38F59E0B),
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(color: const Color(0x8CF59E0B)),
                  ),
                  child: const SezarIcon('dock_hand', size: 12, color: Color(0xFFD97706)),
                ),
              ),
            if (showPin)
              Positioned(
                top: 5,
                right: 5,
                child: MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: GestureDetector(
                    onTap: widget.onTogglePin,
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                      decoration: BoxDecoration(
                        color: c.isDark ? const Color(0xBA0C0F14) : const Color(0xE6FFFFFF),
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: pinned ? c.accent : c.border),
                      ),
                      child: Text(
                        pinned ? 'Unpin' : 'Pin',
                        style: TextStyle(color: pinned ? c.accentText : c.text, fontSize: 9.5),
                      ),
                    ),
                  ),
                ),
              ),
            Positioned(
              left: 6,
              right: 6,
              bottom: 6,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Flexible(
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                      decoration: BoxDecoration(
                        color: c.isDark ? const Color(0xD10C0F14) : const Color(0xE6FFFFFF),
                        borderRadius: BorderRadius.circular(999),
                        border: c.isDark ? null : Border.all(color: c.borderSubtle),
                      ),
                      child: Text(
                        p.isLocal ? '${p.name} (You)' : p.name,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(color: c.isDark ? Colors.white : c.text, fontSize: 10.5, fontWeight: FontWeight.w500),
                      ),
                    ),
                  ),
                  if (p.micMuted)
                    Container(
                      width: 22,
                      height: 22,
                      decoration: BoxDecoration(
                        color: c.isDark ? const Color(0xD90C0F14) : const Color(0xF0FFFFFF),
                        shape: BoxShape.circle,
                        border: Border.all(color: c.danger.withValues(alpha: 0.55)),
                      ),
                      alignment: Alignment.center,
                      child: SezarIcon('tile_mic_off', size: 11, color: c.isDark ? const Color(0xFFFDA4AF) : c.danger),
                    ),
                ],
              ),
            ),
            if (p.e2eeError)
              Container(
                color: const Color(0xF5190A0E),
                alignment: Alignment.center,
                padding: const EdgeInsets.all(10),
                child: const Text(
                  'E2EE key mismatch',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Color(0xFFFECDD3), fontSize: 11, fontWeight: FontWeight.w600),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
