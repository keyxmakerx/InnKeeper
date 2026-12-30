#!/usr/bin/env python3
"""Fills a new InnKeeper and deletes it all again: a large picture, a long story and two
whole accounts. For this SQLite needs a place for a temporary file, and in a container
that can only write to /data nothing else has one.

usage: smoke-delete.py URL ORIGIN SETUP_CODE
"""

import base64
import hashlib
import hmac
import json
import struct
import sys
import time
import urllib.error
import urllib.request
import uuid

URL, ORIGIN, CODE = sys.argv[1:]
MESSAGES = 1200
PICTURE = 4 << 20
failed = []


class Browser:
    def __init__(self):
        self.cookies = {}
        self.headers = {"Origin": ORIGIN}

    def ask(self, method, path, body=None, headers=None):
        data = body if isinstance(body, bytes) else json.dumps(body or {}).encode()
        request = urllib.request.Request(URL + path, None if method == "GET" else data, method=method)
        cookies = "; ".join(f"{name}={value}" for name, value in self.cookies.items())
        kind = {"Content-Type": "application/json", "Cookie": cookies}
        for name, value in {**kind, **self.headers, **(headers or {})}.items():
            request.add_header(name, value)
        try:
            answer = urllib.request.urlopen(request, timeout=60)
        except urllib.error.HTTPError as error:
            answer = error
        for cookie in answer.headers.get_all("Set-Cookie") or []:
            name, value = cookie.split(";")[0].split("=", 1)
            self.cookies[name] = value
        text = answer.read()
        return answer.status, json.loads(text) if text[:1] in (b"{", b"[") else None

    def get_done(self, method, path, body=None, headers=None):
        """For the steps that only prepare something."""
        status, answer = self.ask(method, path, body, headers)
        if status >= 300:
            sys.exit(f"{path}: {status} {answer}")
        return answer


def expect(what, answer):
    if answer[0] == 204:
        print(f"ok: {what}")
    else:
        failed.append(what)
        print(f"FAILED: {what}: {answer[0]} {answer[1]}", file=sys.stderr)


def same(fill, length):
    return base64.b64encode(bytes([fill]) * length).decode()


def sealed(vault, padded):
    """Stands in for what a browser locks: only its length and beginning matter here."""
    return b"\x21" + vault.bytes + bytes(OVERHEAD - 17 + padded)


# As in crates/inn-protocol: records.rs and terms.rs.
OVERHEAD = 133
AGREEMENT = {"adult": True, "terms": 1}


def totp(secret):
    key = base64.b32decode(secret + "=" * (-len(secret) % 8))
    mac = hmac.new(key, struct.pack(">Q", int(time.time()) // 30), hashlib.sha1).digest()
    at = mac[-1] & 15
    return f"{(int.from_bytes(mac[at:at + 4], 'big') & 0x7FFFFFFF) % 1_000_000:06}"


def set_up():
    page = Browser()
    begun = page.get_done("POST", "/admin/api/setup/begin", {"code": CODE})
    page.headers["x-innkeeper-setup"] = begun["token"]
    secret = page.get_done("POST", "/admin/api/setup/account/start")["secret"]
    page.get_done("POST", "/admin/api/setup/account/finish", {
        "email": "keeper@inn.example", "password": "a lantern in the window",
        "totp": totp(secret), "agreement": AGREEMENT,
    })
    del page.headers["x-innkeeper-setup"]
    for _ in range(60):  # It starts again by itself.
        try:
            if page.ask("GET", "/admin/api/setup")[1] == {"done": True, "at": None}:
                return page
        except OSError:
            pass
        time.sleep(0.5)
    sys.exit("the setup did not end")


def sign_up(admin, email):
    """Somebody new with a long story and a large picture in it."""
    invite = admin.get_done("POST", "/admin/api/invites", {"note": ""})["link"].split("#")[-1].split("=")[-1]
    person, vault = Browser(), uuid.uuid4()
    account = person.get_done("POST", "/api/auth/sign-up", {
        "invite": invite, "email": email, "agreement": AGREEMENT,
        "password": {"kdf": 1, "salt": same(7, 16), "proof": same(1, 32)},
        "keys": [{"id": str(uuid.uuid4()), "vault": str(vault), "kind": kind, "blob": same(2, 95)}
                 for kind in ("password", "recovery")],
        "vault_proof": same(9, 32), "trust_device": False,
    })["account"]
    story = str(uuid.uuid4())
    save(person, [record("chat", story, None, vault)])
    for part in range(1, MESSAGES // 100 + 1):
        some = [record("message", str(uuid.uuid4()), story, vault) for _ in range(100)]
        expect(f"{part}00 messages are saved", save(person, some))
    picture = str(uuid.uuid4())
    named = {"x-picture-id": picture, "x-record-id": story}
    expect("a picture is saved", person.ask("PUT", "/api/blobs", sealed(vault, PICTURE), named))
    return person, account["user"], story, picture


def record(kind, name, parent, vault):
    return {"id": name, "collection": kind, "parent": parent, "base_version": 0,
            "blob": base64.b64encode(sealed(vault, 1024)).decode()}


def save(person, writes):
    return person.ask("POST", "/api/records/batch", {"writes": writes})


admin = set_up()
person, _, story, picture = sign_up(admin, "wren@inn.example")
expect("a picture is deleted", person.ask("POST", "/api/blobs/delete", {"id": picture}))
gone = {"id": story, "collection": "chat", "parent": None, "base_version": 1, "blob": None}
expect("a story is deleted", save(person, [gone]))
person, user, _, _ = sign_up(admin, "ilse@inn.example")
expect("somebody deletes their account", person.ask("POST", "/api/auth/account/delete"))
person, user, _, _ = sign_up(admin, "tomas@inn.example")
expect("an admin removes an account", admin.ask("POST", "/admin/api/users/remove", {"id": user}))
sys.exit(1 if failed else 0)
