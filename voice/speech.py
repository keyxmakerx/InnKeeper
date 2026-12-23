"""Turns text into speech with Kokoro 82M. Nothing here writes to a file or a log."""

import re
import threading
from functools import cache
from pathlib import Path

import espeakng_loader
import lameenc
import numpy as np
import onnxruntime
from misaki import en, espeak, ja, zh

RATE = 24_000
# What the model can read at once, without the marks at both ends.
MOST_SOUNDS = 510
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


class Speaker:
    def __init__(self, folder: Path, sounds: dict[str, int], threads: int):
        self.sounds = sounds
        self.styles = {
            file.stem: np.fromfile(file, np.float32).reshape(-1, 1, 256)[:MOST_SOUNDS]
            for file in sorted((folder / "voices").glob("*.bin"))
            if file.stem[0] in LANGUAGES
        }
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1
        # Between requests the threads sleep instead of waiting busily.
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.model = onnxruntime.InferenceSession(
            folder / "model.onnx", options, providers=["CPUExecutionProvider"]
        )
        # What turns letters into sounds is not made for several threads.
        self.reading = threading.Lock()

    def style(self, voice: str) -> np.ndarray:
        """One voice, or two mixed in equal parts: `af_heart+bf_emma`."""
        names = voice.split("+")
        if len(names) > 2:
            raise KeyError
        return np.mean([self.styles[name] for name in names], axis=0)

    def say(self, text: str, voice: str, speed: float) -> np.ndarray:
        style = self.style(voice)
        with self.reading:
            parts = list(self.parts(text, voice[0]))
        said = []
        for part in parts:
            ids = [self.sounds[sound] for sound in part]
            wave = self.model.run(
                None,
                {
                    "input_ids": np.array([[0, *ids, 0]], np.int64),
                    "style": style[len(ids) - 1],
                    "speed": np.array([speed], np.float32),
                },
            )[0]
            said += [level(trim(wave.reshape(-1))), GAP]
        return np.concatenate(said[:-1]) if said else GAP

    def parts(self, text: str, language: str):
        """The sounds of a text, in pieces that the model can read at once."""
        heard = re.sub(r"\s*([—–…])", lambda mark: HEARD[mark[1]], text)
        sounds = "".join(s for s in reader(language)(heard) if s in self.sounds).strip()
        if len(sounds) <= MOST_SOUNDS:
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
                yield from self.parts(text[:cut], language)
                yield from self.parts(text[cut:], language)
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
