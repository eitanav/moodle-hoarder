"""Stands in for faster-whisper: real weights cannot be part of the tests.

It does listen to the audio. ``speech.py`` writes every word as two tones, and
this reads them back, with the habits of the real model: times that are off,
a wrong word where the audio starts or ends inside a word, subtitle credits on
silence, one line repeated for ever, running out of memory, and ending the
whole process. ``MH_FAKE`` (JSON) chooses which of these happen.
"""

import json
import os
import random
import time
from types import SimpleNamespace

import numpy as np

RATE = 16000


def options():
    return json.loads(os.environ.get("MH_FAKE") or "{}")


def _runs(samples):
    """Start and end of every stretch of sound, in samples."""

    step = RATE // 100
    n = len(samples) // step
    loud = np.abs(samples[: n * step].reshape(n, step)).max(axis=1) > 0.05
    edges = np.flatnonzero(np.diff(np.concatenate([[False], loud, [False]]).astype(int)))
    return [(a * step, b * step) for a, b in edges.reshape(-1, 2)]


def _word(samples):
    middle = samples[len(samples) // 6 : -len(samples) // 6]
    spectrum = np.abs(np.fft.rfft(middle * np.hanning(len(middle)), 1 << 15))
    at = np.fft.rfftfreq(1 << 15, 1 / RATE)
    low = at[np.argmax(np.where((at > 280) & (at < 1320), spectrum, 0))]
    high = at[np.argmax(np.where((at > 1480) & (at < 2520), spectrum, 0))]
    return f"מילה{round((high - 1500) / 20) * 50 + round((low - 300) / 20)}"


class WhisperModel:
    def __init__(self, path, device="auto", compute_type="default", **_):
        self.device, self.compute = device, compute_type
        o = options()
        if device == "cuda" and o.get("load_error"):
            raise RuntimeError(o["load_error"])

    def _trouble(self, seconds):
        o = options()
        marker = o.get("marker")  # misfortune that happens once
        for what in ("oom", "die"):
            when = o.get(what)
            if when is None or seconds < when or self.device not in o.get("on", ["cuda"]) or self.compute in o.get("spare", []):
                continue
            if marker:
                if os.path.exists(marker):
                    continue
                open(marker, "w").close()
            if what == "die":
                os._exit(139)
            raise RuntimeError("CUDA failed with error out of memory")

    def transcribe(self, audio, language=None, beam_size=5, word_timestamps=False, hotwords=None, **_):
        o = options()
        rng = random.Random(len(audio))
        loud = [r for r in _runs(audio) if r[1] - r[0] > RATE * 0.05]
        words = []
        for a, b in loud:
            cut = a < RATE * 0.02 or b > len(audio) - RATE * 0.02
            words.append((a / RATE, b / RATE, "קטועה" if cut else _word(audio[a:b])))

        def segments():
            if word_timestamps and o.get("no_words"):
                raise RuntimeError("The model configuration does not contain the field 'alignment_heads' which ...")
            heard = 0.0
            if o.get("invent") and (not words or words[0][0] > 3):
                yield SimpleNamespace(start=0.0, end=2.9, text=" כתוביות על ידי צופים נאמנים", words=None, no_speech_prob=0.9)
            for i in range(0, len(words), 8):
                part = words[i : i + 8]
                heard = part[-1][1]
                time.sleep(float(o.get("slow", 0)))
                self._trouble(heard)
                shake = lambda t: max(0.0, t + rng.uniform(-0.25, 0.25))  # noqa: E731
                yield SimpleNamespace(
                    start=shake(part[0][0]), end=shake(part[-1][1]) + (40 if i + 8 >= len(words) and o.get("late") else 0),
                    text=" " + " ".join(w for *_, w in part), no_speech_prob=0.01,
                    words=[SimpleNamespace(start=shake(a), end=shake(b), word=" " + w) for a, b, w in part] if word_timestamps else None,
                )
            if o.get("invent"):
                last = heard + 0.5
                for n in range(6):
                    yield SimpleNamespace(start=last, end=last + 0.2, text=" תודה רבה.", words=None, no_speech_prob=0.8)

        return segments(), SimpleNamespace(duration=len(audio) / RATE, language=language or "he")
