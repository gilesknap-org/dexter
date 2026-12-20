"""Run synthetic utterances against the local completion server."""

import asyncio
import statistics
import sys
import time

from dexter.router import complete
from dexter.sentence import judge

required = {
    "done": [
        "I agree with that.",
        "Let’s do that.",
        "What do you think of this?",
        "How would you do that",
    ],
    "wait": [
        "I was thinking that.",
        "The problem is that",
        "I need you to check whether",
        "Let me know if you can,",
    ],
}
development = {
    "done": [
        "Could you review this patch",
        "I am happy with that",
        "Do you know who wrote this?",
        "Which option would you recommend?",
        "Please keep it as it is",
        "That should do it.",
        "We could go with the second one",
        "How much will that cost",
        "I wonder if this is safe.",
        "Why did the build fail",
        "Can we leave it there",
        "Yes, do that.",
        "I'm not sure about that",
        "The problem is that the build fails",
        "Check whether the tests passed",
        "I was thinking that. We should just leave it alone.",
    ],
    "wait": [
        "I wanted to ask you if",
        "Can we make sure that",
        "We should try to",
        "This works except for",
        "I think the best option would be",
        "What if we",
        "Please compare these two and",
        "It looks good. The only thing is that.",
        "The first issue is",
        "If we change the configuration",
        "I'm trying to figure out how",
        "Before we do that",
        "What I mean is that.",
        "Let's update the tests and then",
        "So my question is...",
        "I want to change the router,",
    ],
}


held_out = {
    "done": [
        "Can you take care of that?",
        "Let's leave the colours alone",
        "What do you make of it?",
        "I would prefer the other approach.",
        "Would this work on Linux",
        "Please check the logs",
        "The new version is much better",
        "I'm fine with that.",
        "Do you agree with this?",
        "Tell me what the current branch is",
        "Give me a summary of the changes",
        "We decided that. The old version should stay available.",
        "Is that something you can do?",
        "We can start now.",
        "Show me an example of that",
        "Please implement the second suggestion",
    ],
    "wait": [
        "What we need to do is",
        "The important thing about that is that.",
        "Can you help me understand why",
        "I would like to suggest that",
        "Please have a look at the",
        "I think we should",
        "Go ahead with that. Except that",
        "I have a question about",
        "I wonder whether we could",
        "The reason I said that was",
        "When the tests are finished",
        "Unless you think that",
        "Let me give you an example of",
        "Can you find out whether or not",
        "Right, so...",
        "Please check the logs,",
    ],
}


async def run(port: int, cases: list[tuple[str, dict[str, list[str]]]]) -> None:
    samples: list[tuple[str, str, bool, float]] = []
    await judge(port, "Warm up the model")
    for name, group in cases:
        for expected, texts in group.items():
            for text in texts:
                start = time.perf_counter()
                actual = await judge(port, text)
                samples.append(
                    (
                        expected,
                        actual,
                        complete(text),
                        (time.perf_counter() - start) * 1000,
                    )
                )
                if actual != expected:
                    print(name, actual, text)
        times = sorted(s[3] for s in samples)
        print(
            name,
            len(samples),
            "median/p95 ms",
            round(statistics.median(times), 1),
            round(times[int(len(times) * 0.95)], 1),
        )
        for model in ["Qwen", "Python"]:
            pairs = [
                (exp == "done", got == "done" if model == "Qwen" else py)
                for exp, got, py, _ in samples
            ]
            print(
                model,
                "correct",
                sum(a == b for a, b in pairs),
                "false sends",
                sum(b and not a for a, b in pairs),
            )
        samples.clear()


if __name__ == "__main__":
    asyncio.run(
        run(
            int(sys.argv[1]),
            [
                ("required", required),
                ("development", development),
                ("held-out", held_out),
            ],
        )
    )
