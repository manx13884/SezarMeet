import 'package:material_ui/material_ui.dart';
import '../theme/sezar_colors.dart';
import '../widgets/sezar_controls.dart';
import '../widgets/sezar_extra_controls.dart';
import '../widgets/sezar_select.dart';

class HubPeer {
  final String id;
  final String username;
  final String displayName;
  final bool online;
  final String? avatarBase64;
  final Map<String, dynamic>? pubKeyJwk;

  const HubPeer({
    required this.id,
    required this.username,
    required this.displayName,
    this.online = false,
    this.avatarBase64,
    this.pubKeyJwk,
  });
}

class HubRoom {
  final String id;
  final String name;
  final String description;
  final String kind; // 'group_call' | 'webinar'
  final String visibility; // 'open' | 'members'
  final String engine; // 'livekit' | 'turn'
  final String transportMode; // 'auto' | 'tcp' | 'tls'
  final int maxParticipants;
  final String createdBy;
  final List<String> members;
  final int onlineCount;
  final String activeEngine;
  final String activeTransportMode;

  const HubRoom({
    required this.id,
    required this.name,
    this.description = '',
    required this.kind,
    this.visibility = 'open',
    this.engine = 'livekit',
    this.transportMode = 'auto',
    this.maxParticipants = 10,
    required this.createdBy,
    this.members = const [],
    this.onlineCount = 0,
    this.activeEngine = 'livekit',
    this.activeTransportMode = 'auto',
  });

  factory HubRoom.fromJson(Map<String, dynamic> j) => HubRoom(
        id: j['id']?.toString() ?? '',
        name: j['name']?.toString() ?? '',
        description: j['description']?.toString() ?? '',
        kind: j['kind']?.toString() ?? 'webinar',
        visibility: j['visibility']?.toString() ?? 'open',
        engine: j['engine']?.toString() ?? 'livekit',
        transportMode: j['transportMode']?.toString() ?? 'auto',
        maxParticipants: (j['maxParticipants'] as num?)?.toInt() ?? 10,
        createdBy: j['createdBy']?.toString() ?? '',
        members: (j['members'] as List?)?.map((e) => e.toString()).toList() ?? const [],
        onlineCount: (j['onlineCount'] as num?)?.toInt() ?? 0,
        activeEngine: j['activeEngine']?.toString() ?? j['engine']?.toString() ?? 'livekit',
        activeTransportMode: j['activeTransportMode']?.toString() ?? j['transportMode']?.toString() ?? 'auto',
      );
}

class RoomFormResult {
  final String id;
  final String name;
  final String description;
  final String visibility;
  final int maxParticipants;
  final String engine;
  final String transportMode;
  final List<String> members;

  const RoomFormResult({
    required this.id,
    required this.name,
    required this.description,
    required this.visibility,
    required this.maxParticipants,
    required this.engine,
    required this.transportMode,
    required this.members,
  });
}

/// Exact 1:1 `Create/Edit Webinar Room` & `Group Call Profile` modal matching `v40_webinar_modal.png`.
Future<RoomFormResult?> showRoomEditorModal(
  BuildContext context, {
  required bool isGroupCall,
  required List<HubPeer> peers,
  required bool livekitEnabled,
  required bool turnEnabled,
  required int serverMaxParticipants,
  HubRoom? editing,
}) {
  return showDialog<RoomFormResult>(
    context: context,
    barrierColor: SezarColors.of(context).overlayBg,
    builder: (_) => _RoomEditorDialog(
      isGroupCall: isGroupCall,
      peers: peers,
      livekitEnabled: livekitEnabled,
      turnEnabled: turnEnabled,
      serverMaxParticipants: serverMaxParticipants,
      editing: editing,
    ),
  );
}

class _RoomEditorDialog extends StatefulWidget {
  final bool isGroupCall;
  final List<HubPeer> peers;
  final bool livekitEnabled;
  final bool turnEnabled;
  final int serverMaxParticipants;
  final HubRoom? editing;

  const _RoomEditorDialog({
    required this.isGroupCall,
    required this.peers,
    required this.livekitEnabled,
    required this.turnEnabled,
    required this.serverMaxParticipants,
    this.editing,
  });

  @override
  State<_RoomEditorDialog> createState() => _RoomEditorDialogState();
}

class _RoomEditorDialogState extends State<_RoomEditorDialog> {
  late TextEditingController _nameCtrl;
  late TextEditingController _idCtrl;
  late TextEditingController _descCtrl;
  late String _visibility;
  late int _maxPeers;
  late String _engine;
  late String _transport;
  late Set<String> _selected;

