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
        text = "Please scroll a bit further down"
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


def test_automatic_is_opt_in_and_survives_sleep():
    r = Router(awake=True)
    text = "Please investigate the failing tests."
    assert "token" not in (r.route(text) or {})
    assert r.route("Enable automatic sending") == {"action": "autoOn"}
    assert "token" in (r.route(text) or {})
    for partial in ("Can you look at the", "Please investigate this and.", "Well..."):
        assert "token" not in (r.route(partial) or {})
    assert r.route("Wait") == {"action": "hold"}
    r.route(r.sleep)
    assert r.route(text) is None
    r.route(r.wake)
    assert "token" in (r.route(text) or {})
    r.route("Disable automatic sending")
    assert not r.automatic


def test_silence_requires_new_audio_and_speech_cancels():
    from unittest.mock import patch

    from dexter.speech import SilenceGate

    gate = SilenceGate()
    with patch("dexter.speech.time.monotonic", return_value=0) as clock:
        gate.arm("one")
        clock.return_value = 2
        # 62 blocks of 512 samples fall just short of 32,000 quiet samples.
        for _ in range(62):
            assert gate.update(False) is None
        assert gate.update(False) == {"action": "autoSend", "token": "one"}
        assert gate.update(False) is None

        gate.arm("two")
        clock.return_value = 3.999
        for _ in range(63):
            assert gate.update(False) is None
        clock.return_value = 4
        assert gate.update(False) == {"action": "autoSend", "token": "two"}

        gate.arm("three")
        assert gate.update(True) == {"action": "speech"}
        clock.return_value = 6
        for _ in range(63):
            assert gate.update(False) is None


def test_auto_send_does_not_rely_on_transcriber_punctuation():
    router = Router(awake=True, automatic=True)
    prompt = "Tell me a joke about C programmers"
    for ending in ("", ".", "?"):
        draft = router.route(prompt + ending)
        assert draft and draft["token"] and draft["text"] == prompt + ending
    for fragment in ("Tell me a joke about", prompt + ",", prompt + "…"):
        assert "token" not in (router.route(fragment) or {})


def test_clipped_wake_requires_standalone_name():
    router = Router()
    for text in ("Tell me about Dexter", "Dexter send it", "Hit Enter", "Enter"):
        assert router.route(text) is None
    assert router.route("Dexter!") == {"action": "wake"}
    assert router.route("Dexter, go to sleep.") == {"action": "sleep"}
    custom = Router(wake="Hey Juno")
    assert custom.route("Dexter") is None
    assert custom.route("Juno") is None


def test_phrase_help_uses_live_vocabulary_and_never_arms_send():
    import json

    from dexter.router import GROUPS

    r = Router(wake="Hello Juno", sleep="Goodnight Juno", automatic=True)
    assert r.route("Show phrases") is None
    for phrase in ("Hello Juno, show phrases", "Phrase help", "What can I say?"):
        message = r.route(phrase)
        assert message and message["action"] == "help" and "token" not in message
        groups = json.loads(message["text"])
        assert groups["Listening"] == [["Hello Juno"], ["Goodnight Juno"]]
        for title, commands in GROUPS.items():
            for expected, aliases in commands.items():
                assert list(aliases) in groups[title]
                for alias in aliases:
                    assert (r.route(alias) or {})["action"] == expected
    assert (r.route("Explain how to show phrases") or {})["action"] == "draft"


def test_speech_interrupts_busy_wait_without_an_auto_send_token():
    from threading import Event

    from dexter.speech import SilenceGate

    busy = Event()
    gate = SilenceGate(busy)
    busy.set()
    assert gate.update(False) is None
    assert gate.update(True) == {"action": "speech"}
    assert not busy.is_set()
    assert gate.update(True) is None


def test_tab_key_is_distinct_from_browser_tabs_and_dictation():
    r = Router()
    assert r.route("Tab") is None
    r.route("Hey Dexter")
    assert r.route("Tab.") == {"action": "tabKey"}
    assert r.route("Next tab") == {"action": "nextTab"}
    assert r.route("Previous tab") == {"action": "prevTab"}
    prompt = "Explain what the tab key does"
    assert r.route(prompt) == {"action": "draft", "text": prompt}


def test_tab_completion_arms_silence_only_in_automatic_mode():
    r = Router(awake=True, automatic=True)
    first = r.route("Hit tab")
    second = r.route("Press tab")
    assert first and second and first["action"] == second["action"] == "tabKey"
    assert first["token"] != second["token"]
    r.route("Disable automatic sending")
    assert r.route("Hit tab") == {"action": "tabKey"}


def test_composer_queries_are_standalone_and_never_arm_sending():
    router = Router(automatic=True)
    assert router.route("at file router") is None
    router.awake = True
    for phrase, query in (
        ("At file router.", "@router"),
        (
            "at file src forward slash test underscore router dot pie",
            "@src/test_router.py",
        ),
        ("at file router dot py", "@router.py"),
        ("At file router.py.", "@router.py"),
        ("At file src/test_router.py.", "@src/test_router.py"),
        ("At file src/test_router dot pie", "@src/test_router.py"),
        ("dollar skill PR super cycle", "$pr-super-cycle"),
        ("slash skill PR super cycle", "/pr-super-cycle"),
        ("slash plan", "/plan"),
    ):
        assert router.route(phrase) == {"action": "composer", "text": query}
    assert router.route("Skill PR super cycle") == {
        "action": "skill",
        "text": "pr-super-cycle",
    }
    for phrase in ("look at file router", "a skill for this", "say slash plan"):
        assert (router.route(phrase) or {})["action"] == "draft"


def test_menu_controls_retain_dictation_fallback():
    router = Router(awake=True)
    for phrase, option in (
        ("Next.", "next"),
        ("previous", "previous"),
        ("next option", "next"),
        ("previous option", "previous"),
        ("choose two", "2"),
        ("choose 3", "3"),
    ):
        assert router.route(phrase) == {
            "action": "draft",
            "text": phrase,
            "option": option,
        }
    assert router.route("next thread") == {"action": "next"}
    assert router.route("previous tab") == {"action": "prevTab"}


def test_cancel_is_standalone_and_shortcut_confirmation_takes_priority():
    r = Router(awake=True, automatic=True)
    for phrase in ("Cancel!", "Cancel, cancel"):
        assert r.route(phrase) == {"action": "cancel"}
    for phrase in ("Cancel draft", "Clear draft", "Cancel draft. Cancel draft."):
        assert r.route(phrase) == {"action": "discard"}
    assert r.route("Cancel send") == {"action": "hold"}
    assert (r.route("Explain how to cancel") or {})["action"] == "draft"
    prompt = r.route("Control W")
    assert prompt
    assert r.route("Cancel") == {"action": "dismiss", "request": prompt["request"]}
