import 'dart:async';
import 'dart:convert';
import 'dart:ffi';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';
import 'package:ffi/ffi.dart';

typedef _CallNative = Pointer<Utf8> Function(Pointer<Utf8>);
typedef _CallDart = Pointer<Utf8> Function(Pointer<Utf8>);
typedef _PollNative = Pointer<Utf8> Function(Uint32);
typedef _PollDart = Pointer<Utf8> Function(int);
typedef _FreeNative = Void Function(Pointer<Utf8>);
typedef _FreeDart = void Function(Pointer<Utf8>);
typedef _CopyVideoNative = Int32 Function(
  Pointer<Utf8>,
  Uint64,
  Pointer<Uint8>,
  IntPtr,
  Pointer<Uint64>,
  Pointer<Uint32>,
  Pointer<Uint32>,
);
typedef _CopyVideoDart = int Function(
  Pointer<Utf8>,
  int,
  Pointer<Uint8>,
  int,
  Pointer<Uint64>,
  Pointer<Uint32>,
  Pointer<Uint32>,
);

/// Snapshot returned by `SezarCoreBridge.copyVideoFrame`.
class VideoFramePacket {
  final int seq;
  final int width;
  final int height;
  final Uint8List rgba;
  const VideoFramePacket({
    required this.seq,
    required this.width,
    required this.height,
    required this.rgba,
  });
}

/// Upgrade-friendly Dart facade over `libsezarmeet_core.so` / `sezarmeet_core.dll`.
/// Uses ONE persistent background worker isolate for commands (zero per-click isolate
/// spawn lag!) and ONE dedicated event polling isolate for `/events` + media callbacks.
class SezarCoreBridge {
  static SezarCoreBridge? _instance;
  final DynamicLibrary? _lib;
  final _CallDart? _callFn;
  final _FreeDart? _freeFn;
  final _CopyVideoDart? _copyVideoFn;
  final StreamController<Map<String, dynamic>> _eventsCtrl =
      StreamController<Map<String, dynamic>>.broadcast();
  Isolate? _eventIsolate;
  ReceivePort? _eventPort;
  Isolate? _workerIsolate;
  ReceivePort? _workerReadyPort;
  ReceivePort? _workerReplyPort;
  SendPort? _workerSendPort;
  Completer<void>? _workerInitCompleter;
  int _nextReqId = 1;
  final Map<int, Completer<Map<String, dynamic>>> _pending = {};
  final String? _libPath;

  SezarCoreBridge._ready(this._lib, this._libPath)
      : _callFn = _lib?.lookupFunction<_CallNative, _CallDart>('sezar_core_call'),
        _freeFn = _lib?.lookupFunction<_FreeNative, _FreeDart>('sezar_core_free_string'),
        _copyVideoFn = _tryLookupCopyVideo(_lib);

  static _CopyVideoDart? _tryLookupCopyVideo(DynamicLibrary? lib) {
    if (lib == null) return null;
    try {
      return lib.lookupFunction<_CopyVideoNative, _CopyVideoDart>('sezar_core_copy_video_frame');
    } catch (_) {
      return null;
    }
  }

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

  bool get hasVideoFrameApi => _copyVideoFn != null;

  Pointer<Uint8>? _videoScratch;
  int _videoScratchCap = 0;

  /// Copies the latest RGBA8888 frame for [streamKey] if newer than [minSeq].
  /// Returns null if unchanged or unavailable.
  VideoFramePacket? copyVideoFrame(String streamKey, int minSeq) {
    final fn = _copyVideoFn;
    if (fn == null) return null;
    final keyPtr = streamKey.toNativeUtf8();
    final outSeq = calloc<Uint64>();
    final outW = calloc<Uint32>();
    final outH = calloc<Uint32>();
    try {
      int rc = fn(keyPtr, minSeq, _videoScratch ?? nullptr, _videoScratchCap, outSeq, outW, outH);
      if (rc == -1) {
        final w = outW.value;
        final h = outH.value;
        final needed = w * h * 4;
        if (needed <= 0) return null;
        if (_videoScratch != null) calloc.free(_videoScratch!);
        _videoScratch = calloc<Uint8>(needed);
        _videoScratchCap = needed;
        rc = fn(keyPtr, minSeq, _videoScratch!, _videoScratchCap, outSeq, outW, outH);
      }
      if (rc != 1 || _videoScratch == null) return null;
      final w = outW.value;
      final h = outH.value;
      final byteCount = w * h * 4;
      final copy = Uint8List.fromList(_videoScratch!.asTypedList(byteCount));
      return VideoFramePacket(seq: outSeq.value, width: w, height: h, rgba: copy);
    } finally {
      calloc.free(keyPtr);
      calloc.free(outSeq);
      calloc.free(outW);
      calloc.free(outH);
    }
  }

