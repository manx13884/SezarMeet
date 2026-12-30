import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';
import '../widgets/sezar_controls.dart';
import '../widgets/sezar_extra_controls.dart';
import '../widgets/sezar_select.dart';
import '../widgets/sezar_toast.dart';

class RoomStatsData {
  final int? rttMs;
  final String transportLabel;
  final String selectedMode;
  final String engine;
  final String cipher;
  final double packetLossPct;
  final double uplinkKbps;
  final double downlinkKbps;

  const RoomStatsData({
    this.rttMs,
    this.transportLabel = '--',
    this.selectedMode = 'auto',
    this.engine = 'livekit',
    this.cipher = 'AES-256-GCM',
    this.packetLossPct = 0.0,
    this.uplinkKbps = 0.0,
    this.downlinkKbps = 0.0,
  });

  factory RoomStatsData.fromJson(Map<String, dynamic> j, {int keySize = 256}) => RoomStatsData(
        rttMs: (j['rttMs'] as num?)?.round(),
        transportLabel: j['transportLabel']?.toString() ?? '--',
        selectedMode: j['selectedMode']?.toString() ?? 'auto',
        engine: j['engine']?.toString() ?? 'livekit',
        cipher: j['cipher']?.toString() ?? (keySize == 128 ? 'AES-128-GCM' : 'AES-256-GCM'),
        packetLossPct: (j['packetLossPct'] as num?)?.toDouble() ?? 0.0,
        uplinkKbps: (j['uplinkKbps'] as num?)?.toDouble() ?? 0.0,
        downlinkKbps: (j['downlinkKbps'] as num?)?.toDouble() ?? 0.0,
      );
}

/// Exact 1:1 port of `#security-modal` (`E2EE Security & Safety Code`)
/// with dynamic `AES-128-GCM` / `AES-256-GCM` cipher label.
Future<void> showSecurityModal(
  BuildContext context, {
  required String sasCode,
  required int keySize,
}) {
  final cipherLabel = keySize == 128 ? 'AES-128-GCM' : 'AES-256-GCM';
  return showDialog<void>(
    context: context,
    barrierColor: const Color(0xBD05080C),
    builder: (ctx) {
      final c = SezarColors.of(ctx);
      return Center(
        child: SezarModalShell(
          title: 'E2EE Security & Safety Code',
          maxWidth: 410,
          onClose: () => Navigator.of(ctx).pop(),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Compare this code with participants to verify there is no MITM substitution.',
                style: TextStyle(color: c.textMuted, fontSize: 11.5, height: 1.45),
              ),
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 14),
                decoration: BoxDecoration(
                  color: c.bgBase,
                  borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                  border: Border.all(color: c.accentBorder),
                ),
                alignment: Alignment.center,
                child: SelectableText(
                  sasCode.isEmpty ? '---- ---- ---- ----' : sasCode,
                  style: TextStyle(
                    color: c.accentText,
                    fontSize: 18.0,
                    fontWeight: FontWeight.w700,
                    letterSpacing: 2.4,
                    fontFamilyFallback: SezarTheme.monoFallback,
                  ),
                ),
              ),
              const SizedBox(height: 10),
              Text.rich(
                TextSpan(
                  style: TextStyle(color: c.textMuted, fontSize: 11.5, height: 1.48, fontFamily: SezarTheme.uiFont),
                  children: [
                    const TextSpan(
                      text:
                          'Audio, camera, screen share, standalone desktop audio, whiteboard, and chat are encrypted locally with ',
                    ),
                    TextSpan(
                      text: cipherLabel,
                      style: TextStyle(
                        color: c.accentText,
                        fontWeight: FontWeight.w700,
                        fontFamily: SezarTheme.uiFont,
                      ),
                    ),
                    const TextSpan(text: '.'),
                  ],
                ),
              ),
              const SizedBox(height: 12),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  SezarButton(
                    compact: true,
                    onPressed: () async {
                      await Clipboard.setData(ClipboardData(text: sasCode));
                      if (ctx.mounted) {
                        showSezarToast(ctx, 'Safety code copied.', kind: SezarToastKind.ok);
                      }
                    },
                    child: const Text('Copy Code'),
                  ),
                ],
              ),
            ],
          ),
        ),
      );
    },
  );
}

