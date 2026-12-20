#!/bin/bash
set -eu
cd "$(dirname "$0")"
if (( EUID == 0 )); then
    echo "Use an unprivileged account in a disposable VM" >&2
    exit 1
fi
tmp=$(mktemp -d /tmp/dexter-focus.XXXXXXXXXX)
trap 'rm -rf "$tmp"' EXIT
env -i PATH="$PATH" LANG=C.UTF-8 HOME="$tmp" \
    XDG_DATA_HOME="$tmp/data" XDG_CONFIG_HOME="$tmp/config" \
    XDG_CACHE_HOME="$tmp/cache" XDG_RUNTIME_DIR="$tmp/run" bash -eu <<'SESSION'
mkdir -p "$XDG_RUNTIME_DIR" "$XDG_DATA_HOME/gnome-shell/extensions"
chmod 700 "$XDG_RUNTIME_DIR"
cp -r dexter-focus@dexter.local "$XDG_DATA_HOME/gnome-shell/extensions/"
export GSETTINGS_BACKEND=keyfile
export WAYLAND_DISPLAY=dexter-test
if ! timeout -k 5 45 dbus-run-session -- bash -eu -c '
    export DEXTER_TEST_BUS="${DBUS_SESSION_BUS_ADDRESS:?}"
    gsettings set org.gnome.shell welcome-dialog-last-shown-version "50.1"
    gnome-shell --wayland --headless --no-x11 --wayland-display=dexter-test --virtual-monitor=1280x800 >"$HOME/shell.log" 2>&1 &
    shell=$!
    trap "kill $shell 2>/dev/null || true; wait $shell || true" EXIT
    gdbus wait --session --timeout 12 org.gnome.Shell
    sleep 1
    gnome-extensions enable dexter-focus@dexter.local
    gnome-terminal --window --title="Dexter terminal" -- sleep 40
    gnome-terminal --window --title="Dexter terminal" -- sleep 40
    WAYLAND_DEBUG=client node probe.cjs
' </dev/null 2>"$HOME/session.log"; then
    grep -E "wl_keyboard|wl_seat.*capabilities" "$HOME/chrome.log" | tail -n 10
    tail -n 40 "$HOME/shell.log"
    exit 1
fi
# Verify the compositor sent keyboard focus changes to two distinct surfaces.
surfaces=$(grep -E 'wl_keyboard#[0-9]+\.enter\(' "$HOME/chrome.log" | grep -oE 'wl_surface#[0-9]+' | sort -u | wc -l)
test "$surfaces" -ge 2
echo "PASS: Wayland keyboard focus entered $surfaces distinct Chrome surfaces"
SESSION
