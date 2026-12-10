#!/usr/bin/env bash
set -euo pipefail

echo "========================================="
echo "       Amethyst Desktop Installer        "
echo "========================================="

OS="$(uname -s)"
ARCH="$(uname -m)"

case "$OS" in
  Linux*)
    BIN_DIR="${HOME}/.local/bin"
    APP_DIR="${HOME}/.local/share/applications"
    mkdir -p "$BIN_DIR" "$APP_DIR"

    RELEASES_URL="https://github.com/Wayn-Git/Amethyst/releases/latest"
    echo "==> Fetching latest release info from GitHub..."
    LATEST_JSON=$(curl -fsSL "https://api.github.com/repos/Wayn-Git/Amethyst/releases/latest" 2>/dev/null || echo "")

    DOWNLOAD_URL=""
    if [ -n "$LATEST_JSON" ]; then
      DOWNLOAD_URL=$(printf '%s' "$LATEST_JSON" | grep -o 'https://[^"]*\.AppImage' | head -n 1 || true)
    fi
    if [ -z "$DOWNLOAD_URL" ]; then
      echo "Could not resolve the latest AppImage. Download it from ${RELEASES_URL}" >&2
      exit 1
    fi

    TARGET_FILE="${BIN_DIR}/amethyst"
    echo "==> Downloading Amethyst from $DOWNLOAD_URL ..."
    curl -fSL "$DOWNLOAD_URL" -o "$TARGET_FILE"
    chmod +x "$TARGET_FILE"

    echo "==> Setting up application icon and desktop launcher..."
    ICON_DIR="${HOME}/.local/share/icons/hicolor/512x512/apps"
    mkdir -p "$ICON_DIR"
    curl -fsSL "https://raw.githubusercontent.com/Wayn-Git/Amethyst/main/apps/web/public/icon.png" -o "${ICON_DIR}/amethyst.png" 2>/dev/null || true

    cat > "${APP_DIR}/amethyst.desktop" <<EOF
[Desktop Entry]
Name=Amethyst
Comment=Amethyst Personal Intelligence Operating System
Exec=${TARGET_FILE}
Icon=amethyst
Terminal=false
Type=Application
Categories=Utility;Development;
EOF

    echo "==> Amethyst installed successfully to ${TARGET_FILE}!"
    echo "    Run 'amethyst' or open Amethyst from your application menu."
    ;;

  Darwin*)
    RELEASES_URL="https://github.com/Wayn-Git/Amethyst/releases/latest"
    echo "==> Detected macOS ($ARCH). Fetching latest release info..."
    LATEST_JSON=$(curl -fsSL "https://api.github.com/repos/Wayn-Git/Amethyst/releases/latest" 2>/dev/null || echo "")
    DOWNLOAD_URL=""
    if [ -n "$LATEST_JSON" ]; then
      if [ "$ARCH" = "arm64" ]; then
        DOWNLOAD_URL=$(printf '%s' "$LATEST_JSON" | grep -o 'https://[^"]*arm64\.dmg' | head -n 1 || true)
      else
        DOWNLOAD_URL=$(printf '%s' "$LATEST_JSON" | grep -o 'https://[^"]*\.dmg' | grep -v 'arm64' | head -n 1 || true)
      fi
    fi
    if [ -z "$DOWNLOAD_URL" ]; then
      echo "Could not resolve the latest DMG. Download it from ${RELEASES_URL}" >&2
      exit 1
    fi
    DMG_PATH="/tmp/Amethyst.dmg"
    echo "==> Downloading Amethyst DMG from $DOWNLOAD_URL ..."
    curl -fSL "$DOWNLOAD_URL" -o "$DMG_PATH"
    echo "==> Mounting and installing Amethyst to /Applications..."
    hdiutil attach "$DMG_PATH" -nobrowse -quiet
    cp -R /Volumes/Amethyst*/Amethyst.app /Applications/
    hdiutil detach /Volumes/Amethyst* -quiet || true
    rm -f "$DMG_PATH"
    echo "==> Amethyst installed to /Applications/Amethyst.app!"
    ;;

  *)
    echo "Unsupported OS: $OS"
    exit 1
    ;;
esac
