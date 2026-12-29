import 'dart:convert';
import 'dart:typed_data';
import 'package:material_ui/material_ui.dart';
import '../theme/sezar_colors.dart';
import '../theme/sezar_theme.dart';
import '../widgets/sezar_extra_controls.dart';
import '../widgets/sezar_icon.dart';
import '../widgets/sezar_select.dart';

class CaptureSourceItem {
  final String id;
  final String name;
  final String kind; // 'screen' | 'window'
  final int width;
  final int height;
  final String thumbnailPngB64;
  final bool isSelfWindow;

  const CaptureSourceItem({
    required this.id,
    required this.name,
    required this.kind,
    this.width = 1920,
    this.height = 1080,
    this.thumbnailPngB64 = '',
    this.isSelfWindow = false,
  });

  factory CaptureSourceItem.fromJson(Map<String, dynamic> j) => CaptureSourceItem(
        id: j['id']?.toString() ?? '',
        name: j['name']?.toString() ?? 'Display',
        kind: j['kind']?.toString() ?? 'screen',
        width: (j['width'] as num?)?.toInt() ?? 1920,
        height: (j['height'] as num?)?.toInt() ?? 1080,
        thumbnailPngB64: j['thumbnailPngB64']?.toString() ?? '',
        isSelfWindow: j['isSelfWindow'] == true,
      );
}

class ScreenPickerResult {
  final CaptureSourceItem source;
  final String quality; // 'low' | 'medium' | 'high'
  final bool includeAudio;

  const ScreenPickerResult({
    required this.source,
    required this.quality,
    required this.includeAudio,
  });
}

/// Exact 1:1 port of `#screen-picker-modal` (`v30_desktop_picker.png`):
/// - `Screens | Windows` segmented tabs
/// - `Low | Med | High` quality tabs (`720p·15fps` / `1080p·30fps` / `1440p·60fps`)
/// - `Include desktop audio` custom checkbox (process-excluded zero echo!)
/// - 3-column balanced thumbnail grid
Future<ScreenPickerResult?> showScreenPickerModal(
  BuildContext context, {
  required List<CaptureSourceItem> sources,
  String initialQuality = 'medium',
  bool initialIncludeAudio = true,
}) {
  return showDialog<ScreenPickerResult>(
    context: context,
    barrierColor: const Color(0xBD05080C),
    builder: (ctx) => Center(
      child: ScreenPickerModalCard(
        sources: sources,
        initialQuality: initialQuality,
        initialIncludeAudio: initialIncludeAudio,
        onPick: (res) => Navigator.of(ctx).pop(res),
        onClose: () => Navigator.of(ctx).pop(),
      ),
    ),
  );
}

class ScreenPickerModalCard extends StatefulWidget {
  final List<CaptureSourceItem> sources;
  final String initialQuality;
  final bool initialIncludeAudio;
  final ValueChanged<ScreenPickerResult> onPick;
  final VoidCallback onClose;

  const ScreenPickerModalCard({
    super.key,
    required this.sources,
    this.initialQuality = 'medium',
    this.initialIncludeAudio = true,
    required this.onPick,
    required this.onClose,
  });

  @override
  State<ScreenPickerModalCard> createState() => _ScreenPickerModalCardState();
}

class _ScreenPickerModalCardState extends State<ScreenPickerModalCard> {
  String _tab = 'screen'; // 'screen' | 'window'
  late String _quality;
  late bool _includeAudio;
  String? _selectedId;
  String? _lastTapId;
  int _lastTapAtMs = 0;

  @override
  void initState() {
    super.initState();
    _quality = widget.initialQuality;
    _includeAudio = widget.initialIncludeAudio;
    final hasScreens = widget.sources.any((s) => s.kind == 'screen');
    if (!hasScreens && widget.sources.any((s) => s.kind == 'window')) {
      _tab = 'window';
    }
  }

  String get _qualityHint => switch (_quality) {
        'low' => '720p · 15fps · 800 kbps',
        'high' => '1440p · 60fps · 4.5 Mbps',
        _ => '1080p · 30fps · 2.0 Mbps',
      };

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    final filtered = widget.sources.where((s) => s.kind == _tab).toList();
    final selectedSrc = filtered.where((s) => s.id == _selectedId).firstOrNull;

