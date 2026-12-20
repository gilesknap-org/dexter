from unittest.mock import patch

import numpy as np

from dexter.router import Router
from dexter.speech import recognize_wake


def test_repeated_calls_do_not_become_drafts():
    r = Router(automatic=True)
    assert r.route("Hey Dexter! Hey Dexter.") == {"action": "wake"}
    assert r.route("Dexter, hey Dexter") == {"action": "wake"}
    for phrase in (
        "Hey text her",
        "Hey tester",
        "Hey Dexter send it",
        "Tell me about Dexter",
        "Hey Dexter, Dexter discard draft",
    ):
        assert Router().route(phrase) is None


def test_retry_pads_short_audio_and_only_accepts_wake():
    samples = np.ones(12000, dtype=np.float32)
    r = Router()
    with patch("dexter.speech.recognize", side_effect=["Kexter", "Hey Dexter"]) as stt:
        assert recognize_wake(samples, None, r.is_wake_phrase) == "Hey Dexter"
        padded = stt.call_args.args[0]
        assert len(padded) == 22400
        assert not padded[:4000].any() and not padded[-6400:].any()
        assert np.array_equal(padded[4000:-6400], samples)
    with patch("dexter.speech.recognize", side_effect=["", "Hey Dexter, next tab"]):
        assert recognize_wake(samples, None, r.is_wake_phrase) == ""


def test_retry_respects_custom_names_and_skips_long_audio_and_exact_hits():
    r = Router(wake="Hello Juno")
    with patch("dexter.speech.recognize", side_effect=["", "Dexter"]):
        assert recognize_wake([0.0] * 8000, None, r.is_wake_phrase) == ""
    with patch("dexter.speech.recognize", side_effect=["Hello Juno", "Other"]) as stt:
        assert recognize_wake([0.0] * 8000, None, r.is_wake_phrase) == "Hello Juno"
        assert recognize_wake([0.0] * 40000, None, r.is_wake_phrase) == "Other"
        assert stt.call_count == 2
