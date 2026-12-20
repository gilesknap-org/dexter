from dexter.router import Router


def test_sleep():
    router = Router()
    assert router.route("Send it") is None
    assert router.route("Hey, Dexter!") == {"action": "wake"}
    assert router.route("Next thread.") == {"action": "next"}
    assert router.route("Dexter go to sleep") == {"action": "sleep"}
    assert router.route("Scroll down") is None


def test_prompt_is_literal():
    router = Router(awake=True)
    for text in (
        "Ask Claude to scroll down.",
        "Send it after the tests pass",
        "Approve the request",
        "Open a terminal",
    ):
        assert router.route(text) == {"action": "draft", "text": text}
    assert router.route("Send it.") == {"action": "send"}


def test_hints():
    router = Router(awake=True)
    assert router.route("Click Delta Foxtrot.") == {"action": "click", "text": "df"}
    assert router.route("Click delete") == {"action": "unknown"}


def test_custom():
    router = Router("Hey Juno", "Goodbye")
    assert router.route("Hey Dexter") is None
    assert router.route("Hey Juno")
    assert router.route("Goodbye") == {"action": "sleep"}


def test_local_paths_never_call_claude():
    def unexpected(text: str) -> str:
        raise AssertionError(text)

    router = Router(classify=unexpected)
    assert router.route("Could you scroll down") is None
    for phrase in (
        "Hey Dexter",
        "Scroll down",
        "Send it",
        "Click Delta Foxtrot",
        "Please review the thread",
        "Dexter go to sleep",
    ):
        assert router.route(phrase)


def test_short_navigation_only():
    router = Router(awake=True, classify=lambda _: "previous")
    assert router.route("Could you switch to the previous thread?") == {
        "action": "previous"
    }
    assert router.route("Ask Claude to switch tabs") == {
        "action": "draft",
        "text": "Ask Claude to switch tabs",
    }
    for forbidden in ("send", "discard", "click", "draft"):
        router.classify = lambda _, value=forbidden: value
        text = "Please scroll down"
        assert router.route(text) == {"action": "draft", "text": text}


def test_wake_with_navigation_only():
    router = Router()
    assert router.route("Hey Dexter, send it") is None
    assert router.route("Hey Dexter discard draft") is None
    assert router.route("Hey Dexter, scroll up.") == {"action": "up"}
    assert router.awake
    assert router.route("Hey Dexter scroll down") == {"action": "down"}


def test_send_aliases_require_a_separate_utterance():
    for phrase in ("Hit Enter.", "Press enter", "Send prompt!", "Send the prompt"):
        router = Router()
        assert router.route(phrase) is None
        assert router.route(f"Hey Dexter, {phrase}") is None
        router.route("Hey Dexter")
        prompt = f"Explain what happens when I {phrase}"
        assert router.route(prompt) == {"action": "draft", "text": prompt}
        assert router.route(phrase) == {"action": "send"}
