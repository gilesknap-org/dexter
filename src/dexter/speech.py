"""Local speech pipeline. PipeWire streams 16 kHz mono PCM."""

import hashlib
import subprocess
import tarfile
import tempfile
import time
import urllib.request
from collections.abc import Callable, Iterator
from pathlib import Path
from threading import Event, Lock
from typing import Any

import numpy as np

AUTO_SEND_SECONDS = 2
CACHE = Path.home() / ".cache/dexter"
MODEL = "sherpa-onnx-nemo-parakeet-unified-en-0.6b-int8-non-streaming"
BASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/"
ASR_HASH = "99f63605b3a85a54c250c0869670a687b7d6598a47bf2421515e1f839a76e150"
VAD_HASH = "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6"


def download() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
        for name, digest in [
            (MODEL + ".tar.bz2", ASR_HASH),
            ("silero_vad.onnx", VAD_HASH),
        ]:
            path = Path(tmp) / name
            urllib.request.urlretrieve(BASE + name, path)
            with path.open("rb") as f:
                if hashlib.file_digest(f, "sha256").hexdigest() != digest:
                    raise ValueError(f"Checksum mismatch for {name}")
            if name.endswith(".onnx"):
                path.replace(CACHE / name)
            else:
                with tarfile.open(path) as archive:
                    archive.extractall(CACHE, filter="data")


def recognize(samples: Any, recognizer: Any) -> str:
    stream = recognizer.create_stream()
    stream.accept_waveform(16000, samples)
    recognizer.decode_stream(stream)
    return str(stream.result.text).strip()


def recognize_wake(
    samples: Any, recognizer: Any, matches: Callable[[str], bool]
) -> str:
    """Retry short, isolated calls without broadening the wake vocabulary."""
    first = recognize(samples, recognizer)
    if matches(first) or len(samples) > 2 * 16000:
        return first
    # At 16 kHz, add 250 ms of leading and 400 ms of trailing silence.
    # Only a standalone wake phrase may replace the original transcript.
    retry = recognize(
        np.pad(np.asarray(samples, dtype=np.float32), (4000, 6400)), recognizer
    )
    return retry if matches(retry) else first


class SilenceGate:
    """Require both real time and fresh quiet audio after transcription."""

    def __init__(self, busy: Event | None = None) -> None:
        self.busy = busy or Event()
        self.token = ""
        self.frames = 0
        self.start = 0.0
        self.pending = ""
        self.original = ""
        self.interrupted = False
        self.deadline = 0.0
        self.hold_next = False
        self.lock = Lock()

    def arm(self, token: str, pending: str = "", original: str = "") -> None:
        with self.lock:
            self.pending = pending
            self.original = original
            self.interrupted = False
            self.reset(token)
            self.deadline = self.start + 6 if pending else 0

    def clear_request(self) -> None:
        self.pending = self.original = ""
        self.interrupted = False
        self.deadline = 0

    def abandon(self, request: str) -> None:
        with self.lock:
            if request and request == self.pending:
                self.clear_request()
                self.hold_next = True

    def expire(self) -> None:
        # Called under the lock, including after a pause in audio delivery.
        if self.pending and time.monotonic() >= self.deadline:
            self.clear_request()
            self.hold_next = True

    def resolved(self, message: dict[str, str]) -> bool:
        """Reject superseded model replies, even before the next transcript."""
        with self.lock:
            self.expire()
            if (
                self.interrupted
                or not self.pending
                or message.get("request") != self.pending
            ):
                return False
            self.clear_request()
            self.reset("")
            return True

    def continuation(self, action: dict[str, str]) -> dict[str, str]:
        """Bind a second sentence to the first inspection, never a new tab."""
        with self.lock:
            self.expire()
            if self.pending and (
                action["action"] == "draft" or action.get("intent") == "route"
            ):
                action = {
                    "action": "draft",
                    "routing": "yes",
                    "joined": "yes",
                    "request": self.pending,
                    "text": self.original + " " + action["text"],
                }
            elif self.hold_next and action["action"] == "draft":
                action.pop("token", None)
                action["manual"] = "yes"
            self.hold_next = False
            self.clear_request()
            return action

    def reset(self, token: str) -> None:
        self.token = token
        self.frames = 0
        self.start = time.monotonic()

    def update(self, talking: bool) -> dict[str, str] | None:
        with self.lock:
            return self.advance(talking)

    def advance(self, talking: bool) -> dict[str, str] | None:
        self.expire()
        if talking and self.pending:
            if self.interrupted:
                return None
            self.interrupted = True
            self.deadline = time.monotonic() + 35
            return {"action": "continuing", "request": self.pending}
        if talking and self.busy.is_set():
            self.busy.clear()
            self.token = ""
            return {"action": "speech"}
        if not self.token:
            return None
        if talking:
            self.token = ""
            return {"action": "speech"}
        self.frames += 512
        if (
            self.frames >= AUTO_SEND_SECONDS * 16000
            and time.monotonic() - self.start >= AUTO_SEND_SECONDS
        ):
            token, self.token = self.token, ""
            return {"action": "autoSend", "token": token}
        return None


