#!/usr/bin/env sh
# Sangi Installer (macOS & Linux)
# 1. Checks that this computer can run Sangi, and where it can be installed
# 2. Installs the engine Sangi runs on, Oh My Pi (`omp`), if it is missing
# 3. Downloads and installs the latest native Sangi desktop app from GitHub Releases
#
# Sangi runs this to update itself. It then sets SANGI_OMP_UPDATE, as the engine has its own
# updates, and SANGI_OMP_DEST to the copy to replace.

set -eu

REPO="zimkk/sangi-omp"
MAC_MINIMUM="13.3"
export PATH="$HOME/.local/bin:$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH:/usr/bin:/bin:/usr/sbin:/sbin"

fail() {
  if [ -t 2 ]; then
    printf '\033[31m✗ %s\033[0m\n' "$1" >&2
  else
    # Sangi shows this line in its window
    printf '%s\n' "$1" >&2
  fi
  exit 1
}

# Whether macOS version $1 is $2 or newer. Both are read as major.minor.
mac_version_ok() {
  _minor="$1.0"
  _minor="${_minor#*.}"
  _need="${2#*.}"
  [ "${1%%.*}" -gt "${2%%.*}" ] ||
    { [ "${1%%.*}" -eq "${2%%.*}" ] && [ "${_minor%%.*}" -ge "${_need%%.*}" ]; }
}

# Whether the app at $1 can be put there, over a copy that may be there already
can_replace() {
  [ -w "$(dirname "$1")" ] && { [ ! -e "$1" ] || [ -w "$1" ]; }
}

# Puts the finished copy in place of the installed one. A failure leaves the old one there.
swap_in() {
  if [ -e "$DEST" ]; then
    mv "$DEST" "$OLD" ||
      fail "The installed copy of Sangi could not be replaced. Open System Settings, choose Privacy & Security, then App Management, allow the app you started this from, and try again."
  fi
  mv "$NEW" "$DEST" || fail "Sangi could not be put in $PARENT. Your installed copy was not changed."
  rm -rf "$OLD" 2>/dev/null || true
}

restore_old() {
  if [ -e "$OLD" ] && [ ! -e "$DEST" ]; then
    mv "$OLD" "$DEST" || true
  fi
}

clean_up_mac() {
  # The disk image can stay busy for a moment, which must not fail an install that worked
  if [ -n "$MOUNTED" ]; then
    hdiutil detach "$MOUNT_DIR" -quiet 2>/dev/null ||
      hdiutil detach "$MOUNT_DIR" -force -quiet 2>/dev/null || true
  fi
  restore_old
  rm -rf "$NEW" "$TMP_DIR" 2>/dev/null || true
}

printf '\n\033[1;38;2;232;111;74m◆ Sangi Installer\033[0m\n'

# Step 1: Detect the system, and what would keep Sangi from being installed
OS="$(uname -s)"
ARCH="$(uname -m)"

if [ "$OS" = "Darwin" ]; then
  # A program that runs through Rosetta is told that this is an Intel Mac
  if [ "$(sysctl -in hw.optional.arm64 2>/dev/null || true)" = "1" ]; then
    ARCH="arm64"
  fi
  MAC_VERSION="$(sw_vers -productVersion)"
  mac_version_ok "$MAC_VERSION" "$MAC_MINIMUM" ||
    fail "Sangi needs macOS $MAC_MINIMUM or newer. This Mac has macOS $MAC_VERSION. Update macOS in System Settings and try again."

  DEST="${SANGI_OMP_DEST:-}"
  if [ -z "$DEST" ]; then
    DEST="/Applications/Sangi-omp.app"
    # An account without administrator rights has an Applications folder of its own
    if ! can_replace "$DEST"; then
      DEST="$HOME/Applications/Sangi-omp.app"
      mkdir -p "$HOME/Applications"
    fi
  fi
  PARENT="$(dirname "$DEST")"
  NEW="$PARENT/.Sangi-omp.new.app"
  OLD="$PARENT/.Sangi-omp.old.app"
  can_replace "$DEST" ||
    fail "Your account cannot change Sangi in $PARENT. Ask an administrator of this Mac to update it, or move Sangi to the Applications folder in your home folder."
