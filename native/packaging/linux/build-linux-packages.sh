#!/usr/bin/env bash
set -euo pipefail

VERSION="${1:?Usage: build-linux-packages.sh <version> <bundle_dir> <out_dir>}"
BUNDLE_DIR="${2:?Usage: build-linux-packages.sh <version> <bundle_dir> <out_dir>}"
OUT_DIR="${3:?Usage: build-linux-packages.sh <version> <bundle_dir> <out_dir>}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
ICON_PNG="$REPO_ROOT/desktop/build/icon-256.png"
if [[ ! -f "$ICON_PNG" ]]; then
  ICON_PNG="$REPO_ROOT/desktop/build/icon.png"
fi

mkdir -p "$OUT_DIR"

# 1. Portable tarball (always produced)
tar -czf "$OUT_DIR/SezarMeet-native-linux-x86_64.tar.gz" -C "$BUNDLE_DIR" .

# 2. Debian installer (.deb)
DEB_ROOT="$(mktemp -d)"
trap 'rm -rf "$DEB_ROOT" "${APPDIR:-}"' EXIT

INSTALL_PREFIX="$DEB_ROOT/opt/sezarmeet-native"
mkdir -p "$DEB_ROOT/DEBIAN" \
         "$INSTALL_PREFIX" \
         "$DEB_ROOT/usr/local/bin" \
         "$DEB_ROOT/usr/share/applications" \
         "$DEB_ROOT/usr/share/icons/hicolor/256x256/apps"

cp -a "$BUNDLE_DIR"/. "$INSTALL_PREFIX/"
chmod 755 "$INSTALL_PREFIX/sezarmeet_app"

ln -sf /opt/sezarmeet-native/sezarmeet_app "$DEB_ROOT/usr/local/bin/sezarmeet-native"
cp "$ICON_PNG" "$DEB_ROOT/usr/share/icons/hicolor/256x256/apps/sezarmeet-native.png"

cat > "$DEB_ROOT/usr/share/applications/sezarmeet-native.desktop" <<'EOF'
[Desktop Entry]
Name=SezarMeet Native
Comment=Low-latency End-to-End Encrypted Webinar Client (Rust + Flutter)
Exec=/opt/sezarmeet-native/sezarmeet_app %u
Icon=sezarmeet-native
Terminal=false
Type=Application
Categories=Network;VideoConference;Chat;
MimeType=x-scheme-handler/sezarmeet;
StartupWMClass=sezarmeet_app
EOF

cat > "$DEB_ROOT/DEBIAN/control" <<EOF
Package: sezarmeet-native
Version: ${VERSION}
Section: net
Priority: optional
Architecture: amd64
Maintainer: SezarMeet <noreply@sezarmeet.local>
Depends: libgtk-3-0, libsecret-1-0, libpulse0, libasound2 | libasound2t64, libstdc++6, libgl1
Description: SezarMeet Native E2EE Webinar Client (Rust + Flutter)
 Lightweight, low-latency, zero-knowledge end-to-end encrypted webinar
 client built with Rust and Flutter. Supports AES-128-GCM / AES-256-GCM,
 LiveKit SFU, TURN/TURNS Mesh, InkZero whiteboard, chess, and analog clocks.
EOF

cat > "$DEB_ROOT/DEBIAN/postinst" <<'EOF'
#!/bin/sh
set -e
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
exit 0
EOF
chmod 755 "$DEB_ROOT/DEBIAN/postinst"

dpkg-deb --build --root-owner-group "$DEB_ROOT" "$OUT_DIR/SezarMeet-native-${VERSION}-amd64.deb"

# 3. Portable single-file AppImage (.AppImage)
APPDIR="$(mktemp -d)/SezarMeetNative.AppDir"
mkdir -p "$APPDIR/usr/share/icons/hicolor/256x256/apps"
cp -a "$BUNDLE_DIR"/. "$APPDIR/"
chmod 755 "$APPDIR/sezarmeet_app"
cp "$ICON_PNG" "$APPDIR/sezarmeet-native.png"
cp "$ICON_PNG" "$APPDIR/usr/share/icons/hicolor/256x256/apps/sezarmeet-native.png"

cat > "$APPDIR/sezarmeet-native.desktop" <<'EOF'
[Desktop Entry]
Name=SezarMeet Native
Comment=Low-latency End-to-End Encrypted Webinar Client (Rust + Flutter)
Exec=sezarmeet_app %u
Icon=sezarmeet-native
Terminal=false
Type=Application
Categories=Network;VideoConference;Chat;
MimeType=x-scheme-handler/sezarmeet;
EOF

cat > "$APPDIR/AppRun" <<'EOF'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
export LD_LIBRARY_PATH="$HERE/lib:${LD_LIBRARY_PATH:-}"
exec "$HERE/sezarmeet_app" "$@"
EOF
chmod 755 "$APPDIR/AppRun"

APPIMAGETOOL="$(command -v appimagetool || true)"
if [[ -z "$APPIMAGETOOL" ]]; then
  APPIMAGETOOL="/tmp/appimagetool-x86_64.AppImage"
  if [[ ! -x "$APPIMAGETOOL" ]]; then
    curl -fsSL -o "$APPIMAGETOOL" \
      "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage"
    chmod +x "$APPIMAGETOOL"
  fi
fi

ARCH=x86_64 "$APPIMAGETOOL" --appimage-extract-and-run "$APPDIR" "$OUT_DIR/SezarMeet-native-${VERSION}-x86_64.AppImage"

(cd "$OUT_DIR" && sha256sum SezarMeet-native-* > SHA256SUMS.txt)
ls -lh "$OUT_DIR"
