"""Route complete utterances without giving speech arbitrary keyboard access."""

import re
from dataclasses import dataclass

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
            return {"action": "sleep"}
        if key == normalize(self.wake):
            self.awake = True
            return {"action": "wake"}
        if not self.awake or not key:
            return None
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
        return {"action": "draft", "text": text.strip()}
