"""Downloads the voices once, checks every file by its hash and ends."""

import hashlib
import os
import sys
import time
import urllib.request
from pathlib import Path

# Kokoro 82M by hexgrad, under the Apache License 2.0, in the form for ONNX.
SOURCE = (
    "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX"
    "/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/"
)
FOLDER = Path(os.environ.get("VOICE_FOLDER", "/model"))


def good(file: Path, wanted: str) -> bool:
    if not file.is_file():
        return False
    with file.open("rb") as opened:
        return hashlib.file_digest(opened, "sha256").hexdigest() == wanted


def fetch(name: str, to: Path):
    for again in range(5):
        try:
            with urllib.request.urlopen(SOURCE + name, timeout=60) as answer:
                with to.open("wb") as file:
                    while piece := answer.read(1 << 20):
                        file.write(piece)
            return
        except OSError:
            time.sleep(2**again)
    sys.exit("The voices could not be downloaded. Is there a way to huggingface.co?")


def main():
    lines = Path(__file__).with_name("files.sha256").read_text().splitlines()
    files = [(FOLDER / name.removeprefix("onnx/"), name, wanted)
             for wanted, name in (line.split() for line in lines)]
    missing = [one for one in files if not good(one[0], one[2])]
    if missing:
        print("Downloading the voices, about 350 MB.", flush=True)
    for file, name, wanted in missing:
        file.parent.mkdir(exist_ok=True)
        unchecked = FOLDER / "unchecked"
        fetch(name, unchecked)
        if not good(unchecked, wanted):
            unchecked.unlink()
            sys.exit("What arrived is not the expected file. It is not used. Try again.")
        unchecked.replace(file)
    print("The voices are ready.")


if __name__ == "__main__":
    main()
