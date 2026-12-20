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
