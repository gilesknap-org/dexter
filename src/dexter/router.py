"""Route complete utterances without giving speech arbitrary keyboard access."""

import json
import re
import secrets
from collections.abc import Callable
from dataclasses import dataclass, field

from . import navigation
from .claude import ACTIONS, candidate
from .intent import coding_subject, eligible
from .keys import Shortcuts, parse_chord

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

PALETTE = (
    "open palette",
    "open the palette",
    "open command palette",
    "open the command palette",
)

# One vocabulary for routing and for the spoken help panel.
GROUPS = {
    "Phrase help": {
        "help": (
            "show phrases",
            "phrase help",
            "show commands",
            "what can I say",
            "show help",
        ),
        "closeHelp": ("close help", "hide phrases", "close phrases", "hide help"),
    },
    "T3 prompts": {
        "send": (
            "send it",
            "send now",
            "send prompt",
            "send the prompt",
            "hit enter",
            "press enter",
        ),
        "hold": ("wait", "hold on", "cancel send", "don't send yet"),
        "confirmDiscard": ("confirm discard", "confirm discard draft"),
        "discard": (
            "discard draft",
            "clear draft",
            "cancel draft",
            "clear the draft",
            "cancel the draft",
        ),
    },
    "Automatic sending": {
        "autoOn": (
            "auto send on",
            "enable auto mode",
            "set auto mode",
            "enable auto send",
            "enable automatic sending",
            "turn on auto send",
            "turn automatic sending on",
            "start auto sending",
            "send automatically",
            "enable automatic submission",
        ),
        "autoOff": (
            "auto send off",
            "disable auto send",
            "disable automatic sending",
            "turn off auto send",
            "turn automatic sending off",
            "stop auto sending",
            "send manually",
            "disable automatic submission",
        ),
    },
    "T3 navigation": {
        "acceptSelection": ("select that", "go with this issue", "apply search"),
        "next": ("next thread",),
        "previous": ("previous thread",),
        "diff": ("show changes", "toggle diff"),
    },
    "Chrome and Vimium": {
        "enterKey": ("enter",),
        "tabKey": ("tab", "press tab", "hit tab"),
        "up": ("scroll up",),
        "down": ("scroll down",),
        "nextTab": ("next tab",),
        "prevTab": ("previous tab",),
        "hints": ("show links",),
        "cancel": ("cancel",),
    },
}


def normalize(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", text.lower())).replace(
        "autosend", "auto send"
    )


COMMANDS = {
    normalize(phrase): action
    for group in GROUPS.values()
    for action, phrases in group.items()
    for phrase in phrases
}


def composer_query(key: str, text: str) -> dict[str, str] | None:
    if key in {"at file", "slash"}:
        return {"action": "composer", "text": "@" if key == "at file" else "/"}
    if key.startswith("at file "):
        # The transcriber may already have rendered spoken separators.
        parts = re.findall(r"[a-z0-9]+|[./_-]", text.lower())
        name = " ".join(parts[parts.index("file") + 1 :]).rstrip(" .")
        name = re.sub(r"\bdot pie\b", "dot py", name)
        for word, symbol in (
            ("forward slash", "/"),
            ("slash", "/"),
            ("underscore", "_"),
            ("dot", "."),
            ("dash", "-"),
        ):
            name = re.sub(rf" *\b{word}\b *", symbol, name)
        name = re.sub(r" *([./_-]) *", r"\1", name)
        return {"action": "composer", "text": "@" + name.replace(" ", "-")}
    match = re.fullmatch(r"(skill|dollar skill|slash skill|slash) (.+)", key)
    if not match:
        return None
    command, name = match.groups()
    slug = name.replace(" ", "-")
    if command == "skill":
        return {"action": "skill", "text": slug}
    return {
        "action": "composer",
        "text": ("$" if command == "dollar skill" else "/") + slug,
    }


