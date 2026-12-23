#!/usr/bin/env python3
"""compose.director.yaml must hold every line of compose.yaml, in the same order, so
that people can put one in the place of the other. Docker must understand both, also
with Maple's helper or the voices switched on. Neither may tell Maple's helper to trust
somebody else, or hold a key.

usage: check-compose.py [--with-maple FILE | --with-voices FILE]   prints FILE with it on
"""

import re
import subprocess
import sys
from pathlib import Path

root = Path(__file__).parent.parent
FORBIDDEN = ["MAPLE_BACKEND_URL", "MAPLE_PCR0_ENVIRONMENT", "MAPLE_API_KEY"]


# The first line of each helper that is off, its other lines, and how many of those.
HELPERS = {
    "maple": ("  # maple-proxy:", r" +# maple:", 2),
    "voices": ("  # voice-helper:", r" +# voice(s|-download|-model):", 4),
}


def switched_on(name, helper):
    """What someone gets who follows the note in the file."""
    first, other, expected = HELPERS[helper]
    lines, inside, others = [], False, 0
    for line in (root / name).read_text().splitlines():
        inside = inside and line.startswith("  #") or line == first
        found = not inside and re.match(other, line)
        others += bool(found)
        lines.append(line.replace("# ", "", 1) if inside or found else line)
    if others != expected:
        sys.exit(f"{name}: expected {expected} other lines for {helper}, found {others}")
    return "\n".join(lines) + "\n"


def services(name, text):
    command = ["docker", "compose", "--project-directory", root, "-f", "-", "config", "--services"]
    done = subprocess.run(command, input=text, capture_output=True, text=True)
    if done.returncode:
        sys.exit(f"{name}: {done.stderr}")
    return set(done.stdout.split())


def check():
    more = iter((root / "compose.director.yaml").read_text().splitlines())
    for number, line in enumerate((root / "compose.yaml").read_text().splitlines(), 1):
        if line not in more:  # also moves on behind the line that was found
            sys.exit(f"compose.yaml:{number} is missing in compose.director.yaml: {line}")

    for name in ["compose.yaml", "compose.director.yaml", "compose.build.yaml"]:
        for setting in FORBIDDEN:
            if setting in (root / name).read_text():
                sys.exit(f"{name} must not set {setting}")

    director = {"scene-director", "scene-director-model"}
    for name, expected in [
        ("compose.yaml", {"innkeeper"}),
        ("compose.director.yaml", {"innkeeper", *director}),
    ]:
        for text, there in [
            ((root / name).read_text(), expected),
            (switched_on(name, "maple"), {*expected, "maple-proxy"}),
            (switched_on(name, "voices"), {*expected, "voice-helper", "voice-helper-files"}),
        ]:
            found = services(name, text)
            if found != there:
                sys.exit(f"{name}: expected {sorted(there)}, found {sorted(found)}")


if len(sys.argv) == 3 and sys.argv[1].removeprefix("--with-") in HELPERS:
    print(switched_on(sys.argv[2], sys.argv[1].removeprefix("--with-")), end="")
else:
    check()
