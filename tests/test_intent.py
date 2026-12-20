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
CONTEXT = {
    "app": "T3",
    "sidebar": True,
    "rightPanel": None,
    "details": False,
    "help": False,
    "draft": True,
}


@pytest.mark.parametrize(
    ("text", "target"),
    [
        ("Reveal the side panel on the left", "showSidebar"),
        ("Tuck the sidebar on the right away", "hideRightPanel"),
        ("Reveal the left-hand side pane", "showSidebar"),
        ("Reveal the lefthand side panel", "showSidebar"),
        ("Reveal the righthand sidebar", "showRightPanel"),
        ("Restore the left hand sidepanel", "showSidebar"),
        ("Reveal the right hand side bar", "showRightPanel"),
        ("Restore the left side panel", "showSidebar"),
        ("Reveal the left-hand side panel", "showSidebar"),
        ("Tuck the side bar away", "hideSidebar"),
        ("Reveal my right sidebar", "showRightPanel"),
        ("Get the side panel out of my way", "hideRightPanel"),
        ("Restore my sidepanel", "showRightPanel"),
        ("Please reveal the workspace panel", "showRightPanel"),
        ("Tuck the side pane away", "hideRightPanel"),
        ("Restore the details panel", "showDetails"),
    ],
)
def test_hybrid_panel_targets(text: str, target: str):
    command = Router(awake=True, hybrid=True).route(text)
    assert command and command.get("intent") == "route"
    assert eligible(text, False) == ["draft", target]
    with patch("dexter.intent.completion", return_value=target):
        resolver = T3Resolver(1234, {}, [])
        assert resolver.resolve(command, CONTEXT, ROWS, Navigator()) == {
            "action": target
        }


def test_mixed_panels_stay_dictation():
    assert eligible("Reveal the right hand thread list", False) == ["draft"]
    assert eligible("Restore the left panel on the right", False) == ["draft"]
    assert eligible("Restore the sidebar and the side panel", False) == ["draft"]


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
    assert "rightPanel" in payload
    with pytest.raises(ValueError):
        resolver.resolve(command, {**CONTEXT, "rightPanel": "true"}, ROWS, nav)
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
    assert gate.update(True) == {"action": "continuing", "request": "pending"}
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
def test_discussion_and_ambiguous_requests(text: str):
    router = Router(awake=True, hybrid=True, automatic=True)
    if text.startswith(("I want to see", "Show the details", "Restore my", "Go back")):
        assert router.route(text) == {"action": "draft", "text": text, "manual": "yes"}
    else:
        assert (router.route(text) or {}).get("token")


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


@pytest.mark.parametrize(
    "text",
    [
        "Where is the current configuration stored?",
        "What does the current function return?",
        "Who wrote this module?",
        "List the files in this directory",
        "Tell me what the current branch is",
        "Close the file handle before returning",
        "Restore the previous behaviour",
        "Go ahead and undo the last commit",
        "Bring back the old sidebar layout",
        "Show the sidebar code in app.tsx",
        "Display the list of threads in the log",
        "Get rid of the details in the error message",
        "Is the parser handling empty input correctly?",
    ],
)
def test_programming_objects_are_not_targets(text: str):
    assert eligible(text, False) == ["draft"]
    action = Router(awake=True, hybrid=True, automatic=True).route(text)
    assert (
        action
        and action["action"] == "draft"
        and action.get("token")
        and action.get("sentence") == "yes"
    )


def test_status_scope_and_destination():
    assert eligible("Which of the conversations are busy right now?", False) == [
        "draft",
        "working",
    ]
    assert eligible("Is this conversation waiting for me?", False) == [
        "draft",
        "current",
    ]
    text = "Let me see this thread's details"
    assert (Router(awake=True, hybrid=True).route(text) or {}).get("intent") == "route"
    assert eligible(text, False) == ["draft", "showDetails"]


@pytest.mark.parametrize(
    "second",
    [
        "Please check the tests too.",
        "Is this conversation busy?",
        "Wait",
        "Cancel",
        "Discard draft",
        "Control W",
    ],
)
def test_delayed_classification(second: str):
    from threading import Event

    router = Router(awake=True, hybrid=True, automatic=True)
    gate = SilenceGate()
    replies: list[dict[str, str]] = []

    def reply(message: dict[str, str]):
        if gate.resolved(message):
            replies.append(message)

    bridge = Bridge(0, reply, T3Resolver(1234, {}, []))
    text = "Can you bring up the sidebar again?"
    first = router.route(text)
    assert first and first["intent"] == "route"
    request = bridge.start(first)["request"]
    gate.arm("", request, text)
    started, release = Event(), Event()

    async def delayed(*args: object) -> str:
        started.set()
        assert release.wait(3)
        return "showSidebar"

    with patch("dexter.intent.completion", delayed):
        bridge.receive(
            {"request": request, "document": "doc", "context": CONTEXT, "rows": []}
        )
        assert started.wait(2)
        assert gate.update(True) == {"action": "continuing", "request": request}
        assert gate.update(True) is None
        action = router.route(second)
        assert action
        joined = gate.continuation(action)
        if action["action"] == "draft" or action.get("intent") == "route":
            assert joined == {
                "action": "draft",
                "request": request,
                "text": text + " " + second,
                "routing": "yes",
                "joined": "yes",
            }
        else:
            assert joined == action
        gate.arm(joined.get("token", ""))
        release.set()
        assert bridge.worker
        bridge.worker.join(2)
    assert not replies and not gate.token
    gate.arm("", "new", "Next question")
    assert not gate.resolved({"request": request})
    assert gate.pending == "new"