def selection_terms(text: str) -> dict[str, str]:
    """Only the focused T3 page may apply these alternatives to an owned query."""
    key = normalize(text)
    if key == "clear":
        return {"filterFile": "", "filterSlug": ""}
    if key.startswith("filter "):
        text = re.split("filter", text, maxsplit=1, flags=re.I)[-1]
        key = key[7:]
    if not key:
        return {}
    file_query = composer_query("at file " + key, "at file " + text)
    assert file_query
    return {"filterFile": file_query["text"][1:], "filterSlug": key.replace(" ", "-")}


def menu_option(key: str) -> str:
    if key in {"up", "down"}:
        return "previous" if key == "up" else "next"
    if key in {"next", "previous", "next option", "previous option"}:
        return key.split()[0]
    if re.fullmatch(
        r"(?:choose|select|pick)(?: (?:this|that)(?: one)?)?|accept(?: suggestion)?",
        key,
    ):
        return "highlighted"
    number = re.sub(r"^(?:choose|select|pick) ", "", key)
    names = (
        "one two three four five six seven eight nine ten eleven twelve thirteen "
        "fourteen fifteen sixteen seventeen eighteen nineteen"
    ).split()
    if number in names:
        return str(names.index(number) + 1)
    tens = "twenty thirty forty fifty sixty seventy eighty ninety".split()
    first, _, last = number.partition(" ")
    if first in tens and (not last or last in names[:9]):
        return str(
            (tens.index(first) + 2) * 10 + (names.index(last) + 1 if last else 0)
        )
    if re.fullmatch(r"[1-9][0-9]?", number):
        return number
    return ""


