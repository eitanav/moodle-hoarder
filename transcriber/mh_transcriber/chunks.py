"""Splitting a long recording into chunks, and putting the pieces together.

Whisper is run on about five minutes at a time. A crash then costs minutes
instead of hours, and a loop the model gets stuck in ends with the chunk.
"""

from __future__ import annotations

import re
import unicodedata
import wave
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any

import numpy as np

RATE = 16000
CHUNK_SECONDS = 300.0
SEARCH_SECONDS = 60.0  # how far before the full length a pause is looked for
PAUSE_SECONDS = 0.4
OVERLAP_SECONDS = 4.0  # only where nobody paused
FRAME = RATE // 50  # 20 ms


@dataclass(frozen=True)
class Chunk:
    """``start``/``end`` are what the chunk is responsible for, in seconds.

    The audio given to the model is a little longer on a side where speech had
    to be cut (``lead``/``tail``); the words there are heard twice.
    """

    start: float
    end: float
    lead: float = 0.0
    tail: float = 0.0


@dataclass(frozen=True)
class Piece:
    """One segment in absolute seconds. ``words`` = (start, end, text)."""

    start: float
    end: float
    text: str
    words: tuple[tuple[float, float, str], ...] = ()


# --------------------------------------------------------------------------- #
# Audio
# --------------------------------------------------------------------------- #
def wav_seconds(path: Path) -> float:
    with wave.open(str(path), "rb") as wav:
        return wav.getnframes() / wav.getframerate()


def read_samples(path: Path, start: float, end: float) -> np.ndarray:
    """Part of a 16 kHz mono WAV as floats in -1..1."""

    with wave.open(str(path), "rb") as wav:
        if wav.getframerate() != RATE or wav.getnchannels() != 1 or wav.getsampwidth() != 2:
            raise ValueError("expected a 16 kHz mono 16-bit WAV")
        first = max(0, min(wav.getnframes(), round(start * RATE)))
        wav.setpos(first)
        raw = wav.readframes(max(0, round(end * RATE) - first))
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def loudness(samples: np.ndarray) -> np.ndarray:
    """RMS of every 20 ms."""

    n = len(samples) // FRAME
    if not n:
        return np.zeros(0, dtype=np.float32)
    frames = samples[: n * FRAME].reshape(n, FRAME)
    return np.sqrt(np.mean(frames * frames, axis=1))


# --------------------------------------------------------------------------- #
# Where to cut
# --------------------------------------------------------------------------- #
def find_pause(samples: np.ndarray) -> tuple[float, bool]:
    """Middle of the quietest 0.4 s, and whether that really is a pause.

    Compared with the speech around it, not with a fixed level: a noisy hall is
    louder in its pauses than a headset is in its words.
    """

    levels = loudness(samples)
    width = int(PAUSE_SECONDS * RATE / FRAME)
    if len(levels) <= width:
        return len(samples) / RATE / 2, False
    # The loudest frame of a window must be quiet, not the average: a window
    # with half a word in it is not a pause.
    windows = np.lib.stride_tricks.sliding_window_view(levels, width).max(axis=1)
    best = float(windows.min())
    speech = float(np.percentile(levels, 80))
    # Of several equal pauses take the last one, so that chunks stay long.
    at = int(np.flatnonzero(windows <= best * 1.05 + 1e-6)[-1])
    return (at + width / 2) * FRAME / RATE, best <= speech * 0.25


def plan_chunks(path: Path, *, chunk_seconds: float = CHUNK_SECONDS) -> list[Chunk]:
    """Cut a WAV into chunks at pauses in the speech."""

    total = wav_seconds(path)
    search = min(SEARCH_SECONDS, chunk_seconds / 2)
    chunks: list[Chunk] = []
    start, lead = 0.0, 0.0
    # A rest shorter than the search range joins the last chunk.
    while total - start > chunk_seconds + search:
        begin = start + chunk_seconds - search
        offset, real = find_pause(read_samples(path, begin, start + chunk_seconds))
        cut = round(begin + offset, 3)
        extra = 0.0 if real else OVERLAP_SECONDS
        chunks.append(Chunk(start, cut, lead, extra))
        start, lead = cut, extra
    chunks.append(Chunk(start, total, lead, 0.0))
    return chunks


