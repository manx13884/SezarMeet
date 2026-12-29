import 'package:material_ui/material_ui.dart';
import '../core/sezar_sfx.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';
import '../widgets/sezar_controls.dart';
import '../widgets/sezar_extra_controls.dart';
import '../widgets/sezar_icon.dart';

class RoomChatMessage {
  final String id;
  final String sender;
  final String senderId;
  String text;
  final DateTime ts;
  final bool self;
  final ({String id, String sender, String snippet})? replyTo;
  final Map<String, Set<String>> reactions;
  bool edited;
  bool deleted;

  RoomChatMessage({
    required this.id,
    required this.sender,
    required this.senderId,
    required this.text,
    required this.ts,
    required this.self,
    this.replyTo,
    Map<String, Set<String>>? reactions,
    this.edited = false,
    this.deleted = false,
  }) : reactions = reactions ?? {};
}

bool _isRtlText(String s) {
  final trimmed = s.trimLeft();
  if (trimmed.isEmpty) return false;
  return RegExp(r'^[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]')
      .hasMatch(trimmed);
}

/// Complete 1:1 port of `SezarChat` (`app/public/js/features.js`):
/// - `Vazirmatn` auto-bidi RTL/LTR per message
/// - Inline Markdown subset (`**bold**`, `*italic*`, `` `code` ``)
/// - Reply, Edit, Delete, Search, Emoji Picker, Quick Reactions w/ offline SFX
/// - Typing indicator, Scroll-to-latest button, custom right-click context menu
/// - Exact `chat`, `chat:edit`, `chat:del`, `chat:react`, `chat:typing` wire format
class RoomChatDrawer extends StatefulWidget {
  final List<RoomChatMessage> messages;
  final String localId;
  final String localName;
  final Set<String> typingNames;
  final ValueChanged<Map<String, dynamic>> onSendWire;
  final VoidCallback onClose;
  final bool initialSearchOpen;

  const RoomChatDrawer({
    super.key,
    required this.messages,
    required this.localId,
    required this.localName,
    this.typingNames = const {},
    required this.onSendWire,
    required this.onClose,
    this.initialSearchOpen = false,
  });

  @override
  State<RoomChatDrawer> createState() => _RoomChatDrawerState();
}

class _RoomChatDrawerState extends State<RoomChatDrawer> {
  final TextEditingController _inputCtrl = TextEditingController();
  final TextEditingController _searchCtrl = TextEditingController();
  final ScrollController _scrollCtrl = ScrollController();

  bool _searchOpen = false;
  bool _emojiOpen = false;
  bool _showScrollLatest = false;
  RoomChatMessage? _replyTarget;
  RoomChatMessage? _editingTarget;

  static const _quickReactions = ['👍', '❤️', '😂', '👏', '🎉', '🔥'];
  static const _emojiPalette = [
    '👍', '👏', '❤️', '😂', '🎉', '🔥', '❓', '🙏', '✨', '👌', '✅', '🚀',
    '😊', '😎', '🤔', '😅', '🎯', '💡', '📌', '⚡',
  ];

  @override
  void initState() {
    super.initState();
    _searchOpen = widget.initialSearchOpen;
    _scrollCtrl.addListener(() {
      if (!_scrollCtrl.hasClients) return;
      final away = _scrollCtrl.position.maxScrollExtent - _scrollCtrl.offset > 64;
      if (away != _showScrollLatest) {
        setState(() => _showScrollLatest = away);
      }
    });
  }

  @override
  void dispose() {
    _inputCtrl.dispose();
    _searchCtrl.dispose();
    _scrollCtrl.dispose();
    super.dispose();
  }

