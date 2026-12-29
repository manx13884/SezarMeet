import 'dart:async';
import 'dart:convert';
import 'dart:ffi';
import 'dart:io';
import 'dart:isolate';
import 'package:ffi/ffi.dart';

typedef _CallNative = Pointer<Utf8> Function(Pointer<Utf8>);
typedef _CallDart = Pointer<Utf8> Function(Pointer<Utf8>);
typedef _PollNative = Pointer<Utf8> Function(Uint32);
typedef _PollDart = Pointer<Utf8> Function(int);
typedef _FreeNative = Void Function(Pointer<Utf8>);
typedef _FreeDart = void Function(Pointer<Utf8>);

/// Upgrade-friendly Dart facade over `libsezarmeet_core.so` / `sezarmeet_core.dll`.
/// All calls run in a background worker isolate so the Flutter UI / InkZero hot path never blocks.
class SezarCoreBridge {
  static SezarCoreBridge? _instance;
  final DynamicLibrary? _lib;
  final _CallDart? _callFn;
  final _FreeDart? _freeFn;
  final StreamController<Map<String, dynamic>> _eventsCtrl =
      StreamController<Map<String, dynamic>>.broadcast();
  Isolate? _eventIsolate;
  ReceivePort? _eventPort;
  final String? _libPath;

  SezarCoreBridge._ready(this._lib, this._libPath)
      : _callFn = _lib?.lookupFunction<_CallNative, _CallDart>('sezar_core_call'),
        _freeFn = _lib?.lookupFunction<_FreeNative, _FreeDart>('sezar_core_free_string');

  static DynamicLibrary? _tryOpen(String path) {
    try {
      return DynamicLibrary.open(path);
    } catch (_) {
      return null;
    }
  }

  static String? _resolveDefaultPath() {
    final exeDir = File(Platform.resolvedExecutable).parent.path;
    final candidates = Platform.isWindows
        ? <String>[
            '$exeDir\\sezarmeet_core.dll',
            'sezarmeet_core.dll',
          ]
        : <String>[
            '$exeDir/lib/libsezarmeet_core.so',
            '$exeDir/libsezarmeet_core.so',
            'libsezarmeet_core.so',
          ];
    for (final c in candidates) {
      if (File(c).existsSync()) return c;
    }
    return null;
  }

  static DynamicLibrary? _openDefault() {
    final path = _resolveDefaultPath();
    if (path != null) return _tryOpen(path);
    if (Platform.isLinux) return _tryOpen('libsezarmeet_core.so');
    if (Platform.isWindows) return _tryOpen('sezarmeet_core.dll');
    return null;
  }

  static SezarCoreBridge open({String? overridePath}) {
    if (_instance != null && overridePath == null) return _instance!;
    final path = overridePath ?? _resolveDefaultPath();
    final lib = path != null ? _tryOpen(path) : _openDefault();
    final bridge = SezarCoreBridge._ready(lib, path);
    if (overridePath == null) _instance = bridge;
    return bridge;
  }

  bool get isAvailable => _lib != null && _callFn != null && _freeFn != null;

  Stream<Map<String, dynamic>> get events => _eventsCtrl.stream;

  /// Invokes one JSON command off the UI thread.
  Future<Map<String, dynamic>> call(String cmd, [Map<String, dynamic>? args]) async {
    if (!isAvailable) {
      return {'ok': false, 'error': 'Native Rust core library is not loaded.'};
    }
    final payload = jsonEncode({'cmd': cmd, ...?args});
    final path = _libPath;
    return Isolate.run(() {
      final lib = path != null ? DynamicLibrary.open(path) : _openDefault()!;
      final callFn = lib.lookupFunction<_CallNative, _CallDart>('sezar_core_call');
      final freeFn = lib.lookupFunction<_FreeNative, _FreeDart>('sezar_core_free_string');
      final inPtr = payload.toNativeUtf8();
      try {
        final outPtr = callFn(inPtr);
        if (outPtr == nullptr) {
          return {'ok': false, 'error': 'Null response from Rust core.'};
        }
        try {
          final raw = outPtr.toDartString();
          return jsonDecode(raw) as Map<String, dynamic>;
        } finally {
          freeFn(outPtr);
        }
      } finally {
        calloc.free(inPtr);
      }
    });
  }

  /// Starts a dedicated background isolate blocking on `sezar_core_poll_event(250)`.
  Future<void> startEventLoop() async {
    if (!isAvailable || _eventIsolate != null) return;
    _eventPort = ReceivePort();
    _eventPort!.listen((msg) {
      if (msg is String) {
        try {
          final decoded = jsonDecode(msg);
          if (decoded is Map<String, dynamic>) {
            _eventsCtrl.add(decoded);
          }
        } catch (_) {}
      }
    });
    _eventIsolate = await Isolate.spawn(_pollLoop, (_eventPort!.sendPort, _libPath));
  }

  static void _pollLoop((SendPort, String?) cfg) {
    final send = cfg.$1;
    final path = cfg.$2;
    final lib = path != null ? DynamicLibrary.open(path) : _openDefault();
    if (lib == null) return;
    final pollFn = lib.lookupFunction<_PollNative, _PollDart>('sezar_core_poll_event');
    final freeFn = lib.lookupFunction<_FreeNative, _FreeDart>('sezar_core_free_string');
    while (true) {
      final ptr = pollFn(250);
      if (ptr != nullptr) {
        try {
          send.send(ptr.toDartString());
        } finally {
          freeFn(ptr);
        }
      }
    }
  }

  void dispose() {
    _eventIsolate?.kill(priority: Isolate.immediate);
    _eventIsolate = null;
    _eventPort?.close();
    _eventPort = null;
    _eventsCtrl.close();
  }
}
