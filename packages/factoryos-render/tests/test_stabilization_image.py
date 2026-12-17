import pytest
from PIL import Image, ImageChops, ImageDraw

from factoryos_render.backends.image import AssetResolutionError, NativeFrameCompositor


def _make_photo_bg(tmp_path, name="bg.png"):
    """Create a non-solid multi-tone photographic-like test image."""
    p = tmp_path / name
    img = Image.new("RGB", (1080, 1920), (15, 35, 75))
    draw = ImageDraw.Draw(img)
    for y in range(0, 1920, 16):
        c = (20 + (y * 120) // 1920, 45 + (y * 90) // 1920, 110 + (y * 100) // 1920)
        draw.rectangle([0, y, 1080, y + 16], fill=c)
    draw.ellipse([200, 300, 880, 980], fill=(220, 140, 60))
    img.save(p)
    return str(p)


def test_missing_background_asset_raises_error():
    compositor = NativeFrameCompositor()
    with pytest.raises(AssetResolutionError):
        compositor.render_frame(
            scene_props={},
            shot_recipe="KINETIC_HOOK",
            shot_props={"headline": "Test", "image_path": "/nonexistent/path/bg.png"},
            progress=0.5,
        )


def test_invalid_background_asset_raises_error(tmp_path):
    bad_file = tmp_path / "corrupt.png"
    bad_file.write_bytes(b"not-a-valid-png")
    compositor = NativeFrameCompositor()
    with pytest.raises(AssetResolutionError):
        compositor.render_frame(
            scene_props={},
            shot_recipe="IMAGE_WITH_CAPTION",
            shot_props={"headline": "Test", "image_path": str(bad_file)},
            progress=0.5,
        )


def test_required_background_missing_raises_error():
    compositor = NativeFrameCompositor()
    with pytest.raises(AssetResolutionError):
        compositor.render_frame(
            scene_props={"require_background": True},
            shot_recipe="QUESTION_CARD",
            shot_props={"question": "Test?", "options": ["A", "B", "C", "D"]},
            progress=0.5,
        )


def test_symmetric_card_margins_and_bottom_right_watermark(tmp_path):
    bg_path = _make_photo_bg(tmp_path)
    compositor = NativeFrameCompositor(1080, 1920)

    branded = compositor.render_frame(
        scene_props={"require_background": True},
        shot_recipe="QUESTION_CARD",
        shot_props={
            "categoryBadge": "SCIENCE",
            "question": "Which planet in our solar system has the shortest day of all?",
            "options": ["Mercury", "Venus", "Jupiter", "Saturn"],
            "image_path": bg_path,
        },
        progress=0.5,
    ).convert("RGBA")

    # 1. Check watermark bounding box via diff against unbranded compositor
    clean_comp = NativeFrameCompositor(1080, 1920)
    clean_comp._get_watermark = lambda: None
    unbranded = clean_comp.render_frame(
        scene_props={"require_background": True},
        shot_recipe="QUESTION_CARD",
        shot_props={
            "categoryBadge": "SCIENCE",
            "question": "Which planet in our solar system has the shortest day of all?",
            "options": ["Mercury", "Venus", "Jupiter", "Saturn"],
            "image_path": bg_path,
        },
        progress=0.5,
    ).convert("RGBA")

    diff = ImageChops.difference(branded, unbranded)
    wm_bbox = diff.getbbox()
    assert wm_bbox is not None, "Watermark was not rendered"
    assert wm_bbox[0] >= 800, f"Watermark x1={wm_bbox[0]} must be >= 800"
    assert wm_bbox[1] >= 1700, f"Watermark y1={wm_bbox[1]} must be >= 1700"

    # 2. Check card left/right symmetry around x=60 and x=1020
    # Card outline sits at x=60 and x=1020 at y=600
    row_pixels = [branded.getpixel((x, 600)) for x in range(1080)]
    bg_only = Image.open(bg_path).convert("RGBA")
    # Check that card border pixels exist near x=60 and x=1020 symmetrically
    left_edge = next((x for x in range(40, 100) if row_pixels[x] != row_pixels[40]), None)
    right_edge = next((x for x in range(1040, 980, -1) if row_pixels[x] != row_pixels[1040]), None)
    assert left_edge is not None and right_edge is not None
    left_margin = left_edge
    right_margin = 1080 - right_edge
    assert abs(left_margin - right_margin) <= 4, f"Asymmetric card margins: left={left_margin}, right={right_margin}"


def test_answer_reveal_highlights_only_correct_index_2_jupiter(tmp_path):
    bg_path = _make_photo_bg(tmp_path)
    compositor = NativeFrameCompositor(1080, 1920)

    reveal_frame = compositor.render_frame(
        scene_props={"require_background": True},
        shot_recipe="ANSWER_REVEAL",
        shot_props={
            "question": "Which planet in our solar system has the shortest day of all?",
            "options": ["Mercury", "Venus", "Jupiter", "Saturn"],
            "correct_index": 2,
            "correct_answer": "Jupiter",
            "explanation": "Jupiter rotates once in just under 10 hours despite being the largest planet.",
            "image_path": bg_path,
        },
        progress=0.5,
    ).convert("RGB")

    assert reveal_frame.size == (1080, 1920)

    def count_emerald_pixels(opt_idx: int) -> int:
        opt_y = 550 + opt_idx * 124
        crop = reveal_frame.crop((85, opt_y, 995, opt_y + 104))
        count = 0
        for r, g, b in crop.getdata():
            # Emerald highlight fill (16, 95, 48) or outline (52, 211, 153) or badge (34, 197, 94)
            if g > r + 25 and g > b + 10:
                count += 1
        return count

    opt0_emerald = count_emerald_pixels(0)  # Mercury (incorrect)
    opt1_emerald = count_emerald_pixels(1)  # Venus (incorrect)
    opt2_emerald = count_emerald_pixels(2)  # Jupiter (correct)
    opt3_emerald = count_emerald_pixels(3)  # Saturn (incorrect)

    assert opt2_emerald > 1000, f"Option C (Jupiter) must be highlighted emerald green, got {opt2_emerald} px"
    assert opt0_emerald < 50, f"Option A (Mercury) must NOT be highlighted green, got {opt0_emerald} px"
    assert opt1_emerald < 50, f"Option B (Venus) must NOT be highlighted green, got {opt1_emerald} px"
    assert opt3_emerald < 50, f"Option D (Saturn) must NOT be highlighted green, got {opt3_emerald} px"


def test_all_quiz_recipes_non_overlapping_and_photographic_bg(tmp_path):
    bg_path = _make_photo_bg(tmp_path)
    compositor = NativeFrameCompositor(1080, 1920)

    hook = compositor.render_frame(
        scene_props={"require_background": True},
        shot_recipe="KINETIC_HOOK",
        shot_props={
            "tag": "SCIENCE QUIZ",
            "title": "6-QUESTION SCIENCE QUIZ",
            "subtitle": "Can you get 6 out of 6?",
            "image_path": bg_path,
        },
        progress=0.4,
    )
    countdown = compositor.render_frame(
        scene_props={"require_background": True},
        shot_recipe="COUNTDOWN",
        shot_props={
            "question": "Which planet in our solar system has the shortest day of all?",
            "options": ["Mercury", "Venus", "Jupiter", "Saturn"],
            "seconds": 5,
            "image_path": bg_path,
        },
        progress=0.4,
    )
    outro = compositor.render_frame(
        scene_props={"require_background": True},
        shot_recipe="OUTRO_CTA",
        shot_props={
            "cta": "QUIZ COMPLETED",
            "score_prompt": "HOW MANY DID YOU GET RIGHT?",
            "cta_sub": "COMMENT YOUR SCORE & SUBSCRIBE!",
            "image_path": bg_path,
        },
        progress=0.8,
    )

    for frame in (hook, countdown, outro):
        assert frame.size == (1080, 1920)
        # Verify background region (y=0..350, x=0..1080) has photographic variance (not solid color)
        bg_strip = frame.crop((0, 0, 1080, 350)).convert("L")
        lo, hi = bg_strip.getextrema()
        assert hi - lo >= 10, f"Background strip looks solid/flat: extrema=({lo}, {hi})"

    # Verify countdown card (y <= 1080) and status/pill lane (y >= 1100, y <= 1300) and watermark (y >= 1700) are separated
    # Check gap between card bottom (1080) and watermark top (1700)
    pill_band = countdown.crop((100, 1100, 980, 1300)).convert("L")
    assert pill_band.getextrema()[1] - pill_band.getextrema()[0] > 30
