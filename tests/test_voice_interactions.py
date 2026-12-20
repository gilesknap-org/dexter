import json
from dataclasses import asdict

from dexter.navigation import Bridge, Message, Row
from dexter.router import Router


def command(router: Router, phrase: str) -> Message:
    result = router.route(phrase)
    assert result is not None, phrase
    return result


def test_short_send():
    r = Router(awake=True, hybrid=True, automatic=True)
    assert command(r, "Send.") == {"action": "sendHint"}
    for text in ("Send it.", "Hey Dexter, send it", "Send now", "Dexter, send now"):
        assert command(r, text) == {"action": "send"}
    assert command(r, "Dictate literally, send.")["action"] == "draft"
    assert Router().route("Hey Dexter, send it") is None


def test_lowercase_wake_send_commands_require_awake_listener():
    r = Router(wake="hey dexter", hybrid=True, automatic=True)
    assert r.route("Dexter, send it") is None
    assert r.route("Hey Dexter, send now") is None
    assert command(r, "Dexter") == {"action": "wake"}
    assert command(r, "Dexter, send it") == {"action": "send"}
    assert command(r, "Dexter, send now") == {"action": "send"}
    assert command(r, "Dexter, send") == {"action": "sendHint"}


def test_choices():
    for click in [True, False]:
        r = Router(awake=True, hybrid=True)
        out: list[Message] = []
        b = Bridge(0, out.append)
        rows = [
            asdict(Row("a", "PR manager", "dexter", "Ready", "1m", True)),
            asdict(
                Row("b", "Dexter window navigation", "dexter", "Ready", "5m", False)
            ),
        ]
        m = b.start(command(r, "Hey Dexter, switch to thread named window navigation"))
        b.receive({"request": m["request"], "rows": rows, "document": "d"})
        assert b.worker is not None
        b.worker.join()
        assert json.loads(out[-1]["options"]) == [
            ["Dexter window navigation", "dexter"]
        ]
        if click:
            b.receive({"request": m["request"], "document": "wrong", "picked": 1})
            click_data = {"request": m["request"], "document": "d", "picked": 1}
            b.receive({**click_data, "request": "stale"})
            expires = b.navigator.expires
            b.navigator.expires = 0
            b.receive(click_data)
            b.navigator.expires = expires
            assert len(out) == 1
            b.receive(click_data)
            b.receive(click_data)
            assert len(out) == 2
            second = out[-1]
        else:
            second = b.start(command(r, "Choose thread one."))
        assert second["choice"] == m["request"]
        b.receive({"request": second["request"], "rows": rows, "document": "d"})
        assert b.worker is not None
        b.worker.join()
        assert out[-1]["action"] == "selectThread" and out[-1]["id"] == "b"


def test_draft_aliases():
    r = Router(awake=True, hybrid=True, automatic=True)
    for phrase in (
        "Clear draft.",
        "Cancel draft.",
        "Clear the draft",
        "Cancel the draft",
    ):
        assert command(r, phrase) == {"action": "discard"}
        assert Router().route(phrase) is None
    assert command(r, "Cancel send.") == {"action": "hold"}
    assert command(r, "Dictate literally, clear draft.")["action"] == "draft"
    assert command(r, "PR manager. Clear draft. Cancel draft.")["action"] == "draft"


def test_title_search():
    r = Router(awake=True, hybrid=True)
    rows = [
        asdict(Row(str(i), name, "Dexter", "Ready", "5m", False))
        for i, name in enumerate(
            ("Dexter PR manager", "Dexter", "Window navigation for Dexter", "Unrelated")
        )
    ]
    for i, phrase in enumerate(("One.", "2", "Three!")):
        out: list[Message] = []
        b = Bridge(0, out.append)
        m = b.start(command(r, "Switch thread to Dexter."))
        assert not m.get("routing")
        b.receive({"request": m["request"], "rows": rows, "document": "d"})
        assert b.worker is not None
        b.worker.join()
        assert len(json.loads(out[-1]["options"])) == 3
        digit = command(r, phrase)
        assert digit["action"] == "draft" and digit["pickerNumber"] == str(i + 1)
        b.receive(
            {
                "request": m["request"],
                "document": "d",
                "picked": int(digit["pickerNumber"]),
            }
        )
        b.receive({"request": out[-1]["request"], "rows": rows, "document": "d"})
        assert b.worker is not None
        b.worker.join()
        assert out[-1]["id"] == str(i)
    assert "pickerNumber" not in command(r, "Dictate literally, one")


def test_short_audio_context():
    from unittest.mock import patch

    import numpy as np

    from dexter import speech

    with patch.object(speech, "recognize", return_value="Send it.") as decode:
        samples = np.ones(8000, dtype=np.float32)
        assert speech.recognize_utterance(samples, None) == "Send it."
        padded = decode.call_args.args[0]
        assert (
            len(padded) == 18400
            and not padded[:4000].any()
            and not padded[-6400:].any()
        )
        assert (padded[4000:-6400] == samples).all()
        long = np.ones(33000, dtype=np.float32)
        speech.recognize_utterance(long, None)
        assert decode.call_args.args[0] is long