def listen(
    gate: SilenceGate | None = None,
    notify: Callable[[dict[str, str]], None] | None = None,
    asleep: Callable[[], bool] = lambda: False,
    matches_wake: Callable[[str], bool] | None = None,
) -> Iterator[str]:
    from importlib import import_module

    so: Any = import_module("sherpa_onnx")
    folder = CACHE / MODEL
    if not (folder / "tokens.txt").exists() or not (CACHE / "silero_vad.onnx").exists():
        raise SystemExit("Run dexter download first")
    recognizer = so.OfflineRecognizer.from_transducer(
        encoder=str(folder / "encoder.int8.onnx"),
        decoder=str(folder / "decoder.int8.onnx"),
        joiner=str(folder / "joiner.int8.onnx"),
        tokens=str(folder / "tokens.txt"),
        num_threads=4,
        provider="cpu",
        model_type="nemo_transducer",
    )
    config = so.VadModelConfig()
    config.provider = "cpu"
    config.silero_vad.model = str(CACHE / "silero_vad.onnx")
    config.silero_vad.min_silence_duration = 0.85
    config.silero_vad.max_speech_duration = 28
    normal = so.VoiceActivityDetector(config, buffer_size_in_seconds=60)
    config.silero_vad.threshold = 0.32
    config.silero_vad.min_speech_duration = 0.12
    config.silero_vad.min_silence_duration = 0.45
    wake = so.VoiceActivityDetector(config, buffer_size_in_seconds=60)
    vad = wake if asleep() else normal
    cmd = ["pw-record", "--rate=16000", "--channels=1", "--format=s16", "--raw", "-"]
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as proc:
        assert proc.stdout
        ready = False
        try:
            while len(block := proc.stdout.read(1024)) == 1024:
                if not ready:
                    ready = True
                    if notify and asleep():
                        notify({"action": "sleep"})
                detector = wake if asleep() else normal
                if detector is not vad:
                    vad = detector
                    vad.reset()
                vad.accept_waveform(
                    np.frombuffer(block, dtype="<i2").astype("float32") / 32768
                )
                if (
                    gate
                    and notify
                    and (gate.token or gate.pending or gate.busy.is_set())
                ):
                    event = gate.update(vad.is_speech_detected() or not vad.empty())
                    if event:
                        notify(event)
                while not vad.empty():
                    if vad is wake and matches_wake:
                        text = recognize_wake(
                            vad.front.samples, recognizer, matches_wake
                        )
                    else:
                        text = recognize(vad.front.samples, recognizer)
                    vad.pop()
                    if text:
                        yield text
            raise RuntimeError("Audio stream ended")
        finally:
            proc.terminate()
