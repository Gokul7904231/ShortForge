"""TDD: caption word timing must come from real alignment, never estimation."""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from factoryos_render.captions.word_timing import (  # noqa: E402
    TICKS_PER_SECOND,
    AlignmentError,
    assert_words_cover_text,
    words_from_alignment,
    words_from_edge_tts_boundaries,
)


def test_edge_tts_boundaries_convert_ticks_to_seconds():
    events = [
        {"type": "WordBoundary", "offset": 0, "duration": TICKS_PER_SECOND, "text": "Hello"},
        {"type": "WordBoundary", "offset": TICKS_PER_SECOND, "duration": 2 * TICKS_PER_SECOND, "text": "world"},
    ]
    words = words_from_edge_tts_boundaries(events)
    assert [(w.word, round(w.start, 3), round(w.end, 3)) for w in words] == [
        ("Hello", 0.0, 1.0),
        ("world", 1.0, 3.0),
    ]


def test_edge_tts_ignores_non_word_events():
    events = [
        {"type": "SessionStart", "offset": 0, "duration": 0, "text": ""},
        {"type": "WordBoundary", "offset": 0, "duration": TICKS_PER_SECOND, "text": "Hi"},
    ]
    assert [w.word for w in words_from_edge_tts_boundaries(events)] == ["Hi"]


def test_offset_seconds_is_applied():
    events = [{"type": "WordBoundary", "offset": 0, "duration": TICKS_PER_SECOND, "text": "Hi"}]
    words = words_from_edge_tts_boundaries(events, offset_seconds=5.0)
    assert words[0].start == pytest.approx(5.0)


def test_no_words_raises_instead_of_estimating():
    with pytest.raises(AlignmentError):
        words_from_edge_tts_boundaries([])


def test_overlap_raises():
    events = [
        {"type": "WordBoundary", "offset": 0, "duration": 2 * TICKS_PER_SECOND, "text": "a"},
        {"type": "WordBoundary", "offset": TICKS_PER_SECOND, "duration": TICKS_PER_SECOND, "text": "b"},
    ]
    with pytest.raises(AlignmentError):
        words_from_edge_tts_boundaries(events)


def test_forced_alignment_words():
    items = [
        {"word": "one", "start": 0.0, "end": 0.4},
        {"word": "two", "start": 0.4, "end": 0.9},
    ]
    assert [w.word for w in words_from_alignment(items)] == ["one", "two"]


def test_forced_alignment_missing_times_refuses_to_estimate():
    with pytest.raises(AlignmentError):
        words_from_alignment([{"word": "one"}])


def test_assert_words_cover_text_matches():
    words = words_from_alignment(
        [{"word": "a", "start": 0.0, "end": 0.3}, {"word": "b", "start": 0.3, "end": 0.6}]
    )
    assert_words_cover_text(words, "a b")  # no raise


def test_assert_words_cover_text_detects_dropped_word():
    words = words_from_alignment([{"word": "a", "start": 0.0, "end": 0.3}])
    with pytest.raises(AlignmentError):
        assert_words_cover_text(words, "a b")