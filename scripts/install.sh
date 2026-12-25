#!/usr/bin/env sh
# Sangi-omp Installer (macOS & Linux)
# 1. Checks if Oh My Pi (`omp`) is already installed -> skips if present
# 2. If missing, automatically downloads & installs a compatible `omp` CLI first
# 3. Downloads and installs the latest native Sangi-omp desktop app from GitHub Releases

set -eu

REPO="zimkk/sangi-omp"
export PATH="$HOME/.local/bin:$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

printf '\n\033[1;38;2;232;111;74m◆ Sangi-omp Installer\033[0m\n'

# Step 1: Check & ensure Oh My Pi (omp) prerequisite
if command -v omp >/dev/null 2>&1; then
  OMP_VER="$(omp --version 2>/dev/null | head -n 1 || echo "omp")"
  printf '\033[32m✓ Found Oh My Pi (%s) at %s — skipping omp install.\033[0m\n' "$OMP_VER" "$(command -v omp)"
else
  printf '\033[33m→ Oh My Pi (omp) not found. Installing compatible omp CLI first…\033[0m\n'
  curl -fsSL https://omp.sh/install | sh -s -- --binary
  export PATH="$HOME/.local/bin:$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
  if command -v omp >/dev/null 2>&1; then
    printf '\033[32m✓ Installed %s at %s\033[0m\n' "$(omp --version 2>/dev/null | head -n 1 || echo "omp")" "$(command -v omp)"
  else
    printf '\033[31m✗ Failed to locate omp after installation. Please install from https://omp.sh and re-run.\033[0m\n' >&2
    exit 1
  fi
fi

# Step 2: Detect OS & architecture
OS="$(uname -s)"
ARCH="$(uname -m)"
RELEASE_JSON="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest")"

if [ "$OS" = "Darwin" ]; then
  if [ "$ARCH" = "arm64" ]; then
    PATTERN="aarch64\.dmg"
  else
    PATTERN="x64\.dmg"
  fi
  ASSET_URL="$(printf '%s' "$RELEASE_JSON" | grep -Eo "https://[^\"]+${PATTERN}" | head -n 1 || true)"
  if [ -z "$ASSET_URL" ]; then
    printf '\033[31m✗ Could not find a macOS (%s) .dmg in the latest release.\033[0m\n' "$ARCH" >&2
    exit 1
  fi

  TMP_DIR="$(mktemp -d)"
  DMG_PATH="$TMP_DIR/Sangi-omp.dmg"
  MOUNT_DIR="$TMP_DIR/mnt"
  trap 'hdiutil detach "$MOUNT_DIR" -quiet 2>/dev/null || true; rm -rf "$TMP_DIR"' EXIT

  printf '→ Downloading Sangi-omp (%s)…\n' "$ARCH"
  curl -fL --progress-bar "$ASSET_URL" -o "$DMG_PATH"

  mkdir -p "$MOUNT_DIR"
  hdiutil attach "$DMG_PATH" -mountpoint "$MOUNT_DIR" -nobrowse -quiet
  rm -rf "/Applications/Sangi-omp.app"
  cp -R "$MOUNT_DIR/Sangi-omp.app" "/Applications/Sangi-omp.app"
  hdiutil detach "$MOUNT_DIR" -quiet
  xattr -cr "/Applications/Sangi-omp.app" 2>/dev/null || true

  printf '\033[32m✓ Installed Sangi-omp to /Applications/Sangi-omp.app\033[0m\n'
  printf '  Launch it from Applications or run: open -a Sangi-omp\n\n'
elif [ "$OS" = "Linux" ]; then
  ASSET_URL="$(printf '%s' "$RELEASE_JSON" | grep -Eo 'https://[^"]+\.AppImage' | head -n 1 || true)"
  if [ -z "$ASSET_URL" ]; then
    printf '\033[31m✗ Could not find a Linux .AppImage in the latest release.\033[0m\n' >&2
    exit 1
  fi
  # SANGI_OMP_DEST is set by the app when it updates itself
  DEST="${SANGI_OMP_DEST:-$HOME/.local/bin/sangi-omp.AppImage}"
  mkdir -p "$(dirname "$DEST")"
  printf '→ Downloading Sangi-omp AppImage…\n'
  # Swap the file in once complete: a running AppImage cannot be written to
  trap 'rm -f "$DEST.new"' EXIT
  curl -fL --progress-bar "$ASSET_URL" -o "$DEST.new"
  chmod +x "$DEST.new"
  mv -f "$DEST.new" "$DEST"
  printf '\033[32m✓ Installed Sangi-omp to %s\033[0m\n' "$DEST"
  printf '  Launch it with: %s\n\n' "$DEST"
else
  printf '\033[31mUnsupported OS: %s. On Windows, run scripts/install.ps1 in PowerShell.\033[0m\n' "$OS" >&2
  exit 1
fi
