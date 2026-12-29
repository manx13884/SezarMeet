import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

/// Zero-copy GPU video surface backed by native platform textures:
/// - Linux: `FlTextureGL` (`linux/runner/video_texture.cc`)
/// - Windows: `D3D11/DXGI` shared handle (`windows/runner/video_texture.cc`)
///
/// Raw RGBA pixels never cross into the Dart heap.
class VideoSurfaceController {
  static const MethodChannel _channel = MethodChannel('sezarmeet/video_texture');

  static Future<int?> registerSurface() async {
    try {
      final res = await _channel.invokeMethod<int>('registerSurface');
      return res;
    } catch (_) {
      return null;
    }
  }

  static Future<void> unregisterSurface(int textureId) async {
    try {
      await _channel.invokeMethod<void>('unregisterSurface', {'textureId': textureId});
    } catch (_) {}
  }

  static Future<bool> setDisplayAffinity(bool exclude) async {
    try {
      final res = await _channel.invokeMethod<bool>('setDisplayAffinity', {'exclude': exclude});
      return res == true;
    } catch (_) {
      return false;
    }
  }
}

class VideoSurface extends StatelessWidget {
  final int? textureId;
  final bool mirror;
  final BoxFit fit;
  final Widget fallback;

  const VideoSurface({
    super.key,
    this.textureId,
    this.mirror = false,
    this.fit = BoxFit.cover,
    required this.fallback,
  });

  @override
  Widget build(BuildContext context) {
    final tid = textureId;
    if (tid == null || tid < 0) return fallback;
    Widget tex = Texture(textureId: tid, filterQuality: FilterQuality.low);
    if (fit == BoxFit.contain) {
      tex = FittedBox(fit: BoxFit.contain, child: tex);
    }
    if (mirror) {
      tex = Transform(
        alignment: Alignment.center,
        transform: Matrix4.diagonal3Values(-1.0, 1.0, 1.0),
        child: tex,
      );
    }
    return ClipRect(child: tex);
  }
}
