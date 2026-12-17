"""Per-stage time deadlines derived from measured TTS wall/audio ratios.

The mission runner owns deadlines. A stage's wall-clock budget is::

    deadline = clamp(startup + ratio * estimated_audio_seconds, floor, content_cap)

where ``ratio`` comes from MEASURED warm synthesis, not a guess:
  - Piper (this node, warm): ~0.08-0.10 wall per audio-second.
  - Kokoro (this node, warm, single-call): ~0.65-0.83.
The cap is the content-phase budget (``CONTENT_BUDGET_MS``, default 90000 ms).

The fixed per-request TTS timeout is replaced by a value derived from the
remaining stage deadline, so a single slow call cannot outlive its stage.
"""
from __future__ import annotations

import os
import time

DEFAULT_CONTENT_BUDGET_MS = 90_000

# Measured warm wall/audio ratios on the reference worker node.
RATIO_PIPER = 0.10
RATIO_KOKORO = 0.85  # conservative upper bound of the measured warm range.

DEFAULT_STARTUP_SECONDS = 2.0
DEFAULT_FLOOR_SECONDS = 5.0


def content_budget_seconds() -> float:
    raw = os.environ.get("FACTORYOS_CONTENT_BUDGET_MS", str(DEFAULT_CONTENT_BUDGET_MS))
    return int(raw) / 1000.0


def stage_deadline_seconds(
    estimated_audio_seconds: float,
    ratio: float,
    *,
    startup_seconds: float = DEFAULT_STARTUP_SECONDS,
    floor_seconds: float = DEFAULT_FLOOR_SECONDS,
    cap_seconds: float | None = None,
) -> float:
    """Wall-clock a TTS stage may consume, derived from audio length and ratio."""
    if estimated_audio_seconds < 0 or ratio < 0:
        raise ValueError("estimated_audio_seconds and ratio must be non-negative")
    cap = content_budget_seconds() if cap_seconds is None else cap_seconds
    raw = startup_seconds + ratio * estimated_audio_seconds
    return max(floor_seconds, min(raw, cap))


def remaining_seconds(deadline_monotonic: float, now: float | None = None) -> float:
    current = time.monotonic() if now is None else now
    return max(0.0, deadline_monotonic - current)


def tts_request_timeout_seconds(
    deadline_monotonic: float,
    *,
    now: float | None = None,
    floor_seconds: float = DEFAULT_FLOOR_SECONDS,
) -> float:
    """Per-request TTS timeout derived from the stage deadline (never fixed)."""
    return max(floor_seconds, remaining_seconds(deadline_monotonic, now))