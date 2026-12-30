import 'dart:async';
import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';
import '../core/sezar_core_bridge.dart';

/// Live native video renderer polling Rust's binary RGBA frame mailbox (`sezar_core_copy_video_frame`).
/// Zero JSON/base64 overhead, sequence-number dirty checking, automatic image disposal,
/// and seamless fallback child when no frame is active.
class SezarVideoView extends StatefulWidget {
  final SezarCoreBridge bridge;
  final String streamKey;
  final BoxFit fit;
  final bool mirror;
  final Widget placeholder;
  final Duration pollInterval;

  const SezarVideoView({
    super.key,
    required this.bridge,
    required this.streamKey,
    required this.placeholder,
    this.fit = BoxFit.cover,
    this.mirror = false,
    this.pollInterval = const Duration(milliseconds: 33),
  });

  @override
  State<SezarVideoView> createState() => _SezarVideoViewState();
}

class _SezarVideoViewState extends State<SezarVideoView> {
  Timer? _timer;
  int _lastSeq = 0;
  bool _decoding = false;
  ui.Image? _image;

  @override
  void initState() {
    super.initState();
    _startPolling();
  }

  @override
  void didUpdateWidget(covariant SezarVideoView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.streamKey != widget.streamKey) {
      _lastSeq = 0;
      _image?.dispose();
      _image = null;
    }
  }

  void _startPolling() {
    _timer?.cancel();
    if (!widget.bridge.hasVideoFrameApi) return;
    _timer = Timer.periodic(widget.pollInterval, (_) => _pollOnce());
    _pollOnce();
  }

  void _pollOnce() {
    if (!mounted || _decoding || !widget.bridge.hasVideoFrameApi) return;
    final pkt = widget.bridge.copyVideoFrame(widget.streamKey, _lastSeq);
    if (pkt == null) return;
    _lastSeq = pkt.seq;
    _decoding = true;
    ui.decodeImageFromPixels(
      pkt.rgba,
      pkt.width,
      pkt.height,
      ui.PixelFormat.rgba8888,
      (ui.Image decoded) {
        _decoding = false;
        if (!mounted) {
          decoded.dispose();
          return;
        }
        final prev = _image;
        setState(() {
          _image = decoded;
        });
        prev?.dispose();
      },
    );
  }

  @override
  void dispose() {
    _timer?.cancel();
    _image?.dispose();
    _image = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final img = _image;
    if (img == null) return widget.placeholder;
    Widget raw = RawImage(
      image: img,
      fit: widget.fit,
      filterQuality: FilterQuality.low,
    );
    if (widget.mirror) {
      raw = Transform.scale(scaleX: -1, child: raw);
    }
    return raw;
  }
}
