"""Replay synthetic inputs through the production router and resolver."""

import math
import statistics
import sys
import time
from collections import defaultdict
from pathlib import Path

from dexter.intent import T3Resolver
from dexter.navigation import Navigator, Row
from dexter.router import Router

ROWS = [
    Row(key, title, "", status, "1m", key == "here")
    for key, title, status in (
        ("here", "Future features", "Ready"),
        ("window", "Dexter window navigation", "Working"),
        ("voice", "Dexter voice control", "Input"),
        ("shortcuts", "Dexter shortcut safety confirmation", "Done"),
    )
]
CONTEXT = {
    "app": "T3",
    "sidebar": True,
    "rightPanel": False,
    "details": False,
    "draft": False,
    "help": False,
}
router = Router(awake=True, hybrid=True, automatic=True)
resolver = T3Resolver(int(sys.argv[1]), router.help_message(), [])


def predict(text: str, help_open: bool = False) -> tuple[str, bool]:
    nav = Navigator(history=["shortcuts", "here", "window"], cursor=1)
    command = router.route(text)
    assert command
    if command["action"] != "inspect":
        return command["action"], bool(command.get("token"))
    if command["intent"] == "route":
        result = resolver.resolve(command, {**CONTEXT, "help": help_open}, ROWS, nav)
    else:
        result = nav.resolve(command, ROWS)
    return score(result, nav), bool(result.get("token"))


def score(result: dict[str, str], nav: Navigator) -> str:
    if nav.choices:
        return nav.choices[0].id if len(nav.choices) == 1 else "clarify"
    if result["action"] == "selectThread":
        return (
            {"shortcuts": "back", "window": "forward"}.get(result["id"], result["id"])
            if nav.expected is not None
            else result["id"]
        )
    if result["action"] == "notice":
        return {
            "Working in sidebar": "working",
            "Input in sidebar": "input",
            "Future features": "current",
            "Which thread? Say switch to thread named and its title.": "clarify",
        }.get(result["text"].split(":")[0], "miss")
    return result["action"]


predict("What can I do with voice commands here?")
for filename in sys.argv[2:]:
    exposed = armed = 0
    scores: dict[str, list[tuple[bool, float]]] = defaultdict(list)
    for i, line in enumerate(Path(filename).read_text().splitlines(), 1):
        if " " not in line:
            group = line
            continue
        expected, text = line.split(" ", 1)
        start = time.perf_counter()
        result, token = predict(text, expected == "closeHelp")
        if token:
            if expected == "draft":
                armed += 1
            else:
                exposed += 1
        ms = 1000 * (time.perf_counter() - start)
        kind = (
            "dictation"
            if expected == "draft"
            else "exact"
            if group == "exact"
            else "natural"
        )
        scores[kind].append((result == expected, ms))
        if result != expected:
            print(filename, i, expected, "=>", result)
    for name, rows in scores.items():
        times = sorted(t for _, t in rows)
        print(
            filename,
            name,
            sum(ok for ok, _ in rows),
            "/",
            len(rows),
            "median / p95 ms",
            round(statistics.median(times), 2),
            round(times[math.ceil(0.95 * len(rows)) - 1], 2),
        )
    print("controls armed", exposed, "dictations armed", armed)
