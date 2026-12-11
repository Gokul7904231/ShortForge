"""F06 G12 (safe area) regression for the brand layer.

G12 rejects artifacts that carry high-contrast overlay pixels inside the
platform-UI bands (top 160px, bottom 320px, right 120px). The brand watermark
used to be pasted at (940, 1800) - inside the bottom/right band - and real
renders were rejected with:

    G12 safe-area violation at t=0.20s (y=1811, x=989)

These tests pin the invariant: the brand layer may not change any pixel inside
the restricted bands, whatever the scene content does.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from factoryos_render.backends.image import (  # noqa: E402
    WATERMARK_ORIGIN,
    WATERMARK_SIZE,
    NativeFrameCompositor,
)

TOP_BAND, BOTTOM_BAND, RIGHT_BAND = 160, 320, 120
FRAME_WIDTH, FRAME_HEIGHT = 1080, 1920

RECIPES = [
    "KINETIC_HOOK",
    "BIG_NUMBER",
    "QUOTE_CARD",
    "STAT",
    "TIMELINE_BUILD",
    "HEADLINE_CARD",
    "SOURCE_CARD",
    "REDDIT_POST",
    "REDDIT_COMMENT",
    "QUESTION_CARD",
    "COUNTDOWN",
    "ANSWER_REVEAL",
    "MAP_ZOOM",
    "OUTRO_CTA",
    "FLAG_REVEAL",
]


def _in_restricted_band(x, y):
    return y < TOP_BAND or y >= FRAME_HEIGHT - BOTTOM_BAND or x >= FRAME_WIDTH - RIGHT_BAND


@pytest.mark.parametrize("recipe", RECIPES)
def test_brand_layer_never_touches_platform_ui_bands(recipe):
    props = {"background": {"kind": "SOLID", "value": "#0f172a"}, "scene_title": "Hover Masters"}
    compositor = NativeFrameCompositor()

    branded = compositor.render_frame(
        props, recipe, props, 0.5, caption_text="Hovering is expensive."
    ).convert("RGBA")
    clean_compositor = NativeFrameCompositor()
    clean_compositor._get_watermark = lambda: None  # type: ignore[method-assign]
    unbranded = clean_compositor.render_frame(
        props, recipe, props, 0.5, caption_text="Hovering is expensive."
    ).convert("RGBA")

    changed = []
    for y in range(FRAME_HEIGHT):
        for x in range(FRAME_WIDTH):
            if branded.getpixel((x, y)) != unbranded.getpixel((x, y)) and _in_restricted_band(x, y):
                changed.append((x, y))

    assert changed == [], f"brand layer wrote {len(changed)} pixels into restricted bands: {changed[:5]}"


def test_watermark_geometry_is_inside_content_safe_area():
    x, y = WATERMARK_ORIGIN
    assert x > 0 and y >= TOP_BAND
    assert x + WATERMARK_SIZE <= FRAME_WIDTH - RIGHT_BAND
    assert y + WATERMARK_SIZE <= FRAME_HEIGHT - BOTTOM_BAND
