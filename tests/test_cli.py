import subprocess
import sys
from pathlib import Path

from dexter import __version__


def test_cli_version():
    cmd = [sys.executable, "-m", "dexter", "--version"]
    assert subprocess.check_output(cmd).decode().strip() == __version__


def test_native_preference_survives_restart(tmp_path: "Path"):
    from unittest.mock import patch

    from dexter import __main__ as cli

    with (
        patch.object(cli, "CONFIG", tmp_path),
        patch.object(cli, "Thread"),
        patch.object(cli, "emit") as emit,
        patch("dexter.speech.listen") as listen,
    ):
        for choice, expected in [
            ("Enable automatic sending", "on"),
            ("Disable automatic sending", "off"),
            ("Enable auto send.", "on"),
            ("Disable auto-send", "off"),
            ("Enable autosend", "on"),
            ("Disable autosend", "off"),
        ]:
            listen.return_value = iter(["Hey Dexter", choice])
            cli.main(["chrome-extension://test/"])
            listen.return_value = iter(["Hey Dexter"])
            cli.main(["chrome-extension://test/"])
            assert emit.call_args.args[0]["automatic"] == expected


def test_one_unmodified_tab_and_enter_from_chrome():
    import io
    import struct
    from threading import Event
    from unittest.mock import MagicMock, call, patch

    from evdev import ecodes

    from dexter import __main__ as cli

    message = b'"\\t"'
    enter = b'"\\r"'
    stream = io.BytesIO(
        b"".join(struct.pack("=I", len(m)) + m for m in (message, enter))
    )
    device = MagicMock()
    with (
        patch("evdev.UInput") as uinput,
        patch.object(cli.sys, "stdin", buffer=stream),
        patch.object(cli.os, "kill"),
    ):
        uinput.return_value.__enter__.return_value = device
        cli.keyboard(Event())
    assert device.method_calls == [
        call.write(ecodes.EV_KEY, ecodes.KEY_TAB, 1),
        call.syn(),
        call.write(ecodes.EV_KEY, ecodes.KEY_TAB, 0),
        call.syn(),
        call.write(ecodes.EV_KEY, ecodes.KEY_ENTER, 1),
        call.syn(),
        call.write(ecodes.EV_KEY, ecodes.KEY_ENTER, 0),
        call.syn(),
    ]


def test_local_port_disables_remote_classifier(tmp_path: Path):
    from unittest.mock import patch

    from dexter import __main__ as cli

    (tmp_path / "use-claude").touch()
    with (
        patch.object(cli, "CONFIG", tmp_path),
        patch.object(cli.sys, "stdin", []),
        patch("dexter.claude.classifier") as remote,
    ):
        for port in ("8091", "https://example.org", ""):
            (tmp_path / "llama-port").write_text(port)
            cli.main(["simulate"])
        remote.assert_not_called()


def test_diagnose():
    import json

    lines = subprocess.check_output(
        [sys.executable, "-m", "dexter", "diagnose"],
        input=(
            "Please next thred\nSwitch to thread Dexter PR Manager\n"
            "Dictate literally send it\nPlease switch to thread\n"
        ),
        text=True,
    )
    typo, title, literal, unclear = map(json.loads, lines.splitlines())
    assert typo["normalized"] == "next thred"
    assert typo["decision"] == "next" and typo["match"] == "fuzzy"
    assert typo["confidence"] >= 88 and typo["margin"] >= 6
    assert title["target"] == "dexter pr manager"
    assert literal["decision"] == "draft" and "automatic" not in literal
    assert unclear["decision"] == "feedback" and "automatic" not in unclear


def test_install_registers_production_host(tmp_path: Path):
    import json
    from unittest.mock import patch

    from dexter import __main__ as cli

    with patch.object(Path, "home", return_value=tmp_path):
        cli.install()
    hosts = tmp_path / ".config/google-chrome/NativeMessagingHosts"
    manifest = json.loads((hosts / "org.gilesknap.dexter.json").read_text())
    assert manifest["name"] == "org.gilesknap.dexter"
    assert manifest["path"] == str(Path(sys.executable).parent / "dexter")
    assert json.loads(Path("chrome/manifest.json").read_text())["name"] == "Dexter"


def test_native_menu_terms(tmp_path: Path):
    from unittest.mock import patch

    from dexter import __main__ as cli

    with (
        patch.object(cli, "CONFIG", tmp_path),
        patch.object(cli, "Thread"),
        patch.object(cli, "emit") as emit,
        patch("dexter.speech.listen") as listen,
    ):
        for hybrid in (False, True):
            if hybrid:
                (tmp_path / "intent-port").write_text("8091")
            listen.return_value = iter(
                [
                    "Hey Dexter",
                    "At file",
                    "router dot pie",
                    "Clear",
                    "Switch to thread Dexter",
                    "One",
                    "Dictate literally one",
                    "Cancel cancel",
                    "Please scroll down",
                ]
            )
            cli.main(["chrome-extension://test/"])
            opener, term, clear, find, pick, literal, cancel, scroll = [
                call.args[0] for call in emit.call_args_list[-8:]
            ]
            assert opener["text"] == "@"
            assert term["filterFile"] == "router.py"
            assert clear["filterFile"] == clear["filterSlug"] == ""
            assert find["request"] and find["filterSlug"] == "switch-to-thread-dexter"
            assert pick["pickerNumber"] == "1" and "filterFile" not in pick
            assert literal["text"] == "one" and "pickerNumber" not in literal
            assert cancel["action"] == "cancel" and scroll["action"] == "down"
