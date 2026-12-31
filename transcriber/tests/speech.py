"""Writes "recordings" the fake model can read: every word is two tones."""

import random
import wave

import numpy as np

RATE = 16000


def make_recording(path, words, *, gap=0.12, pause=0.7, sentence=9, noise=0.002, silence=(), level=0.3, seed=1):
    """``silence`` = {word index: seconds}. Returns (text, start, end) of each word."""

    rng, noisy = random.Random(seed), np.random.default_rng(seed)
    quiet = dict(silence)
    parts, said, at = [], [], 0.0

    def add(samples):
        nonlocal at
        parts.append(samples)
        at += len(samples) / RATE

    add(np.zeros(int(0.5 * RATE)))
    for i in range(words):
        add(np.zeros(int(quiet.get(i, 0) * RATE)))
        t = np.arange(int(rng.uniform(0.18, 0.4) * RATE)) / RATE
        start = at
        add(level * (np.sin(2 * np.pi * (300 + i % 50 * 20) * t) + np.sin(2 * np.pi * (1500 + i // 50 * 20) * t)))
        said.append((f"מילה{i}", start, at))
        add(np.zeros(int((pause if sentence and i % sentence == sentence - 1 else gap) * RATE)))
    add(np.zeros(int(0.5 * RATE)))
    samples = np.concatenate(parts)
    samples = samples + noisy.normal(0, noise, len(samples))
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(RATE)
        wav.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
    return said
