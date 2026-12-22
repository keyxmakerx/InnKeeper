#!/usr/bin/env python3
"""compose.director.yaml must hold every line of compose.yaml, in the same order, so
that people can put one in the place of the other. Docker must understand both, also
with Maple's helper switched on. Neither may tell that helper to trust somebody else, or
hold a key.

usage: check-compose.py [--with-maple FILE]   prints FILE with the helper on
"""

import re
import subprocess
import sys
from pathlib import Path

root = Path(__file__).parent.parent
FORBIDDEN = ["MAPLE_BACKEND_URL", "MAPLE_PCR0_ENVIRONMENT", "MAPLE_API_KEY"]


def with_maple(name):
    """What someone gets who follows the note in the file."""
    lines, inside, networks = [], False, 0
    for line in (root / name).read_text().splitlines():
        inside = inside and line.startswith("  #") or line == "  # maple-proxy:"
        network = re.match(r" +# maple:", line)
        networks += bool(network)
        lines.append(line.replace("# ", "", 1) if inside or network else line)
    if networks != 2:
        sys.exit(f"{name}: expected two networks of Maple's helper, found {networks}")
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
            (with_maple(name), {*expected, "maple-proxy"}),
        ]:
            found = services(name, text)
            if found != there:
                sys.exit(f"{name}: expected {sorted(there)}, found {sorted(found)}")


if len(sys.argv) == 3 and sys.argv[1] == "--with-maple":
    print(with_maple(sys.argv[2]), end="")
else:
    check()