  void _submit() {
    final text = _inputCtrl.text.trim();
    if (text.isEmpty) return;
    _inputCtrl.clear();
    setState(() => _emojiOpen = false);

    if (_editingTarget != null) {
      final t = _editingTarget!;
      setState(() {
        t.text = text.length > 1500 ? text.substring(0, 1500) : text;
        t.edited = true;
        _editingTarget = null;
      });
      widget.onSendWire({'t': 'chat:edit', 'msgId': t.id, 'text': t.text});
      return;
    }

    final clipped = text.length > 1500 ? text.substring(0, 1500) : text;
    final reply = _replyTarget == null
        ? null
        : (
            id: _replyTarget!.id,
            sender: _replyTarget!.sender,
            snippet: _replyTarget!.text.length > 90
                ? _replyTarget!.text.substring(0, 90)
                : _replyTarget!.text,
          );
    final msg = RoomChatMessage(
      id: 'm_${DateTime.now().microsecondsSinceEpoch}',
      sender: widget.localName,
      senderId: widget.localId,
      text: clipped,
      ts: DateTime.now(),
      self: true,
      replyTo: reply,
    );
    setState(() {
      widget.messages.add(msg);
      _replyTarget = null;
    });
    widget.onSendWire({
      't': 'chat',
      'id': msg.id,
      'text': msg.text,
      'ts': msg.ts.millisecondsSinceEpoch,
      if (reply != null)
        'replyTo': {'id': reply.id, 'sender': reply.sender, 'snippet': reply.snippet},
    });
    _jumpToBottom();
  }

