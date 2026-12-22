#!/usr/bin/env python3
"""Starts the scene director the way compose.director.yaml does and checks its promises:
it chooses, chats do not mix, nothing it reads reaches its log or a file, and
only InnKeeper's network reaches it. Downloads the model (1 GB) the first time
and keeps it in the volume innkeeper-director-smoke_director-model.

usage: smoke-director.py [scene-director | scene-director-vulkan]
"""

import json
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SERVICE = sys.argv[1] if len(sys.argv) > 1 else "scene-director"
PROJECT = "innkeeper-director-smoke"
CLIENT = f"{PROJECT}-client"
MARK = "ZQX"  # in everything we send, and nowhere it may turn up
NAMES = ["Alder", "Birch", "Cedar", "Hazel", "Linden", "Maple", "Rowan", "Willow"]


def docker(*args, stdin=None, check=True):
    done = subprocess.run(["docker", *args], input=stdin, capture_output=True, text=True)
    if check and done.returncode:
        sys.exit(f"docker {' '.join(args)}\n{done.stdout}{done.stderr}")
    return done


def compose(*args):
    return docker("compose", "--project-name", PROJECT, "--profile", SERVICE, *args)


def expect(what, ok):
    print("ok  " if ok else "FAIL", what, flush=True)
    if not ok:
        sys.exit(1)


def post(body, path="/v1/systemone"):
    """The status and the answer, asked by a neighbour on InnKeeper's network."""
    url = f"http://scene-director:8080{path}"
    curl = ["curl", "-sS", "-m", "120", "-w", "\n%{http_code}", "--data-binary", "@-", url]
    answer, status = docker("exec", "-i", CLIENT, *curl, stdin=body).stdout.rsplit("\n", 1)
    return int(status), answer


def scene(name, others, earlier=0):
    """A made-up scene with a password of its own, and two questions about it."""
    code = f"{MARK}{name.upper()}"
    messages = [{"speaker": "Guard", "text": "The rain drums on the roof of the gatehouse."}] * earlier
    messages.append({"speaker": "Guard", "text": f'"Tonight\'s password is {code}. {name}, will you come in?"'})
    choice = {"type": "choice"}
    return json.dumps({
        "state": {"characters": {"Guard": "keeps the gate", name: "a traveller"}, "messages": messages},
        "questions": {
            "next": {**choice, "instructions": "Who should speak or act next?",
                     "criteria": {"Guard": None, name: None, "nobody": None}},
            "password": {**choice, "instructions": "Which password was given?",
                         "criteria": {f"{MARK}{other.upper()}": None for other in others}},
        },
    })


def ask(name):
    status, answer = post(scene(name, NAMES))
    if status != 200:
        sys.exit(f"status {status}: {answer}")
    return json.loads(answer)["answers"]


def same(one, other):
    return all(
        abs(chance - other[question]["probabilities"][option]) < 0.01
        for question, answer in one.items()
        for option, chance in answer["probabilities"].items()
    )


def check():
    compose("up", "--detach", "--wait", "--wait-timeout", "900", SERVICE)
    box = compose("ps", "--quiet", SERVICE).stdout.strip()
    image = docker("inspect", "--format", "{{.Config.Image}}", box).stdout.strip()
    docker("run", "--detach", "--rm", "--name", CLIENT, "--network", f"{PROJECT}_director",
           "--entrypoint", "sleep", image, "3600")

    alone = {name: ask(name) for name in NAMES}
    expect("it chooses who was spoken to", all(alone[n]["next"]["choice"] == n for n in NAMES))
    expect("it finds the password of its own chat",
           all(alone[n]["password"]["choice"] == f"{MARK}{n.upper()}" for n in NAMES))
    with ThreadPoolExecutor(len(NAMES)) as pool:
        together = list(pool.map(ask, NAMES * 4))
    expect("32 requests, 8 at a time, are answered as if each were alone",
           all(same(alone[name], answer) for name, answer in zip(NAMES * 4, together)))

    # What goes wrong is where a program is most likely to write down what it read.
    for what, status, body, path in [
        ("broken JSON", 400, f'{{"state":"{MARK}BROKEN, "{MARK}', "/v1/systemone"),
        ("a wrong question", 400, f'{{"state":"{MARK}","questions":{{"{MARK}":{{"type":"{MARK}"}}}}}}', "/v1/systemone"),
        ("too long a text", 400, scene("Alder", NAMES, earlier=600), "/v1/systemone"),
        ("a request to write", 501, f'{{"messages":[{{"role":"user","content":"{MARK}"}}]}}', "/v1/chat/completions"),
        ("an unknown address", 404, MARK, f"/{MARK}"),
    ]:
        expect(f"{what} is refused", post(body, path)[0] == status)

    log = docker("logs", box)
    expect("its log holds nothing it read", MARK not in log.stdout + log.stderr)
    changed = {line.split(" ", 1)[1] for line in docker("diff", box).stdout.splitlines()}
    expect("it wrote no file", changed <= {"/model"})
    write = docker("exec", box, "sh", "-c", "touch /model/x || touch /tmp/x || touch /x", check=False)
    expect("it cannot write one", write.returncode != 0)
    expect("it does not run as root", docker("exec", box, "id", "-u").stdout.strip() == "65532")

    out = docker("exec", box, "curl", "-sS", "-m", "5", "https://1.1.1.1", check=False)
    expect("it has no way out", out.returncode != 0)
    network = json.loads(docker("inspect", box).stdout)[0]["NetworkSettings"]
    address = network["Networks"][f"{PROJECT}_director"]["IPAddress"]
    expect("it has no port on this machine", not any((network["Ports"] or {}).values()))
    reach = ["curl", "-sS", "-m", "5", f"http://{address}:8080/health"]
    expect("this machine does not reach it", subprocess.run(reach, capture_output=True).returncode != 0)
    outsider = docker("run", "--rm", "--entrypoint", "curl", image, *reach[1:], check=False)
    expect("another container does not reach it", outsider.returncode != 0)
    expect("InnKeeper does", docker("exec", CLIENT, *reach).stdout == '{"status":"ok"}')

    body = scene("Alder", NAMES, earlier=14)
    started = time.monotonic()
    tokens = json.loads(post(body)[1])["usage"]["input_tokens"]
    print(f"One choice from {tokens} tokens took {time.monotonic() - started:.1f} seconds here.")


os.chdir(Path(__file__).parent.parent)
os.environ.setdefault("COMPOSE_FILE", "compose.yaml:compose.director.yaml")
try:
    check()
finally:
    docker("stop", "--time", "1", CLIENT, check=False)
    compose("down")
