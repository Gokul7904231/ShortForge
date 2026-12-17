"""ASS karaoke (``\\k``) rendering from word-level caption timing.

Constraints are enforced fail-closed:

* at most two rendered lines per cue (words are re-flowed into extra cues, never
  truncated),
* each cue is on screen for 0.8-2.5 s (except a single word physically longer
  than 2.5 s, which cannot be shortened without lying about its duration),
* the cue box is centred inside the platform safe-area rectangle and sized so
  every wrapped line fits the safe width.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import List, Optional, Sequence

from ..backends.safe_areas import (
    UNION_PLATFORM,
    SafeAreaRect,
    compute_safe_area_rect,
)
from .word_timing import AlignmentError, WordTiming

MIN_DISPLAY_SECONDS = 0.8
MAX_DISPLAY_SECONDS = 2.5
AVG_GLYPH_RATIO = 0.55  # conservative glyph-width / font-size estimate


@dataclass(frozen=True)
class Cue:
    words: Sequence[WordTiming]
    start: float
    end: float

    @property
    def duration(self) -> float:
        return max(0.0, self.end - self.start)


def group_words_into_cues(
    words: Sequence[WordTiming],
    min_display: float = MIN_DISPLAY_SECONDS,
    max_display: float = MAX_DISPLAY_SECONDS,
) -> List[Cue]:
    if not words:
        raise AlignmentError("No words to group into caption cues.")
    cues: List[Cue] = []
    i = 0
    n = len(words)
    while i < n:
        start = words[i].start
        j = i
        while j + 1 < n and (words[j + 1].end - start) <= max_display:
            j += 1
        end = max(words[j].end, start + min_display)
        cues.append(Cue(words=words[i : j + 1], start=start, end=end))
        i = j + 1
    return cues


def _wrap_lines(words: Sequence[WordTiming], max_chars: int) -> List[List[WordTiming]]:
    lines: List[List[WordTiming]] = []
    current: List[WordTiming] = []
    length = 0
    for w in words:
        add = len(w.word) + (1 if current else 0)
        if current and length + add > max_chars:
            lines.append(current)
            current = [w]
            length = len(w.word)
        else:
            current.append(w)
            length += add
    if current:
        lines.append(current)
    return lines


def _split_into_line_limited_groups(
    words: Sequence[WordTiming], max_chars: int, max_lines: int
) -> List[List[WordTiming]]:
    """Split a run of words into groups that each wrap to at most ``max_lines``."""
    groups: List[List[WordTiming]] = []
    current: List[WordTiming] = []
    for w in words:
        candidate = current + [w]
        if current and len(_wrap_lines(candidate, max_chars)) > max_lines:
            groups.append(current)
            current = [w]
        else:
            current = candidate
    if current:
        groups.append(current)
    return groups


def _ass_time(seconds: float) -> str:
    cs = max(0, int(round(seconds * 100)))
    h, cs = divmod(cs, 360000)
    m, cs = divmod(cs, 6000)
    s, cs = divmod(cs, 100)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def _karaoke_text(lines: List[List[WordTiming]]) -> str:
    rendered: List[str] = []
    for line in lines:
        parts = []
        for w in line:
            centiseconds = max(1, int(round(w.duration * 100)))
            parts.append(f"{{\\k{centiseconds}}}{w.word}")
        rendered.append(" ".join(parts))
    return "\\N".join(rendered)


def _geometry(
    rect: SafeAreaRect, font_size: int, avg_glyph_ratio: float
) -> tuple[int, int, int, int]:
    safe_w = rect.width
    safe_h = rect.height
    max_chars = max(8, int(safe_w / max(1.0, font_size * avg_glyph_ratio)))
    line_height = int(round(font_size * 1.2))
    max_lines_fit = max(1, safe_h // max(1, line_height))
    return max_chars, line_height, max_lines_fit, safe_w


def build_ass(
    words: Sequence[WordTiming],
    width: int = 1080,
    height: int = 1920,
    platform: str = UNION_PLATFORM,
    *,
    font_name: str = "Inter",
    font_size: int = 64,
    max_lines: int = 2,
    min_display: float = MIN_DISPLAY_SECONDS,
    max_display: float = MAX_DISPLAY_SECONDS,
) -> str:
    if not words:
        raise AlignmentError("No words to render as ASS karaoke.")
    rect = compute_safe_area_rect(width, height, platform)
    max_chars, line_height, max_lines_fit, safe_w = _geometry(
        rect, font_size, AVG_GLYPH_RATIO
    )
    effective_max_lines = min(max_lines, max_lines_fit)
    center_x = (rect.left + rect.right) // 2
    center_y = (rect.top + rect.bottom) // 2

    dialogues: List[str] = []
    for cue in group_words_into_cues(words, min_display, max_display):
        groups = _split_into_line_limited_groups(
            cue.words, max_chars, effective_max_lines
        )
        for group in groups:
            if not group:
                continue
            start = group[0].start
            end = max(group[-1].end, start + min_display)
            duration = end - start
            # Fail-closed on display budget (single long word is the only excuse).
            if len(group) > 1 and duration > max_display + 1e-6:
                raise AlignmentError(
                    f"Caption cue exceeds {max_display}s display budget ({duration:.2f}s)."
                )
            lines = _wrap_lines(group, max_chars)
            if len(lines) > effective_max_lines:
                raise AlignmentError(
                    f"Caption cue needs {len(lines)} lines > {effective_max_lines} allowed."
                )
            widest = max(len(" ".join(w.word for w in line)) for line in lines)
            if widest * font_size * AVG_GLYPH_RATIO > safe_w + 1:
                raise AlignmentError(
                    "Wrapped caption line is wider than the safe-area box."
                )
            text = _karaoke_text(lines)
            prefix = f"{{\\an5\\pos({center_x},{center_y})\\q2}}"
            dialogues.append(
                f"Dialogue: 0,{_ass_time(start)},{_ass_time(end)},Karaoke,,0,0,0,,{prefix}{text}"
            )

    header = (
        "[Script Info]\n"
        "ScriptType: v4.00+\n"
        f"PlayResX: {width}\n"
        f"PlayResY: {height}\n"
        "WrapStyle: 2\n"
        "ScaledBorderAndShadow: yes\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, "
        "ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, "
        "MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Karaoke,{font_name},{font_size},&H00FFFFFF,&H000088FF,&H00000000,"
        "&H80000000,0,0,0,0,100,100,0,0,1,3,1,5,0,0,0,1\n\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    return header + "\n".join(dialogues) + "\n"