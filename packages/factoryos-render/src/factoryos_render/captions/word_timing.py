"""Word-level caption timing from real alignment sources.

Two authoritative sources are supported, in order of fidelity:

* ``words_from_edge_tts_boundaries`` — the ``WordBoundary`` events emitted by
  edge-tts. Offsets and durations are in 100-nanosecond ticks.
* ``words_from_alignment`` — per-word ``{word,start,end}`` seconds from a
  forced aligner (e.g. ctc-forced-aligner) run over Kokoro/external audio.

There is deliberately **no** characters-per-second (duration estimation)
fallback. A segment without real alignment raises ``AlignmentError`` so a
mis-timed caption can never ship silently.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Optional

TICKS_PER_SECOND = 10_000_000  # edge-tts WordBoundary uses 100-ns ticks


class AlignmentError(ValueError):
    """Raised when word timing cannot be derived from a real alignment."""


@dataclass(frozen=True)
class WordTiming:
    word: str
    start: float
    end: float

    @property
    def duration(self) -> float:
        return max(0.0, self.end - self.start)


def _coerce(value: Any) -> Dict[str, Any]:
    if isinstance(value, dict):
        return value
    # Support objects with attributes (e.g. edge-tts dataclasses).
    return {
        "type": getattr(value, "type", None),
        "offset": getattr(value, "offset", None),
        "duration": getattr(value, "duration", None),
        "text": getattr(value, "text", None),
        "word": getattr(value, "word", None),
        "start": getattr(value, "start", None),
        "end": getattr(value, "end", None),
    }


def _validate(words: List[WordTiming]) -> List[WordTiming]:
    if not words:
        raise AlignmentError("No word timings: alignment source produced zero words.")
    prev_end = -1.0
    for count, w in enumerate(words):
        if not w.word or not w.word.strip():
            raise AlignmentError(f"Word #{count} is empty.")
        if w.end < w.start:
            raise AlignmentError(f"Word #{count} ({w.word!r}) ends before it starts.")
        if w.start < prev_end - 1e-6:
            raise AlignmentError(f"Word #{count} ({w.word!r}) overlaps the previous word.")
        prev_end = w.end
    total = words[-1].end - words[0].start
    if total <= 0:
        raise AlignmentError("Alignment spans zero seconds.")
    return words


def words_from_edge_tts_boundaries(
    events: Iterable[Any], offset_seconds: float = 0.0
) -> List[WordTiming]:
    """Build word timings from edge-tts ``WordBoundary`` events (100-ns ticks)."""
    words: List[WordTiming] = []
    for raw in events:
        ev = _coerce(raw)
        kind = str(ev.get("type") or "").lower()
        if kind not in ("wordboundary", "word", "word_boundary"):
            continue
        text = ev.get("text") or ev.get("word")
        if not text:
            continue
        offset = ev.get("offset")
        duration = ev.get("duration") or 0
        if offset is None:
            # Some bindings already convert to seconds.
            start = float(ev.get("start") or 0.0) + offset_seconds
            end = float(ev.get("end") or start) + offset_seconds
        else:
            start = float(offset) / TICKS_PER_SECOND + offset_seconds
            end = (float(offset) + float(duration)) / TICKS_PER_SECOND + offset_seconds
        words.append(WordTiming(word=str(text), start=start, end=end))
    return _validate(words)


def words_from_alignment(
    items: Iterable[Any], offset_seconds: float = 0.0
) -> List[WordTiming]:
    """Build word timings from a forced aligner's ``{word,start,end}`` seconds."""
    words: List[WordTiming] = []
    for raw in items:
        ev = _coerce(raw)
        text = ev.get("word") or ev.get("text")
        start = ev.get("start")
        end = ev.get("end")
        if not text or start is None or end is None:
            raise AlignmentError(
                "Forced alignment item missing word/start/end; refusing to estimate."
            )
        words.append(
            WordTiming(
                word=str(text),
                start=float(start) + offset_seconds,
                end=float(end) + offset_seconds,
            )
        )
    return _validate(words)


def _tokenize(text: str) -> List[str]:
    return [t for t in text.replace("\n", " ").split(" ") if t]


def assert_words_cover_text(words: List[WordTiming], text: str) -> None:
    """Fail if the aligned words do not match the narration word-for-word."""
    expected = _tokenize(text)
    got = [w.word for w in words]
    if expected != got:
        raise AlignmentError(
            f"Aligned words ({len(got)}) do not match narration text ({len(expected)}); "
            "a word was dropped or invented."
        )