"""Route complete utterances without giving speech arbitrary keyboard access."""

import re
import secrets
from collections.abc import Callable
from dataclasses import dataclass

from .claude import ACTIONS, candidate

WORDS: dict[str, str] = dict(
    zip(
        (
            "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima "
            "mike november oscar papa quebec romeo sierra tango uniform victor whiskey "
            "xray yankee zulu"
        ).split(),
        "abcdefghijklmnopqrstuvwxyz",
        strict=True,
    )
)
WORDS.update(alfa="a", juliett="j", whisky="w")

COMMANDS = {
    "next thread": "next",
    "previous thread": "previous",
    "show changes": "diff",
    "toggle diff": "diff",
    "scroll up": "up",
    "scroll down": "down",
    "show links": "hints",
    "next tab": "nextTab",
    "previous tab": "prevTab",
    "send it": "send",
    "send prompt": "send",
    "send the prompt": "send",
    "hit enter": "send",
    "press enter": "send",
    "discard draft": "discard",
    "cancel": "cancel",
}


def normalize(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", text.lower()))


@dataclass
class Router:
    wake: str = "Hey Dexter"
    sleep: str = "Dexter, go to sleep"
    awake: bool = False
    automatic: bool = False
    classify: Callable[[str], str] | None = None

    def __post_init__(self) -> None:
        if (
            not normalize(self.wake)
            or not normalize(self.sleep)
            or (normalize(self.wake) == normalize(self.sleep))
        ):
            raise ValueError("Choose distinct, nonempty wake and sleep phrases")

    def route(self, text: str) -> dict[str, str] | None:
        key = normalize(text)
        if key == normalize(self.sleep):
            self.awake = False
            self.automatic = False
            return {"action": "sleep"}
        # Parakeet occasionally drops the quiet first syllable of "Hey Dexter".
        # Match the whole utterance only. Never shorten custom wake phrases.
        wake = normalize(self.wake)
        if key == wake or (wake == "hey dexter" and key == "dexter"):
            self.awake = True
            return {"action": "wake"}
        # Only allow navigation when waking, never Send or Discard.
        prefix = wake + " "
        if key.startswith(prefix):
            command = COMMANDS.get(key.removeprefix(prefix))
            if command in ACTIONS:
                self.awake = True
                return {"action": command}
        if not self.awake or not key:
            return None
        if key in {"enable automatic sending", "disable automatic sending"}:
            self.automatic = key.startswith("enable")
            return {"action": "autoOn" if self.automatic else "autoOff"}
        if key in {"hold on", "wait", "cancel send"}:
            return {"action": "hold"}
        if key in COMMANDS:
            return {"action": COMMANDS[key]}
        if key.startswith("click "):
            parts = key.split()[1:]
            hint = "".join(WORDS.get(p, p) for p in parts)
            if all(p in WORDS or len(p) == 1 for p in parts) and re.fullmatch(
                "[a-z]{1,4}", hint
            ):
                return {"action": "click", "text": hint}
            return {"action": "unknown"}
        if self.classify and len(text) <= 160 and candidate(key):
            action = self.classify(text)
            if action in ACTIONS:
                return {"action": action}
        draft = {"action": "draft", "text": text.strip()}
        if self.automatic and complete(text):
            draft["token"] = secrets.token_hex(12)
        return draft


def complete(text: str) -> bool:
    """Conservative local heuristic for a finished dictated sentence."""
    words = normalize(text).split()
    unfinished = {
        "a",
        "an",
        "the",
        "and",
        "or",
        "but",
        "because",
        "if",
        "so",
        "then",
        "with",
        "to",
        "for",
        "that",
        "which",
        "when",
        "where",
        "while",
        "of",
        "in",
        "at",
        "is",
        "like",
        "um",
        "uh",
        "also",
        "please",
        "can",
        "could",
        "about",
        "from",
        "into",
        "until",
        "including",
    }
    return (
        len(words) >= 4
        and words[-1] not in unfinished
        and not text.rstrip().endswith(("...", "…", ",", ":", ";", "-", "—"))
    )