  void _jumpToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollCtrl.hasClients) {
        _scrollCtrl.animateTo(
          _scrollCtrl.position.maxScrollExtent,
          duration: const Duration(milliseconds: 180),
          curve: Curves.easeOut,
        );
      }
    });
  }

  void _toggleReaction(RoomChatMessage m, String emoji) {
    setState(() {
      final set = m.reactions.putIfAbsent(emoji, () => <String>{});
      if (set.contains(widget.localId)) {
        set.remove(widget.localId);
        if (set.isEmpty) m.reactions.remove(emoji);
      } else {
        set.add(widget.localId);
        SezarSfx.play(emoji);
      }
    });
    widget.onSendWire({'t': 'chat:react', 'msgId': m.id, 'emoji': emoji});
  }

  void _deleteMsg(RoomChatMessage m) {
    setState(() {
      m.deleted = true;
      m.text = '';
      m.reactions.clear();
    });
    widget.onSendWire({'t': 'chat:del', 'msgId': m.id});
  }

  String _fmtTime(DateTime d) =>
      '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';

  TextSpan _buildMarkdownSpan(String raw, SezarColors c) {
    final re = RegExp(r'(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)');
    final spans = <InlineSpan>[];
    int last = 0;
    for (final match in re.allMatches(raw)) {
      if (match.start > last) {
        spans.add(TextSpan(text: raw.substring(last, match.start)));
      }
      final token = match.group(0)!;
      if (token.startsWith('**') && token.endsWith('**')) {
        spans.add(TextSpan(
          text: token.substring(2, token.length - 2),
          style: const TextStyle(fontWeight: FontWeight.w700),
        ));
      } else if (token.startsWith('`') && token.endsWith('`')) {
        spans.add(WidgetSpan(
          alignment: PlaceholderAlignment.middle,
          child: Directionality(
            textDirection: TextDirection.ltr,
            child: Container(
              margin: const EdgeInsets.symmetric(horizontal: 3),
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              decoration: BoxDecoration(
                color: c.bgBase,
                borderRadius: BorderRadius.circular(4),
                border: Border.all(color: c.borderSubtle),
              ),
              child: Text(
                token.substring(1, token.length - 1),
                style: TextStyle(
                  color: c.accentText,
                  fontFamily: SezarTheme.uiFont,
                  fontFamilyFallback: SezarTheme.monoFallback,
                  fontWeight: FontWeight.w600,
                  fontSize: 10.4,
                  height: 1.25,
                ),
              ),
            ),
          ),
        ));
      } else if (token.startsWith('*') && token.endsWith('*')) {
        spans.add(TextSpan(
          text: token.substring(1, token.length - 1),
          style: const TextStyle(fontStyle: FontStyle.italic),
        ));
      }
      last = match.end;
    }
    if (last < raw.length) {
      spans.add(TextSpan(text: raw.substring(last)));
    }
    return TextSpan(
      style: TextStyle(color: c.text, fontSize: 11.6, height: 1.48, fontFamily: SezarTheme.uiFont),
      children: spans,
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final q = _searchCtrl.text.trim().toLowerCase();
    final filtered = q.isEmpty
        ? widget.messages
        : widget.messages
            .where((m) => !m.deleted && (m.text.toLowerCase().contains(q) || m.sender.toLowerCase().contains(q)))
            .toList();

    return Container(
      width: 286,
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
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('Room Chat (E2EE)', style: TextStyle(color: c.text, fontSize: 11.5, fontWeight: FontWeight.w600)),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    GestureDetector(
                      onTap: () => setState(() {
                        _searchOpen = !_searchOpen;
                        if (!_searchOpen) _searchCtrl.clear();
                      }),
                      child: MouseRegion(
                        cursor: SystemMouseCursors.click,
                        child: Padding(
                          padding: const EdgeInsets.all(4),
                          child: SezarIcon(
                            'ui_18_chat-search-toggle',
                            size: 13,
                            color: _searchOpen ? c.accentText : c.textMuted,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 4),
                    GestureDetector(
                      onTap: widget.onClose,
                      child: Text('×', style: TextStyle(color: c.textMuted, fontSize: 16)),
                    ),
                  ],
                ),
              ],
            ),
          ),
          if (_searchOpen)
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 6, 8, 2),
              child: SezarSearch(
                controller: _searchCtrl,
                hint: 'Search chat…',
                onChanged: (_) => setState(() {}),
              ),
            ),
          Expanded(
            child: Stack(
              children: [
                filtered.isEmpty
                    ? Padding(
                        padding: const EdgeInsets.all(18),
                        child: Text(
                          q.isNotEmpty
                              ? 'No matching messages.'
                              : 'Room messages are encrypted locally and never stored on the server.',
                          textAlign: TextAlign.center,
                          style: TextStyle(color: c.textDim, fontSize: 11.0, height: 1.5),
                        ),
                      )
                    : ListView.separated(
                        controller: _scrollCtrl,
                        padding: const EdgeInsets.all(8),
                        itemCount: filtered.length,
                        separatorBuilder: (_, _) => const SizedBox(height: 6),
                        itemBuilder: (_, i) => _buildMessageBubble(c, filtered[i]),
                      ),
                if (_showScrollLatest)
                  Positioned(
                    bottom: 8,
                    right: 10,
                    child: GestureDetector(
                      onTap: _jumpToBottom,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                        decoration: BoxDecoration(
                          color: c.bgElevated,
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(color: c.accentBorder),
                        ),
                        child: Text('↓ Latest', style: TextStyle(color: c.accentText, fontSize: 10.2, fontWeight: FontWeight.w600)),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          if (widget.typingNames.isNotEmpty)
            Container(
              alignment: Alignment.centerLeft,
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
              child: Text(
                '${widget.typingNames.join(', ')} typing…',
                style: TextStyle(color: c.textDim, fontSize: 10.0, fontStyle: FontStyle.italic),
              ),
            ),
          if (_replyTarget != null || _editingTarget != null)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
              decoration: BoxDecoration(
                color: c.accentSoft,
                border: Border(top: BorderSide(color: c.accentBorder)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      _editingTarget != null
                          ? 'Editing message'
                          : 'Replying to ${_replyTarget!.sender}: ${_replyTarget!.text}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(color: c.accentText, fontSize: 10.5),
                    ),
                  ),
                  GestureDetector(
                    onTap: () => setState(() {
                      _replyTarget = null;
                      _editingTarget = null;
                      _inputCtrl.clear();
                    }),
                    child: Text('×', style: TextStyle(color: c.accentText, fontSize: 15, fontWeight: FontWeight.w700)),
                  ),
                ],
              ),
            ),
          if (_emojiOpen)
            Container(
              padding: const EdgeInsets.all(7),
              decoration: BoxDecoration(
                color: c.bgBase,
                border: Border(top: BorderSide(color: c.border)),
              ),
              child: Wrap(
                spacing: 4,
                runSpacing: 4,
                children: [
                  for (final em in _emojiPalette)
                    GestureDetector(
                      onTap: () {
                        _inputCtrl.text += em;
                        _inputCtrl.selection = TextSelection.collapsed(offset: _inputCtrl.text.length);
                        setState(() {});
                      },
                      child: Container(
                        width: 26,
                        height: 26,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: c.bgElevated,
                          borderRadius: BorderRadius.circular(5),
                        ),
                        child: Text(em, style: const TextStyle(fontSize: 13)),
                      ),
                    ),
                ],
              ),
            ),
          Container(
            padding: const EdgeInsets.all(7),
            decoration: BoxDecoration(border: Border(top: BorderSide(color: c.border))),
            child: Row(
              children: [
                GestureDetector(
                  onTap: () => setState(() => _emojiOpen = !_emojiOpen),
                  child: MouseRegion(
                    cursor: SystemMouseCursors.click,
                    child: Container(
                      width: 28,
                      height: 30,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: _emojiOpen ? c.accentSoft : c.bgElevated,
                        borderRadius: BorderRadius.circular(5),
                        border: Border.all(color: c.border),
                      ),
                      child: CustomPaint(
                        size: const Size(15, 15),
                        painter: _SmileyIconPainter(color: _emojiOpen ? c.accentText : c.textMuted),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 5),
                Expanded(
                  child: SezarInput(
                    controller: _inputCtrl,
                    hint: 'Message…',
                    onSubmitted: (_) => _submit(),
                    onChanged: (v) {
                      setState(() {});
                      widget.onSendWire({'t': 'chat:typing', 'active': v.trim().isNotEmpty});
                    },
                  ),
                ),
                const SizedBox(width: 5),
                SezarButton(
                  compact: true,
                  variant: SezarButtonVariant.primary,
                  onPressed: _inputCtrl.text.trim().isNotEmpty ? _submit : null,
                  child: Text(_editingTarget != null ? 'Save' : 'Send'),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildMessageBubble(SezarColors c, RoomChatMessage m) {
    final rtl = _isRtlText(m.text);
    return GestureDetector(
      onSecondaryTapDown: (d) {
        if (m.deleted) return;
        final items = <(String, String, bool)>[
          ('reply', 'Reply', false),
          for (final em in _quickReactions.take(3)) ('react:$em', 'React $em', false),
          if (m.self) ('edit', 'Edit', false),
          if (m.self) ('del', 'Delete', true),
        ];
        showSezarContextMenu<String>(
          context,
          globalPosition: d.globalPosition,
          items: items,
        ).then((choice) {
          if (choice == null || !mounted) return;
          if (choice == 'reply') {
            setState(() => _replyTarget = m);
          } else if (choice == 'edit') {
            setState(() {
              _editingTarget = m;
              _replyTarget = null;
              _inputCtrl.text = m.text;
            });
          } else if (choice == 'del') {
            _deleteMsg(m);
          } else if (choice.startsWith('react:')) {
            _toggleReaction(m, choice.substring(6));
          }
        });
      },
      child: Align(
        alignment: m.self ? Alignment.centerRight : Alignment.centerLeft,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 248),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
            decoration: BoxDecoration(
              color: m.self ? c.accentSoft : c.bgElevated,
              borderRadius: BorderRadius.circular(7),
              border: Border.all(color: m.self ? c.accentBorder : c.borderSubtle),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Flexible(
                      child: Text(
                        m.self ? 'You' : m.sender,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(color: c.textMuted, fontSize: 9.8, fontWeight: FontWeight.w600),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Text(
                      '${m.edited ? 'edited · ' : ''}${_fmtTime(m.ts)}',
                      style: TextStyle(color: c.textDim, fontSize: 9.2),
                    ),
                  ],
                ),
                if (m.replyTo != null && !m.deleted) ...[
                  const SizedBox(height: 4),
                  Builder(builder: (_) {
                    final rRtl = _isRtlText(m.replyTo!.snippet);
                    return Container(
                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 4),
                      decoration: BoxDecoration(
                        color: c.bgBase.withValues(alpha: 0.65),
                        borderRadius: BorderRadius.circular(4),
                        border: rRtl
                            ? Border(right: BorderSide(color: c.accent, width: 2.5))
                            : Border(left: BorderSide(color: c.accent, width: 2.5)),
                      ),
                      child: Column(
                        crossAxisAlignment: rRtl ? CrossAxisAlignment.end : CrossAxisAlignment.start,
                        children: [
                          Text(
                            m.replyTo!.sender,
                            textDirection: TextDirection.ltr,
                            style: TextStyle(color: c.accentText, fontSize: 9.2, fontWeight: FontWeight.w700),
                          ),
                          const SizedBox(height: 1),
                          Directionality(
                            textDirection: rRtl ? TextDirection.rtl : TextDirection.ltr,
                            child: Text(
                              m.replyTo!.snippet,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(color: c.textMuted, fontSize: 9.8, fontFamily: SezarTheme.uiFont),
                            ),
                          ),
                        ],
                      ),
                    );
                  }),
                ],
                const SizedBox(height: 3),
                if (m.deleted)
                  Text('Message deleted', style: TextStyle(color: c.textDim, fontSize: 11.0, fontStyle: FontStyle.italic))
                else
                  Directionality(
                    textDirection: rtl ? TextDirection.rtl : TextDirection.ltr,
                    child: SelectableText.rich(_buildMarkdownSpan(m.text, c)),
                  ),
                if (m.reactions.isNotEmpty) ...[
                  const SizedBox(height: 5),
                  Wrap(
                    spacing: 4,
                    runSpacing: 4,
                    children: [
                      for (final entry in m.reactions.entries)
                        GestureDetector(
                          onTap: () => _toggleReaction(m, entry.key),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                            decoration: BoxDecoration(
                              color: entry.value.contains(widget.localId) ? c.accentSoft : c.bgBase,
                              borderRadius: BorderRadius.circular(999),
                              border: Border.all(
                                color: entry.value.contains(widget.localId) ? c.accentBorder : c.border,
                              ),
                            ),
                            child: Text(
                              '${entry.key} ${entry.value.length}',
                              style: TextStyle(color: c.text, fontSize: 10.0),
                            ),
                          ),
                        ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _SmileyIconPainter extends CustomPainter {
  final Color color;
  const _SmileyIconPainter({required this.color});

  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = color
      ..strokeWidth = 1.4
      ..strokeCap = StrokeCap.round
      ..style = PaintingStyle.stroke;
    final c = Offset(size.width / 2, size.height / 2);
    final r = size.width * 0.44;
    canvas.drawCircle(c, r, p);
    canvas.drawCircle(Offset(c.dx - r * 0.34, c.dy - r * 0.2), 0.9, Paint()..color = color);
    canvas.drawCircle(Offset(c.dx + r * 0.34, c.dy - r * 0.2), 0.9, Paint()..color = color);
    final smile = Rect.fromCircle(center: Offset(c.dx, c.dy + r * 0.05), radius: r * 0.48);
    canvas.drawArc(smile, 0.25, 2.64, false, p);
  }

  @override
  bool shouldRepaint(covariant _SmileyIconPainter old) => old.color != color;
}
