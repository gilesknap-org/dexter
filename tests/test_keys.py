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
