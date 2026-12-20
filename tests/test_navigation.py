import asyncio
from dataclasses import asdict, replace
from unittest.mock import patch

import httpx
import pytest

from dexter.navigation import Bridge, Navigator, Row, infer, parse
from dexter.router import Router

A = Row("1", "Release", "Dexter", "Working", "now", True)
B = Row("2", "Speech", "Dexter", "Input", "2m", False)
C = Row("3", "Speech", "Audio", "Done", "1h", False)


def command(text: str) -> dict[str, str]:
    result = Router(awake=True).route(text)
    assert result
    return result


def test_router():
    assert command("Can you hide the thread details?") == {"action": "hideDetails"}
    assert command("Show the side bar") == {"action": "showSidebar"}
    assert command("New thread") == {"action": "newThread"}
    for prompt in (
        "Show me the code in the current thread",
        "Show me the thread implementation",
        "Implement a sidebar toggle",
        "Review the previous thread",
        "Show me the code for thread creation",
        "Change the thread details component",
    ):
        assert command(prompt) == {"action": "draft", "text": prompt}
    assert (
        command("Take me back to the thread about microphone latency")["target"]
        == "about microphone latency"
    )
    assert Router().route("new thread") is None


@pytest.mark.parametrize(
    ("phrase", "action"),
    [
        ("Could you please open the side panel for me?", "showRightPanel"),
        ("Show me my thread list, please.", "showSidebar"),
        ("Open the left hand sidepanel", "showSidebar"),
        ("Show the left-hand side pane", "showSidebar"),
        ("Open the side panel on the left", "showSidebar"),
        ("Close the sidebar on the right", "hideRightPanel"),
        ("Show the lefthand side panel", "showSidebar"),
        ("Close the righthand sidebar", "hideRightPanel"),
        ("Show the right hand side bar", "showRightPanel"),
        ("Close the left-hand panel", "hideSidebar"),
        ("Collapse the sidebar", "hideSidebar"),
        ("Toggle the side pane", "toggleRightPanel"),
        ("Would you bring up the thread details panel?", "showDetails"),
        ("Expand the right sidebar", "showRightPanel"),
        ("Close the right side panel please", "hideRightPanel"),
        ("Open the sidepanel", "showRightPanel"),
        ("Hide the workspace panel", "hideRightPanel"),
        ("Show the right panel", "showRightPanel"),
        ("Toggle the left side pane", "toggleSidebar"),
        ("Show the left side panel", "showSidebar"),
        ("Toggle my details pane", "toggleDetails"),
    ],
)
def test_panel_commands(phrase: str, action: str):
    assert command(phrase) == {"action": action}
    assert Router(awake=True, hybrid=True).route(phrase) == {"action": action}
    assert Router().route(phrase) is None
    assert command("Dictate literally " + phrase) == {"action": "draft", "text": phrase}


@pytest.mark.parametrize(
    "phrase",
    [
        "Don't close the side panel",
        "Open the side panel component",
        "Open the workspace panel component",
        "Please show me the thread list in the docs",
        "Hide the right panel and send it",
        "Toggle the panel",
        "Show me the details",
        "Open the details",
        "Expand the details",
        "Close the details",
        "Show my details",
        "Close the thread",
    ],
)
def test_panel_dictation(phrase: str):
    assert command(phrase) == {"action": "draft", "text": phrase}


@pytest.mark.parametrize(
    "phrase",
    [
        "Show me the details",
        "Could you open the details for me?",
        "Do not close the side panel",
        "Open the thread list component",
        "Open the side panel component",
        "Open the workspace panel component",
        "Hide the right side panel and send it",
        "Show the thread details panel in the docs",
    ],
)
@pytest.mark.parametrize("hybrid", [False, True])
def test_panel_prose_stays_out_of_title_search_and_classification(
    phrase: str, hybrid: bool
):
    router = Router(awake=True, hybrid=hybrid)
    assert router.route(phrase) == {"action": "draft", "text": phrase}


def test_context():
    nav = Navigator()
    rows = [A, B, C]
    answer = nav.resolve(command("Switch to the Speech T3 thread"), rows)
    assert answer["action"] == "notice"
    assert answer["text"].splitlines()[1:] == [
        "1. Speech in Dexter",
        "2. Speech in Audio",
    ]
    assert nav.resolve(command("Choose thread two"), rows)["id"] == "3"
    assert (
        nav.resolve(command("Switch to thread named Speech in Dexter"), rows)["id"]
        == "2"
    )
    assert nav.resolve(command("Most recent thread"), rows)["id"] == "2"
    other = [replace(A, current=False), replace(B, current=True), C]
    assert nav.resolve(command("Go back"), other)["id"] == "1"
    assert nav.resolve(command("Go forward"), rows)["id"] == "2"
    assert "Working" in nav.resolve(command("Is this thread busy?"), rows)["text"]
    assert "Release" in nav.resolve(command("Which threads are busy?"), rows)["text"]
    assert (
        "Speech in Dexter"
        in nav.resolve(command("Which threads need input?"), rows)["text"]
    )


