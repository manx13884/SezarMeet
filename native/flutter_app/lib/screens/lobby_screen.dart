import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import '../core/sezar_core_bridge.dart';
import '../core/sezar_sfx.dart';
import '../core/sezar_window_channel.dart';
import '../modals/admin_modal.dart';
import '../modals/dm_modal.dart';
import '../modals/room_modals.dart';
import '../modals/settings_modal.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';
import '../widgets/incoming_ring_overlay.dart';
import '../widgets/sezar_controls.dart';
import '../widgets/sezar_extra_controls.dart';
import '../widgets/sezar_icon.dart';
import '../widgets/sezar_select.dart';
import '../widgets/sezar_titlebar.dart';
import '../widgets/sezar_toast.dart';
import '../widgets/sezar_video_view.dart';
import 'room_screen.dart';

class LobbyUser {
  final String id;
  final String username;
  final String displayName;
  final String role; // 'admin' | 'host' | 'user'
  final String? avatarBase64;

  const LobbyUser({
    required this.id,
    required this.username,
    required this.displayName,
    required this.role,
    this.avatarBase64,
  });

  factory LobbyUser.fromJson(Map<String, dynamic> j) => LobbyUser(
        id: j['id']?.toString() ?? '',
        username: j['username']?.toString() ?? '',
        displayName: j['displayName']?.toString() ?? '',
        role: j['role']?.toString() ?? 'user',
      );
}

/// Complete 1:1 SezarMeet `v4.0.0` Lobby Screen covering:
/// - Phase 1: Server URL connect, First-Run Admin Setup (`pairingCode`), Account Login,
///   Guest/Invite join, Settings Modal (Theme/Transport/Mirror Shield/Change PW/Avatar/Logout),
///   OS Keyring persistence via `SezarCoreBridge`.
/// - Phase 2: Exact 3-Section Hub (`CONTACTS / DIRECT CALL` w/ `#22c55e` online ring,
///   `GROUP CALL` profiles, `GROUP WEBINAR ROOMS` w/ `Copy Invite` + `Join Webinar`),
///   creator-only RBAC edit/delete, Admin Users modal (fixed self-refresh `Reset PW`),
///   and Incoming/Outgoing Ring Overlays matching exact requested call kind (`audio` | `video`).
class LobbyScreen extends StatefulWidget {
  final SezarThemeMode themeMode;
  final ValueChanged<SezarThemeMode> onThemeModeChanged;
  final int e2eeKeySize;
  final SezarCoreBridge? bridge;

  // Optional injected preview state for golden tests / offline UI inspection
  final bool initialServerConnected;
  final bool initialNeedsAdminSetup;
  final LobbyUser? initialUser;
  final List<HubPeer> initialPeers;
  final List<HubRoom> initialRooms;
  final IncomingCallData? initialIncomingCall;
  final bool initialP2pEnabled;

  const LobbyScreen({
    super.key,
    required this.themeMode,
    required this.onThemeModeChanged,
    this.e2eeKeySize = 256,
    this.bridge,
    this.initialServerConnected = false,
    this.initialNeedsAdminSetup = false,
    this.initialUser,
    this.initialPeers = const [],
    this.initialRooms = const [],
    this.initialIncomingCall,
    this.initialP2pEnabled = false,
  });

  @override
  State<LobbyScreen> createState() => _LobbyScreenState();
}

class _LobbyScreenState extends State<LobbyScreen> {
  final TextEditingController _serverCtrl = TextEditingController(text: 'https://webinar.example.com');
  final TextEditingController _pairCtrl = TextEditingController();
  final TextEditingController _setupUserCtrl = TextEditingController();
  final TextEditingController _setupNameCtrl = TextEditingController();
  final TextEditingController _setupPwCtrl = TextEditingController();
  final TextEditingController _loginUserCtrl = TextEditingController();
  final TextEditingController _loginPwCtrl = TextEditingController();
  final TextEditingController _guestRoomCtrl = TextEditingController(text: 'team-room');
  final TextEditingController _guestNameCtrl = TextEditingController();
  final TextEditingController _guestKeyCtrl = TextEditingController();
  final TextEditingController _guestPwCtrl = TextEditingController();
  bool _guestAdvOpen = false;
  String? _inviteLoadedLabel;
  String _inviteToken = '';

  late SezarCoreBridge _bridge;
  StreamSubscription<Map<String, dynamic>>? _evSub;

  late bool _serverConnected;
  late bool _needsAdminSetup;
  bool _setupRequiresPairing = true;
  bool _webClientEnabled = true;
  bool _livekitEnabled = true;
  bool _turnEnabled = true;
  late bool _p2pEnabled;
  int _maxParticipants = 10;
  late int _keySize;
  String _serverName = 'SezarMeet';
  String _authMode = 'both';
  String _authTab = 'account'; // 'account' | 'guest'
  String _engine = 'livekit';
  String _transportDefault = 'auto';
  bool _transportForced = false;
  String _transportOverride = '';
  String _screenQuality = 'high';
  String _mirrorShield = 'blur';
  bool _minimizeToTray = false;
  String _selectedMic = 'default';
  String _selectedCam = 'default';
  String _selectedSpeaker = 'default';
  bool _osExcludeCapture = false;
  bool _sfxEnabled = true;
  List<Map<String, dynamic>> _devices = const [];
  bool _refreshingDevices = false;
  bool _micOn = true;
  bool _camOn = false;
  bool _hideGuestKey = true;
  bool _busy = false;
  bool _answeringCall = false;
  String? _errorMsg;
  Timer? _outgoingTimer;
  String? _outgoingStatus;

  LobbyUser? _user;
  List<HubPeer> _peers = [];
  List<HubRoom> _rooms = [];
  Set<String> _onlineIds = {};
  final Map<String, String> _avatarCache = {};
  final Map<String, String> _roomKeysCache = {};
  IncomingCallData? _incomingCall;
  String? _outgoingCallId;
  String? _outgoingTargetName;
  String? _outgoingRoom;
  String? _outgoingRoomKey;
  String _outgoingEngine = 'livekit';
  String _outgoingTransportMode = 'auto';
  bool _outgoingVideo = false;
  RoomSessionConfig? _activeRoom;

  String get _cipherLabel => _keySize == 128 ? 'AES-128-GCM' : 'AES-256-GCM';
  String get _effectiveTransport => _transportForced ? _transportDefault : (_transportOverride.isNotEmpty ? _transportOverride : _transportDefault);

