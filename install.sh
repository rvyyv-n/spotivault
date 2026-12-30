#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
OS_NAME="$(uname -s)"
LAUNCH_AGENTS_DIR="${HOME}/Library/LaunchAgents"
PLIST_DEST="${LAUNCH_AGENTS_DIR}/com.spicetify.localvault.plist"
SYSTEMD_USER_DIR="${XDG_CONFIG_HOME:-${HOME}/.config}/systemd/user"
SYSTEMD_UNIT_DEST="${SYSTEMD_USER_DIR}/spicetify-local-vault.service"
LOG_DIR="${HOME}/.config/spicetify-local-vault/logs"

INSTALL_AGENT=1
USE_SYMLINK=0

for arg in "$@"; do
  case "$arg" in
    --no-agent) INSTALL_AGENT=0 ;;
    --link) USE_SYMLINK=1 ;;
    -h|--help)
      cat <<'USAGE'
Usage: ./install.sh [options]
  --link      Symlink app and extension instead of copying (great for live edits)
  --no-agent  Skip installing the background service (LaunchAgent on macOS / systemd user unit on Linux)
USAGE
      exit 0
      ;;
    *)
      echo "Warning: ignoring unrecognized argument: $arg" >&2
      ;;
  esac
done

# Locate spicetify binary
SPICETIFY_BIN=""
for candidate in "$(command -v spicetify 2>/dev/null || true)" "${HOME}/.spicetify/spicetify" "/opt/homebrew/bin/spicetify" "/home/linuxbrew/.linuxbrew/bin/spicetify" "/usr/local/bin/spicetify"; do
  if [[ -n "$candidate" && -x "$candidate" ]]; then
    SPICETIFY_BIN="$candidate"
    break
  fi
done

if [[ -z "$SPICETIFY_BIN" ]]; then
  echo "Error: spicetify binary not found in PATH or ~/.spicetify."
  echo "Install Spicetify first (https://spicetify.app), then re-run ./install.sh."
  exit 1
fi

echo "==> Using Spicetify: $SPICETIFY_BIN"

# Resolve Spicetify config dir dynamically via `spicetify -c`
CONFIG_INI="$("$SPICETIFY_BIN" -c 2>/dev/null | head -n 1 || true)"
if [[ -n "$CONFIG_INI" ]]; then
  SPICETIFY_DIR="$(dirname "$CONFIG_INI")"
else
  SPICETIFY_DIR="${HOME}/.config/spicetify"
  CONFIG_INI="${SPICETIFY_DIR}/config-xpui.ini"
fi
echo "==> Spicetify config dir: $SPICETIFY_DIR"

# Warn on missing companion dependencies
MISSING_DEPS=()
command -v python3 >/dev/null 2>&1 || MISSING_DEPS+=("python3")
command -v yt-dlp >/dev/null 2>&1 || [[ -x "/opt/homebrew/bin/yt-dlp" ]] || [[ -x "${HOME}/.local/bin/yt-dlp" ]] || MISSING_DEPS+=("yt-dlp")
command -v ffmpeg >/dev/null 2>&1 || [[ -x "/opt/homebrew/bin/ffmpeg" ]] || MISSING_DEPS+=("ffmpeg")
command -v ffprobe >/dev/null 2>&1 || [[ -x "/opt/homebrew/bin/ffprobe" ]] || MISSING_DEPS+=("ffprobe")
if [[ "${#MISSING_DEPS[@]}" -gt 0 ]]; then
  echo "Warning: missing companion dependencies: ${MISSING_DEPS[*]}"
  if [[ "$OS_NAME" == "Darwin" ]]; then
    echo "    Install via Homebrew: brew install yt-dlp ffmpeg"
  else
    echo "    Install Python 3, yt-dlp, and ffmpeg via your distro package manager (or pipx / Homebrew)."
  fi
fi

BACKUP_DIR="${HOME}/.config/spicetify-local-vault/backup"
if [[ -f "$CONFIG_INI" && ! -f "${BACKUP_DIR}/config-xpui.ini.original" ]]; then
  mkdir -p "$BACKUP_DIR"
  cp "$CONFIG_INI" "${BACKUP_DIR}/config-xpui.ini.original"
  echo "==> Backed up your original Spicetify config to ${BACKUP_DIR}/config-xpui.ini.original"
fi

mkdir -p "${SPICETIFY_DIR}/CustomApps" "${SPICETIFY_DIR}/Extensions"

