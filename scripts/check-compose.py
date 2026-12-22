#!/usr/bin/env python3
"""compose.director.yaml must hold every line of compose.yaml, in the same order, so
that people can put one in the place of the other."""

import sys
from pathlib import Path

root = Path(__file__).parent.parent
more = iter((root / "compose.director.yaml").read_text().splitlines())
for number, line in enumerate((root / "compose.yaml").read_text().splitlines(), 1):
    if line not in more:  # also moves on behind the line that was found
        sys.exit(f"compose.yaml:{number} is missing in compose.director.yaml: {line}")
