import pytest
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

from factoryos_render.backends.html_chromium import (
    EDITORIAL_TEMPLATE_PATH,
    HtmlChromiumBackend,
    TEMPLATE_PATH,
    _build_scene_states,
    _validate_and_to_data_uri,
    _validate_logo_to_data_uri,
    launch_chromium,
)
from factoryos_render.backends.image import AssetResolutionError
from factoryos_render.contracts.render_intent import (
    AudioTrack,
    OutputSettings,
    RenderIntent,
    SceneIntent,
    ShotIntent,
)


def _make_photo_jpg(path: Path, color: tuple[int, int, int]) -> Path:
    img = Image.new("RGB", (1080, 1920), color)
    # Add texture gradient so it is not uniform
    px = img.load()
    for y in range(0, 1920, 4):
        for x in range(0, 1080, 4):
            px[x, y] = ((color[0] + x // 8) % 255, (color[1] + y // 12) % 255, color[2])
    img.save(path, format="JPEG", quality=88)
    return path


def _check_layout_invariants(page, mode: str) -> None:
    report = page.evaluate("""() => {
        const safe = { left: 56, right: 956, top: 160, bottom: 1580 };
        const bg = document.getElementById('bg-photo');
        const bgOk = Boolean(bg && bg.complete && bg.naturalWidth >= 720);

        const visible = (el) => {
            if (!el) return false;
            const st = window.getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden') return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        };

        const els = [];
        const ids = ['header-wrap', 'hero-card', 'question-card', 'countdown-panel', 'explanation-drawer', 'status-caption'];
        for (const id of ids) {
            const el = document.getElementById(id);
            if (visible(el)) els.push({ name: id, rect: el.getBoundingClientRect() });
        }
        document.querySelectorAll('.option-row').forEach((row, i) => {
            if (visible(row)) els.push({ name: 'option_' + i, rect: row.getBoundingClientRect() });
        });

        const outOfBounds = [];
        let minTop = Infinity, maxBottom = 0;
        for (const item of els) {
            const r = item.rect;
            minTop = Math.min(minTop, r.top);
            maxBottom = Math.max(maxBottom, r.bottom);
            if (r.left < safe.left - 1 || r.right > safe.right + 1 || r.top < safe.top - 1 || r.bottom > safe.bottom + 1) {
                outOfBounds.push({ name: item.name, left: r.left, right: r.right, top: r.top, bottom: r.bottom });
            }
        }
        const bz = document.getElementById('bottom-zone');
        if (visible(bz)) {
            const bzr = bz.getBoundingClientRect();
            maxBottom = Math.max(maxBottom, bzr.bottom);
        }

        const overlaps = [];
        for (let i = 0; i < els.length; i++) {
            for (let j = i + 1; j < els.length; j++) {
                const a = els[i].rect, b = els[j].rect;
                const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
                const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
                if (ix * iy > 1) {
                    overlaps.push([els[i].name, els[j].name, ix * iy]);
                }
            }
        }

        const truncated = [];
        for (const tid of ['hero-title', 'hero-sub', 'question-text', 'explanation-text']) {
            const el = document.getElementById(tid);
            if (visible(el) && el.scrollHeight > el.clientHeight + 2) {
                truncated.push({ id: tid, scrollH: el.scrollHeight, clientH: el.clientHeight });
            }
        }
        document.querySelectorAll('.option-label').forEach((el, i) => {
            if (visible(el) && el.scrollHeight > el.clientHeight + 2) {
                truncated.push({ id: 'opt_label_' + i, scrollH: el.scrollHeight, clientH: el.clientHeight });
            }
        });

        const correctRows = Array.from(document.querySelectorAll('.option-row.correct')).map(el => Number(el.dataset.optionIndex));
        const logo = document.getElementById('brand-logo');
        const logoRect = logo ? logo.getBoundingClientRect() : null;
        const logoOk = Boolean(
            logo && logo.complete && logo.naturalWidth > 0 && logoRect &&
            logoRect.left >= 950 && logoRect.right <= 1032 &&
            logoRect.top >= 1790 && logoRect.bottom <= 1864
        );
        const placeholderPlay = document.querySelector('#brand-watermark svg polygon');
        let logoOverlaps = false;
        if (logoRect) {
            for (const item of els) {
                const r = item.rect;
                const ix = Math.max(0, Math.min(logoRect.right, r.right) - Math.max(logoRect.left, r.left));
                const iy = Math.max(0, Math.min(logoRect.bottom, r.bottom) - Math.max(logoRect.top, r.top));
                if (ix * iy > 1) logoOverlaps = true;
            }
        }
        return { bgOk, outOfBounds, overlaps, truncated, correctRows, spanHeight: maxBottom - minTop, logoOk, logoOverlaps, hasPlaceholderPlay: Boolean(placeholderPlay) };
    }""")
    assert report["bgOk"] is True
    assert report["logoOk"] is True, "Official ShortForge logo failed to load or position properly"
    assert report["logoOverlaps"] is False, "Official ShortForge logo overlaps foreground card"
    assert report["hasPlaceholderPlay"] is False, "Placeholder hexagon-play SVG must not remain"
    assert report["outOfBounds"] == [], f"Elements outside YouTube safe bounds: {report['outOfBounds']}"
    assert report["overlaps"] == [], f"Overlapping elements: {report['overlaps']}"
    assert report["truncated"] == [], f"Truncated text elements: {report['truncated']}"
    if mode not in ("INTRO", "OUTRO"):
        assert report["spanHeight"] >= 1035, f"Stage occupancy too small: {report['spanHeight']} < 1035px (75% of 1380px)"
    return report


def test_html_chromium_renders_all_states_within_youtube_safe_bounds(tmp_path):
    bg_path = _make_photo_jpg(tmp_path / "jupiter.jpg", (20, 40, 90))
    bg_uri, _ = _validate_and_to_data_uri(str(bg_path))
    logo_path = Path(__file__).resolve().parents[3] / "assets" / "branding" / "shortforge-watermark.png"
    logo_uri = _validate_logo_to_data_uri(str(logo_path))

    states = [
        {"mode": "INTRO", "backgroundUrl": bg_uri, "brand_logo_uri": logo_uri, "category": "SCIENCE QUIZ", "title": "6-QUESTION SCIENCE QUIZ", "subtitle": "Can you score 6 out of 6?"},
        {"mode": "QUESTION", "backgroundUrl": bg_uri, "brand_logo_uri": logo_uri, "category": "SCIENCE", "questionIndex": 1, "totalQuestions": 6, "question": "Which planet in our solar system has the shortest day of all?", "options": ["Mercury", "Venus", "Jupiter", "Saturn"], "correctIndex": 2, "caption": "Select the correct answer..."},
        {"mode": "COUNTDOWN", "backgroundUrl": bg_uri, "brand_logo_uri": logo_uri, "category": "SCIENCE", "questionIndex": 1, "totalQuestions": 6, "question": "Which planet in our solar system has the shortest day of all?", "options": ["Mercury", "Venus", "Jupiter", "Saturn"], "correctIndex": 2, "countdownValue": 3, "caption": "Lock in your answer..."},
        {"mode": "ANSWER_REVEAL", "backgroundUrl": bg_uri, "brand_logo_uri": logo_uri, "category": "SCIENCE", "questionIndex": 1, "totalQuestions": 6, "question": "Which planet in our solar system has the shortest day of all?", "options": ["Mercury", "Venus", "Jupiter", "Saturn"], "correctIndex": 2},
        {"mode": "EXPLANATION", "backgroundUrl": bg_uri, "brand_logo_uri": logo_uri, "category": "SCIENCE", "questionIndex": 1, "totalQuestions": 6, "question": "Which planet in our solar system has the shortest day of all?", "options": ["Mercury", "Venus", "Jupiter", "Saturn"], "correctIndex": 2, "explanation": "Jupiter rotates once in just under 10 hours despite being the largest planet."},
        {"mode": "OUTRO", "backgroundUrl": bg_uri, "brand_logo_uri": logo_uri, "category": "QUIZ COMPLETE", "title": "QUIZ COMPLETED", "subtitle": "How many did you get right out of 6?", "cta": "Comment your score & Subscribe!"},
    ]

    with sync_playwright() as p:
        browser = launch_chromium(p)
        try:
            page = browser.new_page(viewport={"width": 1080, "height": 1920}, device_scale_factor=1)
            page.goto(TEMPLATE_PATH.as_uri(), wait_until="load")
            for idx, st in enumerate(states):
                page.evaluate("arg => window.renderState(arg)", st)
                page.wait_for_function("() => { const img = document.getElementById('bg-photo'); return img && img.complete && img.naturalWidth > 0; }")
                out_png = tmp_path / f"state_{idx}.png"
                page.screenshot(path=str(out_png), type="png")
                assert out_png.stat().st_size > 10_000
                with Image.open(out_png) as im:
                    assert im.size == (1080, 1920)
                report = _check_layout_invariants(page, st["mode"])
                if st["mode"] in ("ANSWER_REVEAL", "EXPLANATION"):
                    assert report["correctRows"] == [2], f"Expected ONLY option 2 highlighted, got {report['correctRows']}"
        finally:
            browser.close()


def test_missing_background_raises_asset_resolution_error(tmp_path):
    backend = HtmlChromiumBackend()
    intent = RenderIntent(
        project_id="missing_bg_test",
        title="Missing BG",
        output_path=str(tmp_path / "out.mp4"),
        scenes=[
            SceneIntent(
                scene_id="s1",
                template_id="quiz.universal.cinematic.v2",
                narration_text="Test",
                duration_seconds=2.0,
                background={"path": str(tmp_path / "nonexistent.jpg")},
                shots=[ShotIntent(id="sh1", recipe_id="QUESTION_CARD", start_seconds=0.0, duration_seconds=2.0, props={"question": "Q?", "options": ["A", "B", "C", "D"]})],
            )
        ],
    )
    with pytest.raises(AssetResolutionError):
        backend.render(intent)


@pytest.mark.parametrize("mode", ["facts", "history"])
def test_editorial_v2_renders_facts_and_history_within_safe_bounds(tmp_path, mode):
    bg_path = _make_photo_jpg(tmp_path / f"{mode}_bg.jpg", (30, 50, 80))
    bg_uri, _ = _validate_and_to_data_uri(str(bg_path))
    logo_path = Path(__file__).resolve().parents[3] / "assets" / "branding" / "shortforge-watermark.png"
    logo_uri = _validate_logo_to_data_uri(str(logo_path))

    states = [
        {
            "mode": mode,
            "stateType": "INTRO",
            "backgroundUrl": bg_uri,
            "brand_logo_uri": logo_uri,
            "category": "HISTORY CHRONICLE" if mode == "history" else "SCIENCE FACTS",
            "title": "THE FALL OF CONSTANTINOPLE" if mode == "history" else "4 MIND-BLOWING SPACE FACTS",
            "subtitle": "May 29, 1453" if mode == "history" else "Verified by NASA & JPL",
        },
        {
            "mode": mode,
            "stateType": "BEAT",
            "backgroundUrl": bg_uri,
            "brand_logo_uri": logo_uri,
            "beatIndex": 1,
            "totalBeats": 4,
            "category": "BYZANTINE EMPIRE" if mode == "history" else "PLANETARY SCIENCE",
            "year": "1453 CE" if mode == "history" else "",
            "era": "1453 CE • OTTOMAN SIEGE" if mode == "history" else "",
            "metric": "" if mode == "history" else "9.9 HOURS",
            "headline": "The 53-Day Siege Begins" if mode == "history" else "Jupiter's Ultra-Fast Spin",
            "body": "Ottoman cannons breached the Theodosian Walls after 53 days of continuous bombardment." if mode == "history" else "Despite being the largest planet in our solar system, Jupiter completes a full rotation in under 10 hours.",
            "source": "Byzantine Chronicles (1453)" if mode == "history" else "NASA Solar System Exploration",
        },
        {
            "mode": mode,
            "stateType": "OUTRO",
            "backgroundUrl": bg_uri,
            "brand_logo_uri": logo_uri,
            "category": "CHRONICLE COMPLETE" if mode == "history" else "FACTS COMPLETE",
            "title": "WHICH FACT SURPRISED YOU?",
            "subtitle": "Follow for daily 60-second deep dives.",
            "cta": "Subscribe for more!",
        },
    ]

    with sync_playwright() as p:
        browser = launch_chromium(p)
        try:
            page = browser.new_page(viewport={"width": 1080, "height": 1920}, device_scale_factor=1)
            page.goto(EDITORIAL_TEMPLATE_PATH.as_uri(), wait_until="load")
            for idx, st in enumerate(states):
                page.evaluate("arg => window.renderState(arg)", st)
                page.wait_for_function("() => { const img = document.getElementById('bg-photo'); const logo = document.getElementById('brand-logo'); return img && img.complete && img.naturalWidth >= 720 && logo && logo.complete && logo.naturalWidth > 0; }")
                out_png = tmp_path / f"{mode}_{idx}.png"
                page.screenshot(path=str(out_png), type="png")
                assert out_png.stat().st_size > 10_000

                rep = page.evaluate("""() => {
                    const safe = { left: 48, right: 940, top: 160, bottom: 1580 };
                    const visible = (el) => {
                        if (!el) return false;
                        const st = window.getComputedStyle(el);
                        if (st.display === 'none' || st.visibility === 'hidden') return false;
                        const r = el.getBoundingClientRect();
                        return r.width > 0 && r.height > 0;
                    };
                    const els = [];
                    for (const id of ['hero-card', 'upper-hero', 'insight-card']) {
                        const el = document.getElementById(id);
                        if (visible(el)) els.push({ name: id, rect: el.getBoundingClientRect() });
                    }
                    const outOfBounds = [];
                    for (const item of els) {
                        const r = item.rect;
                        if (r.left < safe.left - 1 || r.right > safe.right + 1 || r.top < safe.top - 1 || r.bottom > safe.bottom + 1) {
                            outOfBounds.push({ name: item.name, left: r.left, right: r.right, top: r.top, bottom: r.bottom });
                        }
                    }
                    const overlaps = [];
                    for (let i = 0; i < els.length; i++) {
                        for (let j = i + 1; j < els.length; j++) {
                            const a = els[i].rect, b = els[j].rect;
                            const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
                            const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
                            if (ix * iy > 1) overlaps.push([els[i].name, els[j].name, ix * iy]);
                        }
                    }
                    const truncated = [];
                    for (const tid of ['hero-title', 'hero-sub', 'callout-headline', 'insight-body']) {
                        const el = document.getElementById(tid);
                        if (visible(el) && el.scrollHeight > el.clientHeight + 2) {
                            truncated.push({ id: tid, scrollH: el.scrollHeight, clientH: el.clientHeight });
                        }
                    }
                    const pw = document.getElementById('photo-window');
                    const pwHeight = visible(pw) ? pw.getBoundingClientRect().height : 0;
                    const logo = document.getElementById('brand-logo');
                    const lr = logo ? logo.getBoundingClientRect() : null;
                    const logoOk = Boolean(
                        logo && logo.complete && logo.naturalWidth > 0 && lr &&
                        lr.left >= 950 && lr.right <= 1032 &&
                        lr.top >= 1790 && lr.bottom <= 1864
                    );
                    let logoOverlaps = false;
                    if (lr) {
                        for (const item of els) {
                            const r = item.rect;
                            const ix = Math.max(0, Math.min(lr.right, r.right) - Math.max(lr.left, r.left));
                            const iy = Math.max(0, Math.min(lr.bottom, r.bottom) - Math.max(lr.top, r.top));
                            if (ix * iy > 1) logoOverlaps = true;
                        }
                    }
                    return { outOfBounds, overlaps, truncated, pwHeight, logoOk, logoOverlaps };
                }""")
                assert rep["logoOk"] is True, f"{mode} logo out of safe bounds"
                assert rep["logoOverlaps"] is False, f"{mode} logo overlaps foreground"
                assert rep["outOfBounds"] == [], f"{mode} out of bounds: {rep['outOfBounds']}"
                assert rep["overlaps"] == [], f"{mode} overlaps: {rep['overlaps']}"
                assert rep["truncated"] == [], f"{mode} truncated: {rep['truncated']}"
                if st["stateType"] == "BEAT":
                    assert rep["pwHeight"] >= 300, f"{mode} center photo window too small: {rep['pwHeight']}"
        finally:
            browser.close()


def test_guess_flag_v2_template_states_and_safe_bounds(tmp_path: Path):
    from PIL import Image
    from factoryos_render.backends.html_chromium import (
        GUESS_FLAG_TEMPLATE_PATH,
        _validate_and_to_data_uri,
        _validate_flag_to_data_uri,
        _validate_logo_to_data_uri,
        launch_chromium,
    )
    from playwright.sync_api import sync_playwright

    bg_img = tmp_path / "bg.jpg"
    Image.new("RGB", (1080, 1920), (14, 24, 48)).save(bg_img)
    flag_img = tmp_path / "jp.png"
    flag = Image.new("RGB", (640, 420), (255, 255, 255))
    for x in range(220, 420):
        for y in range(110, 310):
            if (x - 320) ** 2 + (y - 210) ** 2 <= 95 ** 2:
                flag.putpixel((x, y), (188, 0, 45))
    flag.save(flag_img)

    bg_uri, _ = _validate_and_to_data_uri(str(bg_img))
    flag_uri = _validate_flag_to_data_uri(str(flag_img))
    repo_root = Path(__file__).resolve().parents[3]
    logo_uri = _validate_logo_to_data_uri(str(repo_root / "assets" / "branding" / "shortforge-watermark.png"))

    states = [
        {
            "stateType": "INTRO",
            "backgroundUrl": bg_uri,
            "brand_logo_uri": logo_uri,
            "category": "GUESS THE FLAG",
            "title": "GUESS THE FLAG — 5 COUNTRIES",
            "subtitle": "Can you guess all 5 before time runs out?",
        },
        {
            "stateType": "CLUE",
            "backgroundUrl": bg_uri,
            "brand_logo_uri": logo_uri,
            "flagUrl": flag_uri,
            "category": "GUESS THE FLAG",
            "roundIndex": 1,
            "totalRounds": 5,
            "difficulty": "EASY",
            "clues": ["Island nation in East Asia", "Known as the Land of the Rising Sun"],
            "visibleClues": 2,
            "caption": "Can you name this country?",
        },
        {
            "stateType": "COUNTDOWN",
            "backgroundUrl": bg_uri,
            "brand_logo_uri": logo_uri,
            "flagUrl": flag_uri,
            "category": "GUESS THE FLAG",
            "roundIndex": 1,
            "totalRounds": 5,
            "difficulty": "EASY",
            "clues": ["Island nation in East Asia", "Known as the Land of the Rising Sun"],
            "visibleClues": 2,
            "countdownValue": 2,
            "countdownMax": 3,
        },
        {
            "stateType": "REVEAL",
            "backgroundUrl": bg_uri,
            "brand_logo_uri": logo_uri,
            "flagUrl": flag_uri,
            "category": "GUESS THE FLAG",
            "roundIndex": 1,
            "totalRounds": 5,
            "difficulty": "EASY",
            "clues": ["Island nation in East Asia", "Known as the Land of the Rising Sun"],
            "visibleClues": 2,
            "countryName": "JAPAN",
            "flagFact": "The crimson circle represents the sun.",
        },
        {
            "stateType": "OUTRO",
            "backgroundUrl": bg_uri,
            "brand_logo_uri": logo_uri,
            "category": "GAME COMPLETE",
            "title": "HOW MANY DID YOU GET?",
            "subtitle": "Drop your score out of 5 in the comments!",
            "cta": "Subscribe for more flag challenges!",
        },
    ]

    with sync_playwright() as p:
        browser = launch_chromium(p)
        try:
            page = browser.new_page(viewport={"width": 1080, "height": 1920}, device_scale_factor=1)
            page.goto(GUESS_FLAG_TEMPLATE_PATH.as_uri(), wait_until="load")
            for st in states:
                page.evaluate("arg => window.renderState(arg)", st)
                page.wait_for_function(
                    "() => { const logo = document.getElementById('brand-logo'); const flag = document.getElementById('flag-img'); const fv = flag && flag.offsetParent !== null && flag.getAttribute('src'); return logo && logo.complete && logo.naturalWidth > 0 && (!fv || (flag.complete && flag.naturalWidth > 0)); }"
                )
                rep = page.evaluate("""() => {
                    const safe = { left: 48, right: 940, top: 160, bottom: 1580 };
                    const visible = (el) => {
                        if (!el) return false;
                        const s = getComputedStyle(el);
                        if (s.display === 'none' || s.visibility === 'hidden') return false;
                        const r = el.getBoundingClientRect();
                        return r.width > 0 && r.height > 0;
                    };
                    const els = [];
                    for (const id of ['header-block', 'flag-frame', 'clues-panel', 'action-zone', 'hero-center']) {
                        const el = document.getElementById(id);
                        if (visible(el)) els.push({ name: id, rect: el.getBoundingClientRect() });
                    }
                    const outOfBounds = [];
                    for (const item of els) {
                        const r = item.rect;
                        if (r.left < safe.left - 1 || r.right > safe.right + 1 || r.top < safe.top - 1 || r.bottom > safe.bottom + 1) {
                            outOfBounds.push({ name: item.name, left: r.left, right: r.right, top: r.top, bottom: r.bottom });
                        }
                    }
                    const overlaps = [];
                    for (let i = 0; i < els.length; i++) {
                        for (let j = i + 1; j < els.length; j++) {
                            const a = els[i].rect, b = els[j].rect;
                            const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
                            const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
                            if (ix * iy > 1) overlaps.push([els[i].name, els[j].name, ix * iy]);
                        }
                    }
                    const logo = document.getElementById('brand-logo');
                    const lr = logo ? logo.getBoundingClientRect() : null;
                    const logoOk = Boolean(logo && logo.complete && logo.naturalWidth > 0 && lr && lr.left >= 950 && lr.right <= 1032 && lr.top >= 1790 && lr.bottom <= 1864);
                    return { outOfBounds, overlaps, logoOk };
                }""")
                assert rep["logoOk"] is True
                assert rep["outOfBounds"] == [], f"Out of bounds for {st['stateType']}: {rep['outOfBounds']}"
                assert rep["overlaps"] == [], f"Overlaps for {st['stateType']}: {rep['overlaps']}"
        finally:
            browser.close()


def test_psychology_v2_template_states_and_safe_bounds(tmp_path: Path):
    from playwright.sync_api import sync_playwright
    from factoryos_render.backends.html_chromium import (
        PSYCHOLOGY_TEMPLATE_PATH,
        _validate_and_to_data_uri,
        _validate_logo_to_data_uri,
        launch_chromium,
    )

    repo_root = Path(__file__).resolve().parents[3]
    logo_uri = _validate_logo_to_data_uri(str(repo_root / "assets" / "branding" / "shortforge-watermark.png"))
    neural_svg_uri, neural_sha = _validate_and_to_data_uri(str(repo_root / "apps" / "web" / "public" / "neural-matte.svg"))
    assert neural_svg_uri.startswith("data:image/svg+xml;base64,")
    assert len(neural_sha) == 64

    states = [
        {"stateType": "INTRO", "backgroundUrl": neural_svg_uri, "brand_logo_uri": logo_uri, "category": "WHY YOU DO THIS", "title": "THE SPOTLIGHT EFFECT", "subtitle": "Why everyone notices you far less than you think"},
        {"stateType": "HOOK", "backgroundUrl": neural_svg_uri, "brand_logo_uri": logo_uri, "stepIndex": 1, "totalSteps": 4, "headline": "Ever feel like every eye in the room is judging you?", "body": "Walking into a cafe with a tiny coffee stain feels like a public broadcast."},
        {"stateType": "CONCEPT", "backgroundUrl": neural_svg_uri, "brand_logo_uri": logo_uri, "stepIndex": 2, "totalSteps": 4, "conceptName": "THE SPOTLIGHT EFFECT", "headline": "Overestimating how much others notice", "body": "Your brain sits at the center of your own experience and assumes others track you just as closely."},
        {"stateType": "MECHANISM", "backgroundUrl": neural_svg_uri, "brand_logo_uri": logo_uri, "stepIndex": 3, "totalSteps": 4, "headline": "Why Your Brain Amplifies It", "everydayExample": "Tripping slightly on a busy sidewalk or speaking up in a meeting.", "mechanism": "Egocentric anchoring makes your internal embarrassment feel externally visible to everyone else."},
        {"stateType": "TAKEAWAY", "backgroundUrl": neural_svg_uri, "brand_logo_uri": logo_uri, "stepIndex": 4, "totalSteps": 4, "headline": "The 10-Second Reality Check", "body": "Ask yourself: how many strangers' small mistakes do you remember from yesterday?"},
        {"stateType": "OUTRO", "backgroundUrl": neural_svg_uri, "brand_logo_uri": logo_uri, "category": "MINDSET CHECK", "title": "RECOGNIZE THIS IN YOURSELF?", "subtitle": "Save this mental model for your next social room.", "cta": "Follow for more behavioral science!"},
    ]

    with sync_playwright() as p:
        browser = launch_chromium(p)
        try:
            page = browser.new_page(viewport={"width": 1080, "height": 1920}, device_scale_factor=1)
            page.goto(PSYCHOLOGY_TEMPLATE_PATH.as_uri(), wait_until="load")
            for idx, st in enumerate(states):
                page.evaluate("arg => window.renderState(arg)", st)
                page.wait_for_function(
                    "() => { const bg = document.getElementById('bg-photo'); const logo = document.getElementById('brand-logo'); return bg && bg.complete && bg.naturalWidth > 0 && logo && logo.complete && logo.naturalWidth > 0; }"
                )
                out_png = tmp_path / f"psych_{idx}.png"
                page.screenshot(path=str(out_png), type="png")
                assert out_png.stat().st_size > 10_000

                rep = page.evaluate("""() => {
                    const safe = { left: 48, right: 940, top: 160, bottom: 1580 };
                    const visible = (el) => {
                        if (!el) return false;
                        const s = getComputedStyle(el);
                        if (s.display === 'none' || s.visibility === 'hidden') return false;
                        const r = el.getBoundingClientRect();
                        return r.width > 0 && r.height > 0;
                    };
                    const els = [];
                    for (const id of ['header-block', 'hero-splash', 'beat-shell', 'footer-caption']) {
                        const el = document.getElementById(id);
                        if (visible(el)) els.push({ name: id, rect: el.getBoundingClientRect() });
                    }
                    const outOfBounds = [];
                    for (const item of els) {
                        const r = item.rect;
                        if (r.left < safe.left - 1 || r.right > safe.right + 1 || r.top < safe.top - 1 || r.bottom > safe.bottom + 1) {
                            outOfBounds.push({ name: item.name, left: r.left, right: r.right, top: r.top, bottom: r.bottom });
                        }
                    }
                    const overlaps = [];
                    for (let i = 0; i < els.length; i++) {
                        for (let j = i + 1; j < els.length; j++) {
                            const a = els[i].rect, b = els[j].rect;
                            const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
                            const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
                            if (ix * iy > 1) overlaps.push([els[i].name, els[j].name, ix * iy]);
                        }
                    }
                    const truncated = [];
                    for (const tid of ['hero-title', 'hero-subtitle', 'beat-headline', 'beat-body', 'mech-trigger', 'mech-brain']) {
                        const el = document.getElementById(tid);
                        if (visible(el) && el.scrollHeight > el.clientHeight + 2) {
                            truncated.push({ id: tid, scrollH: el.scrollHeight, clientH: el.clientHeight });
                        }
                    }
                    const logo = document.getElementById('brand-logo');
                    const lr = logo ? logo.getBoundingClientRect() : null;
                    const logoOk = Boolean(logo && logo.complete && logo.naturalWidth > 0 && lr && lr.left >= 950 && lr.right <= 1032 && lr.top >= 1790 && lr.bottom <= 1864);
                    return { outOfBounds, overlaps, truncated, logoOk };
                }""")
                assert rep["logoOk"] is True
                assert rep["outOfBounds"] == [], f"Out of bounds for {st['stateType']}: {rep['outOfBounds']}"
                assert rep["overlaps"] == [], f"Overlaps for {st['stateType']}: {rep['overlaps']}"
                assert rep["truncated"] == [], f"Truncated for {st['stateType']}: {rep['truncated']}"
        finally:
            browser.close()


def test_coding_v2_template_states_and_safe_bounds(tmp_path: Path):
    from playwright.sync_api import sync_playwright
    from factoryos_render.backends.html_chromium import (
        CODE_TEMPLATE_PATH,
        _validate_and_to_data_uri,
        _validate_logo_to_data_uri,
        launch_chromium,
    )

    repo_root = Path(__file__).resolve().parents[3]
    logo_uri = _validate_logo_to_data_uri(str(repo_root / "assets" / "branding" / "shortforge-watermark.png"))
    term_svg_uri, term_sha = _validate_and_to_data_uri(str(repo_root / "apps" / "web" / "public" / "terminal-matte.svg"))
    assert term_svg_uri.startswith("data:image/svg+xml;base64,")
    assert len(term_sha) == 64

    buggy_code = "def add_item(item, bucket=[]):\n    bucket.append(item)\n    return bucket\n\nprint(add_item('a'))\nprint(add_item('b'))"
    fixed_code = "def add_item(item, bucket=None):\n    if bucket is None:\n        bucket = []\n    bucket.append(item)\n    return bucket"

    states = [
        {"stateType": "INTRO", "backgroundUrl": term_svg_uri, "brand_logo_uri": logo_uri, "category": "CODING & TECH", "title": "PYTHON MUTABLE DEFAULT TRAP", "subtitle": "Why this function breaks on the second call"},
        {"stateType": "BUG", "backgroundUrl": term_svg_uri, "brand_logo_uri": logo_uri, "language": "PYTHON", "fileName": "mutable_default.py", "stepIndex": 1, "totalSteps": 4, "label": "HOOK / PROBLEM", "headline": "Why does bucket keep growing?", "explanation": "Calling add_item('b') unexpectedly returns two items.", "codeSnippet": buggy_code, "highlightLines": [1], "highlightKind": "bug"},
        {"stateType": "OUTPUT", "backgroundUrl": term_svg_uri, "brand_logo_uri": logo_uri, "language": "PYTHON", "fileName": "mutable_default.py", "stepIndex": 2, "totalSteps": 4, "label": "UNDER THE HOOD", "headline": "Evaluated once at def time", "explanation": "Python creates the default list once when defining the function.", "codeSnippet": buggy_code, "highlightLines": [1, 2], "highlightKind": "info", "terminalOutput": "['a']\n['a', 'b']  # <-- shared list!"},
        {"stateType": "FIX", "backgroundUrl": term_svg_uri, "brand_logo_uri": logo_uri, "language": "PYTHON", "fileName": "mutable_default.py", "stepIndex": 3, "totalSteps": 4, "label": "THE FIX", "headline": "Use None as the sentinel", "explanation": "Create a fresh list inside the function body on every call.", "codeSnippet": fixed_code, "highlightLines": [1, 2, 3], "highlightKind": "fix"},
        {"stateType": "OUTRO", "backgroundUrl": term_svg_uri, "brand_logo_uri": logo_uri, "category": "CODE SMARTER EVERY DAY", "title": "CLEAN CODE. ZERO SURPRISES.", "subtitle": "Never use mutable lists or dicts as default arguments.", "cta": "Follow for daily dev tips!"},
    ]

    with sync_playwright() as p:
        browser = launch_chromium(p)
        try:
            page = browser.new_page(viewport={"width": 1080, "height": 1920}, device_scale_factor=1)
            page.goto(CODE_TEMPLATE_PATH.as_uri(), wait_until="load")
            for idx, st in enumerate(states):
                page.evaluate("arg => window.renderState(arg)", st)
                page.wait_for_function(
                    "() => { const bg = document.getElementById('bg-photo'); const logo = document.getElementById('brand-logo'); return bg && bg.complete && bg.naturalWidth > 0 && logo && logo.complete && logo.naturalWidth > 0; }"
                )
                out_png = tmp_path / f"code_{idx}.png"
                page.screenshot(path=str(out_png), type="png")
                assert out_png.stat().st_size > 10_000

                rep = page.evaluate("""() => {
                    const safe = { left: 48, right: 940, top: 160, bottom: 1580 };
                    const visible = (el) => {
                        if (!el) return false;
                        const s = getComputedStyle(el);
                        if (s.display === 'none' || s.visibility === 'hidden') return false;
                        const r = el.getBoundingClientRect();
                        return r.width > 0 && r.height > 0;
                    };
                    const els = [];
                    for (const id of ['header-block', 'hero-splash', 'dev-shell']) {
                        const el = document.getElementById(id);
                        if (visible(el)) els.push({ name: id, rect: el.getBoundingClientRect() });
                    }
                    const outOfBounds = [];
                    for (const item of els) {
                        const r = item.rect;
                        if (r.left < safe.left - 1 || r.right > safe.right + 1 || r.top < safe.top - 1 || r.bottom > safe.bottom + 1) {
                            outOfBounds.push({ name: item.name, left: r.left, right: r.right, top: r.top, bottom: r.bottom });
                        }
                    }
                    const overlaps = [];
                    for (let i = 0; i < els.length; i++) {
                        for (let j = i + 1; j < els.length; j++) {
                            const a = els[i].rect, b = els[j].rect;
                            const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
                            const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
                            if (ix * iy > 1) overlaps.push([els[i].name, els[j].name, ix * iy]);
                        }
                    }
                    const truncated = [];
                    for (const tid of ['hero-title', 'hero-subtitle', 'callout-headline', 'callout-body']) {
                        const el = document.getElementById(tid);
                        if (visible(el) && el.scrollHeight > el.clientHeight + 2) {
                            truncated.push({ id: tid, scrollH: el.scrollHeight, clientH: el.clientHeight });
                        }
                    }
                    const ideCode = document.getElementById('ide-code');
                    const codeOverflow = visible(ideCode) ? (ideCode.scrollWidth > ideCode.clientWidth + 2) : false;
                    const tokCount = document.querySelectorAll('#ide-code .tok-kw, #ide-code .tok-str, #ide-code .tok-fn').length;
                    const logo = document.getElementById('brand-logo');
                    const lr = logo ? logo.getBoundingClientRect() : null;
                    const logoOk = Boolean(logo && logo.complete && logo.naturalWidth > 0 && lr && lr.left >= 950 && lr.right <= 1032 && lr.top >= 1790 && lr.bottom <= 1864);
                    return { outOfBounds, overlaps, truncated, codeOverflow, tokCount, logoOk };
                }""")
                assert rep["logoOk"] is True
                assert rep["outOfBounds"] == [], f"Out of bounds for {st['stateType']}: {rep['outOfBounds']}"
                assert rep["overlaps"] == [], f"Overlaps for {st['stateType']}: {rep['overlaps']}"
                assert rep["truncated"] == [], f"Truncated for {st['stateType']}: {rep['truncated']}"
                assert rep["codeOverflow"] is False, f"Horizontal code overflow for {st['stateType']}"
                if st["stateType"] in ("BUG", "OUTPUT", "FIX"):
                    assert rep["tokCount"] > 0, f"Expected syntax tokens for {st['stateType']}"
        finally:
            browser.close()


def test_guess_logo_v2_template_states_and_safe_bounds(tmp_path: Path):
    import base64
    from playwright.sync_api import sync_playwright
    from factoryos_render.backends.html_chromium import (
        GUESS_LOGO_TEMPLATE_PATH,
        _validate_and_to_data_uri,
        _validate_logo_to_data_uri,
        launch_chromium,
    )

    repo_root = Path(__file__).resolve().parents[3]
    logo_uri = _validate_logo_to_data_uri(str(repo_root / "assets" / "branding" / "shortforge-watermark.png"))
    brand_svg_uri, brand_sha = _validate_and_to_data_uri(str(repo_root / "apps" / "web" / "public" / "brand-matte.svg"))
    assert brand_svg_uri.startswith("data:image/svg+xml;base64,")
    assert len(brand_sha) == 64

    sample_icon_svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#1DB954"><circle cx="12" cy="12" r="10"/></svg>'
    icon_uri = "data:image/svg+xml;base64," + base64.b64encode(sample_icon_svg.encode("utf-8")).decode("ascii")

    states = [
        {"stateType": "INTRO", "backgroundUrl": brand_svg_uri, "brand_logo_uri": logo_uri, "category": "GUESS THE LOGO", "title": "GUESS THE LOGO — 5 ICONIC BRANDS", "subtitle": "Can you name all 5 before the blur clears?"},
        {"stateType": "CLUE", "backgroundUrl": brand_svg_uri, "brand_logo_uri": logo_uri, "logoUrl": icon_uri, "roundIndex": 1, "totalRounds": 5, "difficulty": "EASY", "clues": ["Swedish audio streaming giant", "Known for green soundwaves", "Founded in Stockholm in 2006"]},
        {"stateType": "COUNTDOWN", "backgroundUrl": brand_svg_uri, "brand_logo_uri": logo_uri, "logoUrl": icon_uri, "roundIndex": 1, "totalRounds": 5, "difficulty": "EASY", "countdownSec": 2, "clues": ["Swedish audio streaming giant", "Known for green soundwaves", "Founded in Stockholm in 2006"]},
        {"stateType": "REVEAL", "backgroundUrl": brand_svg_uri, "brand_logo_uri": logo_uri, "logoUrl": icon_uri, "roundIndex": 1, "totalRounds": 5, "difficulty": "EASY", "brandName": "SPOTIFY", "logoFact": "The three curved bars represent wireless music waves.", "clues": ["Swedish audio streaming giant", "Known for green soundwaves", "Founded in Stockholm in 2006"]},
        {"stateType": "OUTRO", "backgroundUrl": brand_svg_uri, "brand_logo_uri": logo_uri, "category": "GAME COMPLETE", "title": "HOW MANY DID YOU RECOGNIZE?", "subtitle": "Comment your score out of 5!", "cta": "Follow for daily logo challenges!"},
    ]

    with sync_playwright() as p:
        browser = launch_chromium(p)
        try:
            page = browser.new_page(viewport={"width": 1080, "height": 1920}, device_scale_factor=1)
            page.goto(GUESS_LOGO_TEMPLATE_PATH.as_uri(), wait_until="load")
            for idx, st in enumerate(states):
                page.evaluate("arg => window.renderState(arg)", st)
                page.wait_for_function(
                    "() => { const bg = document.getElementById('bg-photo'); const logo = document.getElementById('brand-logo'); const b = document.getElementById('brand-svg-img'); const bv = b && b.offsetParent !== null && b.getAttribute('src'); return bg && bg.complete && bg.naturalWidth > 0 && logo && logo.complete && logo.naturalWidth > 0 && (!bv || (b.complete && b.naturalWidth > 0)); }"
                )
                out_png = tmp_path / f"logo_{idx}.png"
                page.screenshot(path=str(out_png), type="png")
                assert out_png.stat().st_size > 10_000

                rep = page.evaluate("""() => {
                    const safe = { left: 48, right: 940, top: 160, bottom: 1580 };
                    const visible = (el) => {
                        if (!el) return false;
                        const s = getComputedStyle(el);
                        if (s.display === 'none' || s.visibility === 'hidden') return false;
                        const r = el.getBoundingClientRect();
                        return r.width > 0 && r.height > 0;
                    };
                    const els = [];
                    for (const id of ['header-block', 'hero-center', 'logo-frame', 'clues-panel', 'action-zone']) {
                        const el = document.getElementById(id);
                        if (visible(el)) els.push({ name: id, rect: el.getBoundingClientRect() });
                    }
                    const outOfBounds = [];
                    for (const item of els) {
                        const r = item.rect;
                        if (r.left < safe.left - 1 || r.right > safe.right + 1 || r.top < safe.top - 1 || r.bottom > safe.bottom + 1) {
                            outOfBounds.push({ name: item.name, left: r.left, right: r.right, top: r.top, bottom: r.bottom });
                        }
                    }
                    const overlaps = [];
                    for (let i = 0; i < els.length; i++) {
                        for (let j = i + 1; j < els.length; j++) {
                            const a = els[i].rect, b = els[j].rect;
                            const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
                            const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
                            if (ix * iy > 1) overlaps.push([els[i].name, els[j].name, ix * iy]);
                        }
                    }
                    const brandImg = document.getElementById('brand-svg-img');
                    const filterStr = brandImg ? getComputedStyle(brandImg).filter : '';
                    const logo = document.getElementById('brand-logo');
                    const lr = logo ? logo.getBoundingClientRect() : null;
                    const logoOk = Boolean(logo && logo.complete && logo.naturalWidth > 0 && lr && lr.left >= 950 && lr.right <= 1032 && lr.top >= 1790 && lr.bottom <= 1864);
                    return { outOfBounds, overlaps, filterStr, logoOk };
                }""")
                assert rep["logoOk"] is True
                assert rep["outOfBounds"] == [], f"Out of bounds for {st['stateType']}: {rep['outOfBounds']}"
                assert rep["overlaps"] == [], f"Overlaps for {st['stateType']}: {rep['overlaps']}"
                if st["stateType"] == "CLUE":
                    assert "blur(16px)" in rep["filterStr"]
                elif st["stateType"] == "REVEAL":
                    assert rep["filterStr"] in ("none", "blur(0px)")
        finally:
            browser.close()