install_item() {
  local src="$1"
  local dst="$2"
  rm -rf "$dst"
  if [[ "$USE_SYMLINK" -eq 1 ]]; then
    ln -s "$src" "$dst"
    echo "    Linked: $dst -> $src"
  else
    cp -R "$src" "$dst"
    echo "    Copied: $dst"
  fi
}

echo "==> Installing SpotiVault Custom App..."
install_item "${ROOT_DIR}/spicetify-apps/local-vault" "${SPICETIFY_DIR}/CustomApps/local-vault"

echo "==> Installing SpotiVault Quick-Drop Extension..."
install_item "${ROOT_DIR}/spicetify-extensions/local-vault-quickdrop.js" "${SPICETIFY_DIR}/Extensions/local-vault-quickdrop.js"

echo "==> Configuring Spicetify (leaving your active theme untouched)..."
"$SPICETIFY_BIN" config custom_apps local-vault
"$SPICETIFY_BIN" config extensions local-vault-quickdrop.js

if [[ "$INSTALL_AGENT" -eq 1 ]]; then
  mkdir -p "$LOG_DIR"
  chmod +x "${ROOT_DIR}/local-vault-companion/run.sh" "${ROOT_DIR}/local-vault-companion/server.py"

  escape_sed() {
    printf '%s' "$1" | sed -e 's/[\\|&]/\\&/g'
  }

  RUN_SCRIPT_PATH="${ROOT_DIR}/local-vault-companion/run.sh"
  RUN_SCRIPT_SED="$(escape_sed "$RUN_SCRIPT_PATH")"
  LOG_DIR_SED="$(escape_sed "$LOG_DIR")"

  if [[ "$OS_NAME" == "Darwin" ]]; then
    echo "==> Installing macOS LaunchAgent for SpotiVault Companion..."
    mkdir -p "$LAUNCH_AGENTS_DIR"
    sed \
      -e "s|__RUN_SCRIPT__|${RUN_SCRIPT_SED}|g" \
      -e "s|__LOG_DIR__|${LOG_DIR_SED}|g" \
      "${ROOT_DIR}/local-vault-companion/com.spicetify.localvault.plist.template" > "$PLIST_DEST"

    launchctl bootout "gui/$(id -u)" "$PLIST_DEST" 2>/dev/null || launchctl unload "$PLIST_DEST" 2>/dev/null || true
    sleep 0.6
    launchctl bootstrap "gui/$(id -u)" "$PLIST_DEST" 2>/dev/null || launchctl load -w "$PLIST_DEST"
    echo "    Companion background service loaded (http://127.0.0.1:48721)"
  elif [[ "$OS_NAME" == "Linux" ]]; then
    echo "==> Installing Linux systemd user service for SpotiVault Companion..."
    mkdir -p "$SYSTEMD_USER_DIR"
    # Escape % as %% for systemd specifier safety, and double quotes/backslashes for ExecStart
    RUN_SCRIPT_SYSTEMD="$(printf '%s' "$RUN_SCRIPT_PATH" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/%/%%/g')"
    RUN_SCRIPT_SYSTEMD_SED="$(escape_sed "$RUN_SCRIPT_SYSTEMD")"
    sed \
      -e "s|__RUN_SCRIPT__|${RUN_SCRIPT_SYSTEMD_SED}|g" \
      "${ROOT_DIR}/local-vault-companion/spicetify-local-vault.service.template" > "$SYSTEMD_UNIT_DEST"

    if command -v systemctl >/dev/null 2>&1 && systemctl --user daemon-reload 2>/dev/null; then
      systemctl --user enable --now spicetify-local-vault.service
      echo "    Companion systemd user service started (http://127.0.0.1:48721)"
    else
      echo "    Wrote $SYSTEMD_UNIT_DEST (systemd --user unavailable in this shell; start manually with local-vault-companion/run.sh)"
    fi
  else
    echo "    Skipping background service setup on unsupported OS ($OS_NAME); start manually via local-vault-companion/run.sh"
  fi
fi

echo "==> Applying Spicetify..."
if ! "$SPICETIFY_BIN" apply; then
  echo "==> Initial apply failed; running 'spicetify backup apply'..."
  "$SPICETIFY_BIN" backup apply
fi

cat <<'DONE'

All set!
1. Open Spotify — click the SpotiVault button in the search bar.
2. In Spotify Settings -> Your Library -> Local Files, make sure your SpotiVault download
   folder (default: ~/Music/Spotify Local Files) is added as a source.
DONE
