import 'package:material_ui/material_ui.dart';
import '../core/sezar_core_bridge.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';
import '../widgets/sezar_controls.dart';
import '../widgets/sezar_extra_controls.dart';
import '../widgets/sezar_toast.dart';
import 'room_modals.dart';

class DmMessageItem {
  final String id;
  final String text;
  final bool self;
  final int ts;
  final bool decryptError;

  const DmMessageItem({
    required this.id,
    required this.text,
    required this.self,
    required this.ts,
    this.decryptError = false,
  });
}

Future<void> showCompanionDmModal(
  BuildContext context, {
  required SezarCoreBridge bridge,
  required List<HubPeer> peers,
  required String currentUserId,
  List<DmMessageItem>? initialThread,
}) {
  return showDialog<void>(
    context: context,
    barrierColor: const Color(0xBD05080C),
    builder: (ctx) => Center(
      child: CompanionDmModalCard(
        bridge: bridge,
        peers: peers,
        currentUserId: currentUserId,
        initialThread: initialThread,
        onClose: () => Navigator.of(ctx).pop(),
      ),
    ),
  );
}

/// Companion E2EE direct messenger (`ECDH P-256 + HKDF-SHA256 + AES-256-GCM`)
/// matching `#dm-modal` (`styles.css` `.dm-layout`).
class CompanionDmModalCard extends StatefulWidget {
  final SezarCoreBridge bridge;
  final List<HubPeer> peers;
  final String currentUserId;
  final List<DmMessageItem>? initialThread;
  final VoidCallback onClose;

  const CompanionDmModalCard({
    super.key,
    required this.bridge,
    required this.peers,
    required this.currentUserId,
    this.initialThread,
    required this.onClose,
  });

  @override
  State<CompanionDmModalCard> createState() => _CompanionDmModalCardState();
}

class _CompanionDmModalCardState extends State<CompanionDmModalCard> {
  final TextEditingController _msgCtrl = TextEditingController();
  HubPeer? _selectedPeer;
  List<DmMessageItem> _thread = [];
  bool _loading = false;

  @override
  void initState() {
    super.initState();
    if (widget.peers.isNotEmpty) {
      _selectedPeer = widget.peers.first;
      if (widget.initialThread != null) {
        _thread = List.of(widget.initialThread!);
      } else {
        _loadInbox(_selectedPeer!);
      }
    }
  }

