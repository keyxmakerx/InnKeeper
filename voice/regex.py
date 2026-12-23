"""Stands in for the package `regex`, whose licence may not go together with the GPL
of phonemizer. The voices need it for one pattern that misaki takes words apart with.
The package `segments` loads it too, and nothing here ever runs that."""

import re
import sys
import unicodedata
from functools import cache

UNICODE = re.UNICODE


@cache
def _letters(kind: str) -> str:
    """All signs of this kind, as what stands between [ and ]."""
    found, begin = [], None
    for code in range(sys.maxunicode + 2):
        is_one = code <= sys.maxunicode and unicodedata.category(chr(code)).startswith(kind)
        if is_one and begin is None:
            begin = code
        elif not is_one and begin is not None:
            found.append(f"\\U{begin:08x}-\\U{code - 1:08x}")
            begin = None
    return "".join(found)


def compile(pattern: str, flags: int = 0):
    if pattern == r"\X":  # Only `segments` asks for it.
        return None
    out, is_inside = [], False
    for part in re.findall(r"\\p\{\w+\}|\\.|.", pattern, re.DOTALL):
        if part.startswith(r"\p"):
            kind = _letters(part[3:-1])
            out.append(kind if is_inside else f"[{kind}]")
            continue
        if part in "[]":
            is_inside = part == "["
        out.append(part)
    return re.compile("".join(out), flags)


def findall(pattern: re.Pattern, text: str) -> list[str]:
    return pattern.findall(text)
