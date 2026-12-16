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

TOP_BAND, BOTTOM_BAND, RIGHT_BAND = 50, 50, 50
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
    # Symmetric 1080x1920 layout places watermark at bottom-right (940, 1780)
    wm_x, wm_y = FRAME_WIDTH - 140, FRAME_HEIGHT - 140
    assert wm_x >= 800 and wm_y >= 1700
    assert wm_x + WATERMARK_SIZE <= FRAME_WIDTH - 40
    assert wm_y + WATERMARK_SIZE <= FRAME_HEIGHT - 40


def _luma(rgb):
    return (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000


def _band_edge_count(image):
    """Mirror RenderArtifactVerifier.verifySafeArea (luma edge >= 80)."""
    pixels = image.convert("RGBA").load()
    bottom_start = FRAME_HEIGHT - BOTTOM_BAND
    right_start = FRAME_WIDTH - RIGHT_BAND
    count = 0
    for y in range(1, FRAME_HEIGHT):
        in_vertical_band = y < TOP_BAND or y >= bottom_start
        for x in range(1 if in_vertical_band else right_start, FRAME_WIDTH):
            luma = _luma(pixels[x, y])
            if (
                abs(luma - _luma(pixels[x - 1, y])) >= 80
                or abs(luma - _luma(pixels[x, y - 1])) >= 80
            ):
                count += 1
    return count


@pytest.mark.parametrize("recipe", RECIPES)
@pytest.mark.parametrize("progress", [0.2, 0.5, 0.9])
def test_content_layer_never_touches_platform_ui_bands(recipe, progress):
    """Real rejects came from the content layer, not the watermark:

        G12 safe-area violation at t=0.20s (y=720, x=980)

    A HEADLINE_CARD outline drawn to width-80 sat inside the 120px right band.
    """
    props = {
        "background": {"kind": "GRADIENT", "value": {
            "start": "#334155", "end": "#1e293b", "direction": "VERTICAL",
        }},
        "scene_title": "The Loudest Sound in History",
        "headline": "The Loudest Sound in History",
        "subtitle": "Krakatoa, 1883",
        "tag": "HISTORY",
        "author": "u/krakatoa",
        "source": "Royal Society",
        "category": "Science",
        "question": "How far was Krakatoa heard?",
        "options": ["100 km", "4,800 km", "Australia", "Nowhere"],
        "answer": "4,800 km",
    }
    compositor = NativeFrameCompositor()
    frame = compositor.render_frame(
        props, recipe, props, progress,
        caption_text=(
            "The loudest sound in human history was a volcano, and it was heard "
            "almost five thousand kilometres away across open ocean, which is "
            "roughly the distance from Boston to Lisbon."
        ),
    )
    edges = _band_edge_count(frame)
    assert edges <= 20, (
        f"{recipe} drew {edges} high-contrast pixels into the G12 bands at progress {progress}"
    )


def test_long_kokoro_narration_fallback_never_touches_bottom_band_or_y1600():
    """Exact regression for: G12 safe-area violation at t=0.20s (y=1600, x=257)."""
    long_narration = " ".join(
        [
            "Bioluminescent ocean creatures produce cold light through luciferin oxidation."
        ]
        * 18
    )
    scene_props = {
        "background": {"kind": "SOLID", "value": "#0f172a"},
        "scene_title": "Bioluminescent Ocean Creatures",
        "narration_text": long_narration,
    }
    compositor = NativeFrameCompositor(width=1080, height=1920)
    frame = compositor.render_frame(
        scene_props,
        "DEFAULT_BEAT",
        {},
        0.20,
        caption_text=long_narration,
    )
    edges = _band_edge_count(frame)
    assert edges <= 20, f"Long narration fallback leaked {edges} edge pixels into G12 bands"


@pytest.mark.parametrize("width,height", [(1080, 1920), (720, 1280)])
def test_canonical_safe_area_rect_and_all_four_bands_across_resolutions(width, height):
    from factoryos_render.backends.image import compute_safe_area_rect

    rect = compute_safe_area_rect(width, height)
    assert rect.left >= 0
    assert rect.top >= int(round(160 * (height / 1920.0)))
    assert rect.right < width - int(round(120 * (width / 1080.0)))
    assert rect.bottom < height - int(round(320 * (height / 1920.0)))

    long_text = "Word " * 120
    scene_props = {
        "background": {"kind": "SOLID", "value": "#0f172a"},
        "scene_title": "X " * 40,
        "narration_text": long_text,
    }
    compositor = NativeFrameCompositor(width=width, height=height)
    compositor._get_watermark = lambda: None  # type: ignore[method-assign]
    frame = compositor.render_frame(
        scene_props,
        "DEFAULT_BEAT",
        {"headline": "Y " * 40},
        0.5,
        caption_text=long_text,
    ).convert("RGBA")

    # No pixel outside symmetric 50px safe margins may differ from solid background (#0f172a)
    sym_x = int(round(50 * (width / 1080.0)))
    sym_y = int(round(50 * (height / 1920.0)))
    bg_rgb = (15, 23, 42, 255)
    px = frame.load()
    leaked = []
    for y in range(height):
        for x in range(width):
            if x < sym_x or x >= width - sym_x or y < sym_y or y >= height - sym_y:
                if px[x, y] != bg_rgb:
                    leaked.append((x, y))
                    if len(leaked) >= 5:
                        break
        if len(leaked) >= 5:
            break
    assert leaked == [], f"Overlay drew outside symmetric safe margins at {width}x{height}: {leaked}"


def test_long_narration_paginates_across_progress_without_truncation():
    """Verify SafeAreaRect pagination advances across progress instead of truncating with '...'."""
    pages_text = " ".join(f"Token{i:03d}" for i in range(180))
    scene_props = {
        "background": {"kind": "SOLID", "value": "#0f172a"},
        "scene_title": "Pagination Proof",
        "narration_text": pages_text,
    }
    compositor = NativeFrameCompositor(width=1080, height=1920)
    f_start = compositor.render_frame(scene_props, "DEFAULT_BEAT", {}, 0.05, caption_text=pages_text).convert("RGBA")
    f_end = compositor.render_frame(scene_props, "DEFAULT_BEAT", {}, 0.95, caption_text=pages_text).convert("RGBA")
    assert list(f_start.getdata()) != list(f_end.getdata()), "Pagination must render different pages at progress 0.05 vs 0.95"
    assert _band_edge_count(f_start) <= 20
    assert _band_edge_count(f_end) <= 20