@dataclass
class Router:
    wake: str = "Hey Dexter"
    sleep: str = "Dexter, go to sleep"
    awake: bool = False
    automatic: bool = False
    hybrid: bool = False
    classify: Callable[[str], str] | None = None

    shortcuts: Shortcuts = field(default_factory=Shortcuts, init=False)

    def __post_init__(self) -> None:
        if (
            not normalize(self.wake)
            or not normalize(self.sleep)
            or (normalize(self.wake) == normalize(self.sleep))
        ):
            raise ValueError("Choose distinct, nonempty wake and sleep phrases")

    def help_message(self) -> dict[str, str]:
        wake = [self.wake]
        if normalize(self.wake) == "hey dexter":
            wake.append("Dexter")
        groups = {"Listening": [wake, [self.sleep]]}
        for title, actions in GROUPS.items():
            groups[title] = [list(phrases) for phrases in actions.values()]
        groups["T3 prompts"].append(["Dictate literally … (manual send)"])
        groups["T3 navigation"].append(list(PALETTE))
        groups["T3 prompts"].append(
            [
                "Cancel (dismiss the active prompt or discard the draft)",
                "Wait (keep the draft)",
            ]
        )
        groups["T3 navigation"].extend(
            [list(v[:1]) for v in navigation.COMMANDS.values()]
        )
        groups["T3 navigation"].append(
            [
                "Switch to thread …",
                "Switch to thread named …",
                "Take me to the thread about …",
            ]
        )
        groups["T3 navigation"].append(
            ["Choose thread one", "Choose thread two (up to five)"]
        )
        groups["Chrome and Vimium"].append(["click Delta Foxtrot (DF)"])
        groups["Composer suggestions"] = [
            ["At file router dot pie", "Skill PR super cycle", "Slash plan"],
            ["Dollar skill PR super cycle", "Slash skill PR super cycle"],
            [
                "Choose",
                "Select",
                "Pick",
                "Accept",
                "Choose this one",
                "Select that one",
            ],
            [
                "Next",
                "Down",
                "Previous",
                "Up",
                "Two",
                "Choose two",
                "Tab",
                "Cancel",
                "Escape",
            ],
            [
                "At file",
                "Slash",
                "Say a new filter",
                "Clear",
                "Cancel to restore draft",
            ],
        ]
        groups["Keyboard"] = [
            ["Control C", "Control X", "Control V", "Control Z"],
            ["Alt X", "Shift Tab", "Control Shift P"],
            ["Space", "Escape", "Backspace", "Arrow down"],
            ["Press Home", "Press End", "Page up", "Page down"],
            [
                "Confirm or Cancel within 10 seconds",
                "Ctrl W/Q",
                "Ctrl Shift W/Q",
                "Alt F4",
                "Ctrl F4",
            ],
            ["Always blocked", "Ctrl Alt F1–F12", "Ctrl Alt Delete"],
            ["Press Delete", "Press F5", "Press A"],
        ]
        return {"action": "help", "text": json.dumps(groups)}

    def is_wake_phrase(self, text: str) -> bool:
        """Accept repeated calls as one wake event, never a partial match."""
        wake = normalize(self.wake)
        names = [wake, "dexter"] if wake == "hey dexter" else [wake]
        key = normalize(text)
        if key == normalize(self.sleep):
            return False
        while key:
            for name in names:
                if key == name:
                    return True
                if key.startswith(name + " "):
                    key = key[len(name) + 1 :]
                    break
            else:
                return False
        return False

    def route(
        self, text: str, trace: navigation.Trace | None = None
    ) -> dict[str, str] | None:
        key = normalize(text)
        if trace is not None:
            trace.update(normalized=key, match="exact")
        if response := self.shortcuts.speech(key):
            return response
        if self.awake and (
            literal := re.match(
                r"^\s*dictate\s+literally\b[,:.?!]?\s+(.+)", text, re.I | re.S
            )
        ):
            if trace is not None:
                trace["match"] = "literal"
            return {"action": "draft", "text": literal[1].strip()}
        if (
            self.hybrid
            and self.awake
            and re.fullmatch(r"""\s*["“‘'`].+["”’'`][.,?!]?\s*""", text, re.S)
        ):
            return {"action": "draft", "text": text.strip()}
        if key == normalize(self.sleep):
            self.awake = False
            return {"action": "sleep"}
        if self.is_wake_phrase(key):
            self.awake = True
            return {"action": "wake"}
        # Wake-prefixed send commands require an already awake listener.
        prefix = normalize(self.wake) + " "
        spoken = key.removeprefix(prefix)
        if self.awake and normalize(self.wake) == "hey dexter":
            spoken = spoken.removeprefix("dexter ")
        if self.awake and spoken == "send":
            return {"action": "sendHint"}
        if self.awake and spoken != key and spoken in ("send it", "send now"):
            return {"action": "send"}
        if spoken != key and (nav := navigation.request(spoken)):
            if nav.get("intent") == "find" or nav.get("intent", "").startswith(
                "choose thread "
            ):
                self.awake = True
                if self.hybrid and nav["intent"] == "find":
                    nav["keywords"] = "yes"
                return nav
        if key.startswith(prefix):
            command = COMMANDS.get(key.removeprefix(prefix))
            if command == "help":
                self.awake = True
                return self.help_message()
            if command in ACTIONS:
                self.awake = True
                return {"action": command}
        if not self.awake or not key:
            return None
        if key == "confirm":
            return {"action": "dismiss"}
        # Repeated cancellation in one breath is still a single command.
        if re.fullmatch(r"cancel(?: cancel)+", key):
            key = "cancel"
        elif re.fullmatch(
            r"(?:(?:cancel|clear|discard) draft )+(?:cancel|clear|discard) draft", key
        ):
            key = "discard draft"
        if command := COMMANDS.get(key):
            if command == "help":
                return self.help_message()
            if command == "tabKey" and self.automatic:
                return {"action": command, "token": secrets.token_hex(12)}
            if command in {"autoOn", "autoOff"}:
                self.automatic = command == "autoOn"
            return {"action": command}
        if query := composer_query(key, text):
            return query
        # Normalize only this navigation command, never arbitrary key chords.
        palette = re.sub(r" pallet$", " palette", navigation.conversational(key))
        if palette in PALETTE:
            if trace is not None and key != palette:
                trace.update(normalized=palette, match="pattern")
            key = "control k"
        if chord := parse_chord(key):
            return self.shortcuts.request(chord)
        if key.startswith("click "):
            parts = key.split()[1:]
            hint = "".join(WORDS.get(p, p) for p in parts)
            if all(p in WORDS or len(p) == 1 for p in parts) and re.fullmatch(
                "[a-z]{1,4}", hint
            ):
                return {"action": "click", "text": hint}
            return {"action": "unknown"}
        option = menu_option(key)
        nav_key = key.removeprefix(prefix)
        if normalize(self.wake) == "hey dexter":
            nav_key = nav_key.removeprefix("dexter ")
        panel_prose = navigation.panel_prose(nav_key)
        if (
            not option
            and not panel_prose
            and (local := navigation.request(nav_key, trace, hybrid=self.hybrid))
        ):
            if local["action"] == "draft":
                local["text"] = text.strip()
            if self.hybrid and local.get("intent") == "find":
                local["keywords"] = "yes"
            return local
        if (
            not self.hybrid
            and not panel_prose
            and self.classify
            and len(text) <= 160
            and not re.search(r"\bthreads?\b", key)
            and candidate(key)
        ):
            action = self.classify(text)
            if action in ACTIONS:
                if trace is not None:
                    trace["match"] = "classifier"
                return {"action": action}
        if trace is not None:
            trace["match"] = "menu" if option else "dictation"
        draft = {"action": "draft", "text": text.strip()}
        # Only the focused browser knows whether suggestions are open.
        if option:
            draft["option"] = option
            if key in ("one", "two", "three", "four", "five", "1", "2", "3", "4", "5"):
                draft["pickerNumber"] = option
            return draft
        if key == "clear" or key.startswith("filter "):
            draft.update(selection_terms(text))
            return draft
        # Normalize fillers only for the hold check. Never use the stripped
        # phrase to execute a command or replace the original dictation.
        request = re.sub(
            r"^(?:(?:um|uh|okay|ok|alright|all right|so|now|right|actually|"
            r"hey|just|well|then|and) )+",
            "",
            nav_key,
        )
        if (
            self.hybrid
            and self.automatic
            and (
                request != nav_key
                or re.search(r"\b(?:because|why|reasons?|explanations?|how)\b", key)
            )
            and re.match(
                r"^(?:open|close|hide|show|switch|toggle|expand|collapse|discard|"
                r"clear|cancel|send|dismiss|navigate|jump|restore|go|take|bring|"
                r"move to|move me|return|hop|head|pull|put|tuck|reveal|display)\b.*"
                r"\b(?:side ?bar|panels?|panes?|tabs?|threads?|chats?|conversation|"
                r"draft|message|prompt|help|phrases?|window|menu|back|forward|t3)\b",
                control_phrase(request),
            )
        ):
            draft["manual"] = "yes"
            return draft
        coding = self.hybrid and (coding_request(key) or discussion(key))
        if (
            self.hybrid
            and not coding
            and not panel_prose
            and len(text) <= 320
            and control_candidate(key, text)
        ):
            draft.update(action="inspect", intent="route")
        elif self.hybrid and self.automatic and not coding and uncertain_control(key):
            draft["manual"] = "yes"
        elif self.automatic and self.hybrid:
            sentence_candidate(draft)
        elif self.automatic and complete(text):
            draft["token"] = secrets.token_hex(12)
        return draft


