#!/usr/bin/env python3
"""Starts Maple's helper the way the compose file does once it is switched on, and
checks its promises. Maple itself is never asked: a stand-in takes its place, with a
certificate that it made itself, so no text may ever reach it.

This does not try how the helper checks Maple's own proof, which comes after the
certificate. That was only read, in the source of maple-proxy 0.6.0 and maple-sdk
5.1.0. Never give the stand-in a plain http address on the helper's own machine:
there the program takes a made-up proof.
"""

import json
import os
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from pathlib import Path

SERVICE = "maple-proxy"
PROJECT = "innkeeper-maple-smoke"
MARK = "ZQX"  # in everything we send, and nowhere it may turn up


class StandIn:
    """Counts who connects, and keeps what arrives once they trust it."""

    def __init__(self):
        self.connected = 0
        self.arrived = b""
        with tempfile.TemporaryDirectory() as folder:
            key, certificate = f"{folder}/key", f"{folder}/certificate"
            subprocess.run(
                ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                 "-subj", "/CN=host.docker.internal", "-addext", "subjectAltName=DNS:host.docker.internal",
                 "-keyout", key, "-out", certificate],
                check=True, capture_output=True,
            )
            self.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            self.tls.load_cert_chain(certificate, key)
        self.socket = socket.create_server(("0.0.0.0", 0))
        self.port = self.socket.getsockname()[1]
        threading.Thread(target=self.listen, daemon=True).start()

    def listen(self):
        while True:
            visitor, _ = self.socket.accept()
            self.connected += 1
            visitor.settimeout(10)
            try:
                with self.tls.wrap_socket(visitor, server_side=True) as trusting:
                    self.arrived += trusting.recv(65536)
            except OSError:  # they did not trust it
                visitor.close()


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
    expect("it gives up at a server with a made-up certificate", status == 502, f"{status} {answer}")
    expect("it had tried that server", stand_in.connected > 0)
    expect("and sent it no byte of a request", not stand_in.arrived, stand_in.arrived)
    trusting = ssl.create_default_context()
    trusting.check_hostname, trusting.verify_mode = False, ssl.CERT_NONE
    with socket.create_connection(("127.0.0.1", stand_in.port)) as plain:
        with trusting.wrap_socket(plain) as visitor:
            visitor.sendall(MARK.encode())
            visitor.settimeout(10)
            visitor.recv(1)  # until the other side is done
    expect("which would have been noticed", stand_in.arrived == MARK.encode(), stand_in.arrived)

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
stand_in = StandIn()
target = Path("target")
target.mkdir(exist_ok=True)
(target / "maple.yaml").write_text(switched_on)
(target / "maple-test.yaml").write_text(json.dumps({"services": {SERVICE: {
    "environment": {"MAPLE_BACKEND_URL": f"https://host.docker.internal:{stand_in.port}"},
    "extra_hosts": ["host.docker.internal:host-gateway"],
}}}))
FILES = ["--project-name", PROJECT, "-f", "target/maple.yaml", "-f", "target/maple-test.yaml"]
try:
    check(FILES)
finally:
    docker("compose", *FILES, "down", check=False)
