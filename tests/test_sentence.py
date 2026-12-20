import asyncio
from threading import Event
from unittest.mock import patch

import pytest

from dexter.router import Router, routed_question, sentence_candidate
from dexter.sentence import judge
from dexter.speech import SilenceGate


def quiet(gate: SilenceGate) -> dict[str, str]:
    gate.start -= 2.1
    for _ in range(62):
        assert gate.update(False) is None
    result = gate.update(False)
    assert result
    return result


@pytest.mark.parametrize("ending", [",", "...", "…", "—", "… ”", ",”"])
def test_punctuation_veto(ending: str):
    with patch("dexter.sentence.completion") as call:
        assert asyncio.run(judge(123, "Please do that" + ending)) == "wait"
        call.assert_not_called()


def test_question_routing_and_exact_aliases():
    r = Router(awake=True, hybrid=True)

    def route(text: str) -> dict[str, str]:
        msg = r.route(text)
        assert msg
        return msg

    for phrase in ("Enable auto mode", "Set auto mode"):
        assert route(phrase) == {"action": "autoOn"}
        assert phrase.lower() in str(r.help_message()).lower()
        route("Disable auto send")
        assert route("I said " + phrase)["action"] == "draft"
        assert not r.automatic
    assert "token" not in route("I agree with that.")
    r.automatic = True
    assert route("I agree with that.")["sentence"] == "yes"
    assert route("Let's do that.")["sentence"] == "yes"
    assert route("How would you do that")["sentence"] == "yes"
    assert route("Send it") == {"action": "send"}
    assert route("Wait") == {"action": "hold"}
    assert route("What do you think of this?")["action"] == "inspect"
    msg = {
        "action": "draft",
        "request": "a",
        "routing": "yes",
        "text": "What do you think of this?",
    }
    assert routed_question(msg)
    for key in ("fallback", "manual", "joined"):
        assert not routed_question(dict(msg, **{key: "yes"}))
    assert not routed_question(dict(msg, text="Which threads are busy?"))
    gate = SilenceGate()
    gate.arm("", "a", msg["text"])
    sentence_candidate(msg)
    assert gate.resolved(msg)
    assert gate.verdict == "pending" and gate.token == msg["token"]
    assert not (
        Router(awake=True, automatic=True).route("I agree with that.") or {}
    ).get("token")


def test_judge_cannot_send_without_audio_and_linked_context():
    gate = SilenceGate(port=123)
    with patch("dexter.sentence.judge", side_effect=["wait", "done", "done"]) as model:
        for key, prior, text in [
            ("a", "", "I was thinking that."),
            ("b", "a", "We should leave."),
            ("c", "", "Another draft."),
        ]:
            gate.arm(key, sentence=text)
            assert gate.check("stale", "") is None
            worker = gate.check(key, prior)
            assert worker
            worker.join(1)
            assert gate.check(key, prior) is None
            assert not gate.busy.is_set()
            assert gate.frames == 0
            if key == "a":
                assert quiet(gate)["action"] == "sentenceWait"
            else:
                assert quiet(gate) == {
                    "action": "autoSend",
                    "token": key,
                    "checked": "yes",
                }
                assert gate.update(True) == {"action": "speech"}
        assert (
            model.call_args_list[1].args[1] == "I was thinking that. We should leave."
        )
        assert model.call_args_list[2].args[1] == "Another draft."


def test_new_speech_and_timeout_win_over_background_model():
    gate = SilenceGate(port=123)
    release = Event()

    async def slow(*_: object):
        release.wait(2)
        return "done"

    with patch("dexter.sentence.judge", slow):
        gate.arm("a", sentence="First")
        first = gate.check("a", "")
        assert gate.update(True) == {"action": "speech"}
        gate.arm("b", sentence="Next")
        second = gate.check("b", "")
        assert quiet(gate)["reason"] == "unavailable"
        gate.arm("c", sentence="New")
        release.set()
        assert first and second
        first.join(1)
        second.join(1)
        assert gate.verdict == "pending"
        assert quiet(gate)["reason"] == "unavailable"


@pytest.mark.parametrize("result", [TimeoutError(), ValueError(), "done and send", ""])
def test_failure_keeps_draft(result: Exception | str):
    gate = SilenceGate(port=123)
    gate.arm("a", sentence="A complete thought.")
    with patch("dexter.sentence.completion", side_effect=[result]):
        worker = gate.check("a", "")
        assert worker
        worker.join(1)
    assert quiet(gate)["reason"] == "unavailable"
