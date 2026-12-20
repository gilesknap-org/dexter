# GNOME window focus experiment

Run `./experiments/gnome-focus/session.sh` from the checkout on Linux.
Tested with GNOME Shell 50.1, GNOME Terminal, Google Chrome 159, Node 22,
Bash, GSettings, gdbus and dbus-run-session. The runner uses a private
session bus, temporary home and Chrome profile, and a headless Wayland
compositor with a virtual monitor. It creates a keyboard device so the
compositor can report keyboard focus. It never sends keys.

Keep this prototype on the private bus. Any client there can read window
titles, activate windows and minimize them. A desktop version needs caller
access controls, lock and modal handling, and lifecycle tests. Never put
the test Chrome launch flags on a real profile.

## What passed

Two Chrome windows share one title and two terminals share another.
The test selects each by GNOME stable sequence, observes GNOME focus,
and reads the focused Chrome ID from an extension worker. It checks
the same pairs on subsequent visits, restores minimized Chrome and
Terminal windows, changes the active tab while Terminal retains focus,
and rejects a stale GNOME ID after closing its Chrome window. A Wayland
trace independently checks keyboard focus reached both Chrome surfaces.

## Implications for Dexter

Use GNOME for window selection and Chrome for tab selection. Pair the two
IDs when both agree on a focus transition. This experiment visits each
window to learn the pairs. In production learn them during normal use,
avoid cycling through windows without consent, and offer a numbered
GNOME picker when the target is ambiguous. Discard stale pairs on close,
disconnect or restart. Recheck focus and the selected tab before acting.

The probe uses fixed test titles and a controlled sequence. Replace its
gdbus text parsing with a typed D-Bus client for real titles. Test rapid
manual focus changes, speech routing, pending draft cancellation and a
live desktop separately before integrating with Dexter.
