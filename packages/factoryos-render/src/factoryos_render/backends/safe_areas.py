"""Per-platform measured safe zones for 9:16 shorts.

Margins are the platform UI chrome measured on 1080x1920. Everything scales
uniformly by ``width / 1080`` so the relative framing survives resizes.
``union`` takes the per-edge maximum, which is the strictest box and therefore
the fail-closed default: a frame laid out for it is acceptable on all three
platforms.

Replaces the old single G12 band set (top 160 / bottom 320 / right 120).
"""

from typing import Dict, NamedTuple, Optional

FRAME_WIDTH = 1080
FRAME_HEIGHT = 1920
UNION_PLATFORM = "union"


class Margins(NamedTuple):
    top: int
    bottom: int
    left: int
    right: int


class SafeAreaRect(NamedTuple):
    """Canonical inclusive safe-area rectangle for all foreground overlays."""

    left: int
    top: int
    right: int
    bottom: int

    @property
    def width(self) -> int:
        return max(1, self.right - self.left + 1)

    @property
    def height(self) -> int:
        return max(1, self.bottom - self.top + 1)


PLATFORM_SAFE_MARGINS: Dict[str, Margins] = {
    "youtube_shorts": Margins(top=288, bottom=672, left=48, right=192),
    "reels_stories": Margins(top=269, bottom=672, left=65, right=65),
    "tiktok": Margins(top=240, bottom=660, left=120, right=300),
}


def union_margins() -> Margins:
    """Per-edge maximum across every platform: the strictest box."""
    items = list(PLATFORM_SAFE_MARGINS.values())
    return Margins(
        top=max(m.top for m in items),
        bottom=max(m.bottom for m in items),
        left=max(m.left for m in items),
        right=max(m.right for m in items),
    )


def resolve_margins(platform: str = UNION_PLATFORM) -> Margins:
    if platform == UNION_PLATFORM:
        return union_margins()
    if platform not in PLATFORM_SAFE_MARGINS:
        # Unknown platform is not a reason to guess a looser box.
        return union_margins()
    return PLATFORM_SAFE_MARGINS[platform]


def compute_safe_area_rect(
    width: int,
    height: int,
    platform: str = UNION_PLATFORM,
    safe_top: Optional[int] = None,
    safe_bottom: Optional[int] = None,
    safe_left: Optional[int] = None,
    safe_right: Optional[int] = None,
) -> SafeAreaRect:
    """Derive one canonical inclusive SafeAreaRect for ``platform``.

    Legacy band overrides (``safe_top``/``safe_bottom``...) may only narrow the
    measured box, never widen it, so an old manifest cannot loosen the gate.
    """
    margins = resolve_margins(platform)
    scale = width / float(FRAME_WIDTH)

    def band(value: Optional[int], measured: int) -> int:
        scaled = int(round(measured * scale))
        if value is None:
            return max(0, scaled)
        return max(0, scaled, int(round(value * scale)))

    top = band(safe_top, margins.top)
    bottom_band = band(safe_bottom, margins.bottom)
    left = band(safe_left, margins.left)
    right_band = band(safe_right, margins.right)
    right = max(left, width - right_band - 1)
    bottom = max(top, height - bottom_band - 1)
    return SafeAreaRect(left=left, top=top, right=right, bottom=bottom)


def clamp_box_to_safe_area(
    box,
    safe_rect: SafeAreaRect,
):
    """Clamp an [x1, y1, x2, y2] box to lie inclusively inside safe_rect."""
    x1, y1, x2, y2 = box
    x1 = max(safe_rect.left, min(x1, safe_rect.right))
    y1 = max(safe_rect.top, min(y1, safe_rect.bottom))
    x2 = max(x1, min(x2, safe_rect.right))
    y2 = max(y1, min(y2, safe_rect.bottom))
    return (x1, y1, x2, y2)
