import 'package:material_ui/material_ui.dart';
import '../theme/sezar_colors.dart';
import '../widgets/sezar_controls.dart';
import '../widgets/sezar_extra_controls.dart';
import '../widgets/sezar_icon.dart';

class IncomingCallData {
  final String callId;
  final String room;
  final String roomName;
  final String callerName;
  final String engine;
  final String transportMode;
  final bool video;
  final bool isGroupCall;
  final Map<String, dynamic>? keyEnvelope;
  final String? callerAvatarBase64;

  const IncomingCallData({
    required this.callId,
    required this.room,
    required this.roomName,
    required this.callerName,
    required this.engine,
    required this.transportMode,
    required this.video,
    this.isGroupCall = false,
    this.keyEnvelope,
    this.callerAvatarBase64,
  });

  factory IncomingCallData.fromEvent(Map<String, dynamic> ev) {
    final call = (ev['call'] as Map?)?.cast<String, dynamic>() ?? const {};
    return IncomingCallData(
      callId: call['id']?.toString() ?? '',
      room: call['room']?.toString() ?? '',
      roomName: call['roomName']?.toString() ?? 'Incoming Call',
      callerName: call['callerName']?.toString() ?? 'Someone',
      engine: call['engine']?.toString() ?? 'livekit',
      transportMode: call['transportMode']?.toString() ?? 'auto',
      video: call['video'] == true,
      isGroupCall: call['isGroupCall'] == true,
      keyEnvelope: (ev['keyEnvelope'] as Map?)?.cast<String, dynamic>(),
    );
  }
}

/// Exact 1:1 Incoming Ring Overlay showing exact caller-requested call kind:
/// - Audio call: `Decline` + `Accept Audio`
/// - Video call: `Decline` + optional `Audio Only` + `Accept Video`
class IncomingRingOverlay extends StatelessWidget {
  final IncomingCallData call;
  final bool busy;
  final VoidCallback onAccept;
  final VoidCallback? onAcceptAudio;
  final VoidCallback onDecline;

  const IncomingRingOverlay({
    super.key,
    required this.call,
    this.busy = false,
    required this.onAccept,
    this.onAcceptAudio,
    required this.onDecline,
  });

  String get _engineLabel => switch (call.engine) {
        'p2p' => 'P2P 1:1',
        'turn' => 'TURN',
        _ => 'LiveKit',
      };

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final callType = call.video
        ? (call.isGroupCall ? 'Incoming group video call' : 'Incoming video call')
        : (call.isGroupCall ? 'Incoming group audio call' : 'Incoming audio call');

    return Positioned.fill(
      child: ColoredBox(
        color: c.overlayBg,
        child: Center(
          child: Container(
            width: call.video && onAcceptAudio != null ? 440 : 390,
            padding: const EdgeInsets.all(22),
            decoration: BoxDecoration(
              color: c.bgPanel,
              borderRadius: BorderRadius.circular(SezarColors.radiusLg),
              border: Border.all(color: c.accentBorder),
              boxShadow: c.shadow,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                SezarAvatar(
                  displayName: call.callerName,
                  size: 58,
                  online: true,
                  base64Data: call.callerAvatarBase64,
                  fallbackTint: c.accentSoft,
                ),
                const SizedBox(height: 12),
                Text(
                  call.callerName,
                  style: TextStyle(color: c.text, fontSize: 15.0, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 4),
                Text(
                  busy
                      ? 'Connecting…'
                      : '$callType ($_engineLabel · ${call.transportMode.toUpperCase()})',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: c.textMuted, fontSize: 11.5),
                ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      flex: 2,
                      child: SezarButton(
                        variant: SezarButtonVariant.danger,
                        onPressed: busy ? null : onDecline,
                        child: const Center(child: Text('Decline', overflow: TextOverflow.ellipsis)),
                      ),
                    ),
                    if (call.video && onAcceptAudio != null) ...[
                      const SizedBox(width: 8),
                      Expanded(
                        flex: 2,
                        child: SezarButton(
                          variant: SezarButtonVariant.secondary,
                          onPressed: busy ? null : onAcceptAudio,
                          child: Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              SezarIcon('hub_phone', size: 12, color: c.text),
                              const SizedBox(width: 5),
                              const Flexible(child: Text('Audio Only', overflow: TextOverflow.ellipsis)),
                            ],
                          ),
                        ),
                      ),
                    ],
                    const SizedBox(width: 8),
                    Expanded(
                      flex: 3,
                      child: SezarButton(
                        variant: SezarButtonVariant.primary,
                        onPressed: busy ? null : onAccept,
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            SezarIcon(call.video ? 'hub_video' : 'hub_phone', size: 13, color: c.accentOn),
                            const SizedBox(width: 6),
                            Flexible(
                              child: Text(
                                busy ? 'Joining…' : (call.video ? 'Accept Video' : 'Accept Audio'),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class OutgoingRingOverlay extends StatelessWidget {
  final String targetName;
  final bool video;
  final String? statusText;
  final VoidCallback onCancel;

  const OutgoingRingOverlay({
    super.key,
    required this.targetName,
    required this.video,
    this.statusText,
    required this.onCancel,
  });

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return Positioned.fill(
      child: ColoredBox(
        color: c.overlayBg,
        child: Center(
          child: Container(
            width: 340,
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: c.bgPanel,
              borderRadius: BorderRadius.circular(SezarColors.radiusLg),
              border: Border.all(color: c.border),
              boxShadow: c.shadow,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                SezarAvatar(displayName: targetName, size: 52, online: true),
                const SizedBox(height: 10),
                Text('Calling $targetName…', style: TextStyle(color: c.text, fontSize: 14.0, fontWeight: FontWeight.w700)),
                const SizedBox(height: 4),
                Text(
                  statusText ?? (video ? 'Video call · E2EE' : 'Audio call · E2EE'),
                  textAlign: TextAlign.center,
                  style: TextStyle(color: c.textMuted, fontSize: 11.5),
                ),
                const SizedBox(height: 16),
                SezarButton(
                  variant: SezarButtonVariant.danger,
                  onPressed: onCancel,
                  child: const Center(child: Text('Cancel')),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
