"""Turns text into speech with Kokoro 82M. Nothing here writes to a file or a log."""

import re
import threading
from collections.abc import Callable
from functools import cache
from pathlib import Path

import espeakng_loader
import lameenc
import numpy as np
import onnxruntime
from misaki import en, espeak, ja, zh

RATE = 24_000
# The model can read 510 sounds at once, without the marks at both ends. At the usual
# pace this many last about 15 seconds. When it is slower, a piece has fewer.
MOST_AT_ONCE = 250
# At the usual pace, in one text. 4 threads need 30 to 40 seconds for them, and
# InnKeeper waits for 50. A part that the app sends has 500 at most, unless it is odd.
MOST_SOUNDS = 2_400
# The first letter of a voice's name.
LANGUAGES = {
    "a": "en-US",
    "b": "en-GB",
    "e": "es",
    "f": "fr",
    "h": "hi",
    "i": "it",
    "j": "ja",
    "p": "pt-BR",
    "z": "zh",
}
ESPEAK = {"e": "es", "f": "fr-fr", "h": "hi", "i": "it", "p": "pt-br"}
GAP = np.zeros(RATE // 5, np.float32)
# The model hurries over these two. Written this way, it stops for a moment.
HEARD = {"—": ", —", "–": ", —", "…": "..."}
# Nobody can follow so long a number. It is read figure by figure.
LONG_NUMBER = re.compile(r"\d{7,}|\d(?:,?\d){15,}")


class TooLong(Exception):
    """Saying this would take longer than anybody waits for it."""


class NobodyListens(Exception):
    pass


class Speaker:
    def __init__(self, folder: Path, sounds: dict[str, int], threads: int):
        self.sounds = sounds
        self.styles = {
            file.stem: np.fromfile(file, np.float32).reshape(-1, 1, 256)[:MOST_AT_ONCE]
            for file in sorted((folder / "voices").glob("*.bin"))
            if file.stem[0] in LANGUAGES
        }
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1
        # Between requests the threads sleep instead of waiting busily.
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        # Every piece has another size, so a plan for its memory would never be used again.
        options.enable_mem_pattern = False
        self.model = onnxruntime.InferenceSession(
            folder / "model.onnx", options, providers=["CPUExecutionProvider"]
        )
        # Without this, it keeps the memory of the longest piece for good.
        self.tidy = onnxruntime.RunOptions()
        self.tidy.add_run_config_entry("memory.enable_memory_arena_shrinkage", "cpu:0")
        # What turns letters into sounds is not made for several threads.
        self.reading = threading.Lock()

    def style(self, voice: str) -> np.ndarray:
        """One voice, or two mixed in equal parts: `af_heart+bf_emma`."""
        names = voice.split("+")
        if len(names) > 2:
            raise KeyError
        return np.mean([self.styles[name] for name in names], axis=0)

    def say(
        self, text: str, voice: str, speed: float, gone: Callable[[], bool]
    ) -> np.ndarray:
        """Asks before each piece whether whoever wanted it is `gone`."""

        def check():
            if gone():
                raise NobodyListens

        style = self.style(voice)
        text = LONG_NUMBER.sub(lambda long: " ".join(long[0].replace(",", "")), text)
        with self.reading:
            if len(self.heard(text, voice[0])) > MOST_SOUNDS * speed:
                raise TooLong
            most = int(MOST_AT_ONCE * min(speed, 1))
            parts = list(self.parts(text, voice[0], most, check))
        said = []
        for part in parts:
            check()
            ids = [self.sounds[sound] for sound in part]
            wave = self.model.run(
                None,
                {
                    "input_ids": np.array([[0, *ids, 0]], np.int64),
                    "style": style[len(ids) - 1],
                    "speed": np.array([speed], np.float32),
                },
                self.tidy,
            )[0]
            said += [level(trim(wave.reshape(-1))), GAP]
        return np.concatenate(said[:-1]) if said else GAP

    def heard(self, text: str, language: str) -> str:
        """The sounds of a text."""
        text = re.sub(r"\s*([—–…])", lambda mark: HEARD[mark[1]], text)
        return "".join(s for s in reader(language)(text) if s in self.sounds).strip()

    def parts(self, text: str, language: str, most: int, check: Callable[[], None]):
        """The sounds of a text, in pieces of at most so many."""
        check()
        sounds = self.heard(text, language)
        if len(sounds) <= most:
            if re.search(r"\w", sounds):
                yield sounds
            return
        middle = len(text) // 2
        # The end of a sentence nearest to the middle, else of a clause, else of a word.
        for pattern in (r"[.!?…]+\W*\s", r"[,;:—–]\s*", r"\s", ""):
            ends = [found.end() for found in re.finditer(pattern, text)]
            ends = [end for end in ends if text[:end].strip() and text[end:].strip()]
            if ends:
                cut = min(ends, key=lambda end: abs(end - middle))
                yield from self.parts(text[:cut], language, most, check)
                yield from self.parts(text[cut:], language, most, check)
                return


@cache
def reader(language: str):
    """Turns text into the sounds that the model was taught with."""
    if language in ESPEAK:
        read = espeak.EspeakG2P(ESPEAK[language])
    elif language == "j":
        japanese = ja.JAG2P(version="pyopenjtalk")
        # It writes the melody behind the sounds, which this model does not know.
        return lambda text: "".join(
            (word.phonemes or "") + word.whitespace for word in japanese(text)[1]
        )
    elif language == "z":
        read = zh.ZHG2P()
    else:
        british = language == "b"
        read = en.G2P(
            trf=False, british=british, fallback=espeak.EspeakFallback(british=british)
        )
    return lambda text: read(text)[0] or ""


def trim(wave: np.ndarray) -> np.ndarray:
    """Without the silence at both ends, so that the listener sets the pauses."""
    loud = np.flatnonzero(np.abs(wave) > 0.01)
    if not loud.size:
        return wave[:0]
    edge = RATE // 25
    return wave[max(loud[0] - edge, 0) : loud[-1] + 2 * edge]


def level(wave: np.ndarray) -> np.ndarray:
    """As loud as the others: by themselves, some voices are twice as loud."""
    if not wave.size:
        return wave
    wanted = 0.09 / max(float(np.sqrt(np.mean(wave**2))), 1e-6)
    return wave * min(np.clip(wanted, 0.5, 2.5), 0.95 / float(np.abs(wave).max()))


def pcm(wave: np.ndarray) -> bytes:
    return (np.clip(wave, -1, 1) * 32767).astype("<i2").tobytes()


def mp3(wave: np.ndarray) -> bytes:
    encoder = lameenc.Encoder()
    encoder.silence()
    encoder.set_bit_rate(64)
    encoder.set_in_sample_rate(RATE)
    encoder.set_channels(1)
    encoder.set_quality(5)
    return bytes(encoder.encode(pcm(wave)) + encoder.flush())
