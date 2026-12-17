"""TDD: optimal line breaking, real metrics, APCA, and non-truncating type flow."""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from factoryos_render.typography import (  # noqa: E402
    FontMetrics,
    NeedsRewriteError,
    apca_contrast,
    apca_passes,
    break_lines,
    build_type_scale,
    greedy_lines,
    paginate_words,
    total_slack,
)


def _fake_metrics(widths):
    return FontMetrics(measure=lambda text: widths.get(text, len(text) * 10.0))


def test_font_metrics_use_real_widths():
    metrics = _fake_metrics({"W": 30.0, "i": 5.0})
    assert metrics.text_width("W") == 30.0
    assert metrics.word_widths(["i", "W"]) == [5.0, 30.0]


def test_break_lines_keeps_every_word_in_order():
    widths = [10, 20, 15, 25, 12, 18, 9]
    lines = break_lines(widths, line_width=60, space_width=5)
    flat = [i for line in lines for i in line]
    assert flat == list(range(len(widths)))


def test_break_lines_is_optimal_vs_greedy():
    widths = [3, 3, 3, 4, 3, 5, 2, 6, 3, 4]
    kw = dict(line_width=14, space_width=1)
    optimal = break_lines(widths, **kw)
    greedy = greedy_lines(widths, **kw)
    assert total_slack(optimal, widths, **kw) <= total_slack(greedy, widths, **kw)


def test_break_lines_empty_and_single_overlong():
    assert break_lines([], line_width=10) == []
    lines = break_lines([100.0], line_width=10)
    assert lines == [[0]]


def test_apca_white_on_black_is_strong_and_negative():
    lc = apca_contrast("#ffffff", "#000000")
    assert -112.0 <= lc <= -98.0


def test_apca_black_on_white_is_strong_and_positive():
    lc = apca_contrast("#000000", "#ffffff")
    assert 98.0 <= lc <= 112.0


def test_apca_same_colour_is_zero():
    assert apca_contrast("#777777", "#777777") == 0.0


def test_apca_passes_scales_with_size():
    assert apca_passes("#ffffff", "#000000", font_px=16) is True
    # Two near-identical mid greys are visually unreadable at body size.
    assert apca_passes("#8a8a8a", "#808080", font_px=16) is False


def test_type_scale_is_monotonic_and_floored():
    scale = build_type_scale(base_px=16, ratio=1.25, steps=6, min_px=12)
    assert scale[0] == 16
    assert all(s >= 12 for s in scale)
    assert all(b > a for a, b in zip(scale, scale[1:]))


def test_paginate_never_truncates_and_preserves_words():
    words = ["alpha", "beta", "gamma", "delta", "epsilon"]
    pages = paginate_words(words, max_chars=12)
    # Reconstruction is exact — nothing dropped or cut.
    rebuilt = " ".join(" ".join(page) for page in pages)
    assert rebuilt == " ".join(words)
    assert all(len(" ".join(page)) <= 12 for page in pages)


def test_paginate_raises_instead_of_cutting_long_word():
    with pytest.raises(NeedsRewriteError):
        paginate_words(["supercalifragilistic"], max_chars=8)