# --------------------------------------------------------------------------- #
# From the model's segments to clean pieces with absolute times
# --------------------------------------------------------------------------- #
def absolute_pieces(raw: Iterable[Any], chunk: Chunk) -> list[Piece]:
    """Shift to absolute time and repair what Whisper gets wrong.

    Seen in practice: an end before the start, times past the end of the audio
    and segments that begin before the previous one ended.
    """

    base = chunk.start - chunk.lead
    limit = chunk.end + chunk.tail
    pieces: list[Piece] = []
    previous = base
    for segment in raw:
        text = str(getattr(segment, "text", "") or "").strip()
        if not text:
            continue
        start = min(limit, max(previous, base + _number(getattr(segment, "start", 0.0))))
        end = min(limit, max(start, base + _number(getattr(segment, "end", 0.0))))
        words = tuple(
            (min(limit, base + _number(w.start)), min(limit, base + _number(w.end)), str(w.word).strip())
            for w in (getattr(segment, "words", None) or ())
            if str(w.word).strip()
        )
        pieces.append(Piece(round(start, 3), round(end, 3), text, words))
        previous = start
    return pieces


def _number(value: Any) -> float:
    number = float(value or 0.0)
    return number if number == number and abs(number) < 1e9 else 0.0


def words_of(piece: Piece) -> list[tuple[float, float, str]]:
    """The words of a piece; times are spread evenly when the model gave none."""

    if piece.words:
        return list(piece.words)
    parts = piece.text.split()
    step = (piece.end - piece.start) / max(1, len(parts))
    return [(piece.start + i * step, piece.start + (i + 1) * step, w) for i, w in enumerate(parts)]


def plain(text: str) -> str:
    """Letters and digits only, for comparing what was said."""

    text = unicodedata.normalize("NFKD", text).casefold()
    return " ".join("".join(ch if ch.isalnum() else " " for ch in text if not unicodedata.combining(ch)).split())


def join_overlap(left: Sequence[Piece], right: Sequence[Piece], cut: float) -> tuple[list[Piece], list[Piece]]:
    """Two chunks heard the same few seconds around ``cut``: keep each word once.

    The model hears the edge of a chunk badly, and its times there are off by up
    to a second. So look for the same words on both sides first, and go over
    from left to right in the middle of what matches; times decide only when
    the two sides have nothing in common.
    """

    low, high = cut - OVERLAP_SECONDS - 1, cut + OVERLAP_SECONDS + 1
    a = [(i, w) for i, piece in enumerate(left) for w in words_of(piece) if w[1] > low]
    b = [(i, w) for i, piece in enumerate(right) for w in words_of(piece) if w[0] < high]
    match = SequenceMatcher(None, [plain(w[2]) for _, w in a], [plain(w[2]) for _, w in b], autojunk=False).find_longest_match()
    same = sum(len(plain(w[2])) for _, w in a[match.a : match.a + match.size])
    near = match.size and abs(a[match.a][1][0] - b[match.b][1][0]) < 3
    if near and (match.size >= 2 or same >= 4):
        half = (match.size + 1) // 2
        keep, skip = match.a + half, match.b + half
    else:
        keep = sum((w[0] + w[1]) / 2 < cut for _, w in a)
        skip = sum((w[0] + w[1]) / 2 < cut for _, w in b)
    return _trim(left, a, drop=range(keep, len(a))), _trim(right, b, drop=range(0, skip))


def _trim(pieces: Sequence[Piece], edge: list[tuple[int, tuple[float, float, str]]], drop: range) -> list[Piece]:
    gone: dict[int, set[tuple[float, float, str]]] = {}
    for n in drop:
        gone.setdefault(edge[n][0], set()).add(edge[n][1])
    out: list[Piece] = []
    for i, piece in enumerate(pieces):
        if i in gone:
            rest = [w for w in words_of(piece) if w not in gone[i]]
            if not rest:
                continue
            piece = Piece(round(rest[0][0], 3), round(max(rest[-1][1], rest[0][0]), 3), " ".join(w[2] for w in rest), tuple(rest))
        out.append(piece)
    return out


