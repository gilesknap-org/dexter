import json
from dataclasses import asdict
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest

from dexter.intent import T3Resolver, corrections, eligible
from dexter.navigation import Bridge, Navigator, Row
from dexter.router import Router
from dexter.speech import SilenceGate

ROWS = [
    Row("a", "Window navigation", "Dexter", "Working", "1m", True),
    Row("b", "Window navigation", "Audio", "Input", "3m", False),
]
CONTEXT = {"app": "T3", "sidebar": True, "details": False, "help": False, "draft": True}


def test_fast_paths():
    router = Router(awake=True, hybrid=True, automatic=True)
    for phrase in (
        "Add a button to show thread details",
        "Go back to thread safety",
        "I said hide the details and it worked",
        "Try saying “switch back”",
        "Could we make the sidebar wider?",
    ):
        assert (router.route(phrase) or {})["action"] == "draft"
    assert router.route("Go back") == {"action": "inspect", "intent": "back"}
    assert router.route("Wait") == {"action": "hold"}
    assert router.route("Discard draft") == {"action": "discard"}
    assert router.route("Dictate literally, Switch back") == {
        "action": "draft",
        "text": "Switch back",
    }
    assert router.route("Switch back") == {
        "action": "inspect",
        "intent": "route",
        "text": "Switch back",
    }
    assert (router.route("Control W") or {})["action"] == "prompt"
    assert (router.route("Switch back") or {})["action"] == "dismiss"


@pytest.mark.parametrize(
    "invalid",
    [
        "send",
        "autoSend",
        "autoOn",
        "discard",
        "keyChord",
        "selectThread",
        "row2",
        "row-1",
        "hideDetails",
        "back\nsend",
        "",
        TimeoutError(),
        httpx.ConnectError("offline"),
    ],
)
def test_fail_closed(invalid: str | Exception):
    router = Router(awake=True, hybrid=True, automatic=True)
    replies: list[dict[str, str]] = []
    bridge = Bridge(0, replies.append, T3Resolver(1234, router.help_message(), []))
    command = router.route("Return me to my last conversation")
    assert command and "token" not in command
    job = bridge.start(command)
    assert set(job) == {"action", "routing", "request"}
    with patch("dexter.intent.completion", side_effect=[invalid]):
        bridge.receive(
            {
                "request": job["request"],
                "document": "one",
                "context": CONTEXT,
                "rows": [asdict(r) for r in ROWS],
            }
        )
        assert bridge.worker
        bridge.worker.join(1)
    assert replies == [
        {
            "action": "draft",
            "fallback": "Routing unavailable.",
            "text": command["text"],
            "routing": "yes",
            "request": job["request"],
        }
    ]


def test_private_context_and_choices():
    router = Router(awake=True, hybrid=True)
    resolver = T3Resolver(
        1234, router.help_message(), [("previous chat please", "back")]
    )
    nav = Navigator(history=["b", "a"], cursor=1)
    command = router.route("Switch to the window navigation thread")
    assert command and command.get("intent") == "route"
    with patch("dexter.intent.completion", return_value="row0") as model:
        result = resolver.resolve(
            command, {**CONTEXT, "contents": "private"}, ROWS, nav
        )
    assert result["action"] == "notice" and nav.choices == ROWS
    payload = json.dumps(model.call_args.args[1])
    assert "private" not in payload and "previous chat please" in payload
    assert "recent" in payload and "Window navigation" in payload
    with pytest.raises(ValueError):
        resolver.resolve(command, {**CONTEXT, "app": "other"}, ROWS, nav)
    with patch("dexter.intent.completion", return_value="back"):
        assert resolver.resolve({"text": "Switch back"}, CONTEXT, ROWS, nav) == {
            "action": "selectThread",
            "id": "b",
        }


def test_draft_and_cancellation():
    router = Router(awake=True, hybrid=True, automatic=True)
    resolver = T3Resolver(1234, router.help_message(), [])
    command = router.route("Can you show my changes")
    assert command and command.get("intent") == "route"
    with patch("dexter.intent.completion", return_value="draft"):
        reply = resolver.resolve(command, CONTEXT, ROWS, Navigator())
    assert reply == {
        "action": "draft",
        "text": command["text"],
    }
    gate = SilenceGate()
    gate.arm("", "pending")
    gate.resolved({**reply, "request": "old"})
    assert not gate.token
    assert gate.update(True) == {"action": "speech"}
    gate.resolved({**reply, "request": "pending"})
    assert not gate.token
    gate.arm("", "fresh")
    gate.resolved({**reply, "request": "fresh"})
    assert not gate.token and not gate.pending and gate.frames == 0


def test_examples(tmp_path: Path):
    path = tmp_path / "examples"
    assert not corrections(path)
    path.write_text('{"Show it":"send","Where was I":"back","id":"row0"}')
    assert corrections(path) == [("Where was I", "back")]
    for value in ("[1]", "null", "x" * 8193, "{"):
        path.write_text(value)
        assert not corrections(path)