def sentence_candidate(draft: dict[str, str]) -> None:
    """A token binds the check to a revision. It is not a send decision."""
    draft.update(token=secrets.token_hex(12), sentence="yes")


def routed_question(message: dict[str, str]) -> bool:
    """Only plain questions with no eligible UI action escape a routing hold."""
    if message.get("action") != "draft" or any(
        message.get(k) for k in ("manual", "fallback", "joined")
    ):
        return False
    text = message["text"]
    key = normalize(text)
    return bool(
        re.match(r"^(?:what|which|who|how|where|why|is|are|do|does|when)\b", key)
        and not uncertain_control(key)
        and eligible(text, True) == ["draft"]
    )


def coding_request(key: str) -> bool:
    """Only clear task verbs and explicit software rollback targets bypass review."""
    task = re.sub(r"^(?:please )?(?:(?:can|could|would) you )?(?:please )?", "", key)
    if re.match(
        r"^(?:implement|fix|debug|review|explain|write|design|add|build|refactor|"
        r"update|document|test|rename|change|compare)\b",
        task,
    ):
        return True
    if coding_subject(task) and not re.search(
        r"\b(?:switch to|jump|take me|navigate|hop|chat|thread|conversation|t3)\b|"
        r"^(?:open|pull up|go to)\b",
        task,
    ):
        return True
    if re.search(r"\b(?:chat|thread|conversation|t3|sidebar|panel)\b", task):
        return False
    return bool(
        re.match(
            r"^(?:go back|return|revert) to (?:the )?(?:previous|original|old|earlier) "
            r"(?:implementation|algorithm|schema|api|parser|config(?:uration)?|"
            r"data structure|function|commit)\b",
            task,
        )
    )


