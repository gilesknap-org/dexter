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
