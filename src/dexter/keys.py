"""Parse one spoken key combination and validate it again at the device."""

import re
import string
import time
from typing import Any

MODIFIERS = {
    "control": "LEFTCTRL",
    "ctrl": "LEFTCTRL",
    "shift": "LEFTSHIFT",
    "alt": "LEFTALT",
}
SPECIAL = {
    "space": "SPACE",
    "space bar": "SPACE",
    "spacebar": "SPACE",
    "escape": "ESC",
    "esc": "ESC",
    "backspace": "BACKSPACE",
    "back space": "BACKSPACE",
    "tab": "TAB",
    "delete": "DELETE",
    "home": "HOME",
    "end": "END",
    "page up": "PAGEUP",
    "page down": "PAGEDOWN",
}
for direction in ("left", "right", "up", "down"):
    SPECIAL["arrow " + direction] = direction.upper()
    SPECIAL[direction + " arrow"] = direction.upper()

BASE_KEYS = set(SPECIAL.values()) | set(string.ascii_uppercase + string.digits)
BASE_KEYS.update(f"F{i}" for i in range(1, 13))
KEY_NAMES = BASE_KEYS | set(MODIFIERS.values())


def parse_chord(key: str) -> str | None:
    """Parse normalized speech. Bare letters and numbers remain dictation."""
    explicit = key.startswith(("press ", "hit "))
    words = key.split()[int(explicit) :]
    modifiers: list[str] = []
    while words and words[0] in MODIFIERS:
        modifier = MODIFIERS[words.pop(0)]
        if modifier in modifiers:
            return None
        modifiers.append(modifier)
        if words and words[0] == "plus":
            words.pop(0)
    name = " ".join(words)
    base = SPECIAL.get(name)
    if not base and (explicit or modifiers):
        if name in {"up", "down", "left", "right"}:
            base = name.upper()
        elif re.fullmatch(r"[a-z0-9]|f ?(?:[1-9]|1[0-2])", name):
            base = name.replace(" ", "").upper()
    if not base or (name in {"delete", "home", "end"} and not (modifiers or explicit)):
        return None
    return "key:" + "+".join([*modifiers, base])


def press_chord(device: Any, event: int, keys: dict[str, int], message: str) -> None:
    """Accept only canonical chords, and release held keys in reverse order."""
    if not message.startswith("key:"):
        return
    *modifiers, base = message[4:].split("+")
    if (
        base not in BASE_KEYS
        or len(modifiers) != len(set(modifiers))
        or not set(modifiers).issubset(MODIFIERS.values())
    ):
        return
    held: list[int] = []
    try:
        for name in [*modifiers, base]:
            code = keys[name]
            device.write(event, code, 1)
            held.append(code)
            device.syn()
        time.sleep(0.02)
    finally:
        for code in reversed(held):
            device.write(event, code, 0)
            device.syn()