  @override
  void dispose() {
    _msgCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadInbox(HubPeer peer) async {
    if (!widget.bridge.isAvailable) return;
    setState(() => _loading = true);
    final res = await widget.bridge.call('dm.inbox', {
      'with': peer.id,
      'since': 0,
      if (peer.pubKeyJwk != null) 'peerPubJwk': peer.pubKeyJwk,
    });
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (res['ok'] == true) {
        final raw = (res['data']['messages'] as List?) ?? const [];
        _thread = raw.map((e) {
          final m = (e as Map).cast<String, dynamic>();
          return DmMessageItem(
            id: m['id']?.toString() ?? '',
            text: m['text']?.toString() ?? '[Encrypted]',
            self: m['from']?.toString() == widget.currentUserId,
            ts: (m['ts'] as num?)?.toInt() ?? 0,
            decryptError: m['decryptError'] == true,
          );
        }).toList();
      }
    });
  }

  Future<void> _send() async {
    final peer = _selectedPeer;
    final text = _msgCtrl.text.trim();
    if (peer == null || text.isEmpty) return;
    if (peer.pubKeyJwk == null) {
      showSezarToast(context, '${peer.displayName} has not published an ECDH key yet.', kind: SezarToastKind.err);
      return;
    }
    _msgCtrl.clear();
    if (widget.bridge.isAvailable) {
      final res = await widget.bridge.call('dm.send', {
        'to': peer.id,
        'text': text,
        'recipientPubJwk': peer.pubKeyJwk,
      });
      if (!mounted) return;
      if (res['ok'] != true) {
        showSezarToast(context, res['error']?.toString() ?? 'Failed to send DM.', kind: SezarToastKind.err);
        return;
      }
    }
    setState(() {
      _thread.add(DmMessageItem(
        id: 'dm_${DateTime.now().microsecondsSinceEpoch}',
        text: text,
        self: true,
        ts: DateTime.now().millisecondsSinceEpoch,
      ));
    });
  }

  bool _isRtl(String s) => RegExp(r'^[\u0600-\u06FF]').hasMatch(s.trimLeft());

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    return SezarModalShell(
      title: 'Companion Messages · ECDH + AES-256-GCM',
      maxWidth: 640,
      onClose: widget.onClose,
      child: SizedBox(
        height: 360,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Peer sidebar
            Container(
              width: 190,
              padding: const EdgeInsets.all(6),
              decoration: BoxDecoration(
                color: c.bgBase,
                borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                border: Border.all(color: c.border),
              ),
              child: widget.peers.isEmpty
                  ? Center(
                      child: Text('No contacts yet.', style: TextStyle(color: c.textDim, fontSize: 11.0)),
                    )
                  : ListView.separated(
                      itemCount: widget.peers.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 4),
                      itemBuilder: (_, i) {
                        final p = widget.peers[i];
                        final active = _selectedPeer?.id == p.id;
                        return MouseRegion(
                          cursor: SystemMouseCursors.click,
                          child: GestureDetector(
                            onTap: () {
                              setState(() {
                                _selectedPeer = p;
                                _thread = [];
                              });
                              _loadInbox(p);
                            },
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 6),
                              decoration: BoxDecoration(
                                color: active ? c.accentSoft : Colors.transparent,
                                borderRadius: BorderRadius.circular(6),
                                border: Border.all(color: active ? c.accentBorder : Colors.transparent),
                              ),
                              child: Row(
                                children: [
                                  SezarAvatar(
                                    displayName: p.displayName,
                                    size: 26,
                                    online: p.online,
                                    base64Data: p.avatarBase64,
                                  ),
                                  const SizedBox(width: 7),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          p.displayName,
                                          overflow: TextOverflow.ellipsis,
                                          style: TextStyle(
                                            color: active ? c.accentText : c.text,
                                            fontSize: 11.5,
                                            fontWeight: FontWeight.w600,
                                          ),
                                        ),
                                        Text(
                                          p.pubKeyJwk != null ? 'E2EE Ready' : 'No key yet',
                                          style: TextStyle(
                                            color: c.textDim,
                                            fontSize: 9.2,
                                            fontFamilyFallback: SezarTheme.monoFallback,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        );
                      },
                    ),
            ),
            const SizedBox(width: 10),
            // Encrypted thread pane
            Expanded(
              child: Container(
                decoration: BoxDecoration(
                  color: c.bgBase,
                  borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                  border: Border.all(color: c.border),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                      decoration: BoxDecoration(border: Border(bottom: BorderSide(color: c.borderSubtle))),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            _selectedPeer?.displayName ?? 'Select a contact',
                            style: TextStyle(color: c.text, fontSize: 11.8, fontWeight: FontWeight.w600),
                          ),
                          Text(
                            'AES-256-GCM',
                            style: TextStyle(
                              color: c.accentText,
                              fontSize: 9.8,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Expanded(
                      child: _loading
                          ? Center(child: Text('Decrypting inbox…', style: TextStyle(color: c.textDim, fontSize: 11.0)))
                          : _thread.isEmpty
                              ? Center(
                                  child: Text(
                                    'Messages are encrypted end-to-end with ECDH P-256.',
                                    style: TextStyle(color: c.textDim, fontSize: 11.0),
                                  ),
                                )
                              : ListView.separated(
                                  padding: const EdgeInsets.all(9),
                                  itemCount: _thread.length,
                                  separatorBuilder: (_, _) => const SizedBox(height: 6),
                                  itemBuilder: (_, i) {
                                    final m = _thread[i];
                                    return Align(
                                      alignment: m.self ? Alignment.centerRight : Alignment.centerLeft,
                                      child: Column(
                                        crossAxisAlignment: m.self ? CrossAxisAlignment.end : CrossAxisAlignment.start,
                                        children: [
                                          Container(
                                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                            decoration: BoxDecoration(
                                              color: m.decryptError
                                                  ? c.dangerSoft
                                                  : (m.self ? c.accentSoft : c.bgElevated),
                                              borderRadius: BorderRadius.circular(7),
                                              border: Border.all(
                                                color: m.decryptError
                                                    ? c.danger
                                                    : (m.self ? c.accentBorder : c.borderSubtle),
                                              ),
                                            ),
                                            child: Directionality(
                                              textDirection: _isRtl(m.text) ? TextDirection.rtl : TextDirection.ltr,
                                              child: Text(
                                                m.text,
                                                style: TextStyle(
                                                  color: c.text,
                                                  fontSize: 11.5,
                                                  fontFamily: SezarTheme.uiFont,
                                                ),
                                              ),
                                            ),
                                          ),
                                          if (m.ts > 0) ...[
                                            const SizedBox(height: 2),
                                            Text(
                                              () {
                                                final dt = DateTime.fromMillisecondsSinceEpoch(m.ts);
                                                return '${dt.hour.toString().padLeft(2, '0')}:${dt.minute.toString().padLeft(2, '0')}';
                                              }(),
                                              style: TextStyle(color: c.textDim, fontSize: 9.2),
                                            ),
                                          ],
                                        ],
                                      ),
                                    );
                                  },
                                ),
                    ),
                    Container(
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(border: Border(top: BorderSide(color: c.borderSubtle))),
                      child: Row(
                        children: [
                          Expanded(
                            child: SezarInput(
                              controller: _msgCtrl,
                              hint: 'Encrypted message…',
                              onChanged: (_) => setState(() {}),
                              onSubmitted: (_) => _send(),
                            ),
                          ),
                          const SizedBox(width: 6),
                          SezarButton(
                            compact: true,
                            variant: SezarButtonVariant.primary,
                            onPressed: _selectedPeer != null && _msgCtrl.text.trim().isNotEmpty ? _send : null,
                            child: const Text('Send'),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
