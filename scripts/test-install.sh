#!/usr/bin/env sh
# Runs install.sh in a temporary folder with stand-ins for the commands that download, mount and
# ask the system, so its decisions can be checked on any system. Installs nothing.

set -eu

SCRIPT="$(cd "$(dirname "$0")" && pwd)/install.sh"
ROOT="$(mktemp -d)"
trap 'rm -rf "$ROOT"' EXIT
FAILED=0

# A fresh home folder, whose .local/bin install.sh looks in first
begin() {
  NAME="$1"
  HOME="$ROOT/home"
  export HOME
  rm -rf "$HOME" "$ROOT/log"
  mkdir -p "$HOME/.local/bin" "$HOME/Applications"
  : > "$ROOT/log"
  FAKE_OS=Darwin FAKE_ARCH=arm64 FAKE_ROSETTA=0 FAKE_MACOS=15.1 FAIL=""
  export ROOT FAKE_OS FAKE_ARCH FAKE_ROSETTA FAKE_MACOS FAIL
  export SANGI_OMP_UPDATE=1 SANGI_OMP_DEST="$HOME/Applications/Sangi-omp.app"
  fake uname '[ "$1" = -s ] && echo "$FAKE_OS" || echo "$FAKE_ARCH"'
  fake sysctl 'echo "$FAKE_ROSETTA"'
  fake sw_vers 'echo "$FAKE_MACOS"'
  fake curl '
case "$*" in
  *omp.sh*) echo "touch \"\$HOME/engine\"; printf \"#!/bin/sh\" > \"\$HOME/.local/bin/omp\"; chmod +x \"\$HOME/.local/bin/omp\"" ;;
  *api.github.com*)
    [ "$FAIL" != lookup ] || exit 6
    for end in aarch64.dmg x64.dmg amd64.AppImage; do echo "\"https://example.invalid/Sangi_$end\""; done ;;
  *)
    [ "$FAIL" != download ] || exit 18
    while [ "$1" != -o ]; do shift; done
    echo new > "$2" ;;
esac'
  fake hdiutil '
[ "$1" = attach ] || { [ "$FAIL" != detach ]; exit; }
while [ "$1" != -mountpoint ]; do shift; done
mkdir -p "$2/Sangi-omp.app/Contents/MacOS" "$2/Sangi-omp.app/Contents/_CodeSignature"
echo new > "$2/Sangi-omp.app/Contents/MacOS/sangi-omp"'
  fake ditto '
mkdir -p "$2"
[ "$FAIL" != copy ] || exit 1
cp -R "$1/." "$2/"'
  fake codesign '[ "$FAIL" != signature ]'
  fake xattr ':'
  fake mv '
case "$FAIL:$1" in
  swap:*.new.app) exit 1 ;;
  replace:*/Sangi-omp.app) exit 1 ;;
esac
exec /bin/mv "$@"'
}

fake() {
  printf '#!/bin/sh\necho "%s $*" >> "$ROOT/log"\n%s\n' "$1" "$2" > "$HOME/.local/bin/$1"
  chmod +x "$HOME/.local/bin/$1"
}

installed() {
  mkdir -p "$1/Contents/MacOS"
  echo "$2" > "$1/Contents/MacOS/sangi-omp"
}

run() {
  STATUS=0
  "${TEST_SHELL:-sh}" "$SCRIPT" > "$ROOT/out" 2>&1 || STATUS=$?
}

check() {
  if ! eval "$2"; then
    printf 'FAILED: %s: %s\n' "$NAME" "$1" >&2
    sed 's/^/    /' "$ROOT/out" >&2
    FAILED=1
  fi
}

holds() { [ "$(cat "$1/Contents/MacOS/sangi-omp" 2>/dev/null)" = "$2" ]; }
says() { tail -n 1 "$ROOT/out" | grep -q "$1"; }
no_leftovers() { [ -z "$(find "$HOME/Applications" -name '.Sangi-omp*')" ]; }