  @override
  void initState() {
    super.initState();
    _serverConnected = widget.initialServerConnected;
    _needsAdminSetup = widget.initialNeedsAdminSetup;
    _user = widget.initialUser;
    _peers = List.of(widget.initialPeers);
    _rooms = List.of(widget.initialRooms);
    _incomingCall = widget.initialIncomingCall;
    _p2pEnabled = widget.initialP2pEnabled;
    _keySize = widget.e2eeKeySize == 128 ? 128 : 256;
    _onlineIds = {for (final p in _peers) if (p.online) p.id};
    _bridge = widget.bridge ?? SezarCoreBridge.open();

    if (_bridge.isAvailable) {
      if (widget.initialUser == null && !widget.initialServerConnected) {
        _evSub = _bridge.events.listen(_handleServerEvent);
        _bootstrap();
      } else {
        _loadDevices();
      }
    }

    final dl = SezarWindowChannel.initialDeepLink;
    if (dl != null && dl.isNotEmpty) {
      SezarWindowChannel.initialDeepLink = null;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _applyInviteUrl(dl);
      });
    }
  }

  @override
  void dispose() {
    if (_bridge.isAvailable && _activeRoom == null && _camOn) {
      _bridge.call('media.stop_local_preview');
    }
    _evSub?.cancel();
    _outgoingTimer?.cancel();
    _serverCtrl.dispose();
    _pairCtrl.dispose();
    _setupUserCtrl.dispose();
    _setupNameCtrl.dispose();
    _setupPwCtrl.dispose();
    _loginUserCtrl.dispose();
    _loginPwCtrl.dispose();
    _guestRoomCtrl.dispose();
    _guestNameCtrl.dispose();
    _guestKeyCtrl.dispose();
    _guestPwCtrl.dispose();
    super.dispose();
  }

  void _applyPrefs(Map<String, dynamic> prefs) {
    final tm = prefs['themeMode']?.toString();
    if (tm == 'light') {
      widget.onThemeModeChanged(SezarThemeMode.light);
    } else if (tm == 'system') {
      widget.onThemeModeChanged(SezarThemeMode.system);
    } else if (tm == 'dark') {
      widget.onThemeModeChanged(SezarThemeMode.dark);
    }
    setState(() {
      final url = prefs['serverUrl']?.toString().trim() ?? '';
      if (url.isNotEmpty) _serverCtrl.text = url;
      _transportOverride = prefs['transportOverride']?.toString() ?? _transportOverride;
      _screenQuality = prefs['screenQuality']?.toString() ?? _screenQuality;
      _mirrorShield = prefs['mirrorShield']?.toString() ?? _mirrorShield;
      if (prefs['minimizeToTray'] is bool) _minimizeToTray = prefs['minimizeToTray'] == true;
      if (prefs['sfxEnabled'] is bool) {
        _sfxEnabled = prefs['sfxEnabled'] == true;
        SezarSfx.enabled = _sfxEnabled;
      }
      if (prefs['osExcludeCapture'] is bool) _osExcludeCapture = prefs['osExcludeCapture'] == true;
      if (prefs['selectedMic'] is String) _selectedMic = prefs['selectedMic'] as String;
      if (prefs['selectedCam'] is String) _selectedCam = prefs['selectedCam'] as String;
      if (prefs['selectedSpeaker'] is String) _selectedSpeaker = prefs['selectedSpeaker'] as String;
    });
  }

  Future<void> _persistPrefs({SezarThemeMode? themeMode}) async {
    if (!_bridge.isAvailable) return;
    final effectiveMode = themeMode ?? widget.themeMode;
    final tm = switch (effectiveMode) {
      SezarThemeMode.light => 'light',
      SezarThemeMode.system => 'system',
      SezarThemeMode.dark => 'dark',
    };
    await _bridge.call('prefs.set', {
      'prefs': {
        'serverUrl': _serverCtrl.text.trim(),
        'themeMode': tm,
        'transportOverride': _transportOverride,
        'screenQuality': _screenQuality,
        'mirrorShield': _mirrorShield,
        'minimizeToTray': _minimizeToTray,
        'sfxEnabled': _sfxEnabled,
        'osExcludeCapture': _osExcludeCapture,
        'selectedMic': _selectedMic,
        'selectedCam': _selectedCam,
        'selectedSpeaker': _selectedSpeaker,
      },
    });
  }

  Future<List<Map<String, dynamic>>> _loadDevices() async {
    if (!_bridge.isAvailable) return _devices;
    if (mounted) setState(() => _refreshingDevices = true);
    final res = await _bridge.call('media.list_devices');
    if (!mounted) return _devices;
    if (res['ok'] != true) {
      setState(() => _refreshingDevices = false);
      return _devices;
    }
    final raw = (res['data']['devices'] as List?) ?? const [];
    final list = raw.map((e) => (e as Map).cast<String, dynamic>()).toList();
    setState(() {
      _devices = list;
      _refreshingDevices = false;
    });
    return list;
  }

  Future<void> _bootstrap() async {
    _loadDevices();
    final keyRes = await _bridge.call('crypto.gen_passphrase');
    if (mounted && keyRes['ok'] == true) {
      _guestKeyCtrl.text = keyRes['data']['passphrase']?.toString() ?? '';
    }
    final res = await _bridge.call('auth.restore');
    if (!mounted || res['ok'] != true) return;
    final data = (res['data'] as Map?)?.cast<String, dynamic>() ?? const {};
    if (data['prefs'] is Map) {
      _applyPrefs((data['prefs'] as Map).cast<String, dynamic>());
    }
    final savedUrl = data['serverUrl']?.toString() ?? '';
    if (savedUrl.isNotEmpty) {
      _serverCtrl.text = savedUrl;
    }
    if (data['offline'] == true) {
      setState(() {
        _errorMsg = 'Could not reach $savedUrl (${data['error'] ?? 'offline'}). Check URL and click Connect.';
      });
      return;
    }
    if (data['restored'] == true) {
      _applyConfig((data['config'] as Map?)?.cast<String, dynamic>() ?? const {});
      if (data['signedIn'] == true && data['user'] is Map) {
        setState(() {
          _user = LobbyUser.fromJson((data['user'] as Map).cast<String, dynamic>());
        });
        await _bridge.startEventLoop();
        if (mounted && data['eventsError'] is String && (data['eventsError'] as String).isNotEmpty) {
          showSezarToast(context, 'Realtime call link issue: ${data['eventsError']}', kind: SezarToastKind.err);
        }
        await _refreshHub();
      }
    }
  }

  void _applyConfig(Map<String, dynamic> cfg) {
    final ks = (cfg['e2eeKeySize'] as num?)?.toInt() ?? 256;
    if (ks != 128 && ks != 256) {
      setState(() {
        _errorMsg = 'Unsupported server cipher key size: $ks (expected 128 or 256).';
      });
      return;
    }
    final engines = (cfg['engines'] as Map?)?.cast<String, dynamic>() ?? const {};
    final lkOn = (engines['livekit'] as Map?)?['enabled'] != false;
    final turnOn = (engines['turn'] as Map?)?['enabled'] == true;
    final p2pOn = (engines['p2p'] as Map?)?['enabled'] == true;
    final tr = (cfg['transport'] as Map?)?.cast<String, dynamic>() ?? const {};

    setState(() {
      _serverConnected = true;
      _serverName = cfg['serverName']?.toString() ?? 'SezarMeet';
      _webClientEnabled = cfg['webClientEnabled'] != false;
      _authMode = cfg['authMode']?.toString() ?? 'both';
      _needsAdminSetup = cfg['needsAdminSetup'] == true && _authMode != 'guest';
      _setupRequiresPairing = cfg['setupRequiresPairing'] == true;
      _maxParticipants = (cfg['maxParticipants'] as num?)?.toInt() ?? 10;
      _guestRoomCtrl.text = cfg['defaultRoom']?.toString() ?? 'team-room';
      _keySize = ks;
      _livekitEnabled = lkOn;
      _turnEnabled = turnOn;
      _p2pEnabled = p2pOn;
      _transportDefault = tr['defaultMode']?.toString() ?? 'auto';
      _transportForced = tr['forceMode'] == true;
      final defEng = cfg['defaultEngine']?.toString() ?? 'livekit';
      _engine = (defEng == 'turn' && turnOn) ? 'turn' : (lkOn ? 'livekit' : 'turn');
      if (_authMode == 'guest') _authTab = 'guest';
      _errorMsg = null;
    });
  }

  void _handleServerEvent(Map<String, dynamic> ev) {
    if (!mounted) return;
    final t = ev['t']?.toString() ?? '';
    switch (t) {
      case 'presence:snapshot':
        final ids = (ev['onlineIds'] as List?)?.map((e) => e.toString()).toSet() ?? {};
        setState(() {
          _onlineIds = ids;
          _peers = _peers
              .map((p) => HubPeer(
                    id: p.id,
                    username: p.username,
                    displayName: p.displayName,
                    online: _onlineIds.contains(p.id),
                    avatarBase64: p.avatarBase64,
                    pubKeyJwk: p.pubKeyJwk,
                  ))
              .toList();
        });
      case 'presence:update':
        final uid = ev['userId']?.toString() ?? '';
        final on = ev['online'] == true;
        setState(() {
          if (on) {
            _onlineIds.add(uid);
          } else {
            _onlineIds.remove(uid);
          }
          _peers = _peers
              .map((p) => p.id == uid
                  ? HubPeer(
                      id: p.id,
                      username: p.username,
                      displayName: p.displayName,
                      online: on,
                      avatarBase64: p.avatarBase64,
                      pubKeyJwk: p.pubKeyJwk,
                    )
                  : p)
              .toList();
        });
      case 'peers:changed':
      case 'room:updated':
      case 'room:deleted':
      case 'room:member_removed':
      case 'events:reconnected':
        _refreshHub();
      case 'dm:new':
        final fromId = ev['from']?.toString() ?? '';
        final fromPeer = _peers.where((p) => p.id == fromId).firstOrNull;
        showSezarToast(
          context,
          'New encrypted message from ${fromPeer?.displayName ?? 'teammate'}.',
          kind: SezarToastKind.ok,
        );
        SezarSfx.play('chatPop');
      case 'call:ring':
        final incoming = IncomingCallData.fromEvent(ev);
        setState(() {
          _answeringCall = false;
          _incomingCall = incoming;
        });
        SezarWindowChannel.showNotification(
          incoming.video ? 'Incoming Video Call' : 'Incoming Voice Call',
          '${incoming.callerName} is calling you…',
        );
      case 'call:cancel':
      case 'call:missed':
        if (_incomingCall?.callId == ev['callId']) {
          setState(() {
            _incomingCall = null;
            _answeringCall = false;
          });
        }
        if (_outgoingCallId == ev['callId']) {
          _outgoingTimer?.cancel();
          setState(() {
            _outgoingCallId = null;
            _outgoingTargetName = null;
            _outgoingStatus = null;
          });
          if (t == 'call:missed') {
            showSezarToast(context, 'No answer.', kind: SezarToastKind.info);
          }
        }
      case 'call:declined':
        if (_outgoingCallId == ev['callId']) {
          _outgoingTimer?.cancel();
          showSezarToast(context, '${ev['byName'] ?? 'User'} declined the call.', kind: SezarToastKind.info);
          setState(() {
            _outgoingCallId = null;
            _outgoingTargetName = null;
            _outgoingStatus = null;
          });
        }
      case 'call:accepted':
        if (_outgoingCallId == ev['callId']) {
          _outgoingTimer?.cancel();
          final room = _outgoingRoom ?? ev['room']?.toString() ?? 'team-room';
          final eng = ev['engine']?.toString() ?? _outgoingEngine;
          final tmode = ev['transportMode']?.toString() ?? _outgoingTransportMode;
          final key = _outgoingRoomKey ?? '';
          final vid = _outgoingVideo;
          final alreadyInThisRoom = _activeRoom?.roomId == room;
          setState(() {
            _outgoingCallId = null;
            _outgoingTargetName = null;
            _outgoingStatus = null;
            _outgoingRoom = null;
          });
          // Do NOT disconnect/re-enter if already inside this group room when a 2nd peer answers!
          if (!alreadyInThisRoom) {
            _enterRoom(
              roomId: room,
              engine: eng,
              transportMode: tmode,
              roomKey: key,
              video: vid,
            );
          }
        }
    }
  }

  Future<void> _connectServer() async {
    final url = _serverCtrl.text.trim();
    if (url.isEmpty) return;
    setState(() {
      _busy = true;
      _errorMsg = null;
    });
    final res = await _bridge.call('config.fetch', {'serverUrl': url});
    if (!mounted) return;
    setState(() => _busy = false);
    if (res['ok'] != true) {
      setState(() => _errorMsg = res['error']?.toString() ?? 'Unable to reach server.');
      return;
    }
    _applyConfig((res['data']['config'] as Map).cast<String, dynamic>());
  }

  Future<void> _submitAdminSetup() async {
    setState(() {
      _busy = true;
      _errorMsg = null;
    });
    final res = await _bridge.call('auth.setup_admin', {
      'pairingCode': _pairCtrl.text.trim(),
      'username': _setupUserCtrl.text.trim(),
      'displayName': _setupNameCtrl.text.trim(),
      'password': _setupPwCtrl.text,
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (res['ok'] != true) {
      setState(() => _errorMsg = res['error']?.toString() ?? 'Admin setup failed.');
      return;
    }
    final user = LobbyUser.fromJson((res['data']['user'] as Map).cast<String, dynamic>());
    if (res['data']['config'] is Map) {
      _applyConfig((res['data']['config'] as Map).cast<String, dynamic>());
    }
    setState(() {
      _user = user;
      _needsAdminSetup = false;
    });
    showSezarToast(context, 'Admin account @${user.username} created!', kind: SezarToastKind.ok);
    await _bridge.startEventLoop();
    if (mounted && res['data']['eventsError'] is String && (res['data']['eventsError'] as String).isNotEmpty) {
      showSezarToast(context, 'Realtime call link issue: ${res['data']['eventsError']}', kind: SezarToastKind.err);
    }
    await _refreshHub();
  }

  Future<void> _submitLogin() async {
    setState(() {
      _busy = true;
      _errorMsg = null;
    });
    final res = await _bridge.call('auth.login', {
      'username': _loginUserCtrl.text.trim(),
      'password': _loginPwCtrl.text,
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (res['ok'] != true) {
      setState(() => _errorMsg = res['error']?.toString() ?? 'Invalid username or password.');
      return;
    }
    final user = LobbyUser.fromJson((res['data']['user'] as Map).cast<String, dynamic>());
    setState(() => _user = user);
    _loginPwCtrl.clear();
    showSezarToast(context, 'Signed in as ${user.displayName}.', kind: SezarToastKind.ok);
    await _bridge.startEventLoop();
    if (mounted && res['data']['eventsError'] is String && (res['data']['eventsError'] as String).isNotEmpty) {
      showSezarToast(context, 'Realtime call link issue: ${res['data']['eventsError']}', kind: SezarToastKind.err);
    }
    await _refreshHub();
  }

  Future<void> _logout() async {
    _outgoingTimer?.cancel();
    await _bridge.call('auth.logout');
    if (!mounted) return;
    setState(() {
      _user = null;
      _peers = [];
      _rooms = [];
      _onlineIds = {};
      _avatarCache.clear();
      _roomKeysCache.clear();
      _incomingCall = null;
      _answeringCall = false;
      _outgoingCallId = null;
      _outgoingTargetName = null;
      _outgoingStatus = null;
    });
  }

  Future<void> _fetchPeerAvatar(String uid, int updatedAt) async {
    if (updatedAt <= 0) return;
    final key = '$uid:$updatedAt';
    if (_avatarCache.containsKey(key)) return;
    final res = await _bridge.call('users.avatar', {'userId': uid});
    if (!mounted || res['ok'] != true) return;
    final b64 = res['data']['dataBase64']?.toString() ?? '';
    if (b64.isEmpty) return;
    _avatarCache[key] = b64;
    setState(() {
      _peers = _peers
          .map((p) => p.id == uid
              ? HubPeer(
                  id: p.id,
                  username: p.username,
                  displayName: p.displayName,
                  online: p.online,
                  avatarBase64: b64,
                  pubKeyJwk: p.pubKeyJwk,
                )
              : p)
          .toList();
    });
  }

  Future<void> _refreshHub() async {
    if (!_bridge.isAvailable || _user == null) return;
    final peersRes = await _bridge.call('dm.peers');
    final roomsRes = await _bridge.call('rooms.list');
    if (!mounted) return;
    final toFetchAvatars = <(String, int)>[];
    setState(() {
      if (peersRes['ok'] == true) {
        final raw = (peersRes['data']['peers'] as List?) ?? const [];
        _peers = raw.map((e) {
          final m = (e as Map).cast<String, dynamic>();
          final id = m['id']?.toString() ?? '';
          final avTs = (m['avatarUpdatedAt'] as num?)?.toInt() ?? 0;
          final avKey = '$id:$avTs';
          final cachedAv = avTs > 0 ? _avatarCache[avKey] : null;
          if (avTs > 0 && cachedAv == null) {
            toFetchAvatars.add((id, avTs));
          }
          return HubPeer(
            id: id,
            username: m['username']?.toString() ?? '',
            displayName: m['displayName']?.toString() ?? '',
            online: m['online'] == true || _onlineIds.contains(id),
            avatarBase64: cachedAv,
            pubKeyJwk: (m['pubKeyJwk'] as Map?)?.cast<String, dynamic>(),
          );
        }).toList();
      }
      if (roomsRes['ok'] == true) {
        final raw = (roomsRes['data']['rooms'] as List?) ?? const [];
        _rooms = raw.map((e) => HubRoom.fromJson((e as Map).cast<String, dynamic>())).toList();
      }
    });
    for (final item in toFetchAvatars) {
      unawaited(_fetchPeerAvatar(item.$1, item.$2));
    }
  }

  void _startOutgoingTimer(String callId) {
    _outgoingTimer?.cancel();
    _outgoingTimer = Timer(const Duration(seconds: 45), () {
      if (!mounted || _outgoingCallId != callId) return;
      final cid = _outgoingCallId;
      setState(() {
        _outgoingCallId = null;
        _outgoingTargetName = null;
        _outgoingStatus = null;
      });
      if (cid != null) _bridge.call('calls.cancel', {'callId': cid});
      showSezarToast(context, 'Call timed out — no answer.', kind: SezarToastKind.info);
    });
  }

  Future<void> _ringDirect(HubPeer peer, bool video) async {
    final res = await _bridge.call('calls.ring', {
      'calleeId': peer.id,
      'engine': _engine,
      'transportMode': _effectiveTransport,
      'video': video,
      if (peer.pubKeyJwk != null) 'peerPubJwk': peer.pubKeyJwk,
    });
    if (!mounted) return;
    if (res['ok'] != true) {
      showSezarToast(context, res['error']?.toString() ?? 'Call failed.', kind: SezarToastKind.err);
      return;
    }
    final callId = res['data']['call']['id']?.toString();
    final room = res['data']['call']['room']?.toString();
    final roomKey = res['data']['roomKey']?.toString() ?? '';
    if (room != null && roomKey.isNotEmpty) _roomKeysCache[room] = roomKey;
    final delivered = res['data']['delivered'] == true;
    final online = res['data']['online'] == true;
    setState(() {
      _outgoingCallId = callId;
      _outgoingTargetName = peer.displayName;
      _outgoingRoom = room;
      _outgoingRoomKey = roomKey;
      _outgoingEngine = _engine;
      _outgoingTransportMode = _effectiveTransport;
      _outgoingVideo = video;
      _outgoingStatus = (!delivered && !online)
          ? '${peer.displayName} appears offline · Waiting for answer…'
          : (video ? 'Ringing (Video call · E2EE)…' : 'Ringing (Audio call · E2EE)…');
    });
    if (callId != null) _startOutgoingTimer(callId);
  }

  Future<void> _ringGroup(HubRoom group, bool video) async {
    if (group.members.isEmpty) {
      showSezarToast(context, 'Add at least one member to "${group.name}" first.', kind: SezarToastKind.err);
      return;
    }
    final pubMap = <String, dynamic>{};
    for (final p in _peers) {
      if (group.members.contains(p.id) && p.pubKeyJwk != null) {
        pubMap[p.id] = p.pubKeyJwk;
      }
    }
    final res = await _bridge.call('calls.ring_group', {
      'calleeIds': group.members,
      'groupName': group.name,
      'engine': group.engine,
      'transportMode': group.transportMode,
      'video': video,
      'memberPubKeys': pubMap,
    });
    if (!mounted) return;
    if (res['ok'] != true) {
      showSezarToast(context, res['error']?.toString() ?? 'Group call failed.', kind: SezarToastKind.err);
      return;
    }
    final calls = (res['data']['calls'] as List?) ?? const [];
    if (calls.isNotEmpty) {
      final firstId = (calls.first as Map)['callId']?.toString();
      final room = res['data']['room']?.toString();
      final roomKey = res['data']['roomKey']?.toString() ?? '';
      if (room != null && roomKey.isNotEmpty) _roomKeysCache[room] = roomKey;
      final onlineCount = calls.where((c) => c is Map && c['delivered'] == true).length;
      setState(() {
        _outgoingCallId = firstId;
        _outgoingTargetName = group.name;
        _outgoingRoom = room;
        _outgoingRoomKey = roomKey;
        _outgoingEngine = res['data']['engine']?.toString() ?? group.engine;
        _outgoingTransportMode = res['data']['transportMode']?.toString() ?? group.transportMode;
        _outgoingVideo = video;
        _outgoingStatus = onlineCount == 0
            ? 'Members appear offline · Waiting…'
            : 'Ringing $onlineCount/${calls.length} online member(s)…';
      });
      if (firstId != null) _startOutgoingTimer(firstId);
    }
    showSezarToast(context, 'Ringing ${calls.length} member(s)…', kind: SezarToastKind.ok);
  }

  Future<void> _acceptIncomingCall(IncomingCallData ic, {required bool acceptVideo}) async {
    if (_answeringCall) return;
    setState(() => _answeringCall = true);
    final ansRes = await _bridge.call('calls.answer', {'callId': ic.callId});
    if (!mounted) return;
    if (ansRes['ok'] != true) {
      setState(() {
        _answeringCall = false;
        _incomingCall = null;
      });
      showSezarToast(
        context,
        ansRes['error']?.toString() ?? 'Call expired or could not be answered.',
        kind: SezarToastKind.err,
      );
      return;
    }
    final serverCall = (ansRes['data']['call'] as Map?)?.cast<String, dynamic>() ?? const {};
    final roomId = serverCall['room']?.toString() ?? ic.room;
    final eng = serverCall['engine']?.toString() ?? ic.engine;
    final tmode = serverCall['transportMode']?.toString() ?? ic.transportMode;
    String roomKey = _roomKeysCache[roomId] ?? '';
    if (ic.keyEnvelope != null) {
      final kRes = await _bridge.call('crypto.unwrap_room_key', {
        'roomId': roomId,
        'keyEnvelope': ic.keyEnvelope,
      });
      if (kRes['ok'] == true) {
        roomKey = kRes['data']['roomKey']?.toString() ?? roomKey;
        if (roomKey.isNotEmpty) _roomKeysCache[roomId] = roomKey;
      } else {
        if (!mounted) return;
        showSezarToast(context, 'Could not unwrap room E2EE key: ${kRes['error']}', kind: SezarToastKind.err);
      }
    }
    if (!mounted) return;
    setState(() {
      _incomingCall = null;
      _answeringCall = false;
      _engine = eng;
    });
    await _enterRoom(
      roomId: roomId,
      engine: eng,
      transportMode: tmode,
      roomKey: roomKey,
      video: acceptVideo,
    );
  }

  Future<void> _enterRoom({
    required String roomId,
    required String engine,
    required String transportMode,
    required String roomKey,
    bool video = false,
    String password = '',
    String inviteToken = '',
  }) async {
    final displayName = _user?.displayName ?? (_guestNameCtrl.text.trim().isNotEmpty ? _guestNameCtrl.text.trim() : 'Guest');
    var effectiveKey = roomKey.isNotEmpty ? roomKey : (_roomKeysCache[roomId] ?? '');
    if (effectiveKey.isEmpty) {
      final kRes = await _bridge.call('crypto.gen_passphrase');
      if (kRes['ok'] == true) effectiveKey = kRes['data']['passphrase']?.toString() ?? '';
    }
    if (effectiveKey.isNotEmpty) _roomKeysCache[roomId] = effectiveKey;
    final res = await _bridge.call('media.connect', {
      'room': roomId,
      'name': displayName,
      'engine': engine,
      'transportMode': transportMode,
      'passphrase': effectiveKey,
      'mic': _micOn,
      'cam': video || _camOn,
      'micDeviceId': _selectedMic,
      'speakerDeviceId': _selectedSpeaker,
      'camDeviceId': _selectedCam,
      if (password.isNotEmpty) 'password': password,
      if (inviteToken.isNotEmpty) 'inviteToken': inviteToken,
    });
    if (!mounted) return;
    if (res['ok'] != true) {
      showSezarToast(context, res['error']?.toString() ?? 'Could not connect to room.', kind: SezarToastKind.err);
      return;
    }
    final d = (res['data'] as Map).cast<String, dynamic>();
    setState(() {
      _activeRoom = RoomSessionConfig(
        roomId: d['room']?.toString() ?? roomId,
        displayName: displayName,
        serverUrl: _serverCtrl.text.trim(),
        engine: d['engine']?.toString() ?? engine,
        transportMode: d['transportMode']?.toString() ?? transportMode,
        roomKey: effectiveKey,
        e2eeKeySize: (d['e2eeKeySize'] as num?)?.toInt() ?? _keySize,
        sasCode: d['sas']?.toString() ?? '---- ---- ---- ----',
        localIdentity: d['identity']?.toString() ?? 'local',
        isHost: d['isHost'] == true,
        locked: d['locked'] == true,
        maxParticipants: (d['maxParticipants'] as num?)?.toInt() ?? _maxParticipants,
        initialMicOn: _micOn,
        initialCamOn: video || _camOn,
        initialScreenQuality: _screenQuality,
        initialMirrorShield: _mirrorShield,
        initialMicId: _selectedMic,
        initialCamId: _selectedCam,
        initialSpeakerId: _selectedSpeaker,
        initialDevices: List.of(_devices),
        signedIn: _user != null,
        availablePeers: List.of(_peers),
      );
    });
  }

  Future<void> _openRoomEditor({required bool isGroupCall, HubRoom? editing}) async {
    final result = await showRoomEditorModal(
      context,
      isGroupCall: isGroupCall,
      peers: _peers,
      livekitEnabled: _livekitEnabled,
      turnEnabled: _turnEnabled,
      serverMaxParticipants: _maxParticipants,
      editing: editing,
    );
    if (result == null || !mounted) return;
    if (editing == null) {
      final pubMap = <String, dynamic>{};
      for (final p in _peers) {
        if (result.members.contains(p.id) && p.pubKeyJwk != null) {
          pubMap[p.id] = p.pubKeyJwk;
        }
      }
      final res = await _bridge.call('rooms.create', {
        'body': {
          if (result.id.isNotEmpty) 'id': result.id,
          'name': result.name,
          'description': result.description,
          'kind': isGroupCall ? 'group_call' : 'webinar',
          'visibility': result.visibility,
          'engine': result.engine,
          'transportMode': result.transportMode,
          'maxParticipants': result.maxParticipants,
          'members': result.members,
        },
        'memberPubKeys': pubMap,
      });
      if (!mounted) return;
      if (res['ok'] != true) {
        showSezarToast(context, res['error']?.toString() ?? 'Failed to create room.', kind: SezarToastKind.err);
      } else {
        showSezarToast(context, 'Created ${result.name}.', kind: SezarToastKind.ok);
        await _refreshHub();
      }
    } else {
      final res = await _bridge.call('rooms.update', {
        'roomId': editing.id,
        'body': {
          'name': result.name,
          'description': result.description,
          'visibility': result.visibility,
          'engine': result.engine,
          'transportMode': result.transportMode,
          'maxParticipants': result.maxParticipants,
        },
      });
      if (!mounted) return;
      if (res['ok'] != true) {
        showSezarToast(context, res['error']?.toString() ?? 'Update failed.', kind: SezarToastKind.err);
        return;
      }
      // Sync member additions/removals (creator-only RBAC enforced server-side)
      final prev = Set<String>.from(editing.members);
      final next = Set<String>.from(result.members);
      for (final addId in next.difference(prev)) {
        final peer = _peers.cast<HubPeer?>().firstWhere((p) => p?.id == addId, orElse: () => null);
        await _bridge.call('rooms.add_member', {
          'roomId': editing.id,
          'userId': addId,
          if (peer?.pubKeyJwk != null) 'peerPubJwk': peer!.pubKeyJwk,
        });
      }
      for (final remId in prev.difference(next)) {
        if (remId == _user?.id) continue;
        await _bridge.call('rooms.remove_member', {'roomId': editing.id, 'userId': remId});
      }
      if (!mounted) return;
      showSezarToast(context, 'Saved ${result.name}.', kind: SezarToastKind.ok);
      await _refreshHub();
    }
  }

  Future<void> _openAdminModal() async {
    if (_user == null) return;
    final res = await _bridge.call('admin.list_users');
    if (!mounted) return;
    if (res['ok'] != true) {
      showSezarToast(context, res['error']?.toString() ?? 'Failed to load users.', kind: SezarToastKind.err);
      return;
    }
    final users = ((res['data']['users'] as List?) ?? const [])
        .map((e) => AdminUserRow.fromJson((e as Map).cast<String, dynamic>()))
        .toList();
    final pairing = res['data']['pairingCode']?.toString() ?? '';
    await showAdminModal(
      context,
      currentUserId: _user!.id,
      initialUsers: users,
      initialPairingCode: pairing,
      onCreateUser: (u, n, p, r) async {
        final cr = await _bridge.call('admin.create_user', {
          'body': {'username': u, 'displayName': n, 'password': p, 'role': r},
        });
        return cr['ok'] == true ? null : (cr['error']?.toString() ?? 'Failed to create user.');
      },
      onResetPassword: (uid, pw) async {
        final rr = await _bridge.call('admin.reset_password', {'userId': uid, 'newPassword': pw});
        return rr['ok'] == true ? null : (rr['error']?.toString() ?? 'Reset failed.');
      },
      onDeleteUser: (uid) async {
        final dr = await _bridge.call('admin.delete_user', {'userId': uid});
        return dr['ok'] == true ? null : (dr['error']?.toString() ?? 'Delete failed.');
      },
      onRotatePairing: () async {
        final rr = await _bridge.call('admin.rotate_pairing');
        if (rr['ok'] == true) return (rr['data']['pairingCode']?.toString(), null);
        return (null, rr['error']?.toString() ?? 'Rotation failed.');
      },
      onRefresh: () async {
        final lr = await _bridge.call('admin.list_users');
        if (lr['ok'] != true) return (users, pairing);
        final list = ((lr['data']['users'] as List?) ?? const [])
            .map((e) => AdminUserRow.fromJson((e as Map).cast<String, dynamic>()))
            .toList();
        await _refreshHub();
        return (list, lr['data']['pairingCode']?.toString() ?? pairing);
      },
    );
  }

  Future<void> _openSettings() async {
    await showSettingsModal(
      context,
      initial: SezarAppSettings(
        serverUrl: _serverCtrl.text.trim(),
        themeMode: widget.themeMode,
        transportOverride: _transportOverride,
        screenQuality: _screenQuality,
        mirrorShield: _mirrorShield,
        minimizeToTray: _minimizeToTray,
        forceTransport: _transportForced,
        defaultTransport: _transportDefault,
        selectedMic: _selectedMic,
        selectedCam: _selectedCam,
        selectedSpeaker: _selectedSpeaker,
        osExcludeCapture: _osExcludeCapture,
        sfxEnabled: _sfxEnabled,
      ),
      devices: _devices,
      onRefreshDevices: _bridge.isAvailable ? _loadDevices : null,
      signedIn: _user != null,
      userDisplayName: _user?.displayName,
      userAvatarBase64: _user?.avatarBase64,
      onUploadAvatar: _user == null ? null : _uploadAvatar,
      onDeleteAvatar: _user == null ? null : _deleteAvatar,
      onSave: (next) async {
        widget.onThemeModeChanged(next.themeMode);
        SezarSfx.enabled = next.sfxEnabled;
        setState(() {
          _transportOverride = next.transportOverride;
          _screenQuality = next.screenQuality;
          _mirrorShield = next.mirrorShield;
          _minimizeToTray = next.minimizeToTray;
          _selectedMic = next.selectedMic;
          _selectedCam = next.selectedCam;
          _selectedSpeaker = next.selectedSpeaker;
          _osExcludeCapture = next.osExcludeCapture;
          _sfxEnabled = next.sfxEnabled;
        });
        await _persistPrefs();
        if (next.serverUrl.isNotEmpty && next.serverUrl != _serverCtrl.text.trim()) {
          _serverCtrl.text = next.serverUrl;
          await _connectServer();
        }
      },
      onChangePassword: (cur, nw) async {
        final r = await _bridge.call('auth.change_password', {'currentPassword': cur, 'newPassword': nw});
        return r['ok'] == true ? null : (r['error']?.toString() ?? 'Failed.');
      },
      onLogout: _logout,
    );
  }

  int _countDeviceKind(String kind) {
    final matching = _devices.where((d) => d['kind'] == kind).toList();
    final realCount = matching.where((d) => d['id'] != 'default').length;
    return realCount > 0 ? realCount : matching.length;
  }

  Future<String?> _uploadAvatar() async {
    final path = await showSezarPrompt(
      context,
      title: 'Upload Profile Photo',
      message: 'Enter path to a JPEG, PNG, WebP, or GIF image (max 4 MB).',
      hint: Platform.isWindows ? r'C:\Users\you\Pictures\avatar.png' : '/home/user/avatar.png',
      confirmLabel: 'Upload',
    );
    if (path == null || path.trim().isEmpty || !mounted) return null;
    final file = File(path.trim());
    if (!file.existsSync()) {
      showSezarToast(context, 'File not found.', kind: SezarToastKind.err);
      return 'File not found.';
    }
    final bytes = await file.readAsBytes();
    if (bytes.length > 4 * 1024 * 1024) {
      if (mounted) showSezarToast(context, 'Image exceeds 4 MB limit.', kind: SezarToastKind.err);
      return 'Image exceeds 4 MB limit.';
    }
    final lower = path.toLowerCase();
    final mime = lower.endsWith('.png')
        ? 'image/png'
        : lower.endsWith('.webp')
            ? 'image/webp'
            : lower.endsWith('.gif')
                ? 'image/gif'
                : (lower.endsWith('.jpg') || lower.endsWith('.jpeg'))
                    ? 'image/jpeg'
                    : null;
    if (mime == null) {
      if (mounted) showSezarToast(context, 'Unsupported image format (use JPEG/PNG/WebP/GIF).', kind: SezarToastKind.err);
      return 'Unsupported image format.';
    }
    final b64 = base64Encode(bytes);
    if (_bridge.isAvailable) {
      final res = await _bridge.call('profile.upload_avatar', {'dataBase64': b64, 'mime': mime});
      if (!mounted) return null;
      if (res['ok'] != true) {
        final err = res['error']?.toString() ?? 'Upload failed.';
        showSezarToast(context, err, kind: SezarToastKind.err);
        return err;
      }
    }
    if (mounted && _user != null) {
      setState(() {
        _user = LobbyUser(
          id: _user!.id,
          username: _user!.username,
          displayName: _user!.displayName,
          role: _user!.role,
          avatarBase64: b64,
        );
      });
      showSezarToast(context, 'Profile photo updated.', kind: SezarToastKind.ok);
    }
    return null;
  }

  Future<String?> _deleteAvatar() async {
    if (_bridge.isAvailable) {
      final res = await _bridge.call('profile.delete_avatar');
      if (!mounted) return null;
      if (res['ok'] != true) {
        final err = res['error']?.toString() ?? 'Remove failed.';
        showSezarToast(context, err, kind: SezarToastKind.err);
        return err;
      }
    }
    if (mounted && _user != null) {
      setState(() {
        _user = LobbyUser(
          id: _user!.id,
          username: _user!.username,
          displayName: _user!.displayName,
          role: _user!.role,
          avatarBase64: null,
        );
      });
      showSezarToast(context, 'Profile photo removed.', kind: SezarToastKind.info);
    }
    return null;
  }

  Future<void> _openAvatarMenu() async {
    final hasPhoto = _user?.avatarBase64 != null && _user!.avatarBase64!.isNotEmpty;
    final action = await showDialog<String>(
      context: context,
      barrierColor: const Color(0x99020617),
      builder: (ctx) {
        final c = SezarColors.of(ctx);
        return Dialog(
          backgroundColor: Colors.transparent,
          elevation: 0,
          insetPadding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 320),
            child: SezarPanel(
              padding: const EdgeInsets.all(14),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('Profile Photo', style: TextStyle(color: c.text, fontSize: 13.5, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 10),
                  SezarButton(
                    variant: SezarButtonVariant.primary,
                    onPressed: () => Navigator.of(ctx).pop('upload'),
                    child: const Center(child: Text('Upload photo (max 4 MB)')),
                  ),
                  if (hasPhoto) ...[
                    const SizedBox(height: 8),
                    SezarButton(
                      variant: SezarButtonVariant.danger,
                      onPressed: () => Navigator.of(ctx).pop('remove'),
                      child: const Center(child: Text('Remove photo')),
                    ),
                  ],
                  const SizedBox(height: 8),
                  SezarButton(
                    onPressed: () => Navigator.of(ctx).pop(),
                    child: const Center(child: Text('Cancel')),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
    if (!mounted) return;
    if (action == 'upload') {
      await _uploadAvatar();
    } else if (action == 'remove') {
      await _deleteAvatar();
    }
  }

  Future<void> _copyRoomInvite(HubRoom room) async {
    final keyRes = await _bridge.call('crypto.gen_passphrase');
    final key = keyRes['ok'] == true ? keyRes['data']['passphrase']?.toString() ?? '' : 'auto-key';
    final base = _serverCtrl.text.trim().replaceAll(RegExp(r'/$'), '');
    final link = '$base/?room=${Uri.encodeComponent(room.id)}#k=${Uri.encodeComponent(key)}';
    await Clipboard.setData(ClipboardData(text: link));
    if (!mounted) return;
    showSezarToast(context, 'Invite link copied for #${room.id}.', kind: SezarToastKind.ok);
  }

  @override
  Widget build(BuildContext context) {
    if (_activeRoom != null) {
      return RoomScreen(
        session: _activeRoom!,
        themeMode: widget.themeMode,
        onThemeModeChanged: widget.onThemeModeChanged,
        bridge: _bridge,
        onLeave: () {
          if (mounted) {
            setState(() => _activeRoom = null);
            _refreshHub();
          }
        },
      );
    }
    final c = SezarColors.of(context);
    return Scaffold(
      backgroundColor: c.bgBase,
      body: Stack(
        children: [
          Column(
            children: [
              SezarTitleBar(
                brand: _serverName,
                onClose: _minimizeToTray ? SezarWindowChannel.hide : SezarWindowChannel.close,
              ),
              Expanded(
                child: Center(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.all(18),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 920),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _buildHeader(c),
                          const SizedBox(height: 12),
                          LayoutBuilder(
                            builder: (ctx, box) {
                              final wide = box.maxWidth >= 700;
                              final preview = _buildPreviewPanel(c);
                              final leftCol = _user == null
                                  ? preview
                                  : Column(
                                      crossAxisAlignment: CrossAxisAlignment.stretch,
                                      children: [
                                        preview,
                                        const SizedBox(height: 12),
                                        _buildQuickControlsPanel(c),
                                        const SizedBox(height: 12),
                                        _buildSessionSummaryPanel(c),
                                      ],
                                    );
                              final right = _buildRightPanel(c);
                              if (!wide) {
                                return Column(children: [
                                  preview,
                                  const SizedBox(height: 12),
                                  right,
                                  if (_user != null) ...[
                                    const SizedBox(height: 12),
                                    _buildQuickControlsPanel(c),
                                    const SizedBox(height: 12),
                                    _buildSessionSummaryPanel(c),
                                  ],
                                ]);
                              }
                              return Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Expanded(flex: 108, child: leftCol),
                                  const SizedBox(width: 12),
                                  Expanded(flex: 92, child: right),
                                ],
                              );
                            },
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
          if (_incomingCall != null)
            IncomingRingOverlay(
              call: _incomingCall!,
              busy: _answeringCall,
              onDecline: () async {
                final cid = _incomingCall!.callId;
                setState(() {
                  _incomingCall = null;
                  _answeringCall = false;
                });
                await _bridge.call('calls.decline', {'callId': cid});
              },
              onAcceptAudio: _incomingCall!.video
                  ? () => _acceptIncomingCall(_incomingCall!, acceptVideo: false)
                  : null,
              onAccept: () => _acceptIncomingCall(_incomingCall!, acceptVideo: _incomingCall!.video),
            ),
          if (_outgoingTargetName != null)
            OutgoingRingOverlay(
              targetName: _outgoingTargetName!,
              video: _outgoingVideo,
              statusText: _outgoingStatus,
              onCancel: () async {
                _outgoingTimer?.cancel();
                final cid = _outgoingCallId;
                setState(() {
                  _outgoingCallId = null;
                  _outgoingTargetName = null;
                  _outgoingStatus = null;
                });
                if (cid != null) await _bridge.call('calls.cancel', {'callId': cid});
              },
            ),
        ],
      ),
    );
  }

  Widget _buildHeader(SezarColors c) {
    return LayoutBuilder(
      builder: (ctx, box) {
        final actions = Wrap(
          spacing: 6,
          runSpacing: 6,
          alignment: WrapAlignment.end,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            if (_user != null)
              SezarButton(
                compact: true,
                onPressed: () => showCompanionDmModal(
                  context,
                  bridge: _bridge,
                  peers: _peers,
                  currentUserId: _user!.id,
                ),
                child: const Text('Messages'),
              ),
            SezarButton(
              compact: true,
              onPressed: () {
                final next = c.isDark ? SezarThemeMode.light : SezarThemeMode.dark;
                widget.onThemeModeChanged(next);
                _persistPrefs(themeMode: next);
              },
              child: SezarIcon(c.isDark ? 'wb_sun' : 'wb_moon', size: 13, color: c.textMuted),
            ),
            SezarButton(
              compact: true,
              onPressed: _openSettings,
              child: SezarIcon('ui_08_lobby-settings-btn', size: 13, color: c.textMuted),
            ),
            SezarStatusChip(
              label: 'E2EE Ready ($_cipherLabel)',
              variant: SezarChipVariant.ok,
            ),
          ],
        );

        final brand = Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 30,
              height: 30,
              decoration: BoxDecoration(
                color: c.accentSoft,
                borderRadius: BorderRadius.circular(7),
                border: Border.all(color: c.accentBorder),
              ),
              alignment: Alignment.center,
              child: SezarIcon('ui_16_e2ee-badge-btn', size: 15, color: c.accent),
            ),
            const SizedBox(width: 9),
            Flexible(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(_serverName, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleLarge),
                  Text(
                    'E2EE Webinar · Max $_maxParticipants',
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: c.textMuted, fontSize: 11.0),
                  ),
                ],
              ),
            ),
          ],
        );

        if (box.maxWidth < 680) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              brand,
              const SizedBox(height: 8),
              Align(alignment: Alignment.centerLeft, child: actions),
            ],
          );
        }
        return Row(
          children: [
            Expanded(child: brand),
            const SizedBox(width: 12),
            actions,
          ],
        );
      },
    );
  }

  Widget _buildPreviewPanel(SezarColors c) {
    return SezarPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AspectRatio(
            aspectRatio: 16 / 9,
            child: Container(
              decoration: BoxDecoration(
                color: c.bgVideo,
                borderRadius: BorderRadius.circular(SezarColors.radiusMd),
                border: Border.all(color: c.borderSubtle),
              ),
              child: Stack(
                fit: StackFit.expand,
                alignment: Alignment.center,
                children: [
                  if (_camOn && _bridge.isAvailable)
                    SezarVideoView(
                      bridge: _bridge,
                      streamKey: 'local:camera',
                      mirror: true,
                      placeholder: Center(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: const [
                            SezarIcon('ui_11_preview-cam-btn', size: 32, color: Color(0xFF94A3B8)),
                            SizedBox(height: 6),
                            Text('Camera ready', style: TextStyle(color: Color(0xFF94A3B8), fontSize: 11.5)),
                          ],
                        ),
                      ),
                    )
                  else
                    Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const SezarIcon('ui_09_preview-placeholder', size: 32, color: Color(0xFF94A3B8)),
                          const SizedBox(height: 6),
                          Text(
                            _camOn ? 'Camera ready' : 'Camera is off',
                            style: const TextStyle(color: Color(0xFF94A3B8), fontSize: 11.5),
                          ),
                        ],
                      ),
                    ),
                  Positioned(
                    bottom: 12,
                    left: 0,
                    right: 0,
                    child: Center(
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          _roundMediaBtn(c, _micOn ? 'ui_10_preview-mic-btn' : 'tile_mic_off', _micOn, () => setState(() => _micOn = !_micOn)),
                          const SizedBox(width: 8),
                          _roundMediaBtn(c, _camOn ? 'ui_11_preview-cam-btn' : 'ui_09_preview-placeholder', _camOn, () {
                            final next = !_camOn;
                            setState(() => _camOn = next);
                            if (_bridge.isAvailable) {
                              if (next) {
                                _bridge.call('media.start_local_preview', {'deviceId': _selectedCam});
                              } else {
                                _bridge.call('media.stop_local_preview');
                              }
                            }
                          }),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Microphone', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
                    const SizedBox(height: 4),
                    SezarSelect<String>(
                      compact: true,
                      value: _selectedMic,
                      options: _deviceOptions('audioinput', 'Default microphone'),
                      onChanged: (v) {
                        setState(() => _selectedMic = v);
                        _persistPrefs();
                      },
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Camera', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
                    const SizedBox(height: 4),
                    SezarSelect<String>(
                      compact: true,
                      value: _selectedCam,
                      options: _deviceOptions('videoinput', 'Default camera'),
                      onChanged: (v) {
                        setState(() => _selectedCam = v);
                        _persistPrefs();
                        if (_camOn && _bridge.isAvailable) {
                          _bridge.call('media.start_local_preview', {'deviceId': v});
                        }
                      },
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: Wrap(
                  spacing: 5,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    SezarStatusChip(
                      label: _effectiveTransport == 'tls'
                          ? 'TLS/DTLS'
                          : (_effectiveTransport == 'tcp' ? 'TCP Only' : 'Auto (UDP)'),
                      tiny: true,
                    ),
                    if (!_webClientEnabled)
                      const SezarStatusChip(label: 'Desktop', variant: SezarChipVariant.ok, tiny: true),
                    SezarStatusChip(label: _cipherLabel, tiny: true),
                    SezarStatusChip(
                      label: '${_countDeviceKind('audioinput')} mic · ${_countDeviceKind('videoinput')} cam · ${_countDeviceKind('audiooutput')} spk',
                      tiny: true,
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 6),
              MouseRegion(
                cursor: SystemMouseCursors.click,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: _refreshingDevices ? null : _loadDevices,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 2),
                    child: Text(
                      _refreshingDevices ? 'Scanning…' : 'Refresh devices',
                      style: TextStyle(color: c.accentText, fontSize: 10.2, fontWeight: FontWeight.w600),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildQuickControlsPanel(SezarColors c) {
    final activeTransport = _effectiveTransport;
    return SezarPanel(
      padding: const EdgeInsets.all(11),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text('AUDIO & STREAM DEFAULTS', style: TextStyle(color: c.textMuted, fontSize: 10.2, fontWeight: FontWeight.w700, letterSpacing: 0.4)),
              const Spacer(),
              Text('Auto-saved', style: TextStyle(color: c.textDim, fontSize: 9.8)),
            ],
          ),
          const SizedBox(height: 8),
          Text('Speaker', style: TextStyle(color: c.textMuted, fontSize: 10.8)),
          const SizedBox(height: 3),
          SezarSelect<String>(
            compact: true,
            value: _selectedSpeaker,
            options: _deviceOptions('audiooutput', 'Default speaker'),
            onChanged: (v) {
              setState(() => _selectedSpeaker = v);
              _persistPrefs();
            },
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Text('Transport', style: TextStyle(color: c.textMuted, fontSize: 10.8)),
              const Spacer(),
              if (_transportForced)
                Text('Locked by server', style: TextStyle(color: c.textDim, fontSize: 9.8)),
            ],
          ),
          const SizedBox(height: 3),
          SezarSegTabs<String>(
            value: activeTransport,
            items: [
              ('auto', 'Auto', !_transportForced || activeTransport == 'auto'),
              ('tcp', 'TCP', !_transportForced || activeTransport == 'tcp'),
              ('tls', 'TLS', !_transportForced || activeTransport == 'tls'),
            ],
            onChanged: (v) {
              if (_transportForced) return;
              setState(() => _transportOverride = v);
              _persistPrefs();
            },
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Screen quality', style: TextStyle(color: c.textMuted, fontSize: 10.8)),
                    const SizedBox(height: 3),
                    SezarSegTabs<String>(
                      value: _screenQuality == 'med' ? 'medium' : _screenQuality,
                      items: const [
                        ('low', 'Low', true),
                        ('medium', 'Med', true),
                        ('high', 'High', true),
                      ],
                      onChanged: (v) {
                        setState(() => _screenQuality = v);
                        _persistPrefs();
                      },
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Mirror shield', style: TextStyle(color: c.textMuted, fontSize: 10.8)),
                    const SizedBox(height: 3),
                    SezarSegTabs<String>(
                      value: _mirrorShield,
                      items: const [
                        ('off', 'Off', true),
                        ('blur', 'Blur', true),
                        ('brand', 'Brand', true),
                      ],
                      onChanged: (v) {
                        setState(() => _mirrorShield = v);
                        _persistPrefs();
                      },
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
            decoration: BoxDecoration(
              color: c.bgElevated.withValues(alpha: 0.55),
              borderRadius: BorderRadius.circular(SezarColors.radiusSm),
              border: Border.all(color: c.borderSubtle),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Text('Sound effects (ring & reactions)', style: TextStyle(color: c.text, fontSize: 10.8)),
                ),
                SezarSwitch(
                  value: _sfxEnabled,
                  onChanged: (v) {
                    SezarSfx.enabled = v;
                    setState(() => _sfxEnabled = v);
                    _persistPrefs();
                  },
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSessionSummaryPanel(SezarColors c) {
    final onlineCount = _peers.where((p) => p.online).length;
    final hostLabel = _serverCtrl.text.trim().replaceFirst(RegExp(r'^https?://'), '');
    final u = _user;
    return SezarPanel(
      padding: const EdgeInsets.all(11),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text('SESSION & SECURITY', style: TextStyle(color: c.textMuted, fontSize: 10.2, fontWeight: FontWeight.w700, letterSpacing: 0.4)),
              const Spacer(),
              if (u?.role == 'admin')
                MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: _openAdminModal,
                    child: Text('Manage Users', style: TextStyle(color: c.accentText, fontSize: 10.5, fontWeight: FontWeight.w700)),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                flex: 3,
                child: _summaryStatTile(c, 'Server', hostLabel.isEmpty ? 'Not set' : hostLabel, mono: true),
              ),
              const SizedBox(width: 6),
              Expanded(
                flex: 2,
                child: _summaryStatTile(c, 'Online', '$onlineCount / ${_peers.length}'),
              ),
              const SizedBox(width: 6),
              Expanded(
                flex: 2,
                child: _summaryStatTile(c, 'Capacity', '$_maxParticipants peers', accent: true),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _summaryStatTile(SezarColors c, String label, String value, {bool mono = false, bool accent = false}) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 7),
      decoration: BoxDecoration(
        color: c.bgElevated.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(SezarColors.radiusSm),
        border: Border.all(color: c.borderSubtle),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: TextStyle(color: c.textDim, fontSize: 9.8)),
          const SizedBox(height: 2),
          Text(
            value,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              color: accent ? c.accentText : c.text,
              fontSize: 11.2,
              fontWeight: FontWeight.w600,
              fontFamilyFallback: mono ? SezarTheme.monoFallback : null,
            ),
          ),
        ],
      ),
    );
  }

  List<SezarSelectOption<String>> _deviceOptions(String kind, String fallbackLabel) {
    final matching = _devices.where((d) => d['kind'] == kind).toList();
    if (matching.isEmpty) {
      return [SezarSelectOption(value: 'default', label: fallbackLabel)];
    }
    return [
      for (final d in matching)
        SezarSelectOption(
          value: d['id']?.toString() ?? 'default',
          label: d['label']?.toString() ?? fallbackLabel,
        ),
    ];
  }

  Widget _roundMediaBtn(SezarColors c, String icon, bool active, VoidCallback onTap) {
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          width: 34,
          height: 34,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: active ? c.accentSoft : const Color(0xCC2A1216),
            border: Border.all(color: active ? c.accentBorder : const Color(0x88E5484D)),
          ),
          alignment: Alignment.center,
          child: SezarIcon(icon, size: 15, color: active ? c.accentText : const Color(0xFFFDA4AF)),
        ),
      ),
    );
  }

  Widget _buildRightPanel(SezarColors c) {
    return SezarPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_errorMsg != null) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
              margin: const EdgeInsets.only(bottom: 10),
              decoration: BoxDecoration(
                color: c.dangerSoft,
                borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                border: Border.all(color: c.danger.withValues(alpha: 0.4)),
              ),
              child: Text(_errorMsg!, style: TextStyle(color: c.dangerText, fontSize: 11.5)),
            ),
          ],

          if (!_serverConnected)
            _buildServerConnectForm(c)
          else if (_needsAdminSetup && _user == null)
            _buildAdminSetupForm(c)
          else ...[
            if (_authMode == 'both') ...[
              SezarSegTabs<String>(
                value: _authTab,
                items: const [
                  ('account', 'Account', true),
                  ('guest', 'Guest', true),
                ],
                onChanged: (v) => setState(() => _authTab = v),
              ),
              const SizedBox(height: 10),
            ],
            if (_authTab == 'guest')
              _buildGuestJoinForm(c)
            else if (_user == null)
              _buildAccountLoginForm(c)
            else
              _buildThreeSectionHub(c),
          ],
          const SizedBox(height: 10),
          // Zero-knowledge footer box (exact match to v40_lobby_dark.png)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
            decoration: BoxDecoration(
              color: c.accentSoft,
              borderRadius: BorderRadius.circular(SezarColors.radiusSm),
              border: Border.all(color: c.accentBorder.withValues(alpha: 0.55)),
            ),
            child: Row(
              children: [
                SezarIcon('ui_16_e2ee-badge-btn', size: 13, color: c.accentText),
                const SizedBox(width: 7),
                Expanded(
                  child: Text(
                    'Zero-knowledge E2EE · Room keys never leave client devices.',
                    style: TextStyle(color: c.textMuted, fontSize: 10.5),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildServerConnectForm(SezarColors c) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Connect', style: TextStyle(color: c.textMuted, fontSize: 11.0, fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        Text('Server URL', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
        const SizedBox(height: 4),
        SezarInput(controller: _serverCtrl, mono: true, hint: 'https://webinar.example.com', onSubmitted: (_) => _connectServer()),
        const SizedBox(height: 12),
        SezarButton(
          variant: SezarButtonVariant.primary,
          onPressed: _busy ? null : _connectServer,
          child: Center(child: Text(_busy ? 'Connecting…' : 'Connect')),
        ),
      ],
    );
  }

  Widget _buildAdminSetupForm(SezarColors c) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: c.accentSoft,
            borderRadius: BorderRadius.circular(SezarColors.radiusSm),
            border: Border.all(color: c.accentBorder),
          ),
          child: Text(
            'First-time setup: enter your server verification code once to create the Administrator account directly from this client.',
            style: TextStyle(color: c.text, fontSize: 11.5),
          ),
        ),
        if (_setupRequiresPairing) ...[
          const SizedBox(height: 10),
          Text('Server verification code', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
          const SizedBox(height: 4),
          SezarInput(controller: _pairCtrl, mono: true, hint: 'XXXXX-XXXXX'),
        ],
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Admin username', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
                  const SizedBox(height: 4),
                  SezarInput(controller: _setupUserCtrl, hint: 'admin'),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Display name', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
                  const SizedBox(height: 4),
                  SezarInput(controller: _setupNameCtrl, hint: 'Administrator'),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Text('Password (min. 8 chars)', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
        const SizedBox(height: 4),
        SezarInput(controller: _setupPwCtrl, obscureText: true, hint: 'Strong password'),
        const SizedBox(height: 12),
        SezarButton(
          variant: SezarButtonVariant.primary,
          onPressed: _busy ? null : _submitAdminSetup,
          child: Center(child: Text(_busy ? 'Creating…' : 'Create Admin & Sign In')),
        ),
      ],
    );
  }

  Widget _buildAccountLoginForm(SezarColors c) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Sign in', style: TextStyle(color: c.textMuted, fontSize: 11.0, fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        Text('Username', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
        const SizedBox(height: 4),
        SezarInput(controller: _loginUserCtrl, hint: 'username'),
        const SizedBox(height: 8),
        Text('Password', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
        const SizedBox(height: 4),
        SezarInput(controller: _loginPwCtrl, obscureText: true, hint: '••••••••', onSubmitted: (_) => _submitLogin()),
        const SizedBox(height: 12),
        SezarButton(
          variant: SezarButtonVariant.primary,
          onPressed: _busy ? null : _submitLogin,
          child: Center(child: Text(_busy ? 'Signing in…' : 'Sign In')),
        ),
      ],
    );
  }

  void _applyInviteUrl(String raw) {
    try {
      final uri = Uri.parse(raw.trim());
      final room = uri.queryParameters['room']?.trim() ?? '';
      final inviteTok = (uri.queryParameters['invite'] ?? uri.queryParameters['token'] ?? '').trim();
      String key = uri.queryParameters['k']?.trim() ?? '';
      if (key.isEmpty && uri.fragment.isNotEmpty) {
        final frag = Uri.splitQueryString(uri.fragment);
        key = frag['k']?.trim() ?? '';
      }
      if (room.isEmpty && key.isEmpty && inviteTok.isEmpty) {
        showSezarToast(context, 'No invite parameters found in link.', kind: SezarToastKind.err);
        return;
      }
      setState(() {
        _authTab = 'guest';
        if (room.isNotEmpty) _guestRoomCtrl.text = room;
        if (key.isNotEmpty) _guestKeyCtrl.text = key;
        _inviteToken = inviteTok;
        _inviteLoadedLabel = room.isNotEmpty
            ? 'Invite loaded · #$room'
            : inviteTok.isNotEmpty
                ? 'Signed invite loaded'
                : 'Invite key loaded';
      });
      showSezarToast(context, 'Invite loaded.', kind: SezarToastKind.ok);
    } catch (_) {
      showSezarToast(context, 'Invalid invite link format.', kind: SezarToastKind.err);
    }
  }

  Future<void> _pasteInviteLink() async {
    final data = await Clipboard.getData('text/plain');
    final raw = data?.text?.trim() ?? '';
    if (raw.isEmpty || !mounted) {
      if (mounted) showSezarToast(context, 'Clipboard is empty.', kind: SezarToastKind.info);
      return;
    }
    _applyInviteUrl(raw);
  }

  Future<void> _rotateGuestKey() async {
    if (!_bridge.isAvailable) return;
    final kRes = await _bridge.call('crypto.gen_passphrase');
    if (mounted && kRes['ok'] == true) {
      setState(() => _guestKeyCtrl.text = kRes['data']['passphrase']?.toString() ?? '');
      showSezarToast(context, 'Rotated E2EE key.', kind: SezarToastKind.ok);
    }
  }

  Widget _buildGuestJoinForm(SezarColors c) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_inviteLoadedLabel != null) ...[
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
            margin: const EdgeInsets.only(bottom: 8),
            decoration: BoxDecoration(
              color: c.accentSoft,
              borderRadius: BorderRadius.circular(SezarColors.radiusSm),
              border: Border.all(color: c.accentBorder),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Text(_inviteLoadedLabel!, style: TextStyle(color: c.accentText, fontSize: 11.0, fontWeight: FontWeight.w600)),
                ),
                MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () => setState(() {
                      _inviteLoadedLabel = null;
                      _inviteToken = '';
                    }),
                    child: Text('Clear', style: TextStyle(color: c.dangerText, fontSize: 10.5, fontWeight: FontWeight.w600)),
                  ),
                ),
              ],
            ),
          ),
        ],
        Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Display name', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
                  const SizedBox(height: 4),
                  SezarInput(controller: _guestNameCtrl, hint: 'Your name'),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Room ID', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
                  const SizedBox(height: 4),
                  SezarInput(controller: _guestRoomCtrl, mono: true, hint: 'team-room'),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(child: Text('Room password (optional)', style: TextStyle(color: c.textMuted, fontSize: 11.0))),
            MouseRegion(
              cursor: SystemMouseCursors.click,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: _pasteInviteLink,
                child: Text('Paste Invite', style: TextStyle(color: c.accentText, fontSize: 10.5, fontWeight: FontWeight.w600)),
              ),
            ),
          ],
        ),
        const SizedBox(height: 4),
        SezarInput(controller: _guestPwCtrl, mono: true, obscureText: true, hint: 'Leave blank if open'),
        const SizedBox(height: 8),
        MouseRegion(
          cursor: SystemMouseCursors.click,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => setState(() => _guestAdvOpen = !_guestAdvOpen),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
              decoration: BoxDecoration(
                color: c.bgElevated.withValues(alpha: 0.6),
                borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                border: Border.all(color: c.borderSubtle),
              ),
              child: Row(
                children: [
                  Text(_guestAdvOpen ? '▾' : '▸', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
                  const SizedBox(width: 6),
                  Text('Advanced E2EE key', style: TextStyle(color: c.textMuted, fontSize: 11.0, fontWeight: FontWeight.w600)),
                  const Spacer(),
                  Text(_cipherLabel, style: TextStyle(color: c.accentText, fontSize: 9.8, fontFamilyFallback: SezarTheme.monoFallback)),
                ],
              ),
            ),
          ),
        ),
        if (_guestAdvOpen) ...[
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(child: Text('E2EE key (auto-generated)', style: TextStyle(color: c.textMuted, fontSize: 10.5))),
              MouseRegion(
                cursor: SystemMouseCursors.click,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: _rotateGuestKey,
                  child: Text('Rotate', style: TextStyle(color: c.accentText, fontSize: 10.5, fontWeight: FontWeight.w600)),
                ),
              ),
              const SizedBox(width: 10),
              MouseRegion(
                cursor: SystemMouseCursors.click,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => setState(() => _hideGuestKey = !_hideGuestKey),
                  child: Text(_hideGuestKey ? 'Show' : 'Hide', style: TextStyle(color: c.accentText, fontSize: 10.5, fontWeight: FontWeight.w600)),
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          SezarInput(controller: _guestKeyCtrl, mono: true, obscureText: _hideGuestKey),
        ],
        const SizedBox(height: 10),
        _buildProtocolBar(c),
        const SizedBox(height: 10),
        Row(
          children: [
            SezarButton(
              onPressed: () async {
                final room = _guestRoomCtrl.text.trim();
                final base = _serverCtrl.text.trim().replaceAll(RegExp(r'/$'), '');
                final link = '$base/?room=${Uri.encodeComponent(room.isEmpty ? 'team-room' : room)}#k=${Uri.encodeComponent(_guestKeyCtrl.text.trim())}';
                await Clipboard.setData(ClipboardData(text: link));
                if (mounted) showSezarToast(context, 'Invite link copied.', kind: SezarToastKind.ok);
              },
              child: const Text('Copy Invite'),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: SezarButton(
                variant: SezarButtonVariant.primary,
                onPressed: () {
                  final room = _guestRoomCtrl.text.trim();
                  if (room.isEmpty) {
                    showSezarToast(context, 'Enter a room ID.', kind: SezarToastKind.err);
                    return;
                  }
                  _enterRoom(
                    roomId: room,
                    engine: _engine,
                    transportMode: _effectiveTransport,
                    roomKey: _guestKeyCtrl.text.trim(),
                    video: _camOn,
                    password: _guestPwCtrl.text,
                    inviteToken: _inviteToken,
                  );
                },
                child: const Center(child: Text('Join Webinar')),
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildProtocolBar(SezarColors c) {
    final hint = _engine == 'p2p'
        ? '1:1 Direct · internal STUN'
        : (_engine == 'turn' ? 'Mesh max 3 · auto-scales' : 'SFU · max $_maxParticipants');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Text('Protocol', style: TextStyle(color: c.textMuted, fontSize: 11.0)),
            const Spacer(),
            Text(hint, style: TextStyle(color: c.textDim, fontSize: 10.5, fontFamilyFallback: SezarTheme.monoFallback)),
          ],
        ),
        const SizedBox(height: 4),
        SezarSegTabs<String>(
          value: _engine,
          items: [
            ('livekit', _livekitEnabled ? 'LiveKit' : 'LiveKit (Off)', _livekitEnabled),
            ('turn', _turnEnabled ? 'TURN' : 'TURN (Off)', _turnEnabled),
            if (_p2pEnabled) ('p2p', 'P2P 1:1', true),
          ],
          onChanged: (v) => setState(() => _engine = v),
        ),
      ],
    );
  }

  Widget _buildThreeSectionHub(SezarColors c) {
    final u = _user!;
    final groupCalls = _rooms.where((r) => r.kind == 'group_call').toList();
    final webinars = _rooms.where((r) => r.kind == 'webinar').toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // Account Banner (exact match to v40_lobby_dark.png)
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          decoration: BoxDecoration(
            color: c.bgElevated,
            borderRadius: BorderRadius.circular(SezarColors.radiusMd),
            border: Border.all(color: c.border),
          ),
          child: Row(
            children: [
              MouseRegion(
                cursor: SystemMouseCursors.click,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: _openAvatarMenu,
                  child: Tooltip(
                    message: 'Change profile photo',
                    child: SezarAvatar(displayName: u.displayName, size: 32, online: true, base64Data: u.avatarBase64, fallbackTint: const Color(0xFF7F1D1D)),
                  ),
                ),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      '${u.displayName} (@${u.username})',
                      style: TextStyle(color: c.text, fontSize: 12.0, fontWeight: FontWeight.w700),
                    ),
                    SezarStatusChip(label: u.role.toUpperCase(), tiny: true, variant: SezarChipVariant.ok),
                  ],
                ),
              ),
              if (u.role == 'admin') ...[
                MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: _openAdminModal,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                      child: Text('Users', style: TextStyle(color: c.accentText, fontSize: 11.0, fontWeight: FontWeight.w600)),
                    ),
                  ),
                ),
                const SizedBox(width: 4),
              ],
              MouseRegion(
                cursor: SystemMouseCursors.click,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: _logout,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                    child: Text('Sign out', style: TextStyle(color: c.dangerText, fontSize: 11.0, fontWeight: FontWeight.w600)),
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),
        _buildProtocolBar(c),
        const SizedBox(height: 10),

        // ① CONTACTS / DIRECT CALL
        _sectionCard(
          c,
          numBadge: '1',
          title: 'CONTACTS / DIRECT CALL',
          actionLabel: 'Refresh',
          onAction: _refreshHub,
          child: _peers.isEmpty
              ? Text('No teammates yet.', style: TextStyle(color: c.textDim, fontSize: 11.0))
              : Column(
                  children: [
                    for (int i = 0; i < _peers.length; i++) ...[
                      if (i > 0) const SizedBox(height: 6),
                      _contactRow(c, _peers[i]),
                    ],
                  ],
                ),
        ),
        const SizedBox(height: 10),

        // ② GROUP CALL
        _sectionCard(
          c,
          numBadge: '2',
          title: 'GROUP CALL',
          actionLabel: '+ New',
          onAction: () => _openRoomEditor(isGroupCall: true),
          child: groupCalls.isEmpty
              ? Text('No group profiles yet. Click "+ New" to create one.', style: TextStyle(color: c.textDim, fontSize: 11.0))
              : Column(
                  children: [
                    for (int i = 0; i < groupCalls.length; i++) ...[
                      if (i > 0) const SizedBox(height: 6),
                      _groupCallRow(c, groupCalls[i]),
                    ],
                  ],
                ),
        ),
        const SizedBox(height: 10),

        // ③ GROUP WEBINAR ROOMS
        _sectionCard(
          c,
          numBadge: '3',
          title: 'GROUP WEBINAR ROOMS',
          actionLabel: '+ New',
          onAction: () => _openRoomEditor(isGroupCall: false),
          child: webinars.isEmpty
              ? Text('No webinar rooms yet. Click "+ New" to create one.', style: TextStyle(color: c.textDim, fontSize: 11.0))
              : Column(
                  children: [
                    for (int i = 0; i < webinars.length; i++) ...[
                      if (i > 0) const SizedBox(height: 6),
                      _webinarRoomCard(c, webinars[i]),
                    ],
                  ],
                ),
        ),
      ],
    );
  }

  Widget _sectionCard(
    SezarColors c, {
    required String numBadge,
    required String title,
    required String actionLabel,
    required VoidCallback onAction,
    required Widget child,
  }) {
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: c.bgElevated.withValues(alpha: 0.55),
        borderRadius: BorderRadius.circular(SezarColors.radiusMd),
        border: Border.all(color: c.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 17,
                height: 17,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: c.accentSoft,
                  border: Border.all(color: c.accentBorder),
                ),
                alignment: Alignment.center,
                child: Text(numBadge, style: TextStyle(color: c.accentText, fontSize: 9.5, fontWeight: FontWeight.w700)),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  title,
                  style: TextStyle(color: c.textMuted, fontSize: 10.5, fontWeight: FontWeight.w700, letterSpacing: 0.4),
                ),
              ),
              MouseRegion(
                cursor: SystemMouseCursors.click,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: onAction,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                    child: Text(actionLabel, style: TextStyle(color: c.accentText, fontSize: 11.0, fontWeight: FontWeight.w700)),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          child,
        ],
      ),
    );
  }

  Widget _contactRow(SezarColors c, HubPeer p) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 7),
      decoration: BoxDecoration(
        color: c.bgPanel,
        borderRadius: BorderRadius.circular(SezarColors.radiusSm),
        border: Border.all(color: c.borderSubtle),
      ),
      child: Row(
        children: [
          SezarAvatar(displayName: p.displayName, size: 32, online: p.online, base64Data: p.avatarBase64),
          const SizedBox(width: 9),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(p.displayName, overflow: TextOverflow.ellipsis, style: TextStyle(color: c.text, fontSize: 12.0, fontWeight: FontWeight.w600)),
                Text(
                  p.online ? '@${p.username} · online' : '@${p.username} · offline',
                  style: TextStyle(color: p.online ? c.onlineRing : c.textDim, fontSize: 10.5, fontFamilyFallback: SezarTheme.monoFallback),
                ),
              ],
            ),
          ),
          Opacity(
            opacity: p.online ? 1.0 : 0.48,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                _callIconBtn(c, 'hub_phone', primary: false, onTap: () => _ringDirect(p, false)),
                const SizedBox(width: 5),
                _callIconBtn(c, 'hub_video', primary: p.online, onTap: () => _ringDirect(p, true)),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _groupCallRow(SezarColors c, HubRoom g) {
    final canEdit = g.createdBy == _user?.id;
    final canDelete = canEdit || _user?.role == 'admin';
    final memberPeers = g.members
        .map((id) => _peers.where((p) => p.id == id).firstOrNull)
        .whereType<HubPeer>()
        .take(3)
        .toList();
    final avatarItems = memberPeers.isNotEmpty
        ? memberPeers.map((p) => (p.displayName, p.avatarBase64)).toList()
        : [(g.name.isNotEmpty ? g.name : 'G', null)];
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 7),
      decoration: BoxDecoration(
        color: c.bgPanel,
        borderRadius: BorderRadius.circular(SezarColors.radiusSm),
        border: Border.all(color: c.borderSubtle),
      ),
      child: Row(
        children: [
          SizedBox(
            width: 26.0 + (avatarItems.length - 1) * 19.0,
            height: 26,
            child: Stack(
              children: [
                for (int i = avatarItems.length - 1; i >= 0; i--)
                  Positioned(
                    left: i * 19.0,
                    child: Container(
                      decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: c.bgPanel, width: 2)),
                      child: SezarAvatar(
                        displayName: avatarItems[i].$1,
                        size: 22,
                        base64Data: avatarItems[i].$2,
                        fallbackTint: i == 0 ? const Color(0xFF991B1B) : c.bgElevated,
                      ),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(g.name, overflow: TextOverflow.ellipsis, style: TextStyle(color: c.text, fontSize: 12.0, fontWeight: FontWeight.w600)),
                Text('${g.members.length} members', style: TextStyle(color: c.textDim, fontSize: 10.5)),
              ],
            ),
          ),
          _callIconBtn(c, 'hub_phone', primary: false, onTap: () => _ringGroup(g, false)),
          const SizedBox(width: 5),
          _callIconBtn(c, 'hub_video', primary: true, onTap: () => _ringGroup(g, true)),
          if (canEdit) ...[
            const SizedBox(width: 5),
            _smallActionBtn(c, 'hub_edit', onTap: () => _openRoomEditor(isGroupCall: true, editing: g)),
          ],
          if (canDelete) ...[
            const SizedBox(width: 4),
            _tinyDeleteBtn(c, () async {
              final ok = await showSezarConfirm(context, title: 'Delete Group', message: 'Delete "${g.name}"?', confirmLabel: 'Delete', danger: true);
              if (!ok) return;
              await _bridge.call('rooms.delete', {'roomId': g.id});
              await _refreshHub();
            }),
          ],
        ],
      ),
    );
  }

  Widget _webinarRoomCard(SezarColors c, HubRoom r) {
    final canEdit = r.createdBy == _user?.id;
    final canDelete = canEdit || _user?.role == 'admin';
    final engLabel = r.activeEngine == 'turn' ? 'TURN' : 'LiveKit';
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: c.bgPanel,
        borderRadius: BorderRadius.circular(SezarColors.radiusSm),
        border: Border.all(color: c.borderSubtle),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(r.name, style: TextStyle(color: c.text, fontSize: 12.5, fontWeight: FontWeight.w700)),
                    const SizedBox(height: 1),
                    Text(
                      '${r.id} · $engLabel · ${r.activeTransportMode.toUpperCase()} · ${r.onlineCount}/${r.maxParticipants}',
                      style: TextStyle(color: c.textDim, fontSize: 10.2, fontFamilyFallback: SezarTheme.monoFallback),
                    ),
                    if (r.description.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(r.description, style: TextStyle(color: c.textMuted, fontSize: 11.0)),
                    ],
                  ],
                ),
              ),
              if (canEdit)
                _smallActionBtn(c, 'hub_edit', onTap: () => _openRoomEditor(isGroupCall: false, editing: r)),
              if (canDelete) ...[
                const SizedBox(width: 4),
                _tinyDeleteBtn(c, () async {
                  final ok = await showSezarConfirm(context, title: 'Delete Room', message: 'Delete "${r.name}"?', confirmLabel: 'Delete', danger: true);
                  if (!ok) return;
                  await _bridge.call('rooms.delete', {'roomId': r.id});
                  await _refreshHub();
                }),
              ],
            ],
          ),
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              SezarButton(
                compact: true,
                onPressed: () => _copyRoomInvite(r),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    SezarIcon('hub_copy', size: 11, color: c.textMuted),
                    const SizedBox(width: 5),
                    const Text('Copy Invite'),
                  ],
                ),
              ),
              const SizedBox(width: 6),
              SezarButton(
                compact: true,
                variant: SezarButtonVariant.primary,
                onPressed: () => _enterRoom(
                  roomId: r.id,
                  engine: r.activeEngine,
                  transportMode: r.activeTransportMode,
                  roomKey: '',
                  video: _camOn,
                ),
                child: const Text('Join Webinar'),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _callIconBtn(SezarColors c, String icon, {required bool primary, required VoidCallback onTap}) {
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          width: 28,
          height: 28,
          decoration: BoxDecoration(
            color: primary ? c.accent : c.accentSoft,
            borderRadius: BorderRadius.circular(SezarColors.radiusSm),
            border: Border.all(color: primary ? c.accent : c.accentBorder),
          ),
          alignment: Alignment.center,
          child: SezarIcon(icon, size: 13, color: primary ? c.accentOn : c.accentText),
        ),
      ),
    );
  }

  Widget _smallActionBtn(SezarColors c, String icon, {required VoidCallback onTap}) {
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          width: 26,
          height: 26,
          decoration: BoxDecoration(
            color: c.bgElevated,
            borderRadius: BorderRadius.circular(SezarColors.radiusSm),
            border: Border.all(color: c.border),
          ),
          alignment: Alignment.center,
          child: SezarIcon(icon, size: 12, color: c.textMuted),
        ),
      ),
    );
  }

  Widget _tinyDeleteBtn(SezarColors c, VoidCallback onTap) {
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
          child: SezarIcon('hub_close', size: 11, color: c.dangerText),
        ),
      ),
    );
  }
}
