"""TDD: per-platform safe zones replace the single G12 band set.

Measured margins for 1080x1920 (platform UI chrome), scaled uniformly by
width/1080 for other resolutions. `union` is the per-edge maximum, so a frame
rendered for the strictest platform is accept-able on all three.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from factoryos_render.backends.safe_areas import (  # noqa: E402
    PLATFORM_SAFE_MARGINS,
    compute_safe_area_rect,
    resolve_margins,
    union_margins,
)

EXPECTED = {
    "youtube_shorts": (288, 672, 48, 192),
    "reels_stories": (269, 672, 65, 65),
    "tiktok": (240, 660, 120, 300),
}


@pytest.mark.parametrize("platform,margins", EXPECTED.items())
def test_platform_margins_are_the_measured_values(platform, margins):
    top, bottom, left, right = margins
    got = PLATFORM_SAFE_MARGINS[platform]
    assert (got.top, got.bottom, got.left, got.right) == (top, bottom, left, right)


def test_union_is_per_edge_maximum():
    top, bottom, left, right = union_margins()
    assert (top, bottom, left, right) == (288, 672, 120, 300)


def test_union_mode_box_at_1080x1920():
    rect = compute_safe_area_rect(1080, 1920, "union")
    # box x120-780, y288-1248 (exclusive upper bounds)
    assert (rect.left, rect.right) == (120, 779)
    assert (rect.top, rect.bottom) == (288, 1247)


@pytest.mark.parametrize("platform,margins", EXPECTED.items())
def test_selected_platform_box_at_1080x1920(platform, margins):
    top, bottom, left, right = margins
    rect = compute_safe_area_rect(1080, 1920, platform)
    assert rect.left == left
    assert rect.top == top
    assert rect.right == 1080 - right - 1
    assert rect.bottom == 1920 - bottom - 1


@pytest.mark.parametrize("platform", list(EXPECTED))
def test_margins_scale_by_width_over_1080(platform):
    margins = resolve_margins(platform)
    rect = compute_safe_area_rect(720, 1280, platform)
    scale = 720 / 1080.0
    assert rect.left == round(margins.left * scale)
    assert rect.top == round(margins.top * scale)
    assert rect.right == 720 - round(margins.right * scale) - 1
    assert rect.bottom == 1280 - round(margins.bottom * scale) - 1


def test_legacy_band_override_can_only_narrow_the_box():
    wide = compute_safe_area_rect(1080, 1920, "union")
    narrowed = compute_safe_area_rect(1080, 1920, "union", safe_top=400, safe_bottom=800)
    assert narrowed.top == 400 and wide.top == 288
    assert narrowed.bottom == 1920 - 800 - 1 and wide.bottom == 1247
    # A looser legacy band may not widen the measured margin.
    looser = compute_safe_area_rect(1080, 1920, "union", safe_top=10, safe_bottom=10)
    assert looser.top == 288 and looser.bottom == 1247


def test_boundary_edges_are_inclusive():
    rect = compute_safe_area_rect(1080, 1920, "union")
    # Edges are inside; one pixel beyond is outside.
    assert rect.left == 120 and rect.right == 779
    assert rect.top == 288 and rect.bottom == 1247
    assert not (rect.left - 1 <= rect.right and rect.left - 1 >= rect.left)
    assert rect.width == 779 - 120 + 1
    assert rect.height == 1247 - 288 + 1