def test_stale_choices():
    nav = Navigator()
    assert (
        "choose"
        in nav.resolve(command("Most recent thread"), [A, B, replace(C, age="2m")])[
            "text"
        ]
    )
    assert nav.resolve(command("Choose thread two"), [A, B])["action"] == "notice"
    with pytest.raises(ValueError):
        parse([asdict(A), asdict(A)])
    with pytest.raises(ValueError):
        parse([{**asdict(A), "current": "yes"}])


@pytest.mark.parametrize(
    "content", ["[true]", "[9]", "[-1]", "[0,0]", '["send"]', "{}", "[1]"]
)
def test_loopback(content: str):
    def respond(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == "http://127.0.0.1:8091/v1/chat/completions"
        return httpx.Response(
            200,
            json={
                "choices": [{"finish_reason": "stop", "message": {"content": content}}]
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(respond))
    with patch("dexter.navigation.httpx.AsyncClient", return_value=client) as factory:
        assert asyncio.run(infer(8091, "voice", [A, B])) == (
            [B] if content == "[1]" else []
        )
        factory.assert_called_once_with(trust_env=False, timeout=3)


def test_bridge():
    replies: list[dict[str, str]] = []
    bridge = Bridge(8091, replies.append)
    for result in ([B], TimeoutError()):
        job = bridge.start(command("Take me to the thread about microphones"))
        data = {
            "request": job["request"],
            "document": "doc",
            "rows": [asdict(A), asdict(B)],
        }
        with patch("dexter.navigation.infer", side_effect=[result]):
            bridge.receive(data)
            assert bridge.worker
            bridge.worker.join(1)
            bridge.receive(data)
        assert replies[-1]["action"] == "notice"
        assert replies[-1]["request"] == job["request"]
    assert "choose" in replies[0]["text"]
    assert replies[1]["choices"] == "yes"
    assert len(replies) == 2


@pytest.mark.parametrize(
    "phrase",
    [
        "choose thread one",
        "go back",
        "show sidebar",
        "new thread",
        "switch to thread named Speech",
    ],
)
def test_shortcut_takes_precedence(phrase: str):
    router = Router(awake=True, automatic=True)
    prompt = router.route("control w")
    assert prompt
    token = prompt["request"]
    router.shortcuts.receive("shown:" + token)
    assert router.route(phrase) == {"action": "dismiss", "request": token}
    assert router.shortcuts.receive("approve:" + token) is None
    assert router.route(phrase) == command(phrase)


def test_confirmation_is_not_a_thread_choice():
    router = Router(awake=True, automatic=True)
    nav = Navigator()
    answer = nav.resolve(command("Switch to the Speech T3 thread"), [A, B, C])
    assert "choose" in answer["text"]
    assert router.route("Confirm") == {"action": "dismiss"}
    prompt = router.route("control w")
    assert prompt
    token = prompt["request"]
    router.shortcuts.receive("shown:" + token)
    assert router.route("Confirm") == {"action": "confirm", "request": token}


def test_navigation_help():
    import json

    groups = json.loads(Router().help_message()["text"])
    phrases = [p for row in groups["T3 navigation"] for p in row]
    for phrase in (
        "new thread",
        "go back",
        "toggle sidebar",
        "show details",
        "which threads are busy",
        "Choose thread one",
    ):
        assert phrase in phrases


@pytest.mark.parametrize(
    "text",
    [
        "Switch to thread local storage",
        "Go back to thread safety",
        "Switch to the main thread.",
        "Take me to the worker thread",
        "Jump to the UI thread",
        "Bring up the render thread",
        "What is running?",
        "What's running?",
        "Show me the one where the tests fail",
    ],
)
def test_ambiguous_phrases_stay_local(text: str):
    def unexpected(_: str) -> str:
        raise AssertionError("remote classification")

    router = Router(awake=True, classify=unexpected)
    assert router.route(text) == {"action": "draft", "text": text}


def test_explicit_context():
    for phrase in ("Open new thread", "Please open a new thread"):
        assert command(phrase) == {"action": "newThread"}
    for phrase in (
        "Switch to the main T3 thread",
        "Switch to the T3 main thread",
        "Switch to the thread called main",
    ):
        assert command(phrase)["target"] == "main"
    assert command("What is running in T3?")["intent"] == "working"
    assert command("Switch to the previous thread") == {"action": "previous"}


def test_literal_dictation():
    def unexpected(_: str) -> str:
        raise AssertionError("remote classification")

    router = Router(awake=True, automatic=True, classify=unexpected)
    for text in (
        "Send it!",
        "Control W",
        "Switch to thread called Speech",
        "Please scroll down",
        "Confirm",
        "Dexter, go to sleep.",
    ):
        assert router.route("Dictate literally, " + text) == {
            "action": "draft",
            "text": text,
        }
    assert not Router().route("Dictate literally send it")
    prompt = router.route("control w")
    assert prompt
    token = prompt["request"]
    router.shortcuts.receive("shown:" + token)
    assert router.route("Dictate literally Confirm") == {
        "action": "dismiss",
        "request": token,
    }
    assert router.shortcuts.receive("approve:" + token) is None


@pytest.mark.parametrize("prefix", ["about", "where", "working on"])
def test_descriptions_require_confirmation(prefix: str):
    nav = Navigator()
    result = nav.resolve(command(f"Take me to the thread {prefix} Speech"), [A, B])
    assert "choose" in result["text"] and "Speech in Dexter" in result["text"]
    assert nav.resolve(command("Choose thread one"), [A, B])["id"] == B.id
    with patch("dexter.navigation.infer", return_value=[B]) as model:
        nav.port = 8091
        result = nav.resolve(command(f"Take me to the thread {prefix} voice"), [A, B])
        model.assert_awaited_once_with(8091, f"{prefix} voice", [A, B])
        assert result["action"] == "notice"


def test_empty_history_and_recency():
    nav = Navigator()
    for direction in ("back", "forward"):
        result = nav.resolve(command(f"Go {direction}"), [A, B])
        assert f"No {direction} history" in result["text"]
    bridge = Bridge(0, lambda _: None)
    assert bridge.start(command("Most recent thread"))["recent"] == "yes"
    assert "recent" not in bridge.start(command("Switch to thread named Speech"))


@pytest.mark.parametrize(
    ("phrase", "expected"),
    [
        ("Okay, could you please take me to the next T three thread, thanks?", "next"),
        ("Dexter, switch to the previous tab please", "prevTab"),
        ("Please scroll down", "down"),
        ("Open the sidebar please", "showSidebar"),
        ("Please switch to the next thred", "next"),
        ("Previus tab", "prevTab"),
        ("Show the sidebr", "showSidebar"),
    ],
)
def test_conversational_navigation(phrase: str, expected: str):
    def unexpected(_: str) -> str:
        raise AssertionError("remote classification")

    router = Router(awake=True, automatic=True, classify=unexpected)
    assert router.route(phrase) == {"action": expected}


def test_unmarked_title_and_local_suggestions():
    nav = Navigator(port=8091)
    row = replace(B, title="Dexter PR Manager")
    exact = command("Switch to Thread Dexter PR Manager")
    assert exact == {
        "action": "inspect",
        "intent": "find",
        "target": "dexter pr manager",
        "title_search": "yes",
    }
    assert nav.resolve(exact, [A, row]) == {"action": "selectThread", "id": "2"}
    with patch("dexter.navigation.infer") as model:
        typo = command("Could you jump to the thread Dexter PR Managr please?")
        answer = nav.resolve(typo, [A, row])
        model.assert_not_called()
    assert answer["action"] == "notice"
    assert "choose thread" in answer["text"] and row.title in answer["text"]
    assert nav.resolve(command("choose thread one"), [A, row])["id"] == row.id


@pytest.mark.parametrize(
    "phrase",
    [
        "Please switch to thread",
        "Please switch to thred Dexter PR Manager",
        "Show me the thread named",
        "Switch to the thread called",
        "Please switch to a different tab",
        "Please choose thread seven",
        "Switch to the next thread or previous thread",
        "Switch to thread named " + "long " * 40,
    ],
)
def test_attempts_never_become_prompts(phrase: str):
    router = Router(awake=True, automatic=True)
    reply = router.route(phrase)
    assert reply and reply["action"] == "feedback" and "token" not in reply
    assert "Dictate literally" in reply["text"]


def test_similar_actions_need_a_margin():
    from dexter.navigation import SAFE, rank

    assert len({name for _, name in rank("show the sidebr")}) == len(SAFE)
    with patch.dict(SAFE, {"hideSidebar": ("show the sideba",)}):
        assert command("show the sidebr")["action"] == "feedback"


@pytest.mark.parametrize(
    "phrase",
    [
        "Please send it",
        "Discard drafft",
        "Please press enter",
        "Please control W",
        "Please open palette settings",
        "Please enable auto send",
        "Please select that",
        "Show lines",
        "Previous tag",
        "Switch to the previous tag",
        "Show me the code for the next tab",
        "Implement switch to thread Dexter PR Manager",
        "Please switch to thread local storage for caching",
    ],
)
def test_conversation_does_not_expand_sensitive_controls(phrase: str):
    assert command(phrase) == {"action": "draft", "text": phrase}


def test_switch_thread_to_transcribed_as_two():
    for phrase in (
        "Switch thread to Dexter PR Manager",
        "Switch thread Two. Dexter PR Manager.",
    ):
        assert command(phrase) == command("Switch to thread Dexter PR Manager")
    assert command("Switch thread two")["action"] == "feedback"


@pytest.mark.parametrize(
    "phrase",
    [
        "Another thread is holding the lock, can you check why?",
        "Move the tabs into a separate component.",
        "Different tabs show stale data after reload.",
        "Previous threads should be archived automatically.",
        "Latest tab in the list is not highlighted.",
        "Choose the threads with failing tests and summarise them.",
        "Switch tabs to spaces in the Makefile.",
        "Switch the threads so the UI is not blocked.",
        "Move to a background thread.",
        "Go to a separate thread.",
    ],
)
def test_navigation_prefix_does_not_consume_prose(phrase: str):
    assert command(phrase) == {"action": "draft", "text": phrase}


def test_possible_tag_or_tab_is_held_verbatim():
    router = Router(awake=True, automatic=True)
    phrase = "Go to previous tag."
    assert router.route(phrase) == {"action": "draft", "text": phrase}


@pytest.mark.parametrize(
    "phrase",
    [
        "Go to the thread handling code and add logging.",
        "Go to thread creation in main.py and refactor it.",
        "Switch to thread-based concurrency in the scanner.",
        "Move to thread per request model in the server.",
        "Switch to thread local variables in the parser.",
        "Go to the thread's run method and add a lock.",
        "Open thread dump file.",
        "Switch to tabs instead of spaces.",
        "Move to tabs for indentation.",
        "Switch to threads instead of processes for the downloader.",
        "Move to threads for the worker pool.",
        "Open the threads view and check the counts.",
        "Open tab handling code and add logging.",
        "Please switch to the Release thread",
        "Move to the GPU thread.",
        "Switch to the IO thread.",
        "Go to the event loop thread.",
        "Switch to a dedicated thread.",
        "Move to Python thread.",
    ],
)
def test_ambiguous_movement_preserves_text_without_sending(phrase: str):
    def unexpected(_: str) -> str:
        raise AssertionError("remote classification")

    router = Router(awake=True, automatic=True, classify=unexpected)
    assert router.route(phrase) == {"action": "draft", "text": phrase}


def test_explicit_title_bypasses_prose_guard():
    title = "thread dump and logging in the scanner"
    assert command("Switch to thread named " + title)["target"] == title
    assert command("Go to the T3 thread " + title)["target"] == title


@pytest.mark.parametrize(
    "phrase", ["Last thread", "Go to the last thread", "Switch to the last T3 thread"]
)
def test_last_thread_requires_disambiguation(phrase: str):
    result = command(phrase)
    assert result["action"] == "feedback"
    assert "Go back" in result["text"] and "Latest thread" in result["text"]
    assert command("Go back") == {"action": "inspect", "intent": "back"}
    assert command("Latest thread") == {"action": "inspect", "intent": "recent"}


@pytest.mark.parametrize("heard", ["Quen", "Quinn", "Queen", "When"])
def test_misheard_model_name(heard: str):
    nav = Navigator(port=8091)
    qwen = replace(B, title="Qwen model")
    rows = [A, replace(C, title="Other model"), qwen]
    with patch("dexter.navigation.infer") as model:
        answer = nav.resolve(command(f"Switch to thread {heard} model"), rows)
        model.assert_not_called()
    assert answer["action"] == "notice"
    assert "1. Qwen model in Dexter" in answer["text"]
    assert nav.resolve(command("choose thread one"), rows)["id"] == qwen.id
    assert nav.resolve(command("Switch to thread Qwen model"), rows)["id"] == qwen.id


def test_weak_matches_are_bounded_and_never_auto_selected():
    rows = [replace(B, id=str(i), title=f"Model {i}") for i in range(8)]
    nav = Navigator()
    result = nav.resolve(command("Switch to thread zzz"), rows)
    assert result["action"] == "notice"
    assert len(nav.choices) == 5
    assert nav.resolve(command("choose thread five"), rows)["id"] == "4"