    return SezarModalShell(
      title: 'Share Screen or Single Window',
      maxWidth: 680,
      onClose: widget.onClose,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 10,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              SizedBox(
                width: 196,
                child: SezarSegTabs<String>(
                  value: _tab,
                  items: const [
                    ('screen', 'Screens', true),
                    ('window', 'Windows', true),
                  ],
                  onChanged: (v) => setState(() {
                    _tab = v;
                    _selectedId = null;
                  }),
                ),
              ),
              SizedBox(
                width: 204,
                child: SezarSegTabs<String>(
                  value: _quality,
                  items: const [
                    ('low', 'Low', true),
                    ('medium', 'Med', true),
                    ('high', 'High', true),
                  ],
                  onChanged: (v) => setState(() => _quality = v),
                ),
              ),
              GestureDetector(
                onTap: () => setState(() => _includeAudio = !_includeAudio),
                child: MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SezarCheckbox(
                        value: _includeAudio,
                        onChanged: (v) => setState(() => _includeAudio = v),
                      ),
                      const SizedBox(width: 6),
                      Text(
                        'Include desktop audio',
                        style: TextStyle(color: c.text, fontSize: 11.5),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                _tab == 'screen' ? 'Entire Screens' : 'Application Windows',
                style: TextStyle(color: c.textMuted, fontSize: 10.8, fontWeight: FontWeight.w600),
              ),
              Text(
                _qualityHint,
                style: TextStyle(
                  color: c.accentText,
                  fontSize: 10.2,
                  fontFamilyFallback: SezarTheme.monoFallback,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 330),
            child: filtered.isEmpty
                ? Container(
                    height: 150,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: c.bgBase,
                      borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                      border: Border.all(color: c.borderSubtle),
                    ),
                    child: Text(
                      _tab == 'screen'
                          ? 'No capture screens reported by OS display server.'
                          : 'No capturable application windows detected.',
                      style: TextStyle(color: c.textDim, fontSize: 11.5),
                    ),
                  )
                : Scrollbar(
                    thickness: 5,
                    radius: const Radius.circular(999),
                    child: GridView.builder(
                      shrinkWrap: true,
                      itemCount: filtered.length,
                      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                        crossAxisCount: 3,
                        crossAxisSpacing: 8,
                        mainAxisSpacing: 8,
                        childAspectRatio: 1.38,
                      ),
                      itemBuilder: (ctx, idx) {
                        final src = filtered[idx];
                        final isSel = src.id == _selectedId;
                        return _SourceTile(
                          source: src,
                          selected: isSel,
                          onTap: () {
                            final nowMs = DateTime.now().millisecondsSinceEpoch;
                            final isDouble = _lastTapId == src.id && (nowMs - _lastTapAtMs) < 350;
                            _lastTapId = src.id;
                            _lastTapAtMs = nowMs;
                            setState(() => _selectedId = src.id);
                            if (isDouble) {
                              widget.onPick(
                                ScreenPickerResult(
                                  source: src,
                                  quality: _quality,
                                  includeAudio: _includeAudio,
                                ),
                              );
                            }
                          },
                        );
                      },
                    ),
                  ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: Text(
                  selectedSrc != null
                      ? 'Selected: ${selectedSrc.name}'
                      : 'Select a screen or window to share.',
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(color: c.textMuted, fontSize: 11.0),
                ),
              ),
              const SizedBox(width: 8),
              GestureDetector(
                onTap: widget.onClose,
                child: MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                    decoration: BoxDecoration(
                      color: c.bgElevated,
                      borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                      border: Border.all(color: c.border),
                    ),
                    child: Text('Cancel', style: TextStyle(color: c.text, fontSize: 11.5, fontWeight: FontWeight.w600)),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Opacity(
                opacity: selectedSrc != null ? 1.0 : 0.45,
                child: GestureDetector(
                  onTap: selectedSrc == null
                      ? null
                      : () => widget.onPick(
                            ScreenPickerResult(
                              source: selectedSrc,
                              quality: _quality,
                              includeAudio: _includeAudio,
                            ),
                          ),
                  child: MouseRegion(
                    cursor: selectedSrc != null ? SystemMouseCursors.click : SystemMouseCursors.basic,
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                      decoration: BoxDecoration(
                        color: c.accent,
                        borderRadius: BorderRadius.circular(SezarColors.radiusSm),
                      ),
                      child: Text(
                        'Start Sharing',
                        style: TextStyle(color: c.accentOn, fontSize: 11.5, fontWeight: FontWeight.w700),
                      ),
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
}

class _SourceTile extends StatefulWidget {
  final CaptureSourceItem source;
  final bool selected;
  final VoidCallback onTap;
  const _SourceTile({required this.source, required this.selected, required this.onTap});

  @override
  State<_SourceTile> createState() => _SourceTileState();
}

class _SourceTileState extends State<_SourceTile> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final c = SezarColors.of(context);
    Uint8List? thumb;
    if (widget.source.thumbnailPngB64.isNotEmpty) {
      try {
        thumb = base64Decode(widget.source.thumbnailPngB64);
      } catch (_) {}
    }

    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        onTap: widget.onTap,
        child: Container(
          padding: const EdgeInsets.all(5),
          decoration: BoxDecoration(
            color: widget.selected
                ? c.accentSoft
                : (_hovered ? c.bgHover : c.bgElevated),
            borderRadius: BorderRadius.circular(SezarColors.radiusSm),
            border: Border.all(
              color: (widget.selected || _hovered) ? c.accent : c.border,
              width: widget.selected ? 2.0 : (_hovered ? 1.5 : 1.0),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(4),
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      thumb != null
                          ? Image.memory(thumb, fit: BoxFit.cover, gaplessPlayback: true)
                          : Container(
                              color: c.bgBase,
                              alignment: Alignment.center,
                              child: SezarIcon(
                                'ui_23_dock-screen-btn',
                                size: 24,
                                color: _hovered ? c.accentText : c.textDim,
                              ),
                            ),
                      if (widget.source.isSelfWindow)
                        Positioned(
                          right: 4,
                          top: 4,
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                            decoration: BoxDecoration(
                              color: c.accentSoft,
                              borderRadius: BorderRadius.circular(999),
                              border: Border.all(color: c.accentBorder),
                            ),
                            child: Text(
                              'Shielded',
                              style: TextStyle(
                                color: c.accentText,
                                fontSize: 8.5,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 5),
              Text(
                widget.source.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(color: c.text, fontSize: 10.5, fontWeight: FontWeight.w500),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