def discussion(key: str) -> bool:
    """Explanations and reports about controls are normal dictation."""
    return bool(
        re.search(
            r"^(?:why|what caused|how(?! many\b)|"
            r"what (?:does|did|happens|would happen)|"
            r"is there (?:a reason|an explanation)|"
            r"can you tell me how)\b|\b(?:thread (?:pool|safety)|"
            r"(?:worker|separate|blocking|background) thread)\b",
            key,
        )
        or re.match(
            r"^(?:i (?:think|thought|noticed|said|tried|was|am|have|m|don t|can t)|"
            r"we (?:are|were|should|have|need to discuss)|let s (?:discuss|talk)|"
            r"(?:this|that|it) [a-z0-9 ]*\b(?:mentions|describes|discusses)|"
            r"it (?:seems|looks|was|is)|the (?:commands?|threads?|help|switch) "
            r"(?:is|are|was|were|does|did|seems|should|works?|stopped))\b",
            key,
        )
    )


def uncertain_control(key: str) -> bool:
    """Hold command-like fragments and requests, not incidental vocabulary."""
    return bool(
        re.search(
            r"\b(?:t3|side ?bar|sidepanel|panels?|panes?|details?|threads?|chats?|"
            r"agents?|conversations?|help|phrases?|commands?|back|forward|switch|jump|"
            r"navigate|return|restore|busy|running|approvals?|input|reply|"
            r"attention|jobs?)\b",
            key,
        )
    )


def control_phrase(key: str) -> str:
    return re.sub(
        r"^(?:dexter )?(?:please )?(?:(?:can|could|would|will) (?:you|we|i) "
        r"|let s |let me |i d like to |i need to |i want to )?(?:please )?",
        "",
        navigation.conversational(key),
    )


def control_candidate(key: str, text: str) -> bool:
    """Only ask about direct requests or status questions, never reports."""
    if re.search(r'["“”‘`]', text) or re.search(
        r"\b(?:thread safety|thread pool|callback|source code|implementation|"
        r"(?:worker|main|ui|render|background|separate|blocking) thread|"
        r"why|reasons?|explanations?|causes?|caused|because|how (?!many\b)|"
        r"if|unless|when|whenever|once|after|until|next time|later|tomorrow|"
        r"on (?:startup|launch|login)|in future|in the future|"
        r"implement|fix|debug|review|explain|write|design|add|build|"
        r"make|tests?|regressions?|what (?:would |will )?happens?|"
        r"what if|is it possible|would it|could it)\b",
        key,
    ):
        return False
    if navigation.non_chat_destination(key):
        return False
    phrase = control_phrase(key)
    return bool(
        re.match(
            r"^(?:switch|jump|hop|head|move|take|return|bring|go|navigate|back|forward|"
            r"open|close|show|hide|toggle|collapse|expand|dismiss|put|get|pull|tuck|"
            r"restore|reveal|display|list|see|remind|tell|give|"
            r"what|which|any|is|are|do any|do i owe|who|where|how many)\b",
            phrase,
        )
    )


def complete(text: str) -> bool:
    """Conservative local heuristic for a finished dictated sentence."""
    phrase = normalize(text)
    if phrase == "yes do that" and not text.rstrip().endswith(
        (",", "...", "…", ":", ";", "-", "—", "?")
    ):
        return True
    words = phrase.split()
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