def test_bad_sidebar_uses_manual_fallback_only():
    replies: list[dict[str, str]] = []
    bridge = Bridge(0, replies.append, T3Resolver(1234, {}, []))
    request = bridge.start({"intent": "route", "text": "Is this chat busy?"})["request"]
    bridge.receive(
        {
            "request": request,
            "document": "doc",
            "context": CONTEXT,
            "unavailable": True,
            "rows": [],
        }
    )
    assert replies[0]["action"] == "draft" and "token" not in replies[0]
    assert not bridge.worker


def test_failed_inspection_releases_only_its_own_speech():
    gate = SilenceGate()
    bridge = Bridge(0, lambda _: pytest.fail("unexpected reply"), abandon=gate.abandon)
    job = bridge.start({"intent": "route", "text": "Old question"})
    gate.arm("", job["request"], "Old question")
    bridge.receive({"request": job["request"], "abandoned": True})
    assert not bridge.pending and not gate.pending and not gate.original
    assert gate.update(True) is None
    fresh = {"action": "draft", "text": "New sentence", "token": "unsafe"}
    assert gate.continuation(fresh) == {
        "action": "draft",
        "text": "New sentence",
        "manual": "yes",
    }
    new = bridge.start({"intent": "route", "text": "Another question"})
    gate.arm("", new["request"], "Another question")
    bridge.receive({"request": job["request"], "abandoned": True})
    assert not gate.resolved(job)
    assert gate.pending == bridge.pending["request"] == new["request"]
    assert gate.resolved(new)


@pytest.mark.parametrize("noise", [False, True])
def test_expiry_without_transcript(noise: bool):
    gate = SilenceGate()
    with patch("dexter.speech.time.monotonic", return_value=100) as clock:
        gate.arm("", "old", "First sentence")
        deadline = 106
        if noise:
            clock.return_value = 102
            assert gate.update(True) == {"action": "continuing", "request": "old"}
            deadline = 137
        clock.return_value = deadline - 0.01
        assert gate.update(False) is None
        assert gate.pending == "old"
        clock.return_value = deadline
        assert gate.update(False) is None
        assert not gate.pending and not gate.original and not gate.interrupted
        assert not gate.resolved({"request": "old"})
        clock.return_value = 500
        assert gate.update(True) is None
        assert gate.continuation(
            {"action": "draft", "token": "auto", "text": "Fresh"}
        ) == {"action": "draft", "manual": "yes", "text": "Fresh"}


def test_deadline_rechecked_without_audio_updates():
    gate = SilenceGate()
    with patch("dexter.speech.time.monotonic", return_value=100) as clock:
        gate.arm("", "old", "Old question")
        clock.return_value = 200
        assert not gate.resolved({"request": "old"})
        gate.arm("", "next", "Next sentence")
        gate.update(True)
        clock.return_value = 240
        assert gate.continuation(
            {"action": "draft", "text": "Valid", "token": "late"}
        ) == {"action": "draft", "text": "Valid", "manual": "yes"}


def test_abandon_after_rows_received():
    gate = SilenceGate()
    bridge = Bridge(0, lambda _: None, abandon=gate.abandon)
    request = bridge.start({"intent": "route", "text": "First"})["request"]
    gate.arm("", request, "First")
    bridge.receive(
        {
            "request": request,
            "document": "doc",
            "context": CONTEXT,
            "unavailable": True,
            "rows": [],
        }
    )
    assert not bridge.pending
    gate.update(True)
    bridge.receive({"request": request, "abandoned": True})
    assert not gate.pending and not gate.original
    assert not gate.resolved({"request": request})


@pytest.mark.parametrize(
    "text",
    [
        "I want to close the sidebar because it is in the way",
        "Let's close the sidebar because it is in the way",
        "I'd like to switch threads because this one is stuck",
        "I need to go back to the last thread because I forgot something",
        "Take me to the router thread because I need to check",
        "Bring up the sidebar because I need it",
        "Move to the next thread because this one is done",
        "Return to the previous thread because I need it",
        "Take me back because I clicked the wrong thread",
        "Close the sidebar because it is in the way",
        "Discard the draft because it is wrong",
        "Close this thread, the reason is it is done",
        "Could you please hide the panel because it blocks the editor",
    ],
)
def test_explanations_do_not_authorize_control_requests(text: str):
    router = Router(awake=True, hybrid=True, automatic=True)
    assert router.route(text) == {"action": "draft", "text": text, "manual": "yes"}


def test_clear_without_a_menu_does_not_arm_sending():
    router = Router(awake=True, hybrid=True, automatic=True)
    assert router.route("Clear") == {
        "action": "draft",
        "text": "Clear",
        "filterFile": "",
        "filterSlug": "",
    }


@pytest.mark.parametrize(
    "text",
    [
        "Okay, now close the left sidebar.",
        "Alright, switch to the other thread.",
        "So go back to the previous thread.",
        "Now open the diff panel.",
        "Right, hide the sidebar for now.",
        "Hey, could you close the sidebar because it is in the way?",
        "Actually, just switch threads because this one is stuck.",
        "And then please discard the draft because it is wrong.",
        "Well, could you move to the next thread because this one is done?",
    ],
)
def test_filler_prefixed_controls_are_held(text: str):
    router = Router(awake=True, hybrid=True, automatic=True)
    assert router.route(text) == {"action": "draft", "text": text, "manual": "yes"}
