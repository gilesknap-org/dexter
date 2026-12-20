"""Dexter command-line interface and Chrome native messaging host."""

import hashlib
import json
import os
import signal
import struct
import sys
import threading
import time
from argparse import ArgumentParser
from collections.abc import Sequence
from importlib import import_module
from pathlib import Path
from threading import Event, Thread
from typing import Any, cast

from . import __version__
from .intent import T3Resolver, corrections
from .keys import KEY_NAMES, Shortcuts, press_chord
from .navigation import Bridge
from .router import Router, routed_question, selection_terms, sentence_candidate

CONFIG = Path.home() / ".config/dexter"
HOST = "org.gilesknap.dexter"


def install() -> None:
    extension = Path("chrome").resolve()
    if not (extension / "manifest.json").is_file():
        raise SystemExit("Run from the Dexter checkout")
    digest = hashlib.sha256(bytes(extension)).hexdigest()[:32]
    ident = digest.translate(str.maketrans("0123456789abcdef", "abcdefghijklmnop"))
    folder = Path.home() / ".config/google-chrome/NativeMessagingHosts"
    folder.mkdir(parents=True, exist_ok=True)
    manifest = {
        "name": HOST,
        "description": "Dexter speech",
        "path": str(Path(sys.executable).parent / "dexter"),
        "type": "stdio",
        "allowed_origins": [f"chrome-extension://{ident}/"],
    }
    (folder / f"{HOST}.json").write_text(json.dumps(manifest, indent=2))
    print(f"Load unpacked {extension} in chrome://extensions (ID {ident})")


def keyboard(
    busy: Event,
    shortcuts: Shortcuts | None = None,
    bridge: Bridge | None = None,
    gate: Any = None,
) -> None:
    """Accept short Vimium hints and explicit control keys from the extension."""
    import re

    ev: Any = import_module("evdev")
    keys: dict[str, int] = {
        name: getattr(ev.ecodes, "KEY_" + name) for name in KEY_NAMES | {"ENTER"}
    }
    hints = {c: keys[c.upper()] for c in "abcdefghijklmnopqrstuvwxyz"}
    hints["!"] = keys["ESC"]
    hints["\t"] = keys["TAB"]
    hints["\r"] = keys["ENTER"]
    try:
        with ev.UInput(
            {ev.ecodes.EV_KEY: list(keys.values())}, name="Dexter keyboard"
        ) as device:
            while header := sys.stdin.buffer.read(4):
                size = struct.unpack("=I", header)[0]
                if size > 262144:
                    return
                hint = json.loads(sys.stdin.buffer.read(size))
                if isinstance(hint, dict) and "sentence" in hint:
                    data = cast(dict[str, object], hint)
                    token, prior = data["sentence"], data.get("prior", "")
                    if gate and isinstance(token, str) and isinstance(prior, str):
                        gate.check(token, prior)
                    continue
                if isinstance(hint, dict) and bridge:
                    bridge.receive(cast(dict[str, Any], hint))
                    continue
                if size > 128:
                    continue
                if isinstance(hint, str) and hint in (
                    "send-clicked",
                    "draft-mismatch",
                    "send-unavailable",
                    "thread-busy",
                    "composer-unavailable",
                    "send-cancelled",
                ):
                    if hint == "thread-busy":
                        busy.set()
                    else:
                        busy.clear()
                    status(hint)
                    continue
                if isinstance(hint, str) and ":" in hint:
                    press_chord(device, ev.ecodes.EV_KEY, keys, hint, shortcuts)
                    continue
                if isinstance(hint, str) and (
                    hint in hints or re.fullmatch("[a-z]{1,4}", hint)
                ):
                    for letter in hint:
                        for value in (1, 0):
                            device.write(ev.ecodes.EV_KEY, hints[letter], value)
                            device.syn()
                            time.sleep(0.02)
    finally:
        os.kill(os.getpid(), signal.SIGINT)


def status(event: str) -> None:
    """Keep just the latest event, without prompt text or microphone audio."""
    try:
        CONFIG.mkdir(parents=True, exist_ok=True)
        (CONFIG / "status").write_text(f"{time.strftime('%T')} {event}\n")
    except OSError:
        pass


_output = threading.Lock()