def test_explicit_title_beats_model_guess():
    router = Router(awake=True, hybrid=True)
    rows = [ROWS[0], Row("v", "Voice control", "", "", "", False)]
    nav = Navigator()
    with patch("dexter.intent.completion", return_value="row0"):
        answer = T3Resolver(1234, router.help_message(), []).resolve(
            {"text": "Could you bring up the voice control conversation for me"},
            CONTEXT,
            rows,
            nav,
        )
    assert answer["action"] == "notice" and nav.choices == rows[1:]


def test_quoted_action_and_manual_port(tmp_path: Path):
    from dexter import __main__ as cli

    assert Router(awake=True, hybrid=True).route('"Send it"') == {
        "action": "draft",
        "text": '"Send it"',
    }
    (tmp_path / "use-claude").touch()
    (tmp_path / "intent-port").write_text("invalid")
    with (
        patch.object(cli, "CONFIG", tmp_path),
        patch.object(cli.sys, "stdin", ["Hey Dexter", "Switch back"]),
        patch("dexter.claude.classifier") as remote,
        patch("builtins.print") as output,
    ):
        cli.main(["simulate"])
        remote.assert_not_called()
        assert output.call_args.args[0]["intent"] == "route"


def test_automatic_requires_clear_dictation():
    router = Router(awake=True, hybrid=True, automatic=True)
    for text in [
        "I need to see my T3 sidebar again",
        "Could you tuck away the details pane for me?",
        "Do I owe any of the agents a reply?",
        "Get the list of threads out of my way please",
    ]:
        command = router.route(text)
        assert command and command.get("intent") == "route" and "token" not in command
    for text in ["Wouldn't mind seeing the sidebar again", "My chats back please"]:
        assert router.route(text) == {"action": "draft", "text": text, "manual": "yes"}
    for text in ["Add a button to show thread details", "We are ready to proceed"]:
        assert (router.route(text) or {}).get("token")
    assert "closeHelp" not in eligible("Dismiss the phrase list", False)
    assert "closeHelp" in eligible("Dismiss the phrase list", True)
    for verb in ["See", "Display", "Bring back"]:
        labels = eligible(verb + " my list of threads", False)
        assert "showSidebar" in labels
        assert not {"toggleSidebar", "hideSidebar"}.intersection(labels)


def test_busy_and_invalid_context():
    from threading import Thread

    replies: list[dict[str, str]] = []
    bridge = Bridge(0, replies.append)
    bridge.worker = Thread()
    with patch.object(bridge.worker, "is_alive", return_value=True):
        for context in (CONTEXT, {**CONTEXT, "app": "other"}, {}):
            job = bridge.start({"intent": "route", "text": "Switch back"})
            bridge.receive(
                {
                    "request": job["request"],
                    "document": "one",
                    "context": context,
                    "rows": [],
                }
            )
    assert (
        replies[0]["action"] == "draft" and replies[0]["fallback"] == "Resolver busy."
    )
    assert "token" not in replies[0]
    assert [r["action"] for r in replies[1:]] == ["notice", "notice"]


def test_observe_manual_navigation_before_inference():
    nav = Navigator(history=["b"], cursor=0)
    with patch("dexter.intent.completion", return_value="back") as model:
        answer = T3Resolver(1234, {}, []).resolve(
            {"text": "Switch back"}, CONTEXT, ROWS, nav
        )
    state = json.loads(model.call_args.args[1]["messages"][1]["content"].split("\n")[0])
    assert state["recent"] == [ROWS[1].name, ROWS[0].name]
    assert answer == {"action": "selectThread", "id": "b"}


@pytest.mark.parametrize(
    "text",
    [
        "Is there a reason the threads have all stopped?",
        "Can you tell me how the back command works?",
        "I want to see the sidebar when I start Chrome next time",
        "Show the details panel after restarting",
        "Restore my sidebar if I switch projects",
        "What caused that chat to close?",
        "Is there an explanation for the hidden panels?",
        "Go back to the previous design",
        "Move the blocking operation to a separate thread",
    ],
)
def test_discussion_is_manual_even_with_action_words(text: str):
    router = Router(awake=True, hybrid=True, automatic=True)
    assert router.route(text) == {"action": "draft", "text": text, "manual": "yes"}


@pytest.mark.parametrize(
    "text",
    [
        "Go back to the previous implementation of the cache",
        "Please return to the original parser",
        "Could you revert to the earlier schema?",
    ],
)
def test_software_rollback_is_coding_dictation(text: str):
    router = Router(awake=True, hybrid=True, automatic=True)
    draft = router.route(text)
    assert draft and draft["action"] == "draft" and draft["text"] == text
    assert draft.get("token")
    assert "back" not in eligible(text, False)


def test_history_vs_named_target_and_restore():
    router = Router(awake=True, hybrid=True, automatic=True)
    for text in ("Go back to where I was", "Take me back to the last chat"):
        assert "back" in eligible(text, False)
        assert (router.route(text) or {}).get("intent") == "route"
    assert "token" not in (
        router.route("Go back to the previous parser conversation") or {}
    )
    restore = "Could you restore the sidebar for me?"
    assert (router.route(restore) or {}).get("intent") == "route"
    assert eligible(restore, False) == ["draft", "showSidebar"]
    assert eligible("Bring the details back", False) == ["draft", "showDetails"]
    assert "working" in eligible("Show which agents are busy in the sidebar", False)
