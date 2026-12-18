import { describe, it, expect } from "vitest";
import {
  BRAND_MATTE_FALLBACK_URL,
  buildGuessLogoRounds,
  isHighContrastHex,
  resolveDeterministicLogoUrl,
} from "@/factoryos/core/overseer/guess-logo-helpers";
import { resolveCanonicalV2Template } from "@/factoryos/core/fabric/RenderFabric";
import { EnginePolicyProfiles } from "@/factoryos/core/verification/youtube/creative/EnginePolicyProfiles";
import { EngineRegistry } from "@/lib/core/EngineRegistry";

describe("Guess the Logo (guess_logo.interactive.v2) Engine Wiring", () => {
  it("buildGuessLogoRounds returns 5 unique slugs with high-contrast Simple Icons URLs", () => {
    const rounds = buildGuessLogoRounds("Iconic Tech Logos Challenge", 5);
    expect(rounds).toHaveLength(5);
    const slugSet = new Set(rounds.map((r) => r.slug));
    expect(slugSet.size).toBe(5);
    for (const r of rounds) {
      expect(isHighContrastHex(r.brandColor)).toBe(true);
      expect(r.logoUrl).toBe(`https://cdn.simpleicons.org/${r.slug}/${r.brandColor}`);
      expect(r.clues).toHaveLength(3);
      for (const c of r.clues) {
        expect(c.toLowerCase()).not.toContain(r.brandName.toLowerCase());
      }
    }
    expect(BRAND_MATTE_FALLBACK_URL).toBe("https://shortforge.gokul.software/brand-matte.svg");
  });

  it("resolveDeterministicLogoUrl enforces high-contrast fallback for near-black hex and validates slug", () => {
    expect(() => resolveDeterministicLogoUrl("bad slug!", "FFFFFF")).toThrow();
    expect(resolveDeterministicLogoUrl("nike", "000000")).toBe("https://cdn.simpleicons.org/nike/FFFFFF");
    expect(resolveDeterministicLogoUrl("spotify", "#1db954")).toBe("https://cdn.simpleicons.org/spotify/1DB954");
  });

  it("maps guess-logo to guess_logo.interactive.v2, approves EnginePolicyProfiles, and resolves in EngineRegistry", async () => {
    const resolved = resolveCanonicalV2Template("guess-logo");
    expect(resolved?.templateId).toBe("guess_logo.interactive.v2");
    expect(resolved?.backend).toBe("html_chromium");
    const profile = EnginePolicyProfiles.getProfile("guess-logo");
    expect(profile.engine).toBe("Guess Logo");
    const engineDef = await EngineRegistry.getEngine("guess-logo");
    expect(engineDef?.engineId).toBe("guess-logo");
  });
});
