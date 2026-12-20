from unittest.mock import Mock, call

import pytest

from dexter.keys import press_chord
from dexter.router import Router


@pytest.mark.parametrize(
    ("phrase", "keys"),
    [
        ("Control C.", "LEFTCTRL+C"),
        ("Press Ctrl-X", "LEFTCTRL+X"),
        ("Ctrl+V", "LEFTCTRL+V"),
        ("Control Z", "LEFTCTRL+Z"),
        ("Alt-X", "LEFTALT+X"),
        ("Shift Tab", "LEFTSHIFT+TAB"),
        ("control shift P", "LEFTCTRL+LEFTSHIFT+P"),
        ("Space", "SPACE"),
        ("Escape", "ESC"),
        ("back space", "BACKSPACE"),
        ("arrow down", "DOWN"),
        ("Right arrow", "RIGHT"),
        ("Press F5", "F5"),
        ("Hit Control plus 1", "LEFTCTRL+1"),
    ],
)
def test_spoken_keyboard(phrase: str, keys: str):
    r = Router(automatic=True)
    assert r.route(phrase) is None
    r.route("Hey Dexter")
    assert r.route(phrase) == {"action": "keyChord", "text": "key:" + keys}


def test_plain_dictation():
    r = Router(awake=True)
    for phrase in [
        "Explain what Control C does",
        "Control C copies text",
        "C",
        "delete",
        "I need space",
    ]:
        assert r.route(phrase) == {"action": "draft", "text": phrase}
    assert r.route("Press Enter") == {"action": "send"}


def test_key_order_and_validation():
    device = Mock()
    keys = {"LEFTCTRL": 29, "LEFTSHIFT": 42, "P": 25}
    for invalid in ["key:LEFTCTRL+ENTER", "key:P+P", "key:LEFTCTRL+LEFTCTRL+P", "key:"]:
        press_chord(device, 1, keys, invalid)
    assert not device.mock_calls
    press_chord(device, 1, keys, "key:LEFTCTRL+LEFTSHIFT+P")
    assert device.write.call_args_list == [
        call(1, key, int(i < 3)) for i, key in enumerate([29, 42, 25, 25, 42, 29])
    ]


def test_release_modifier_on_failure():
    device = Mock()
    device.write.side_effect = [None, OSError("failed key"), None]
    with pytest.raises(OSError):
        press_chord(device, 1, {"LEFTCTRL": 29, "P": 25}, "key:LEFTCTRL+P")
    assert device.write.call_args_list[-1] == call(1, 29, 0)


def test_short_affirmation():
    r = Router(awake=True, automatic=True)
    assert "token" in (r.route("Yes, do that.") or {})
    for phrase in [
        "Yes, do that...",
        "Yes, do that?",
        "Yes, do that and",
        "I think that",
    ]:
        assert "token" not in (r.route(phrase) or {})


@pytest.mark.parametrize("base", ["DELETE", *(f"F{i}" for i in range(1, 13))])
def test_hard_blocks(base: str):
    from itertools import permutations

    from dexter.keys import Shortcuts

    shortcuts = Shortcuts()
    device = Mock()
    for mods in [["LEFTCTRL", "LEFTALT"], ["LEFTCTRL", "LEFTALT", "LEFTSHIFT"]]:
        for order in permutations(mods):
            chord = "key:" + "+".join([*order, base])
            assert shortcuts.request(chord) == {"action": "blocked"}
            press_chord(device, 1, {}, chord, shortcuts)
    assert not device.mock_calls


@pytest.mark.parametrize(
    "phrase",
    [
        "control w",
        "ctrl q",
        "shift ctrl w",
        "ctrl shift q",
        "alt f4",
        "ctrl f4",
    ],
)
def test_sensitive_shortcuts(phrase: str):
    from dexter.keys import parse_chord

    router = Router(awake=True, automatic=True)
    prompt = router.route(phrase)
    assert prompt and prompt["action"] == "prompt" and "token" not in prompt
    token = prompt["request"]
    chord = parse_chord(phrase)
    assert chord
    device = Mock()
    keys = {name: i for i, name in enumerate(chord[4:].split("+"))}
    for message in [chord, "shown:" + token, "approve:wrong", chord]:
        press_chord(device, 1, keys, message, router.shortcuts)
    assert not device.mock_calls
    assert router.route("Confirm.") == {"action": "confirm", "request": token}
    for _ in range(2):
        press_chord(device, 1, keys, "approve:" + token, router.shortcuts)
    assert device.write.call_count == 2 * len(keys)


def test_deadline_and_missing_dialog(monkeypatch: pytest.MonkeyPatch):
    from dexter.keys import Shortcuts

    shortcuts = Shortcuts()
    now = 5.0
    monkeypatch.setattr("dexter.keys.time.monotonic", lambda: now)
    token = shortcuts.request("key:LEFTCTRL+W")["request"]
    assert shortcuts.receive("approve:" + token) is None
    new = shortcuts.request("key:LEFTCTRL+W")["request"]
    assert new != token
    shortcuts.receive("shown:" + new)
    assert shortcuts.receive("approve:" + token) is None
    now += 10
    assert shortcuts.receive("approve:" + new) is None


@pytest.mark.parametrize(
    "speech", ["Cancel", "Confirm please", "Send", "Hello.", "Ctrl C"]
)
def test_pending_swallows_other_speech(speech: str):
    router = Router(awake=True, automatic=True)
    prompt = router.route("control w")
    assert prompt
    token = prompt["request"]
    router.shortcuts.receive("shown:" + token)
    assert router.route(speech) == {"action": "dismiss", "request": token}
    assert router.shortcuts.receive("approve:" + token) is None
    assert router.route("Confirm") == {"action": "dismiss"}


def test_policy_additions(monkeypatch: pytest.MonkeyPatch):
    from dexter import keys

    monkeypatch.setattr(keys, "EXTRA_BLOCKED", {"LEFTCTRL+T"})
    monkeypatch.setattr(
        keys,
        "EXTRA_SENSITIVE",
        {
            "LEFTCTRL+R": "Reload page",
            "LEFTALT+LEFTCTRL+F1": "Never allowed",
        },
    )
    router = Router(awake=True)
    assert router.route("ctrl t") == {"action": "blocked"}
    assert router.route("ctrl alt F1") == {"action": "blocked"}
    assert (router.route("ctrl r") or {})["label"] == "Reload page"
    device = Mock()
    for chord in ("key:LEFTCTRL+T", "key:LEFTCTRL+R"):
        press_chord(device, 1, {}, chord, router.shortcuts)
    assert not device.mock_calls


def test_palette_is_an_immediate_shortcut():
    router = Router(automatic=True, classify=Mock(side_effect=AssertionError))
    assert router.route("Open palette") is None
    router.awake = True
    for phrase in (
        "Open palette.",
        "Open the command palette",
        "Please open the palette",
        "Open pallet",
        "Open the command palette please",
    ):
        assert router.route(phrase) == {"action": "keyChord", "text": "key:LEFTCTRL+K"}
    assert router.route("Open issues") == {"action": "draft", "text": "Open issues"}
    assert router.route("Dictate literally open palette") == {
        "action": "draft",
        "text": "open palette",
    }
