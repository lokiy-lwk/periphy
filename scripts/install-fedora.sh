#!/usr/bin/env bash
# Install Periphy on Fedora from the GitHub release AppImage.
# Installs the udev rules (so HID devices open without root), a desktop entry and a
# `periphy` launcher in ~/.local/bin. No root is needed except for dnf and udev.
#
#   ./scripts/install-fedora.sh                 # latest release
#   ./scripts/install-fedora.sh --version 0.1.1
#   ./scripts/install-fedora.sh --dry-run       # show what would happen
#   ./scripts/install-fedora.sh --uninstall
#
# Piped install: curl -fsSL https://raw.githubusercontent.com/lokiy-lwk/periphy/main/scripts/install-fedora.sh | bash
set -euo pipefail

REPO=${PERIPHY_REPO:-lokiy-lwk/periphy}
VERSION=""
INSTALL_DIR=${PERIPHY_DIR:-$HOME/.local/opt/periphy}
BIN_DIR=${PERIPHY_BIN_DIR:-$HOME/.local/bin}
DATA_HOME=${XDG_DATA_HOME:-$HOME/.local/share}
NO_DEPS=0
DRY_RUN=0
UNINSTALL=0

usage() {
  cat <<'EOF'
Install Periphy on Fedora.

Options:
  --version X.Y.Z   Install a specific release (default: latest).
  --dir PATH        Where to keep the AppImage (default: ~/.local/opt/periphy).
  --bin-dir PATH    Where to put the `periphy` launcher (default: ~/.local/bin).
  --no-deps         Do not run `dnf install` for FUSE 2.
  --dry-run         Resolve the release and print the actions, change nothing.
  --uninstall       Remove the AppImage, launcher, desktop entry and udev rules.
  -h, --help        Show this help.
EOF
}

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

# Print, and run unless --dry-run.
run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '  +'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@"
  fi
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version) [ $# -ge 2 ] || die "--version needs a value"; VERSION=${2#v}; shift 2 ;;
    --dir) [ $# -ge 2 ] || die "--dir needs a value"; INSTALL_DIR=$2; shift 2 ;;
    --bin-dir) [ $# -ge 2 ] || die "--bin-dir needs a value"; BIN_DIR=$2; shift 2 ;;
    --no-deps) NO_DEPS=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "unknown option: $1" ;;
  esac
done

[ "$(id -u)" -ne 0 ] || die "run as your user, not root: the app goes into your home and sudo is used only when needed"

os_id=$( (. /etc/os-release 2>/dev/null && printf '%s' "${ID:-}") || true )
if [ "$os_id" != "fedora" ]; then
  printf 'note: this installer targets Fedora (detected: %s); continuing.\n' "${os_id:-unknown}"
fi

APPIMAGE="$INSTALL_DIR/Periphy.AppImage"
LAUNCHER="$BIN_DIR/periphy"
DESKTOP="$DATA_HOME/applications/periphy.desktop"
ICON="$DATA_HOME/icons/hicolor/scalable/apps/periphy.svg"
RULES=/etc/udev/rules.d/70-periphy.rules

if [ "$UNINSTALL" -eq 1 ]; then
  run rm -f "$LAUNCHER" "$DESKTOP" "$ICON"
  run rm -rf "$INSTALL_DIR"
  if [ -f "$RULES" ]; then
    run sudo rm -f "$RULES"
    run sudo udevadm control --reload-rules
    run sudo udevadm trigger --subsystem-match=hidraw
  fi
  echo "Periphy removed."
  exit 0
fi

command -v curl >/dev/null 2>&1 || die "curl is required"

