"""Parse one spoken key combination and validate it again at the device."""

import re
import secrets
import string
import time
from dataclasses import dataclass
from threading import Lock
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


# Local additions use canonical key names, with modifiers sorted alphabetically.
EXTRA_SENSITIVE: dict[str, str] = {}
EXTRA_BLOCKED: set[str] = set()
SENSITIVE = {
    "LEFTCTRL+W": "Close tab",
    "LEFTCTRL+Q": "Quit application",
    "LEFTCTRL+LEFTSHIFT+W": "Close window",
    "LEFTCTRL+LEFTSHIFT+Q": "Quit session or application",
    "LEFTALT+F4": "Close window",
    "LEFTCTRL+F4": "Close tab",
}


def classify(message: str) -> tuple[str, str]:
    """Return policy and a display label. Invalid input is always blocked."""
    if not message.startswith("key:"):
        return "blocked", ""
    *modifiers, base = message[4:].split("+")
    mods = set(modifiers)
    if (
        base not in BASE_KEYS
        or len(modifiers) != len(mods)
        or not mods.issubset(MODIFIERS.values())
        or (
            {"LEFTCTRL", "LEFTALT"} <= mods
            and (base == "DELETE" or re.fullmatch(r"F[0-9]+", base))
        )
    ):
        return "blocked", ""
    chord = "+".join([*sorted(mods), base])
    if chord in EXTRA_BLOCKED:
        return "blocked", ""
    if chord in SENSITIVE or chord in EXTRA_SENSITIVE:
        return "sensitive", SENSITIVE.get(chord) or EXTRA_SENSITIVE[chord]
    return "safe", ""


@dataclass
class Request:
    chord: str
    token: str
    deadline: float
    shown: bool = False


class Shortcuts:
    """One request shared between speech and the native keyboard reader."""

    def __init__(self) -> None:
        self.lock = Lock()
        self.pending: Request | None = None
        self.chime = False

    def request(self, chord: str) -> dict[str, str]:
        policy, label = classify(chord)
        with self.lock:
            self.pending = None
            if policy == "blocked":
                return {"action": "blocked"}
            if policy == "safe":
                return {"action": "keyChord", "text": chord}
            token = secrets.token_hex(16)
            self.pending = Request(chord, token, time.monotonic() + 10)
            shortcut = (
                chord[4:]
                .replace("LEFTCTRL", "Ctrl")
                .replace("LEFTALT", "Alt")
                .replace("LEFTSHIFT", "Shift")
            )
            return {
                "action": "prompt",
                "request": token,
                "shortcut": shortcut,
                "label": label,
                "chime": "on" if self.chime else "off",
            }

    def speech(self, phrase: str) -> dict[str, str] | None:
        with self.lock:
            req = self.pending
            if not req:
                return None
            if phrase == "confirm" and req.shown and time.monotonic() < req.deadline:
                return {"action": "confirm", "request": req.token}
            self.pending = None
            return {"action": "dismiss", "request": req.token}

    def receive(self, message: str) -> str | None:
        """Consume a token before returning its original chord for injection."""
        action, _, token = message.partition(":")
        with self.lock:
            req = self.pending
            if not req or token != req.token:
                return None
            if action == "shown" and time.monotonic() < req.deadline:
                req.shown = True
                return None
            self.pending = None
            if action == "approve" and req.shown and time.monotonic() < req.deadline:
                return req.chord
            return None


def press_chord(
    device: Any,
    event: int,
    keys: dict[str, int],
    message: str,
    shortcuts: Shortcuts | None = None,
) -> None:
    """Validate again here, even if the extension bypasses the speech router."""
    if message.startswith("key:"):
        if classify(message)[0] != "safe":
            return
    else:
        chord = shortcuts.receive(message) if shortcuts else None
        if not chord or classify(chord)[0] != "sensitive":
            return
        message = chord
    *modifiers, base = message[4:].split("+")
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