/// Exact 1:1 port of `#stats-modal` (`Latency & Transport Diagnostics`).
Future<void> showStatsModal(
  BuildContext context, {
  required RoomStatsData stats,
}) {
  return showDialog<void>(
    context: context,
    barrierColor: const Color(0xBD05080C),
    builder: (ctx) {
      final c = SezarColors.of(ctx);
      Widget statTile(String label, String value) => Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            decoration: BoxDecoration(
              color: c.bgElevated,
              borderRadius: BorderRadius.circular(SezarColors.radiusSm),
              border: Border.all(color: c.borderSubtle),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: TextStyle(color: c.textMuted, fontSize: 10.0)),
                const SizedBox(height: 2),
                Text(
                  value,
                  style: TextStyle(
                    color: c.text,
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    fontFamilyFallback: SezarTheme.monoFallback,
                  ),
                ),
              ],
            ),
          );

      return Center(
        child: SezarModalShell(
          title: 'Latency & Transport Diagnostics',
          maxWidth: 410,
          onClose: () => Navigator.of(ctx).pop(),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              GridView.count(
                shrinkWrap: true,
                crossAxisCount: 2,
                mainAxisSpacing: 6,
                crossAxisSpacing: 6,
                childAspectRatio: 2.4,
                physics: const NeverScrollableScrollPhysics(),
                children: [
                  statTile('Round-Trip Time', stats.rttMs != null ? '${stats.rttMs} ms' : '-- ms'),
                  statTile('Actual Transport', stats.transportLabel),
                  statTile('Selected Mode', stats.selectedMode.toUpperCase()),
                  statTile('Packet Loss', '${stats.packetLossPct.toStringAsFixed(1)} %'),
                  statTile('Uplink', stats.uplinkKbps > 0 ? '${stats.uplinkKbps.round()} kbps' : '-- kbps'),
                  statTile('Downlink', stats.downlinkKbps > 0 ? '${stats.downlinkKbps.round()} kbps' : '-- kbps'),
                ],
              ),
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                decoration: BoxDecoration(
                  color: c.bgBase,
                  borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                  border: Border.all(color: c.borderSubtle),
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'Engine: ${stats.engine.toUpperCase()}',
                      style: TextStyle(color: c.textMuted, fontSize: 11.0),
                    ),
                    Text(
                      stats.cipher,
                      style: TextStyle(
                        color: c.accentText,
                        fontSize: 11.0,
                        fontWeight: FontWeight.w700,
                        fontFamilyFallback: SezarTheme.monoFallback,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      );
    },
  );
}

/// Invite dialog creating or copying `#k=` web links & `sezarmeet://` deep links.
Future<void> showRoomInviteModal(
  BuildContext context, {
  required String roomId,
  required String serverUrl,
  required String roomKey,
  required bool isHost,
  Future<String?> Function(int ttlHours)? onCreateServerInvite,
}) {
  return showDialog<void>(
    context: context,
    barrierColor: const Color(0xBD05080C),
    builder: (ctx) => _InviteModalBody(
      roomId: roomId,
      serverUrl: serverUrl,
      roomKey: roomKey,
      isHost: isHost,
      onCreateServerInvite: onCreateServerInvite,
    ),
  );
}

class _InviteModalBody extends StatefulWidget {
  final String roomId;
  final String serverUrl;
  final String roomKey;
  final bool isHost;
  final Future<String?> Function(int ttlHours)? onCreateServerInvite;

  const _InviteModalBody({
    required this.roomId,
    required this.serverUrl,
    required this.roomKey,
    required this.isHost,
    this.onCreateServerInvite,
  });

  @override
  State<_InviteModalBody> createState() => _InviteModalBodyState();
}

class _InviteModalBodyState extends State<_InviteModalBody> {
  String _ttl = '24';
  String _token = '';
  bool _creating = false;
  bool _revealKey = false;

  String get _webLink {
    final base = widget.serverUrl.replaceAll(RegExp(r'/+$'), '');
    final q = _token.isNotEmpty
        ? 'room=${Uri.encodeQueryComponent(widget.roomId)}&invite=${Uri.encodeQueryComponent(_token)}'
        : 'room=${Uri.encodeQueryComponent(widget.roomId)}';
    final frag = widget.roomKey.isNotEmpty ? '#k=${Uri.encodeComponent(widget.roomKey)}' : '';
    return '$base/?$q$frag';
  }

