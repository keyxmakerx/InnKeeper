#!/usr/bin/env python3
"""Starts the voice helper the way the compose file does once it is switched on, and
checks its promises: it speaks, one part after the other, nothing it reads reaches its
log or a file, and only InnKeeper's network reaches it.

Build the image first: docker build -t ghcr.io/keyxmakerx/innkeeper-voice:smoke voice
Downloads the voices (350 MB) the first time and keeps them in the volume
innkeeper-voice-smoke_voice-model.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

SERVICE = "voice-helper"
PROJECT = "innkeeper-voice-smoke"
CLIENT = f"{PROJECT}-client"
IMAGE = "ghcr.io/keyxmakerx/innkeeper-voice:smoke"
PYTHON = "/venv/bin/python"
MARK = "Zanzibarquux"  # in everything we send, and nowhere it may turn up
LINE = f"{MARK} set the lantern down, and the whole street held its breath for a moment."

# Runs on InnKeeper's network. Gets a list of requests and sends them all at once.
ASK = """
import json, sys, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
def ask(one):
    path, body = one
    began = time.monotonic()
    data = None if body is None else body.encode()
    request = urllib.request.Request("http://voice-helper:8080" + path, data)
    try:
        answer = urllib.request.urlopen(request, timeout=100)
    except urllib.error.HTTPError as error:
        answer = error
    sound = answer.read()
    shown = "" if sound[:1] == b"\\xff" else sound.decode()
    return answer.status, len(sound), time.monotonic() - began, shown
asked = json.load(sys.stdin)
with ThreadPoolExecutor(len(asked)) as pool:
    print(json.dumps(list(pool.map(ask, asked))))