begin "an update replaces the copy it was started from"
installed "$SANGI_OMP_DEST" old
run
check "succeeds" '[ $STATUS -eq 0 ]'
check "has the new copy" 'holds "$SANGI_OMP_DEST" new'
check "leaves nothing behind" no_leftovers
check "leaves the engine alone" '[ ! -e "$HOME/engine" ]'
check "closes the disk image" 'grep -q "hdiutil detach" "$ROOT/log"'
check "takes the Apple Silicon build" 'grep -q "aarch64.dmg" "$ROOT/log"'

begin "a disk image that stays busy"
FAIL=detach
run
check "still succeeds" '[ $STATUS -eq 0 ]'
check "has the new copy" 'holds "$SANGI_OMP_DEST" new'

for what in lookup download copy signature swap replace; do
  begin "a failure of: $what"
  FAIL=$what
  installed "$SANGI_OMP_DEST" old
  run
  check "is reported" '[ $STATUS -eq 1 ]'
  check "says why in a sentence" 'says "^[A-Z].*\.$"'
  check "keeps the installed copy" 'holds "$SANGI_OMP_DEST" old'
  check "leaves nothing behind" no_leftovers
done

begin "an update that was cut off between the two moves"
FAIL=download
installed "$HOME/Applications/.Sangi-omp.old.app" old
run
check "brings the old copy back" 'holds "$SANGI_OMP_DEST" old'

begin "an Apple Silicon Mac seen through Rosetta"
FAKE_ARCH=x86_64 FAKE_ROSETTA=1
run
check "takes the Apple Silicon build" 'grep -q "aarch64.dmg" "$ROOT/log"'

begin "an Intel Mac"
FAKE_ARCH=x86_64
run
check "takes the Intel build" 'grep -q "x64.dmg" "$ROOT/log"'

for version in 12.7.6 13.2.1 13; do
  begin "macOS $version"
  FAKE_MACOS=$version
  run
  check "is refused" '[ $STATUS -eq 1 ] && says "needs macOS 13.3 or newer"'
  check "downloads nothing" '! grep -q curl "$ROOT/log"'
done
for version in 13.3 13.10 14 26.0.1; do
  begin "macOS $version"
  FAKE_MACOS=$version
  run
  check "is accepted" '[ $STATUS -eq 0 ]'
done

begin "a folder this account cannot change"
SANGI_OMP_DEST="$HOME/missing/Sangi-omp.app"
run
check "is refused" '[ $STATUS -eq 1 ] && says "Your account cannot change Sangi"'
check "downloads nothing" '! grep -q curl "$ROOT/log"'

begin "a first install"
unset SANGI_OMP_UPDATE
# Only the stand-ins and the system's own folders, so that no engine of this computer is found
PATH_BEFORE="$PATH"
PATH="/usr/bin:/bin"
if [ "$(command -v omp || true)" = "" ]; then
  run
  check "succeeds" '[ $STATUS -eq 0 ]'
  [ -x /opt/homebrew/bin/omp ] || [ -x /usr/local/bin/omp ] ||
    check "installs the engine" '[ -e "$HOME/engine" ]'
fi
PATH="$PATH_BEFORE"

# On a Mac this would change the real folder
if [ ! -d /Applications ]; then
  begin "an account that cannot change the shared Applications folder"
  unset SANGI_OMP_DEST
  rmdir "$HOME/Applications"
  run
  check "uses the one of its home folder" 'holds "$HOME/Applications/Sangi-omp.app" new'
fi

begin "Linux"
FAKE_OS=Linux
SANGI_OMP_DEST="$HOME/Sangi.AppImage"
echo old > "$SANGI_OMP_DEST"
run
check "succeeds" '[ $STATUS -eq 0 ]'
check "has the new copy" '[ "$(cat "$SANGI_OMP_DEST")" = new ]'

[ "$FAILED" -eq 0 ] || exit 1
echo "Install script checks passed"
