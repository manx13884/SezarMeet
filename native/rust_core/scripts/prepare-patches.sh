#!/usr/bin/env bash
# Surgical 4-file upstream compatibility patch for livekit 0.15.0 / libwebrtc 0.5.2 / webrtc-sys 0.4.2.
#
# Why this exists:
#   The prebuilt libwebrtc binary shipped with webrtc-sys 0.4.2 ALREADY supports
#   both AES-128-GCM and AES-256-GCM via `webrtc::KeyProviderOptions::key_size`
#   (see `api/crypto/frame_crypto_transformer.h:59`), matching client-sdk-js,
#   client-sdk-swift, and client-sdk-android 2.31.0. However, `livekit/rust-sdks`
#   0.15.0 does not yet plumb `key_size` from Rust through cxx into C++.
#
# How to remove when upstream ships `key_size`:
#   1. Bump `livekit` in Cargo.toml.
#   2. Remove `[patch.crates-io]` from Cargo.toml.
#   3. Delete `native/rust_core/scripts/prepare-patches.sh`.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
OUT="$ROOT/.patched"
CARGO_HOME_DIR="${CARGO_HOME:-$HOME/.cargo}"

find_crate() {
  local name="$1"
  local match
  match="$(find "$CARGO_HOME_DIR/registry/src" -maxdepth 2 -type d -name "${name}*" | sort -V | tail -n 1 || true)"
  if [[ -z "$match" ]]; then
    echo "ERROR: Crate ${name} not found under $CARGO_HOME_DIR/registry/src. Run 'cargo fetch' first." >&2
    exit 1
  fi
  echo "$match"
}

WS_SRC="$(find_crate webrtc-sys-0.)"
LW_SRC="$(find_crate libwebrtc-)"
LK_SRC="$(find_crate livekit-0.)"

if [[ "$LK_SRC" != *"/livekit-0.15.0" || "$LW_SRC" != *"/libwebrtc-0.5.2" || "$WS_SRC" != *"/webrtc-sys-0.4.2" ]]; then
  echo "INFO: Detected updated crates ($LK_SRC, $LW_SRC, $WS_SRC)." >&2
  echo "Check whether upstream already exposes key_size; update or remove prepare-patches.sh." >&2
  exit 1
fi

STAMP="$OUT/.stamp-0.15.0-key-size"
if [[ -f "$STAMP" ]]; then
  echo "Patched crates already prepared at $OUT"
  exit 0
fi

rm -rf "$OUT"
mkdir -p "$OUT"
cp -a "$WS_SRC" "$OUT/webrtc-sys"
cp -a "$LW_SRC" "$OUT/libwebrtc"
cp -a "$LK_SRC" "$OUT/livekit"
chmod -R u+w "$OUT"

python3 - "$OUT" <<'PY'
import pathlib, sys

out = pathlib.Path(sys.argv[1])

def patch_exact(rel, old, new):
    p = out / rel
    text = p.read_text(encoding="utf-8")
    if old not in text:
        raise RuntimeError(f"Pattern not found in {rel}:\n{old}")
    p.write_text(text.replace(old, new, 1), encoding="utf-8")

def patch_all(rel, old, new, expected):
    p = out / rel
    text = p.read_text(encoding="utf-8")
    count = text.count(old)
    if count != expected:
        raise RuntimeError(f"Expected {expected} occurrences in {rel}, got {count}")
    p.write_text(text.replace(old, new), encoding="utf-8")

# 1. webrtc-sys/src/frame_cryptor.rs
patch_exact(
    "webrtc-sys/src/frame_cryptor.rs",
    "        pub key_derivation_algorithm: KeyDerivationAlgorithm,\n    }",
    "        pub key_derivation_algorithm: KeyDerivationAlgorithm,\n        pub key_size: i32,\n    }",
)
patch_all(
    "webrtc-sys/src/frame_cryptor.rs",
    "            key_derivation_algorithm: ffi::KeyDerivationAlgorithm::HKDF,\n        };",
    "            key_derivation_algorithm: ffi::KeyDerivationAlgorithm::HKDF,\n            key_size: 128,\n        };",
    2,
)
patch_all(
    "webrtc-sys/src/frame_cryptor.rs",
    "            key_derivation_algorithm: ffi::KeyDerivationAlgorithm::PBKDF2,\n        };",
    "            key_derivation_algorithm: ffi::KeyDerivationAlgorithm::PBKDF2,\n            key_size: 128,\n        };",
    2,
)

# 2. webrtc-sys/src/frame_cryptor.cpp
patch_exact(
    "webrtc-sys/src/frame_cryptor.cpp",
    "  rtc_options.key_derivation_algorithm =\n      KeyDerivationAlgorithmToFrameCryptorKeyDerivationAlgorithm(\n          options.key_derivation_algorithm);",
    "  rtc_options.key_derivation_algorithm =\n      KeyDerivationAlgorithmToFrameCryptorKeyDerivationAlgorithm(\n          options.key_derivation_algorithm);\n  rtc_options.key_size = options.key_size == 256 ? 256 : 128;",
)

# 3. libwebrtc/src/native/frame_cryptor.rs
patch_exact(
    "libwebrtc/src/native/frame_cryptor.rs",
    "    pub key_derivation_algorithm: KeyDerivationAlgorithm,\n}",
    "    pub key_derivation_algorithm: KeyDerivationAlgorithm,\n    pub key_size: i32,\n}",
)
patch_exact(
    "libwebrtc/src/native/frame_cryptor.rs",
    "            key_derivation_algorithm: value.key_derivation_algorithm.into(),\n        }",
    "            key_derivation_algorithm: value.key_derivation_algorithm.into(),\n            key_size: value.key_size,\n        }",
)

# 4. livekit/src/room/e2ee/key_provider.rs
patch_exact(
    "livekit/src/room/e2ee/key_provider.rs",
    "pub const DEFAULT_KEY_DERIVATION_ALGORITHM: KeyDerivationAlgorithm = KeyDerivationAlgorithm::PBKDF2;",
    "pub const DEFAULT_KEY_DERIVATION_ALGORITHM: KeyDerivationAlgorithm = KeyDerivationAlgorithm::PBKDF2;\npub const DEFAULT_KEY_SIZE: i32 = 128;",
)
patch_exact(
    "livekit/src/room/e2ee/key_provider.rs",
    "    pub key_derivation_algorithm: KeyDerivationAlgorithm,\n}",
    "    pub key_derivation_algorithm: KeyDerivationAlgorithm,\n    pub key_size: i32,\n}",
)
patch_exact(
    "livekit/src/room/e2ee/key_provider.rs",
    "            key_derivation_algorithm: DEFAULT_KEY_DERIVATION_ALGORITHM,\n        }",
    "            key_derivation_algorithm: DEFAULT_KEY_DERIVATION_ALGORITHM,\n            key_size: DEFAULT_KEY_SIZE,\n        }",
)
patch_exact(
    "livekit/src/room/e2ee/key_provider.rs",
    "                key_derivation_algorithm: options.key_derivation_algorithm,\n            }),",
    "                key_derivation_algorithm: options.key_derivation_algorithm,\n                key_size: options.key_size,\n            }),",
)
patch_exact(
    "livekit/src/room/e2ee/key_provider.rs",
    "            key_derivation_algorithm: options.key_derivation_algorithm,\n        });",
    "            key_derivation_algorithm: options.key_derivation_algorithm,\n            key_size: options.key_size,\n        });",
)
print("Successfully applied minimal key_size (128/256) patch to webrtc-sys, libwebrtc, and livekit.")
PY

touch "$STAMP"