"""

# Asks for something long and hangs up after a moment.
LEAVE = """
import socket, sys, time
body = sys.stdin.buffer.read()
asked = socket.create_connection(("voice-helper", 8080))
asked.sendall(b"POST /v1/audio/speech HTTP/1.1\\r\\nHost: x\\r\\nContent-Length: %d\\r\\n\\r\\n" % len(body) + body)
time.sleep(2)
"""


def docker(*args, stdin=None, check=True):
    done = subprocess.run(["docker", *args], input=stdin, capture_output=True, text=True)
    if check and done.returncode:
        sys.exit(f"docker {' '.join(args)}\n{done.stdout}{done.stderr}")
    return done


def expect(what, ok, found=""):
    print("ok  " if ok else "FAIL", what, "" if ok else found, flush=True)
    if not ok:
        sys.exit(1)


def ask(*requests):
    """The status, the size, the seconds and the words of each answer."""
    done = docker("exec", "-i", CLIENT, PYTHON, "-c", ASK, stdin=json.dumps(requests))
    return json.loads(done.stdout)


def say(text=LINE, voice="af_heart", **more):
    body = {"model": "kokoro", "input": text, "voice": voice, "response_format": "mp3", **more}
    return "/v1/audio/speech", json.dumps(body)


# 64 kbit for each second, so this is how long the sound lasts.
def lasts(size):
    return size / 8000


def check(files):
    docker("compose", *files, "up", "--detach", "--wait", "--wait-timeout", "600", SERVICE)
    box = docker("compose", *files, "ps", "--quiet", SERVICE).stdout.strip()
    network = f"{PROJECT}_voices"
    docker("run", "--detach", "--rm", "--name", CLIENT, "--network", network, IMAGE, "sleep", "900")

    [[status, _, _, listed]] = ask(["/v1/audio/voices", None])
    voices = json.loads(listed)["voices"]
    expect("it has all 54 voices", status == 200 and len(voices) == 54, listed)
    samples = {"ja": "雨が屋根を叩いていた。", "zh": "今晚关门了，明天再来。", "hi": "बारिश हो रही थी।"}
    firsts = {voice["language"]: voice["id"] for voice in voices}
    for language, voice in sorted(firsts.items()):
        [[status, size, _, _]] = ask(say(samples.get(language, LINE), voice))
        expect(f"it speaks {language}", status == 200 and lasts(size) > 1, f"{status} {size}")
    [[status, size, _, _]] = ask(say(voice="af_heart+bm_george"))
    expect("it mixes two voices", status == 200 and lasts(size) > 2)

    # Our own regex.py takes words apart for misaki.
    split = "from misaki.en import subtokenize as s; print(s(\"don't\"), s('iPhone14'), s('-3.5'))"
    parts = docker("exec", "--workdir", "/app", box, PYTHON, "-c", split).stdout.strip()
    expect("words come apart as they should", parts == """["don't"] ['i', 'Phone', '14'] ['-3.5']""", parts)

    for listeners in 1, 2, 4:
        answers = ask(*[say()] * listeners)
        slowest = max(seconds for _, _, seconds, _ in answers)
        expect(f"{listeners} at once wait up to {slowest:.1f} s for {lasts(answers[0][1]):.1f} s of sound",
               all(status == 200 for status, *_ in answers))
    figures = ask(say("9081726354" * 24), say("9081726354" * 60))
    expect("a long number is read figure by figure", figures[0][0] == 200 and lasts(figures[0][1]) > 40, figures)
    expect("a longer one is refused", figures[1][0] == 413, figures[1])
    # Whoever has gone does not hold up the next.
    docker("exec", "-i", CLIENT, PYTHON, "-c", LEAVE, stdin=say(LINE * 20)[1])
    [[status, _, seconds, _]] = ask(say())
    expect(f"after somebody has left, the next waits {seconds:.1f} s", status == 200 and seconds < 15)
    crowd = [status for status, *_ in ask(*[say()] * 14)]
    expect("a crowd is asked to come back", {200, 429} == set(crowd), crowd)

    # What goes wrong is where a program is most likely to write down what it read.
    for what, status, request in [
        ("broken JSON", 400, ("/v1/audio/speech", f'{{"input": "{MARK}')),
        ("no text", 400, ("/v1/audio/speech", "[]")),
        ("an unknown voice", 400, say(voice=MARK)),
        ("three voices", 400, say(voice="af_heart+af_sky+af_nova")),
        ("a wrong pace", 400, say(speed=MARK)),
        ("too long a text", 400, say(LINE * 60)),
        ("a text that nobody waits for", 413, say(LINE * 40, speed=0.5)),
        ("a huge request", 413, say(LINE * 1000)),
        ("an unknown address", 404, (f"/{MARK}", LINE)),
        ("an unknown page", 404, (f"/{MARK}", None)),
    ]:
        [[found, _, _, words]] = ask(request)
        expect(f"{what} is refused in a word", (found, words) == (status, "{}"), f"{found} {words}")
    odd = "\u0000\ud83d\ude00 \u202e " + MARK + " \u0ca0_\u0ca0 " + "x" * 900
    expect("odd letters do no harm", ask(say(odd))[0][0] in (200, 400, 500) and ask(say())[0][0] == 200)

    log = docker("logs", box)
    expect("its log says only that it is ready", log.stdout == "54 voices are ready.\n" and MARK not in log.stderr, log.stdout + log.stderr)
    expect("it wrote no file", not docker("diff", box).stdout.strip(), docker("diff", box).stdout)
    left = docker("exec", box, "sh", "-c", f"grep -rl {MARK} /tmp; true").stdout
    expect("nothing it read is among its short-lived files", not left, left)
    write = docker("exec", box, "sh", "-c", "touch /model/x || touch /app/x || touch /x", check=False)
    expect("it cannot write a lasting one", write.returncode != 0)
    expect("it does not run as root", docker("exec", box, "id", "-u").stdout.strip() == "65532")

    reach = "import socket, sys; socket.create_connection((sys.argv[1], int(sys.argv[2])), 5)"
    out = docker("exec", box, PYTHON, "-c", reach, "1.1.1.1", "443", check=False)
    expect("it has no way out", out.returncode != 0)
    network = json.loads(docker("inspect", box).stdout)[0]["NetworkSettings"]
    address = network["Networks"][f"{PROJECT}_voices"]["IPAddress"]
    expect("it has no port on this machine", not any((network["Ports"] or {}).values()))
    here = subprocess.run([sys.executable, "-c", reach, address, "8080"], capture_output=True)
    expect("this machine does not reach it", here.returncode != 0)
    outsider = docker("run", "--rm", IMAGE, PYTHON, "-c", reach, address, "8080", check=False)
    expect("another container does not reach it", outsider.returncode != 0)
    neighbour = docker("exec", CLIENT, PYTHON, "-c", reach, address, "8080", check=False)
    expect("InnKeeper does", neighbour.returncode == 0, neighbour.stderr)


os.chdir(Path(__file__).parent.parent)
os.environ["INNKEEPER_VERSION"] = "smoke"
FILES = ["--project-name", PROJECT, "--profile", "voices"]
try:
    check(FILES)
finally:
    docker("rm", "--force", CLIENT, check=False)
    docker("compose", *FILES, "down", check=False)
