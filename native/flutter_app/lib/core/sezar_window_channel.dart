import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Native desktop window controller backed by `sezarmeet/window`:
/// - Windows: `windows/runner/window_channel.cc` (frameless `WM_NCCALCSIZE`, Aero Snap, drag)
/// - Linux: `linux/runner/window_channel.cc` (undecorated GTK window, drag, maximize events)
class SezarWindowChannel {
  static const MethodChannel _channel = MethodChannel('sezarmeet/window');
  static const MethodChannel _videoTexChannel = MethodChannel('sezarmeet/video_texture');
  static final ValueNotifier<bool> isMaximized = ValueNotifier<bool>(false);
  static ValueChanged<String>? onGlobalShortcut;
  static ValueChanged<String>? onTrayAction;
  static String? initialDeepLink;
  static bool _initialized = false;

  static void ensureInitialized() {
    if (_initialized) return;
    _initialized = true;
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'onMaximizeChanged' && call.arguments is bool) {
        isMaximized.value = call.arguments as bool;
      } else if (call.method == 'onGlobalShortcut' && call.arguments is String) {
        onGlobalShortcut?.call(call.arguments as String);
      } else if (call.method == 'onTrayAction' && call.arguments is String) {
        onTrayAction?.call(call.arguments as String);
      }
      return null;
    });
    syncMaximizeState();
  }

  static Future<void> syncMaximizeState() async {
    try {
      final res = await _channel.invokeMethod<bool>('isMaximized');
      if (res != null) isMaximized.value = res;
    } catch (_) {}
  }

  static Future<void> minimize() async {
    try {
      await _channel.invokeMethod<bool>('minimize');
    } catch (_) {}
  }

  static Future<bool> toggleMaximize() async {
    try {
      final res = await _channel.invokeMethod<bool>('toggleMaximize');
      if (res != null) {
        isMaximized.value = res;
        return res;
      }
    } catch (_) {}
    return isMaximized.value;
  }

  static Future<void> close() async {
    try {
      await _channel.invokeMethod<bool>('close');
    } catch (_) {}
  }

  static Future<void> hide() async {
    try {
      await _channel.invokeMethod<bool>('hide');
    } catch (_) {}
  }

  static Future<void> show() async {
    try {
      await _channel.invokeMethod<bool>('show');
    } catch (_) {}
  }

  static Future<void> startDrag() async {
    try {
      await _channel.invokeMethod<bool>('startDrag');
    } catch (_) {}
  }

  static Future<void> setTitle(String title) async {
    try {
      await _channel.invokeMethod<bool>('setTitle', {'title': title});
    } catch (_) {}
  }

  static Future<bool> showNotification(String title, String body) async {
    try {
      final ok = await _channel.invokeMethod<bool>('showNotification', {
        'title': title,
        'body': body,
      });
      return ok ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<bool> setDisplayAffinity(bool exclude) async {
    try {
      final ok = await _videoTexChannel.invokeMethod<bool>('setDisplayAffinity', {
        'exclude': exclude,
      });
      return ok ?? false;
    } catch (_) {
      return false;
    }
  }
}
