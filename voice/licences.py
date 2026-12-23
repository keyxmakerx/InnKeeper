"""Writes down what others made and under which licence, for the image."""

import sys
from importlib.metadata import distributions, version
from importlib.util import find_spec
from pathlib import Path

HERE = Path(__file__).parent / "licences"
# Debian keeps the full texts in every image.
FULL = Path("/usr/share/common-licenses")

print("""InnKeeper's voice helper contains the packages below, unchanged.

These carry a licence that asks for the source to be offered with the program. It is
at the address given:
- espeak-ng 1.52.0 (in espeakng-loader 0.2.4), GPL 3.0 or later:
  https://github.com/espeak-ng/espeak-ng/tree/1.52.0
- phonemizer-fork 3.3.2, GPL 3.0: https://pypi.org/project/phonemizer-fork/3.3.2/#files
- num2words 0.5.14, LGPL 2.1: https://pypi.org/project/num2words/0.5.14/#files
- LAME 4.0 (in lameenc 1.9.0), LGPL 2.0 or later:
  https://sourceforge.net/projects/lame/files/lame/4.0/lame-4.0.tar.gz
- lameenc 1.9.0, LGPL 3.0 or later, with how it builds and changes LAME:
  https://github.com/chrisstaite/lameenc

The package regex, which misaki and segments ask for, is not among them. A small
module of the helper's own stands in for it.

The helper itself is under InnKeeper's licence, the AGPL 3.0, which goes together with
these: https://github.com/keyxmakerx/InnKeeper
The voices, Kokoro 82M by hexgrad, are downloaded at the first start and are under the
Apache License 2.0: https://huggingface.co/hexgrad/Kokoro-82M
""")
if find_spec("regex"):
    sys.exit("The licence of regex may not go together with the GPL. Leave it out")
# Whoever takes a newer one has to look again what is inside it.
for name, told in {
    "espeakng-loader": "0.2.4",
    "phonemizer-fork": "3.3.2",
    "num2words": "0.5.14",
    "lameenc": "1.9.0",
}.items():
    if version(name) != told:
        sys.exit(f"licences.py names {name} {told}, and {version(name)} is installed")

for package in sorted(distributions(), key=lambda one: one.name.lower()):
    about = package.metadata
    named = about.get("License-Expression") or next(
        (c.split(" :: ")[-1] for c in about.get_all("Classifier", []) if c.startswith("License")),
        (about.get("License") or "see below").splitlines()[0],
    )
    print("=" * 80, f"{package.name} {package.version}: {named}", sep="\n")
    texts = [
        file.read_text()
        for file in package.files or []
        if file.name.upper().startswith(("LICEN", "COPYING", "NOTICE"))
        and file.suffix not in (".py", ".pyc")
    ]
    ours = HERE / f"{package.name.lower()}.txt"
    if ours.exists():
        texts.append(ours.read_text())
    if not any(text.strip() for text in texts):
        sys.exit(f"{package.name} has no text of its licence. Put it into voice/licences")
    for text in texts:
        print("-" * 80, text, sep="\n")
for name in ("GPL-3", "LGPL-2", "LGPL-2.1", "LGPL-3"):
    print("=" * 80, f"The full text of the {name}", "-" * 80, sep="\n")
    print((FULL / name).read_text())