  Stream<Map<String, dynamic>> get events => _eventsCtrl.stream;

  Future<void> _ensureWorker() async {
    if (_workerSendPort != null) return;
    if (_workerInitCompleter != null) return _workerInitCompleter!.future;
    final init = Completer<void>();
    _workerInitCompleter = init;
    _workerReadyPort = ReceivePort();
    _workerReplyPort = ReceivePort();
    _workerReplyPort!.listen((msg) {
      if (msg is List && msg.length == 2 && msg[0] is int && msg[1] is String) {
        final id = msg[0] as int;
        final raw = msg[1] as String;
        final comp = _pending.remove(id);
        if (comp != null && !comp.isCompleted) {
          try {
            final decoded = jsonDecode(raw);
            if (decoded is Map<String, dynamic>) {
              comp.complete(decoded);
            } else {
              comp.complete({'ok': false, 'error': 'Invalid response envelope from Rust core.'});
            }
          } catch (e) {
            comp.complete({'ok': false, 'error': 'JSON decode error: $e'});
          }
        }
      }
    });
    _workerReadyPort!.listen((msg) {
      if (msg is SendPort) {
        _workerSendPort = msg;
        if (!init.isCompleted) init.complete();
      }
    });
    try {
      _workerIsolate = await Isolate.spawn(
        _workerLoop,
        (_workerReadyPort!.sendPort, _workerReplyPort!.sendPort, _libPath),
      );
      await init.future;
    } catch (e) {
      if (!init.isCompleted) init.completeError(e);
      _workerInitCompleter = null;
      rethrow;
    }
  }

  static void _workerLoop((SendPort, SendPort, String?) cfg) {
    final ready = cfg.$1;
    final reply = cfg.$2;
    final path = cfg.$3;
    final lib = path != null ? DynamicLibrary.open(path) : _openDefault();
    final callFn = lib?.lookupFunction<_CallNative, _CallDart>('sezar_core_call');
    final freeFn = lib?.lookupFunction<_FreeNative, _FreeDart>('sezar_core_free_string');
    final inbox = ReceivePort();
    ready.send(inbox.sendPort);

    inbox.listen((msg) {
      if (msg is List && msg.length == 2 && msg[0] is int && msg[1] is String) {
        final id = msg[0] as int;
        final payload = msg[1] as String;
        if (callFn == null || freeFn == null) {
          reply.send([id, '{"ok":false,"error":"Native Rust core library is not loaded."}']);
          return;
        }
        final inPtr = payload.toNativeUtf8();
        try {
          final outPtr = callFn(inPtr);
          if (outPtr == nullptr) {
            reply.send([id, '{"ok":false,"error":"Null response from Rust core."}']);
          } else {
            try {
              reply.send([id, outPtr.toDartString()]);
            } finally {
              freeFn(outPtr);
            }
          }
        } finally {
          calloc.free(inPtr);
        }
      }
    });
  }

  /// Invokes one JSON command on the persistent off-UI worker isolate.
  Future<Map<String, dynamic>> call(String cmd, [Map<String, dynamic>? args]) async {
    if (!isAvailable) {
      return {'ok': false, 'error': 'Native Rust core library is not loaded.'};
    }
    try {
      await _ensureWorker();
    } catch (e) {
      return {'ok': false, 'error': 'Failed to start native worker: $e'};
    }
    final id = _nextReqId++;
    final comp = Completer<Map<String, dynamic>>();
    _pending[id] = comp;
    final payload = jsonEncode({'cmd': cmd, ...?args});
    _workerSendPort!.send([id, payload]);
    return comp.future;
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
    for (final c in _pending.values) {
      if (!c.isCompleted) {
        c.complete({'ok': false, 'error': 'Bridge disposed.'});
      }
    }
    _pending.clear();
    _workerIsolate?.kill(priority: Isolate.immediate);
    _workerIsolate = null;
    _workerReadyPort?.close();
    _workerReadyPort = null;
    _workerReplyPort?.close();
    _workerReplyPort = null;
    _workerSendPort = null;
    _workerInitCompleter = null;
    _eventIsolate?.kill(priority: Isolate.immediate);
    _eventIsolate = null;
    _eventPort?.close();
    _eventPort = null;
    if (_videoScratch != null) {
      calloc.free(_videoScratch!);
      _videoScratch = null;
      _videoScratchCap = 0;
    }
    _eventsCtrl.close();
  }
}
