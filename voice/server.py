"""Speech for InnKeeper, in the format of OpenAI: POST /v1/audio/speech.

What is spoken never reaches a file or a log. Requests are not logged at all, an
answer about a failure holds only a number, and once everything is loaded the
program's own output goes nowhere, so that no library can write there either.
"""

import json
import os
import select
import socket
import sys
import threading
import warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from speech import LANGUAGES, NobodyListens, Speaker, TooLong, mp3

MOST_BYTES = 32_768
MOST_LETTERS = 4_096
# Said one after the other. Who comes when so many are waiting is asked to come back.
MOST_WAITING = 8

turn = threading.Lock()
places = threading.BoundedSemaphore(MOST_WAITING + 1)
speaker: Speaker


def voices() -> list[dict]:
    return [
        {
            "id": name,
            "name": name[3:].capitalize(),
            "language": LANGUAGES[name[0]],
        }
        for name in speaker.styles
    ]


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "voice"
    sys_version = ""
    timeout = 30

    def log_message(self, *_):
        pass

    def answer(self, status: int, body: bytes = b"{}", kind: str = "application/json"):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def refuse(self, status: int):
        # What is left of the request was not read, so nothing can follow it.
        self.close_connection = True
        self.answer(status)

    # By itself, the answer to a wrong request repeats it.
    def send_error(self, code, message=None, explain=None):
        self.refuse(code)

    def do_GET(self):
        if self.path == "/health":
            self.answer(200)
        elif self.path == "/v1/audio/voices":
            self.answer(200, json.dumps({"mixes": True, "voices": voices()}).encode())
        elif self.path == "/v1/models":
            model = {"id": "kokoro", "object": "model", "name": "Kokoro"}
            model["output_modalities"] = ["speech"]
            self.answer(200, json.dumps({"object": "list", "data": [model]}).encode())
        else:
            self.refuse(404)

    def do_POST(self):
        if self.path != "/v1/audio/speech":
            return self.refuse(404)
        try:
            size = int(self.headers["Content-Length"])
        except (TypeError, ValueError):
            return self.refuse(411)
        if not 0 <= size <= MOST_BYTES:
            return self.refuse(413)
        try:
            asked = json.loads(self.rfile.read(size))
            text, voice = asked["input"], asked["voice"]
            speed = float(asked.get("speed", 1))
            if not (0.25 <= speed <= 4 and 0 < len(text) <= MOST_LETTERS):
                raise ValueError
            if asked.get("response_format", "mp3") != "mp3":
                raise ValueError
            speaker.style(voice)
        except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
            return self.refuse(400)
        if not places.acquire(blocking=False):
            return self.refuse(429)
        try:
            with turn:
                sound = mp3(speaker.say(text, voice, speed, self.gone))
        except NobodyListens:
            self.close_connection = True
            return
        except TooLong:
            return self.refuse(413)
        except Exception:
            return self.refuse(500)
        finally:
            places.release()
        self.answer(200, sound, "audio/mpeg")

    def gone(self) -> bool:
        """Whoever asked has hung up."""
        waiting, _, _ = select.select([self.connection], [], [], 0)
        try:
            return bool(waiting) and self.connection.recv(1, socket.MSG_PEEK) == b""
        except OSError:
            return True


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, *_):
        pass


def main():
    global speaker
    warnings.filterwarnings("ignore")
    folder = Path(os.environ.get("VOICE_FOLDER", "/model"))
    sounds = json.loads(Path(__file__).with_name("sounds.json").read_text())
    speaker = Speaker(folder, sounds, int(os.environ.get("VOICE_THREADS", "4")))
    # The first request in each language would otherwise wait for its dictionary.
    for language in "abjz":
        name = next(name for name in speaker.styles if name[0] == language)
        speaker.say({"j": "はい。", "z": "好。"}.get(language, "Yes."), name, 1, lambda: False)
    server = Server(("0.0.0.0", 8080), Handler)
    print(f"{len(speaker.styles)} voices are ready.", flush=True)
    nowhere = os.open(os.devnull, os.O_WRONLY)
    os.dup2(nowhere, sys.stdout.fileno())
    os.dup2(nowhere, sys.stderr.fileno())
    server.serve_forever()


if __name__ == "__main__":
    main()