  @override
  void initState() {
    super.initState();
    final e = widget.editing;
    _nameCtrl = TextEditingController(text: e?.name ?? '')..addListener(() => setState(() {}));
    _idCtrl = TextEditingController(text: e?.id ?? '');
    _descCtrl = TextEditingController(text: e?.description ?? '');
    _visibility = e?.visibility ?? 'open';
    _maxPeers = e?.maxParticipants ?? widget.serverMaxParticipants;
    _engine = e?.engine ?? (widget.livekitEnabled ? 'livekit' : 'turn');
    _transport = e?.transportMode ?? 'auto';
    _selected = Set<String>.from(e?.members ?? const []);
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _idCtrl.dispose();
    _descCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final isEdit = widget.editing != null;
    final title = widget.isGroupCall
        ? (isEdit ? 'Edit Group Call' : 'New Group Call')
        : (isEdit ? 'Edit Webinar Room' : 'New Webinar Room');

    return SezarModalShell(
      title: title,
      maxWidth: 500,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (!widget.isGroupCall) ...[
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _lbl(c, 'Room name'),
                      const SizedBox(height: 4),
                      SezarInput(controller: _nameCtrl, hint: 'Weekly Team Sync'),
                    ],
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _lbl(c, 'Room ID'),
                      const SizedBox(height: 4),
                      SezarInput(controller: _idCtrl, mono: true, readOnly: isEdit, hint: 'weekly-sync'),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            _lbl(c, 'Description (optional)'),
            const SizedBox(height: 4),
            SezarInput(controller: _descCtrl, hint: 'Product & E2EE demo'),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _lbl(c, 'Access'),
                      const SizedBox(height: 4),
                      SezarSelect<String>(
                        compact: true,
                        value: _visibility,
                        options: const [
                          SezarSelectOption(value: 'open', label: 'Open (all users see & join)'),
                          SezarSelectOption(value: 'members', label: 'Members only'),
                        ],
                        onChanged: (v) => setState(() => _visibility = v),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _lbl(c, 'Max peers'),
                      const SizedBox(height: 4),
                      SezarStepper(
                        value: _maxPeers,
                        min: 2,
                        max: widget.serverMaxParticipants,
                        onChanged: (v) => setState(() => _maxPeers = v),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
          ] else ...[
            _lbl(c, 'Group name'),
            const SizedBox(height: 4),
            SezarInput(controller: _nameCtrl, hint: 'Core Eng Call'),
            const SizedBox(height: 10),
          ],

          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _lbl(c, 'Protocol'),
                    const SizedBox(height: 4),
                    SezarSelect<String>(
                      compact: true,
                      value: _engine,
                      options: [
                        if (widget.livekitEnabled)
                          SezarSelectOption(value: 'livekit', label: 'LiveKit SFU (up to ${widget.serverMaxParticipants})'),
                        if (widget.turnEnabled)
                          const SezarSelectOption(value: 'turn', label: 'TURN Mesh (max 3 · auto-scales)'),
                      ],
                      onChanged: (v) => setState(() => _engine = v),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _lbl(c, 'Transport'),
                    const SizedBox(height: 4),
                    SezarSelect<String>(
                      compact: true,
                      value: _transport,
                      options: const [
                        SezarSelectOption(value: 'auto', label: 'Auto (UDP Direct)'),
                        SezarSelectOption(value: 'tcp', label: 'TCP Only'),
                        SezarSelectOption(value: 'tls', label: 'TLS / DTLS'),
                      ],
                      onChanged: (v) => setState(() => _transport = v),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),

          _lbl(
            c,
            !widget.isGroupCall && _visibility == 'open'
                ? 'Pre-notify / Invited members (optional · open room)'
                : 'Members (E2EE key auto-wrapped)',
          ),
          const SizedBox(height: 4),
          Container(
            constraints: const BoxConstraints(maxHeight: 190),
            decoration: BoxDecoration(
              color: c.bgElevated,
              borderRadius: BorderRadius.circular(SezarColors.radiusMd),
              border: Border.all(color: c.border),
            ),
            child: ListView.separated(
              shrinkWrap: true,
              padding: const EdgeInsets.symmetric(vertical: 4),
              itemCount: widget.peers.length,
              separatorBuilder: (_, _) => Divider(height: 1, color: c.borderSubtle),
              itemBuilder: (_, idx) {
                final p = widget.peers[idx];
                final checked = _selected.contains(p.id);
                return GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => setState(() {
                    if (checked) {
                      _selected.remove(p.id);
                    } else {
                      _selected.add(p.id);
                    }
                  }),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                    child: Row(
                      children: [
                        SezarCheckbox(
                          value: checked,
                          onChanged: (v) => setState(() {
                            if (v) {
                              _selected.add(p.id);
                            } else {
                              _selected.remove(p.id);
                            }
                          }),
                        ),
                        const SizedBox(width: 9),
                        SezarAvatar(
                          displayName: p.displayName,
                          size: 24,
                          online: p.online,
                          base64Data: p.avatarBase64,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            '${p.displayName} (@${p.username})',
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(color: c.text, fontSize: 12.0),
                          ),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
          const SizedBox(height: 14),
          Builder(builder: (_) {
            final canSubmit = _nameCtrl.text.trim().isNotEmpty && (!widget.isGroupCall || _selected.isNotEmpty);
            return Row(
              children: [
                SezarButton(
                  onPressed: () => Navigator.of(context).pop(),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: SezarButton(
                    variant: SezarButtonVariant.primary,
                    onPressed: !canSubmit
                        ? null
                        : () {
                            final name = _nameCtrl.text.trim();
                            if (name.isEmpty) return;
                            Navigator.of(context).pop(
                              RoomFormResult(
                                id: _idCtrl.text.trim(),
                                name: name,
                                description: _descCtrl.text.trim(),
                                visibility: _visibility,
                                maxParticipants: _maxPeers,
                                engine: _engine,
                                transportMode: _transport,
                                members: _selected.toList(),
                              ),
                            );
                          },
                    child: Center(
                      child: Text(isEdit ? 'Save Changes' : (widget.isGroupCall ? 'Create Group' : 'Create Webinar Room')),
                    ),
                  ),
                ),
              ],
            );
          }),
        ],
      ),
    );
  }

  Widget _lbl(SezarColors c, String s) => Text(
        s,
        style: TextStyle(color: c.textMuted, fontSize: 11.0, fontWeight: FontWeight.w500),
      );
}
