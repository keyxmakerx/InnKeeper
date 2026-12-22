#!/usr/bin/env python3
"""Starts Maple's helper the way the compose file does once it is switched on, and
checks its promises. Maple itself is never asked: a stand-in takes its place that
cannot prove what it is, so no text may ever reach it.
"""

import json
import os
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SERVICE = "maple-proxy"
PROJECT = "innkeeper-maple-smoke"
MARK = "ZQX"  # in everything we send, and nowhere it may turn up

arrived = []


class StandIn(BaseHTTPRequestHandler):
    def answer(self):
        body = self.rfile.read(int(self.headers.get("content-length", 0)))
        arrived.append(f"{self.command} {self.path} {self.headers} {body!r}")
        said = b'{"message": "I am not Maple"}'
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(said)))
        self.end_headers()
        self.wfile.write(said)

    do_GET = do_POST = answer

    def log_message(self, *_):
        pass


def docker(*args, stdin=None, check=True):
    done = subprocess.run(["docker", *args], input=stdin, capture_output=True, text=True)
    if check and done.returncode:
        sys.exit(f"docker {' '.join(args)}\n{done.stdout}{done.stderr}")
    return done


def expect(what, ok, found=""):
    print("ok  " if ok else "FAIL", what, "" if ok else found, flush=True)
    if not ok:
        sys.exit(1)


def ask(url, key=None, origin=None):
    """The status, the headers and the answer."""
    message = {"role": "user", "content": f"{MARK} lights the lantern."}
    body = json.dumps({"model": MARK, "messages": [message]}).encode()
    request = urllib.request.Request(url, body, {"content-type": "application/json"})
    if key:
        request.add_header("authorization", f"Bearer {key}")
    if origin:
        request.add_header("origin", origin)
    try:
        answer = urllib.request.urlopen(request, timeout=60)
    except urllib.error.HTTPError as error:
        answer = error
    return answer.status, answer.headers, answer.read().decode()


def check(files):
    docker("compose", *files, "up", "--detach", "--wait", "--wait-timeout", "120", SERVICE)
    box = docker("compose", *files, "ps", "--quiet", SERVICE).stdout.strip()
    found = json.loads(docker("inspect", box).stdout)[0]
    networks = found["NetworkSettings"]["Networks"]
    expect("it is on a network of its own", list(networks) == [f"{PROJECT}_maple"], networks)
    ports = found["NetworkSettings"]["Ports"] or {}
    expect("it has no port on this machine", not any(ports.values()), ports)
    expect("it runs as nobody", found["Config"]["User"] == "65532:65532")
    url = f"http://{networks[f'{PROJECT}_maple']['IPAddress']}:8080/v1/chat/completions"

    status, headers, answer = ask(url, origin="https://other.example")
    expect("without a key it refuses", status == 401, f"{status} {answer}")
    allowed = headers.get("access-control-allow-origin")
    expect("no website may read its answers", allowed is None, allowed)
    status, _, answer = ask(url, key=f"{MARK}-key")
    expect("without Maple's proof it gives up", status == 502, f"{status} {answer}")
    expect("it had asked for the proof", bool(arrived))
    expect("nothing of the text or the key went out", MARK not in "".join(arrived), arrived)

    log = docker("logs", box)
    expect("its log holds nothing it read", MARK not in log.stdout + log.stderr, log.stdout)
    expect("its log says nothing of single requests", "status=" not in log.stdout, log.stdout)
    changed = docker("diff", box).stdout
    expect("it wrote no file", not changed, changed)


os.chdir(Path(__file__).parent.parent)
switched_on = subprocess.run(
    ["scripts/check-compose.py", "--with-maple", "compose.yaml"],
    check=True, capture_output=True, text=True,
).stdout
stand_in = ThreadingHTTPServer(("0.0.0.0", 0), StandIn)
threading.Thread(target=stand_in.serve_forever, daemon=True).start()
target = Path("target")
target.mkdir(exist_ok=True)
(target / "maple.yaml").write_text(switched_on)
(target / "maple-test.yaml").write_text(json.dumps({"services": {SERVICE: {
    "environment": {"MAPLE_BACKEND_URL": f"http://host.docker.internal:{stand_in.server_port}"},
    "extra_hosts": ["host.docker.internal:host-gateway"],
}}}))
FILES = ["--project-name", PROJECT, "-f", "target/maple.yaml", "-f", "target/maple-test.yaml"]
try:
    check(FILES)
finally:
    docker("compose", *FILES, "down", check=False)