def test_context_keeps_start_and_never_repeats_prior_segment():
    from types import SimpleNamespace

    import numpy as np

    from dexter.speech import SpeechLead

    lead = SpeechLead()
    raw = np.arange(512 * 1200, dtype=np.float32)
    for b in raw.reshape(-1, 512):
        lead.feed(b)
    for start, expected in [(600000, 595200), (602000, 601000)]:
        segment = SimpleNamespace(start=start, samples=raw[start : start + 1000])
        assert np.array_equal(lead.segment(segment), raw[expected : start + 1000])


def test_switch_word_orders():
    from dexter.navigation import Navigator

    r = Router(awake=True, hybrid=True)
    rows = [
        Row(str(i), name, "dexter", "Ready", "1m", i == 2)
        for i, name in enumerate(
            (
                "Dexter window navigation",
                "Dexter hands-free development",
                "Dexter PR manager",
                "Voice spacing",
                "Tab completion and prompt text",
            )
        )
    ]
    for phrase in (
        "Switch to thread Dexter.",
        "Switch thread to Dexter",
        "Hey Dexter, switch to the thread Dexter",
        "Please switch to thread Dexter please",
    ):
        cmd = command(r, phrase)
        assert cmd["intent"] == "find" and cmd["target"] == "dexter"
        nav = Navigator()
        assert nav.resolve(cmd, rows)["action"] == "notice"
        assert nav.choices == rows[:3]
        assert nav.resolve(command(r, "Choose thread two"), rows)["id"] == "1"
    assert command(r, "Go back to thread safety")["action"] == "draft"
    assert command(r, "Switch to thread named Dexter PR manager")["named"] == "yes"
    assert command(r, "Switch to thread about speech")["target"] == "about speech"


def test_highlighted_suggestion():
    router = Router(awake=True, hybrid=True, automatic=True)
    for text in (
        "Choose.",
        "Select",
        "Pick",
        "Accept",
        "Choose this one",
        "Select that one",
        "Pick that",
        "Accept suggestion",
    ):
        assert command(router, text) == {
            "action": "draft",
            "text": text,
            "option": "highlighted",
        }
    for text in ("Choose two", "Select two", "Pick 2"):
        assert command(router, text)["option"] == "2"
    assert "option" not in command(router, "Select the best approach")


def test_selection_speech():
    router = Router(awake=True, hybrid=True, automatic=True)
    for text, option in (
        ("Up", "previous"),
        ("Down.", "next"),
        ("Six", "6"),
        ("twenty-one", "21"),
        ("choose thirty", "30"),
        ("99", "99"),
    ):
        assert command(router, text) == {
            "action": "draft",
            "text": text,
            "option": option,
        }
    assert command(router, "Two")["pickerNumber"] == "2"
    assert command(router, "Escape") == {"action": "keyChord", "text": "key:ESC"}
    assert command(router, "Filter router dot pie.") == {
        "action": "draft",
        "text": "Filter router dot pie.",
        "filterSlug": "router-dot-pie",
        "filterFile": "router.py",
    }
    assert "filterFile" not in command(router, "Dictate literally, filter speech")


def test_picker_consumes_inspection_without_model_or_next_draft_hold():
    from dexter.speech import SilenceGate

    gate = SilenceGate()
    replies: list[Message] = []
    bridge = Bridge(0, replies.append, abandon=gate.abandon)
    request = bridge.start(
        {"action": "inspect", "intent": "route", "text": "open sidebar"}
    )["request"]
    gate.arm("", request, "open sidebar")
    bridge.receive({"request": "stale", "choosing": True})
    assert not replies
    bridge.receive({"request": request, "choosing": True})
    assert len(replies) == 1 and replies[0]["action"] == "menuConsumed"
    assert gate.resolved(replies[0])
    assert not bridge.pending and not bridge.worker
    draft = {"action": "draft", "text": "Continue here", "token": "new"}
    assert gate.continuation(dict(draft)) == draft


def test_unfiltered_openers_and_replacement_terms():
    from dexter.router import selection_terms

    r = Router(awake=True, automatic=True, hybrid=True)
    for phrase, prefix in (("At file.", "@"), ("Slash", "/")):
        assert command(r, phrase) == {"action": "composer", "text": prefix}
    assert selection_terms("Clear.") == {"filterFile": "", "filterSlug": ""}
    assert selection_terms("Speech.") == selection_terms("Filter speech")
    assert selection_terms("Filter clear")["filterSlug"] == "clear"
    assert selection_terms("router dot pie")["filterFile"] == "router.py"
    assert selection_terms("PR Super Cycle.")["filterSlug"] == "pr-super-cycle"
    assert command(r, "Open sidebar")["action"] == "showSidebar"
    assert selection_terms("Open sidebar")["filterSlug"] == "open-sidebar"


def test_discussion_and_explicit_commands_are_distinct():
    router = Router(awake=True, hybrid=True, automatic=True)
    for phrase in (
        "I think the switch command needs some help",
        "The commands are working well in these threads",
        "We should discuss how to switch threads",
        "I noticed that the help popup obscures user input",
        "Why does the switch command need approval?",
        "This sentence mentions commands and threads in passing",
    ):
        assert command(router, phrase).get("token"), phrase
    assert command(router, "Show help")["action"] == "help"
    assert command(router, "Switch to thread Dexter")["intent"] == "find"
    assert command(router, "My chats back please")["manual"] == "yes"
    assert command(router, "Confirm discard") == {"action": "confirmDiscard"}
