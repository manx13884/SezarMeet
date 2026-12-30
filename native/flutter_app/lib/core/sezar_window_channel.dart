import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Native desktop window controller backed by `sezarmeet/window`:
/// - Windows: `windows/runner/window_channel.cc` (frameless `WM_NCCALCSIZE`, Aero Snap, drag)
/// - Linux: `linux/runner/window_channel.cc` (undecorated GTK window, drag, maximize events)
class SezarWindowChannel {
  static const MethodChannel _channel = MethodChannel('sezarmeet/window');
  static final ValueNotifier<bool> isMaximized = ValueNotifier<bool>(false);
  static bool _initialized = false;

  static void ensureInitialized() {
    if (_initialized) return;
    _initialized = true;
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'onMaximizeChanged' && call.arguments is bool) {
        isMaximized.value = call.arguments as bool;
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
}