def merge(chunks: Sequence[Chunk], results: Sequence[Sequence[Piece]]) -> list[Piece]:
    """All chunks as one list, in order, every word once."""

    out: list[Piece] = []
    for chunk, pieces in zip(chunks, results):
        fresh = list(pieces)
        if chunk.lead and out and fresh:
            # Only the end of what we have can overlap; the rest stays as it is.
            tail = next((i for i, p in enumerate(out) if p.end > chunk.start - OVERLAP_SECONDS - 1), len(out))
            kept, fresh = join_overlap(out[tail:], fresh, chunk.start)
            out[tail:] = kept
        for piece in fresh:
            if out and piece.start < out[-1].end:
                # Times are never allowed to run backwards in the result.
                start = max(piece.start, out[-1].start)
                out[-1] = replace(out[-1], end=round(max(out[-1].start, min(out[-1].end, start)), 3))
                piece = replace(piece, start=round(start, 3), end=round(max(start, piece.end), 3))
            out.append(piece)
    return out


# --------------------------------------------------------------------------- #
# Text that nobody said
# --------------------------------------------------------------------------- #
# Whisper learned from subtitles, so on silence and noise it writes what stands
# at the end of subtitle files.
# Only wordings that cannot come from a lecture: "translated by" is biology.
_CREDITS = re.compile(
    r"^(?:כתוביות|תרגום וכתוביות|תרגום וסנכרון|תורגם וסונכרן|סונכרן)\b.*(?:על ידי|ע י|באדיבות)"
    r"|^תודה (?:רבה )?(?:על הצפייה|שצפיתם)|^נתראה בסרטון הבא"
    r"|(?:הירשמו|הרשמו|תירשמו) לערוץ|^אל תשכחו (?:לעשות |לתת )?לייק"
    r"|^(?:subtitles?|captions?) by\b|amara org|^thank(?:s| you) for watching"
    r"|like and subscribe|subscribe to (?:my|our|the) channel"
)
_SHORT = {"תודה", "תודה רבה", "תודה רבה לכם", "ביי", "להתראות", "מוזיקה", "מחיאות כפיים", "you", "bye", "thank you", "thanks", "music", "applause"}


def _collapse_loops(text: str) -> str:
    """"אז בעצם אז בעצם אז בעצם אז בעצם" -> "אז בעצם"."""

    words = text.split()
    keys = [plain(w) for w in words]
    for size in range(1, 9):
        out: list[str] = []
        i = 0
        while i < len(words):
            times = 1
            while keys[i : i + size] == keys[i + times * size : i + (times + 1) * size] and i + (times + 1) * size <= len(words):
                times += 1
            # Twice or three times is how people talk.
            if times >= 4:
                out += words[i : i + size]
                i += times * size
            else:
                out.append(words[i])
                i += 1
        if len(out) != len(words):
            words, keys = out, [plain(w) for w in out]
    return " ".join(words)


def remove_invented(
    pieces: Sequence[Piece], *, samples: np.ndarray, base: float, hints: str = "", doubtful: Sequence[bool] = ()
) -> list[Piece]:
    """Drop what the model wrote although nobody spoke, and lines stretched over silence.

    ``doubtful`` marks pieces the model itself took for silence.
    """

    levels = loudness(samples)
    if not len(levels):
        return list(pieces)
    floor, speech = (float(x) for x in np.percentile(levels, (10, 85)))
    # A student at the back is quiet too, so silence means: no louder than the
    # room itself.
    silence = max(0.0006, min(floor * 2, speech * 0.06))
    hint = f" {plain(hints)} "
    out: list[Piece] = []
    row = 0
    for i, piece in enumerate(pieces):
        said = plain(piece.text)
        if not said or _CREDITS.search(said):
            continue
        first = max(0, int((piece.start - base) * RATE / FRAME))
        part = levels[first : int((piece.end - base) * RATE / FRAME) + 1]
        if not len(part) or float(np.percentile(part, 95)) <= silence:
            continue
        # A line next to a long pause is often stretched over all of it.
        heard = np.flatnonzero(part > silence) * FRAME / RATE + first * FRAME / RATE + base
        if heard[0] - piece.start > 1:
            piece = replace(piece, start=round(float(heard[0]) - 0.2, 3))
        if piece.end - heard[-1] > 1:
            piece = replace(piece, end=round(float(heard[-1]) + 0.2, 3))
        # On silence it also repeats the hint it was given.
        if i < len(doubtful) and doubtful[i] and (said in _SHORT or (len(said.split()) > 1 and f" {said} " in hint)):
            continue
        row = row + 1 if out and plain(out[-1].text) == said else 0
        if row >= 2 and len(said.split()) > 1:
            continue
        text = _collapse_loops(piece.text)
        out.append(piece if text == piece.text else replace(piece, text=text, words=()))
    return out
