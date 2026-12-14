"""TDD: ASS karaoke generation obeys the safe box, line and display budgets."""

import os
import re
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from factoryos_render.captions.ass_karaoke import (  # noqa: E402
    MAX_DISPLAY_SECONDS,
    MIN_DISPLAY_SECONDS,
    build_ass,
    group_words_into_cues,
)
from factoryos_render.captions.word_timing import AlignmentError, WordTiming  # noqa: E402

_DIALOGUE_RE = re.compile(r"^Dialogue: 0,(?P<start>[^,]+),(?P<end>[^,]+),(?P<rest>.*)$")


def _t(seconds: float) -> float:
    return seconds


def _words(spec):
    out = []
    t = 0.0
    for word, dur in spec:
        out.append(WordTiming(word=word, start=t, end=t + dur))
        t += dur
    return out


def _parse_ass_time(value: str) -> float:
    h, m, rest = value.split(":")
    s, cs = rest.split(".")
    return int(h) * 3600 + int(m) * 60 + int(s) + int(cs) / 100.0


def _dialogues(ass: str):
    return [line for line in ass.splitlines() if line.startswith("Dialogue:")]


def test_ass_has_required_sections_and_karaoke():
    ass = build_ass(_words([("Hello", 0.3), ("there", 0.4), ("friend", 0.4)]))
    assert "[Script Info]" in ass and "PlayResX: 1080" in ass and "PlayResY: 1920" in ass
    assert "[Events]" in ass
    dialogues = _dialogues(ass)
    assert dialogues
    # Karaoke \k tag appears once per word.
    assert dialogues[0].count("\\k") >= 3


def test_union_box_center_is_used():
    ass = build_ass(_words([("Hi", 0.5)]))
    # union rect: left=120 right=779 top=288 bottom=1247 -> center (449, 767)
    assert "\\pos(449,767)" in ass


def test_cue_display_within_budget():
    words = _words([(f"w{i}", 0.25) for i in range(20)])  # 5s total
    ass = build_ass(words)
    for line in _dialogues(ass):
        m = _DIALOGUE_RE.match(line)
        start = _parse_ass_time(m.group("start"))
        end = _parse_ass_time(m.group("end"))
        assert end - start >= MIN_DISPLAY_SECONDS - 0.02
        assert end - start <= MAX_DISPLAY_SECONDS + 0.02


def test_at_most_two_lines_per_dialogue():
    # Force wrapping with long words in a narrow-ish box; never more than 2 lines.
    words = _words([("extraordinarily", 0.4), ("representative", 0.4), ("constellation", 0.4)])
    ass = build_ass(words, font_size=72)
    for line in _dialogues(ass):
        text = line.split(",,", 1)[-1]
        assert text.count("\\N") <= 1


def test_group_words_respects_max_display():
    words = _words([(f"w{i}", 0.3) for i in range(10)])
    cues = group_words_into_cues(words, MIN_DISPLAY_SECONDS, MAX_DISPLAY_SECONDS)
    for cue in cues:
        assert cue.duration <= MAX_DISPLAY_SECONDS + 1e-6


def test_empty_words_raises():
    with pytest.raises(AlignmentError):
        build_ass([])