  String get _displayLink {
    final base = widget.serverUrl.replaceAll(RegExp(r'/+$'), '');
    final q = _token.isNotEmpty
        ? 'room=${Uri.encodeQueryComponent(widget.roomId)}&invite=${Uri.encodeQueryComponent(_token)}'
        : 'room=${Uri.encodeQueryComponent(widget.roomId)}';
    if (widget.roomKey.isEmpty) return '$base/?$q';
    final keyPart = _revealKey ? Uri.encodeComponent(widget.roomKey) : '••••••••••••';
    return '$base/?$q#k=$keyPart';
  }

  String get _deepLink {
    final q = [
      'server=${Uri.encodeQueryComponent(widget.serverUrl)}',
      'room=${Uri.encodeQueryComponent(widget.roomId)}',
      if (_token.isNotEmpty) 'invite=${Uri.encodeQueryComponent(_token)}',
    ].join('&');
    final frag = widget.roomKey.isNotEmpty ? '#k=${Uri.encodeComponent(widget.roomKey)}' : '';
    return 'sezarmeet://join?$q$frag';
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return Center(
      child: SezarModalShell(
        title: 'Invite to #${widget.roomId}',
        maxWidth: 460,
        onClose: () => Navigator.of(context).pop(),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'The E2EE key stays strictly in the URL #fragment and is never sent to the server. Key is masked by default to prevent screen-share leaks.',
              style: TextStyle(color: c.textMuted, fontSize: 11.2, height: 1.45),
            ),
            if (widget.isHost && widget.onCreateServerInvite != null) ...[
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: SezarSelect<String>(
                      value: _ttl,
                      options: const [
                        SezarSelectOption(value: '1', label: 'Expires in 1 hour'),
                        SezarSelectOption(value: '24', label: 'Expires in 24 hours'),
                        SezarSelectOption(value: '168', label: 'Expires in 7 days'),
                      ],
                      onChanged: (v) => setState(() => _ttl = v),
                    ),
                  ),
                  const SizedBox(width: 8),
                  SezarButton(
                    compact: true,
                    variant: SezarButtonVariant.primary,
                    onPressed: _creating
                        ? null
                        : () async {
                            setState(() => _creating = true);
                            final tok = await widget.onCreateServerInvite!(int.parse(_ttl));
                            if (mounted) {
                              setState(() {
                                _creating = false;
                                if (tok != null && tok.isNotEmpty) _token = tok;
                              });
                            }
                          },
                    child: Text(_creating ? 'Creating…' : 'Generate Token'),
                  ),
                ],
              ),
            ],
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: c.bgBase,
                borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                border: Border.all(color: c.border),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: SelectableText(
                      _displayLink,
                      style: TextStyle(
                        color: c.text,
                        fontSize: 10.5,
                        fontFamilyFallback: SezarTheme.monoFallback,
                      ),
                    ),
                  ),
                  if (widget.roomKey.isNotEmpty) ...[
                    const SizedBox(width: 8),
                    SezarButton(
                      compact: true,
                      variant: SezarButtonVariant.ghost,
                      onPressed: () => setState(() => _revealKey = !_revealKey),
                      child: Text(_revealKey ? 'Hide Key' : 'Show Key'),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 6),
            Text(
              'Web Link: https://…   ·   App Link: sezarmeet://join?…',
              style: TextStyle(color: c.textDim, fontSize: 10.0),
            ),
            const SizedBox(height: 10),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                SezarButton(
                  compact: true,
                  onPressed: () async {
                    await Clipboard.setData(ClipboardData(text: _deepLink));
                    if (context.mounted) {
                      showSezarToast(context, 'Desktop deep link copied.', kind: SezarToastKind.ok);
                    }
                  },
                  child: const Text('Copy App Link'),
                ),
                const SizedBox(width: 6),
                SezarButton(
                  compact: true,
                  variant: SezarButtonVariant.primary,
                  onPressed: () async {
                    await Clipboard.setData(ClipboardData(text: _webLink));
                    if (context.mounted) {
                      showSezarToast(context, 'Invite link copied.', kind: SezarToastKind.ok);
                    }
                  },
                  child: const Text('Copy Web Link'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
