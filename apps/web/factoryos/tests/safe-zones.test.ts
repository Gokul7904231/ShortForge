import { describe, it, expect } from "vitest";

import {
  PLATFORM_SAFE_MARGINS,
  computeSafeRect,
  isPixelInsideSafeRect,
  resolveSafeMargins,
  unionSafeMargins,
} from "../core/fabric/verification/safe-zones";

const EXPECTED: Record<string, [number, number, number, number]> = {
  youtube_shorts: [288, 672, 48, 192],
  reels_stories: [269, 672, 65, 65],
  tiktok: [240, 660, 120, 300],
};

describe("per-platform safe zones", () => {
  it.each(Object.entries(EXPECTED))("meas margin %s", (platform, margins) => {
    const got = PLATFORM_SAFE_MARGINS[platform as keyof typeof PLATFORM_SAFE_MARGINS];
    expect([got.top, got.bottom, got.left, got.right]).toEqual(margins);
  });

  it("union is the per-edge maximum", () => {
    const u = unionSafeMargins();
    expect([u.top, u.bottom, u.left, u.right]).toEqual([288, 672, 120, 300]);
  });

  it("union box at 1080x1920 is x120-780 y288-1248", () => {
    const rect = computeSafeRect(1080, 1920, "union");
    expect([rect.left, rect.right]).toEqual([120, 779]);
    expect([rect.top, rect.bottom]).toEqual([288, 1247]);
    expect(rect.width).toBe(660);
    expect(rect.height).toBe(960);
  });

  it.each(Object.entries(EXPECTED))("selected platform box %s", (platform, margins) => {
    const [top, bottom, left, right] = margins;
    const rect = computeSafeRect(1080, 1920, platform as any);
    expect(rect.left).toBe(left);
    expect(rect.top).toBe(top);
    expect(rect.right).toBe(1080 - right - 1);
    expect(rect.bottom).toBe(1920 - bottom - 1);
  });

  it.each(Object.keys(EXPECTED))("scales by width/1080 for %s", (platform) => {
    const m = resolveSafeMargins(platform as any);
    const rect = computeSafeRect(720, 1280, platform as any);
    const scale = 720 / 1080;
    expect(rect.left).toBe(Math.round(m.left * scale));
    expect(rect.top).toBe(Math.round(m.top * scale));
    expect(rect.right).toBe(720 - Math.round(m.right * scale) - 1);
    expect(rect.bottom).toBe(1280 - Math.round(m.bottom * scale) - 1);
  });

  it("boundary edges are inclusive", () => {
    const rect = computeSafeRect(1080, 1920, "union");
    expect(isPixelInsideSafeRect(120, 288, rect)).toBe(true);
    expect(isPixelInsideSafeRect(779, 1247, rect)).toBe(true);
    expect(isPixelInsideSafeRect(119, 288, rect)).toBe(false);
    expect(isPixelInsideSafeRect(120, 287, rect)).toBe(false);
    expect(isPixelInsideSafeRect(780, 1247, rect)).toBe(false);
    expect(isPixelInsideSafeRect(779, 1248, rect)).toBe(false);
  });
});
