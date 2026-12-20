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
