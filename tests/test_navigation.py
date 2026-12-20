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
        command("Take me back to the one about microphone latency")["target"]
        == "about microphone latency"
    )
    assert Router().route("new thread") is None


def test_context():
    nav = Navigator()
    rows = [A, B, C]
    assert (
        nav.resolve(command("Switch to the Speech thread"), rows)["action"] == "notice"
    )
    assert nav.resolve(command("Choose thread two"), rows)["id"] == "3"
    assert nav.resolve(command("Switch to thread Speech in Dexter"), rows)["id"] == "2"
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
    assert "resolve" in replies[1]["text"]
    assert len(replies) == 2


@pytest.mark.parametrize(
    "phrase",
    [
        "choose thread one",
        "go back",
        "show sidebar",
        "new thread",
        "switch to thread Speech",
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
    answer = nav.resolve(command("Switch to the Speech thread"), [A, B, C])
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
