"""Writes down what others made and under which licence, for the image."""

from importlib.metadata import distributions

print("""InnKeeper's voice helper contains the packages below, unchanged.

These carry a licence that asks for the source to be offered with the program. It is
at the address given, in the version named below:
- espeak-ng (in espeakng-loader), GPL 3.0 or later: https://github.com/espeak-ng/espeak-ng
- phonemizer-fork, GPL 3.0: https://pypi.org/project/phonemizer-fork/#files
- num2words, LGPL 2.1: https://pypi.org/project/num2words/#files
- LAME (in lameenc), LGPL 2.0: https://lame.sourceforge.io

The helper itself is under InnKeeper's licence, the AGPL 3.0, which goes together with
these: https://github.com/keyxmakerx/InnKeeper
The voices, Kokoro 82M by hexgrad, are downloaded at the first start and are under the
Apache License 2.0: https://huggingface.co/hexgrad/Kokoro-82M
""")
for package in sorted(distributions(), key=lambda one: one.name.lower()):
    about = package.metadata
    named = about.get("License-Expression") or next(
        (c.split(" :: ")[-1] for c in about.get_all("Classifier", []) if c.startswith("License")),
        (about.get("License") or "see below").splitlines()[0],
    )
    print("=" * 80, f"{package.name} {package.version}: {named}", sep="\n")
    for file in package.files or []:
        if file.name.upper().startswith(("LICEN", "COPYING", "NOTICE")):
            try:
                print("-" * 80, file.read_text(), sep="\n")
            except (OSError, UnicodeDecodeError):
                pass
