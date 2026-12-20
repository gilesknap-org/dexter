#!/bin/bash
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME=$tmp XDG_DATA_HOME=$tmp/data XDG_CONFIG_HOME=$tmp/config XDG_CACHE_HOME=$tmp/cache XDG_RUNTIME_DIR=$tmp/run
mkdir -p "$XDG_RUNTIME_DIR" "$XDG_DATA_HOME/gnome-shell/extensions"
chmod 700 "$XDG_RUNTIME_DIR"
cp -r dexter-focus@dexter.local "$XDG_DATA_HOME/gnome-shell/extensions/"
unset DISPLAY WAYLAND_DISPLAY SESSION_MANAGER
export GSETTINGS_BACKEND=keyfile
gsettings set org.gnome.shell welcome-dialog-last-shown-version "50.1"
export WAYLAND_DISPLAY=dexter-test
if ! timeout 45 dbus-run-session -- bash -eu -c '
    gnome-shell --wayland --headless --no-x11 --wayland-display=dexter-test --virtual-monitor=1280x800 >"$HOME/shell.log" 2>&1 &
    shell=$!
    trap "kill $shell 2>/dev/null || true; wait $shell || true" EXIT
    gdbus wait --session --timeout 12 org.gnome.Shell
    sleep 1
    gnome-extensions enable dexter-focus@dexter.local
    gnome-terminal --window --title="Dexter terminal" -- sleep 40
    gnome-terminal --window --title="Dexter terminal" -- sleep 40
    WAYLAND_DEBUG=client node probe.cjs
' 2>"$tmp/session.log"; then
    grep -E "wl_keyboard|wl_seat.*capabilities" "$tmp/chrome.log" | tail -n 10
    tail -n 40 "$tmp/shell.log"
    exit 1
fi
# Verify the compositor sent keyboard focus changes to two distinct surfaces.
surfaces=$(grep -E 'wl_keyboard#[0-9]+\.enter\(' "$tmp/chrome.log" | grep -oE 'wl_surface#[0-9]+' | sort -u | wc -l)
test "$surfaces" -ge 2
echo "PASS: Wayland keyboard focus entered $surfaces distinct Chrome surfaces"
