/**
 * Per-platform measured safe zones for 9:16 shorts.
 *
 * Margins are the platform UI chrome measured on 1080x1920 and scale uniformly
 * by width/1080. `union` is the per-edge maximum: the strictest box, and the
 * fail-closed default when a mission does not name its target platform.
 *
 * Replaces the single G12 band set (top 160 / bottom 320 / right 120).
 */

export type SafeZonePlatform =
  | "youtube_shorts"
  | "reels_stories"
  | "tiktok"
  | "shortforge_symmetric"
  | "union";

export interface SafeMargins {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface SafeRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export const FRAME_WIDTH = 1080;
export const FRAME_HEIGHT = 1920;
export const UNION_PLATFORM: SafeZonePlatform = "union";
export const SAFE_ZONE_PLATFORMS: SafeZonePlatform[] = [
  "youtube_shorts",
  "reels_stories",
  "tiktok",
  "shortforge_symmetric",
  "union",
];

export const PLATFORM_SAFE_MARGINS: Record<
  Exclude<SafeZonePlatform, "union">,
  SafeMargins
> = {
  youtube_shorts: { top: 288, bottom: 672, left: 48, right: 192 },
  reels_stories: { top: 269, bottom: 672, left: 65, right: 65 },
  tiktok: { top: 240, bottom: 660, left: 120, right: 300 },
  shortforge_symmetric: { top: 50, bottom: 50, left: 50, right: 50 },
};

export function unionSafeMargins(): SafeMargins {
  const items = [
    PLATFORM_SAFE_MARGINS.youtube_shorts,
    PLATFORM_SAFE_MARGINS.reels_stories,
    PLATFORM_SAFE_MARGINS.tiktok,
  ];
  return {
    top: Math.max(...items.map((m) => m.top)),
    bottom: Math.max(...items.map((m) => m.bottom)),
    left: Math.max(...items.map((m) => m.left)),
    right: Math.max(...items.map((m) => m.right)),
  };
}

const PLATFORM_ALIASES: Record<string, SafeZonePlatform> = {
  youtube: "youtube_shorts",
  shorts: "youtube_shorts",
  youtube_shorts: "youtube_shorts",
  reels: "reels_stories",
  instagram: "reels_stories",
  reels_stories: "reels_stories",
  tiktok: "tiktok",
  shortforge_symmetric: "shortforge_symmetric",
  union: "union",
};

/** Unknown/absent platform resolves to the strict union box, never a looser one. */
export function normalizeSafeZonePlatform(value?: string | null): SafeZonePlatform {
  const key = String(value || "").trim().toLowerCase();
  return PLATFORM_ALIASES[key] ?? UNION_PLATFORM;
}

export function resolveSafeMargins(platform: string = UNION_PLATFORM): SafeMargins {
  if (platform === "union") return unionSafeMargins();
  return (
    PLATFORM_SAFE_MARGINS[platform as Exclude<SafeZonePlatform, "union">] ??
    unionSafeMargins()
  );
}

export function computeSafeRect(
  width: number,
  height: number,
  platform: string = UNION_PLATFORM,
): SafeRect {
  const margins = resolveSafeMargins(platform);
  const scale = width / FRAME_WIDTH;
  const left = Math.max(0, Math.round(margins.left * scale));
  const top = Math.max(0, Math.round(margins.top * scale));
  const right = Math.max(left, width - Math.round(margins.right * scale) - 1);
  const bottom = Math.max(top, height - Math.round(margins.bottom * scale) - 1);
  return { left, top, right, bottom, width: right - left + 1, height: bottom - top + 1 };
}

export function isPixelInsideSafeRect(x: number, y: number, rect: SafeRect): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}