def emit(message: dict[str, str]) -> None:
    event = message["action"]
    if event == "draft" and message.get("token"):
        event = "waiting-for-silence"
    status(event)
    data = json.dumps(message).encode()
    with _output:
        sys.stdout.buffer.write(struct.pack("=I", len(data)) + data)
        sys.stdout.buffer.flush()


def main(args: Sequence[str] | None = None) -> None:
    parser = ArgumentParser()
    parser.add_argument("-v", "--version", action="version", version=__version__)
    parser.add_argument(
        "mode",
        nargs="?",
        default="help",
        help="install, download, simulate, diagnose or listen",
    )
    options = parser.parse_args(args)
    if options.mode == "diagnose":
        diagnostic = Router(awake=True, automatic=True)
        for line in sys.stdin:
            trace: dict[str, str | float] = {}
            result = diagnostic.route(line, trace) or {"action": "sleeping"}
            trace["decision"] = result["action"]
            for name in ("intent", "target", "option"):
                if name in result:
                    trace[name] = result[name]
            if "token" in result:
                trace["automatic"] = "armed"
            print(json.dumps(trace), flush=True)
        return
    if options.mode == "install":
        install()
        return
    if options.mode == "download":
        from .speech import download

        download()
        return
    native = options.mode.startswith("chrome-extension://")
    if not native and options.mode not in ("simulate", "listen"):
        parser.print_help()
        return
    config = CONFIG / "phrases.json"
    router = Router(**json.loads(config.read_text())) if config.exists() else Router()
    model = CONFIG / "llama-port"
    routing = CONFIG / "intent-port"
    router.hybrid = routing.exists()
    if not router.hybrid and not model.exists() and (CONFIG / "use-claude").is_file():
        from .claude import classifier

        router.classify = classifier()
    preference = CONFIG / "automatic-sending"
    busy = Event()

    def port(path: Path) -> int:
        try:
            value = path.read_text().strip()
            if value.isdecimal() and len(value) <= 5 and 1 <= int(value) <= 65535:
                return int(value)
        except (ValueError, OSError):
            pass
        return 0

    gate = None

    def reply(message: dict[str, str]) -> None:
        if gate and message.get("routing"):
            if router.hybrid and router.automatic and routed_question(message):
                sentence_candidate(message)
            if not gate.resolved(message):
                return
        if message["action"] != "menuConsumed":
            emit(message)

    resolver = (
        T3Resolver(
            port(routing),
            router.help_message(),
            corrections(CONFIG / "intent-examples.json"),
        )
        if router.hybrid
        else None
    )

    def abandon(request: str) -> None:
        if gate:
            gate.abandon(request)

    bridge = Bridge(port(model), reply, resolver, abandon)
    if options.mode != "simulate":
        from .speech import SilenceGate

        gate = SilenceGate(busy, port(routing) if router.hybrid else 0)
    if native:
        router.automatic = preference.exists()
        router.shortcuts.chime = (CONFIG / "shortcut-chime").is_file()
        Thread(
            target=keyboard, args=(busy, router.shortcuts, bridge, gate), daemon=True
        ).start()
        status("starting")
    if options.mode == "simulate":
        lines = sys.stdin
    else:
        from .speech import listen

        lines = listen(
            gate,
            emit if native else None,
            lambda: not router.awake,
            router.is_wake_phrase,
        )
    try:
        for line in lines:
            action = router.route(line)
            if native and not action:
                status("sleeping")
            if action and native:
                if gate:
                    action = gate.continuation(action)
                original = action["text"] if action.get("intent") == "route" else ""
                if action["action"] == "inspect":
                    action = bridge.start(action)
                # Attach transcript-derived search terms after Bridge.start strips
                # the original text. Model replies never carry these fields.
                if action["action"] in {"inspect", "draft"} and not (
                    action.get("joined") or action.get("option")
                ):
                    action.update(selection_terms(line))
                if action["action"] == "autoOn":
                    preference.touch()
                elif action["action"] == "autoOff":
                    preference.unlink(missing_ok=True)
                if router.awake:
                    action["automatic"] = "on" if router.automatic else "off"
                if gate:
                    gate.arm(
                        action.get("token", ""),
                        action["request"] if original else "",
                        original,
                        action["text"] if action.get("sentence") else "",
                    )
                emit(action)
            elif not native:
                print(action or "Sleeping", flush=True)
    except KeyboardInterrupt:
        if native:
            status("stopped")
    except Exception as error:
        if native:
            status(type(error).__name__)
        raise


if __name__ == "__main__":
    main()