elif [ "$OS" != "Linux" ]; then
  fail "This installer does not support $OS. On Windows, run scripts/install.ps1 in PowerShell."
fi

# Step 2: Check & ensure Oh My Pi (omp) prerequisite
if [ -n "${SANGI_OMP_UPDATE:-}" ]; then
  : # Sangi knows where its engine is, also when that is in a folder of the user's choice
elif command -v omp >/dev/null 2>&1; then
  printf '\033[32m✓ The engine is already installed (%s).\033[0m\n' "$(command -v omp)"
else
  printf '\033[33m→ Installing the engine Sangi runs on…\033[0m\n'
  curl -fsSL https://omp.sh/install | sh -s -- --binary
  if command -v omp >/dev/null 2>&1; then
    printf '\033[32m✓ Installed the engine (%s).\033[0m\n' "$(command -v omp)"
  else
    fail "The engine was not found after installing it. Install omp yourself from https://omp.sh and run this again."
  fi
fi

# Step 3: Download and install Sangi
RELEASE_JSON="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest")" ||
  fail "The latest version of Sangi could not be looked up on GitHub. Check your internet connection and try again."

if [ "$OS" = "Darwin" ]; then
  if [ "$ARCH" = "arm64" ]; then
    PATTERN="aarch64\.dmg"
  else
    PATTERN="x64\.dmg"
  fi
  ASSET_URL="$(printf '%s' "$RELEASE_JSON" | grep -Eo "https://[^\"]+${PATTERN}" | head -n 1 || true)"
  if [ -z "$ASSET_URL" ]; then
    fail "The latest release has no disk image for this Mac ($ARCH)."
  fi

  TMP_DIR="$(mktemp -d)"
  DMG_PATH="$TMP_DIR/Sangi-omp.dmg"
  MOUNT_DIR="$TMP_DIR/mnt"
  MOUNTED=""
  trap clean_up_mac EXIT
  trap 'exit 1' HUP INT TERM

  # What an update that was cut off left behind
  restore_old
  rm -rf "$NEW" "$OLD"

  printf '→ Downloading Sangi (%s)…\n' "$ARCH"
  curl -fL --progress-bar "$ASSET_URL" -o "$DMG_PATH" ||
    fail "Sangi could not be downloaded. Check your internet connection and try again."

  mkdir -p "$MOUNT_DIR"
  hdiutil attach "$DMG_PATH" -mountpoint "$MOUNT_DIR" -nobrowse -readonly -quiet ||
    fail "The downloaded disk image could not be opened. Try again."
  MOUNTED=1
  ditto "$MOUNT_DIR/Sangi-omp.app" "$NEW" ||
    fail "Sangi could not be copied to $PARENT. Check that the disk has enough free space."
  xattr -cr "$NEW" 2>/dev/null || true
  # Releases up to 1.2.0 have no signature to check
  if [ -d "$MOUNT_DIR/Sangi-omp.app/Contents/_CodeSignature" ]; then
    codesign --verify --deep --strict "$NEW" ||
      fail "The downloaded copy of Sangi is damaged and was not installed. Try again."
  fi
  swap_in

  printf '\033[32m✓ Installed Sangi as %s\033[0m\n' "$DEST"
  printf '  Open it from the folder %s\n\n' "$PARENT"
else
  ASSET_URL="$(printf '%s' "$RELEASE_JSON" | grep -Eo 'https://[^"]+\.AppImage' | head -n 1 || true)"
  if [ -z "$ASSET_URL" ]; then
    fail "Could not find a Linux .AppImage in the latest release."
  fi
  DEST="${SANGI_OMP_DEST:-$HOME/.local/bin/sangi-omp.AppImage}"
  mkdir -p "$(dirname "$DEST")"
  printf '→ Downloading Sangi AppImage…\n'
  # Swap the file in once complete: a running AppImage cannot be written to
  trap 'rm -f "$DEST.new"' EXIT
  curl -fL --progress-bar "$ASSET_URL" -o "$DEST.new"
  chmod +x "$DEST.new"
  mv -f "$DEST.new" "$DEST"
  printf '\033[32m✓ Installed Sangi to %s\033[0m\n' "$DEST"
  printf '  Launch it with: %s\n\n' "$DEST"
fi