# Resolve the release.
if [ -z "$VERSION" ]; then
  tag=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" \
        | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)
  [ -n "$tag" ] || die "could not read the latest release of $REPO"
  VERSION=${tag#v}
else
  tag="v$VERSION"
fi
BASE="https://github.com/$REPO/releases/download/$tag"
ASSET="Periphy-$VERSION-x86_64.AppImage"

echo "Periphy $VERSION from $REPO"
[ "$DRY_RUN" -eq 0 ] || echo "(dry run: nothing will be installed)"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Download and check the AppImage against the release's sha512.
if [ "$DRY_RUN" -eq 1 ]; then
  code=$(curl -fsIL -o /dev/null -w '%{http_code}' "$BASE/$ASSET" || true)
  [ "$code" = "200" ] || die "asset not reachable: $BASE/$ASSET (HTTP ${code:-?})"
  printf '  + curl -fL %s -o <%s>\n' "$BASE/$ASSET" "$tmp/Periphy.AppImage"
else
  echo "Downloading $ASSET ..."
  curl -fL --retry 3 --progress-bar "$BASE/$ASSET" -o "$tmp/Periphy.AppImage"
fi

if [ "$DRY_RUN" -eq 0 ] && command -v openssl >/dev/null 2>&1 && command -v base64 >/dev/null 2>&1; then
  expected=$(curl -fsSL "$BASE/latest-linux.yml" 2>/dev/null | awk '$1=="sha512:"{print $2; exit}')
  if [ -n "$expected" ]; then
    actual=$(openssl dgst -sha512 -binary "$tmp/Periphy.AppImage" | base64 | tr -d '\r\n')
    [ "$actual" = "$expected" ] || die "sha512 mismatch for $ASSET; download again"
    echo "sha512 ok"
  else
    echo "note: no sha512 in latest-linux.yml; skipping the check"
  fi
fi

run mkdir -p "$INSTALL_DIR" "$BIN_DIR"
run install -m 755 "$tmp/Periphy.AppImage" "$APPIMAGE"
run ln -sfn "$APPIMAGE" "$LAUNCHER"

# FUSE 2 is what an AppImage mounts itself with.
have_fuse() {
  command -v ldconfig >/dev/null 2>&1 && ldconfig -p 2>/dev/null | grep -q 'libfuse\.so\.2'
}
if ! have_fuse; then
  if [ "$NO_DEPS" -eq 0 ] && command -v dnf >/dev/null 2>&1; then
    echo "Installing FUSE 2 (needed by the AppImage) ..."
    run sudo dnf install -y fuse || run sudo dnf install -y fuse-libs || true
  fi
  [ "$DRY_RUN" -eq 1 ] || have_fuse || echo "warning: libfuse.so.2 still missing; run the AppImage with --appimage-extract-and-run, or install fuse/fuse-libs." >&2
fi

# udev rules: reuse the checkout when the script is run from the repository.
script_path=${BASH_SOURCE[0]:-}
rules_src=""
if [ -n "$script_path" ] && [ -f "$script_path" ]; then
  here=$(cd "$(dirname "$script_path")" && pwd)
  [ -f "$here/../resources/linux/70-periphy.rules" ] && rules_src="$here/../resources/linux/70-periphy.rules"
fi
if [ -z "$rules_src" ]; then
  rules_src="$tmp/70-periphy.rules"
  [ "$DRY_RUN" -eq 1 ] || curl -fsSL "https://raw.githubusercontent.com/$REPO/$tag/resources/linux/70-periphy.rules" -o "$rules_src"
fi
if [ -n "$rules_src" ] && [ -f "$rules_src" ] && cmp -s "$rules_src" "$RULES" 2>/dev/null; then
  echo "udev rules already up to date."
else
  run sudo install -m 644 "$rules_src" "$RULES"
  run sudo udevadm control --reload-rules
  run sudo udevadm trigger --subsystem-match=hidraw
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "would install the udev rules."
  else
    echo "udev rules installed; unplug and replug the device."
  fi
fi

# Desktop entry + icon.
run mkdir -p "$DATA_HOME/applications" "$DATA_HOME/icons/hicolor/scalable/apps"
if [ "$DRY_RUN" -eq 0 ]; then
  if curl -fsSL "https://raw.githubusercontent.com/$REPO/$tag/build/icon.svg" -o "$tmp/periphy.svg"; then
    install -m 644 "$tmp/periphy.svg" "$ICON"
  else
    echo "note: icon download failed; the menu entry will use a generic icon"
  fi
  cat >"$DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Name=Periphy
Comment=One app for all your gaming peripherals
Exec="$APPIMAGE"
Icon=periphy
Terminal=false
Categories=Utility;
EOF
  chmod 644 "$DESKTOP"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$DATA_HOME/applications" >/dev/null 2>&1 || true
else
  printf '  + write %s and %s\n' "$DESKTOP" "$ICON"
fi

echo
if [ "$DRY_RUN" -eq 1 ]; then
  echo "Periphy $VERSION would be installed: $APPIMAGE"
else
  echo "Periphy $VERSION installed: $APPIMAGE"
fi
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "note: $BIN_DIR is not in PATH; launch $LAUNCHER or add it to PATH." ;;
esac
echo "Run: $LAUNCHER"
