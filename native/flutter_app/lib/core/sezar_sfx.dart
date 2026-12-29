import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

/// Offline synthesized SFX engine matching `SezarSFX` frequencies in
/// `app/public/js/features.js` and `chess.js` — zero external files, zero WebAudio bloat.
class SezarSfx {
  static bool enabled = true;
  static const int sampleRate = 22050;
  static final Map<String, Uint8List> _cache = {};

  /// Generates a clean 16-bit mono PCM WAV buffer with a linear-attack / exponential-decay tone sequence.
  static Uint8List buildToneWav(List<({double freq, double endFreq, double startSec, double durSec, double vol})> notes) {
    final totalDur = notes.fold<double>(0.05, (acc, n) => math.max(acc, n.startSec + n.durSec + 0.02));
    final nSamples = (totalDur * sampleRate).ceil();
    final samples = Float32List(nSamples);
    for (final n in notes) {
      final startIdx = (n.startSec * sampleRate).round();
      final len = math.max(1, (n.durSec * sampleRate).round());
      double phase = 0;
      for (int i = 0; i < len && (startIdx + i) < nSamples; i++) {
        final t = i / len;
        final f = n.freq + (n.endFreq - n.freq) * t;
        phase += 2.0 * math.pi * f / sampleRate;
        final env = (t < 0.1 ? (t / 0.1) : 1.0) * math.exp(-3.6 * t);
        samples[startIdx + i] += math.sin(phase) * n.vol * env;
      }
    }

    final dataSize = nSamples * 2;
    final out = ByteData(44 + dataSize);
    void writeStr(int off, String s) {
      for (int i = 0; i < s.length; i++) {
        out.setUint8(off + i, s.codeUnitAt(i));
      }
    }

    writeStr(0, 'RIFF');
    out.setUint32(4, 36 + dataSize, Endian.little);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    out.setUint32(16, 16, Endian.little);
    out.setUint16(20, 1, Endian.little); // PCM
    out.setUint16(22, 1, Endian.little); // Mono
    out.setUint32(24, sampleRate, Endian.little);
    out.setUint32(28, sampleRate * 2, Endian.little);
    out.setUint16(32, 2, Endian.little);
    out.setUint16(34, 16, Endian.little);
    writeStr(36, 'data');
    out.setUint32(40, dataSize, Endian.little);
    for (int i = 0; i < nSamples; i++) {
      final v = (samples[i].clamp(-1.0, 1.0) * 32767).round();
      out.setInt16(44 + i * 2, v, Endian.little);
    }
    return out.buffer.asUint8List();
  }

  static Uint8List wavForKey(String key) => _cache.putIfAbsent(key, () {
        return switch (key) {
          '👍' => buildToneWav([
              (freq: 460, endFreq: 690, startSec: 0, durSec: 0.09, vol: 0.45),
              (freq: 690, endFreq: 880, startSec: 0.055, durSec: 0.14, vol: 0.35),
            ]),
          '👏' => buildToneWav([
              (freq: 1400, endFreq: 900, startSec: 0, durSec: 0.055, vol: 0.3),
              (freq: 1550, endFreq: 980, startSec: 0.105, durSec: 0.055, vol: 0.28),
              (freq: 1300, endFreq: 850, startSec: 0.21, durSec: 0.06, vol: 0.24),
            ]),
          '❤️' => buildToneWav([
              (freq: 523.25, endFreq: 523.25, startSec: 0, durSec: 0.22, vol: 0.35),
              (freq: 659.25, endFreq: 659.25, startSec: 0.045, durSec: 0.26, vol: 0.32),
              (freq: 783.99, endFreq: 783.99, startSec: 0.095, durSec: 0.30, vol: 0.25),
            ]),
          '😂' => buildToneWav([
              (freq: 540, endFreq: 760, startSec: 0, durSec: 0.07, vol: 0.32),
              (freq: 660, endFreq: 920, startSec: 0.075, durSec: 0.07, vol: 0.32),
              (freq: 780, endFreq: 1080, startSec: 0.15, durSec: 0.09, vol: 0.30),
            ]),
          '🎉' => buildToneWav([
              (freq: 523.25, endFreq: 523.25, startSec: 0, durSec: 0.14, vol: 0.32),
              (freq: 659.25, endFreq: 659.25, startSec: 0.06, durSec: 0.14, vol: 0.32),
              (freq: 783.99, endFreq: 783.99, startSec: 0.12, durSec: 0.16, vol: 0.32),
              (freq: 1046.5, endFreq: 1046.5, startSec: 0.18, durSec: 0.26, vol: 0.36),
            ]),
          '🔥' => buildToneWav([
              (freq: 330, endFreq: 620, startSec: 0, durSec: 0.14, vol: 0.28),
              (freq: 660, endFreq: 880, startSec: 0.08, durSec: 0.16, vol: 0.30),
            ]),
          '❓' => buildToneWav([
              (freq: 440, endFreq: 480, startSec: 0, durSec: 0.11, vol: 0.32),
              (freq: 587.33, endFreq: 659.25, startSec: 0.09, durSec: 0.16, vol: 0.32),
            ]),
          'chatPop' => buildToneWav([
              (freq: 620, endFreq: 760, startSec: 0, durSec: 0.065, vol: 0.22),
            ]),
          'callEnd' => buildToneWav([
              (freq: 480, endFreq: 390, startSec: 0, durSec: 0.14, vol: 0.30),
              (freq: 360, endFreq: 260, startSec: 0.13, durSec: 0.22, vol: 0.28),
            ]),
          'chess:move' => buildToneWav([
              (freq: 220, endFreq: 110, startSec: 0, durSec: 0.055, vol: 0.35),
            ]),
          'chess:capture' => buildToneWav([
              (freq: 175, endFreq: 65, startSec: 0, durSec: 0.085, vol: 0.40),
            ]),
          'chess:check' => buildToneWav([
              (freq: 620, endFreq: 620, startSec: 0, durSec: 0.06, vol: 0.34),
              (freq: 880, endFreq: 880, startSec: 0.06, durSec: 0.12, vol: 0.34),
            ]),
          'chess:end' => buildToneWav([
              (freq: 440, endFreq: 440, startSec: 0, durSec: 0.10, vol: 0.32),
              (freq: 554, endFreq: 554, startSec: 0.09, durSec: 0.10, vol: 0.32),
              (freq: 659, endFreq: 659, startSec: 0.18, durSec: 0.28, vol: 0.36),
            ]),
          _ => buildToneWav([
              (freq: 580, endFreq: 720, startSec: 0, durSec: 0.11, vol: 0.26),
            ]),
        };
      });

  /// Fires non-blocking native playback (no-op in headless test runners / disabled SFX).
  static Future<void> play(String key) async {
    if (!enabled) return;
    if (Platform.environment.containsKey('FLUTTER_TEST')) return;
    try {
      final bytes = wavForKey(key);
      final safeName = key.codeUnits.join('_');
      final tmp = File('${Directory.systemTemp.path}/sezar_sfx_$safeName.wav');
      if (!tmp.existsSync()) {
        await tmp.writeAsBytes(bytes, flush: false);
      }
      if (Platform.isLinux) {
        if (File('/usr/bin/paplay').existsSync()) {
          await Process.start('paplay', [tmp.path]);
        } else if (File('/usr/bin/aplay').existsSync()) {
          await Process.start('aplay', ['-q', tmp.path]);
        }
      }
    } catch (_) {}
  }
}
