import json
from dataclasses import asdict
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest

from dexter.intent import T3Resolver, corrections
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
    assert command and "token" in command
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
    assert replies[0]["action"] == "notice" and "token" not in replies[0]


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
        "token": command["token"],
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
    assert gate.token == reply["token"] and gate.frames == 0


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
