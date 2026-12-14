"""APCA-W3 0.1.9 perceptual contrast (not WCAG2).

sRGB is linearised with a 2.4 exponent, the black level is soft-clamped, and the
perceptual exponents are polarity-aware. Returns signed ``Lc``: positive for
dark text on a light background, negative for light text on a dark background.
"""
from __future__ import annotations

MAIN_TRC = 2.4
RCO = 0.2126729
GCO = 0.7151522
BCO = 0.0721750
NORM_BG = 0.56
NORM_TXT = 0.57
REV_TXT = 0.62
REV_BG = 0.65
BLK_THRS = 0.022
BLK_CLMP = 1.414
SCALE_BOW = 1.14
SCALE_WOB = 1.14
LO_BOW_OFFSET = 0.027
LO_WOB_OFFSET = 0.027
DELTA_Y_MIN = 0.0005
LO_CLIP = 0.1


def _srgb_channel(channel: int) -> float:
    value = channel / 255.0
    if value <= 0.04045:
        return value / 12.92
    return ((value + 0.055) / 1.055) ** MAIN_TRC


def _rgb(hex_color: str):
    s = hex_color.lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        raise ValueError(f"Invalid hex colour: {hex_color!r}")
    return int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16)


def relative_luminance(hex_color: str) -> float:
    r, g, b = _rgb(hex_color)
    return RCO * _srgb_channel(r) + GCO * _srgb_channel(g) + BCO * _srgb_channel(b)


def _soft_clamp(y: float) -> float:
    return y if y > BLK_THRS else y + (BLK_THRS - y) ** BLK_CLMP


def apca_contrast(text_hex: str, bg_hex: str) -> float:
    txt_y = _soft_clamp(relative_luminance(text_hex))
    bg_y = _soft_clamp(relative_luminance(bg_hex))
    if abs(bg_y - txt_y) < DELTA_Y_MIN:
        return 0.0
    if bg_y > txt_y:  # dark text on light background
        sapc = (bg_y ** NORM_BG - txt_y ** NORM_TXT) * SCALE_BOW
        return 0.0 if sapc < LO_CLIP else (sapc - LO_BOW_OFFSET) * 100.0
    sapc = (bg_y ** REV_BG - txt_y ** REV_TXT) * SCALE_WOB
    return 0.0 if sapc > -LO_CLIP else (sapc + LO_WOB_OFFSET) * 100.0


def apca_passes(
    text_hex: str, bg_hex: str, font_px: float, font_weight: int = 400
) -> bool:
    """Minimum Lc by rendered size/weight (APCA usage guidance)."""
    lc = abs(apca_contrast(text_hex, bg_hex))
    if font_px >= 36 or font_weight >= 700:
        return lc >= 45.0
    if font_px >= 24:
        return lc >= 60.0
    return lc >= 75.0