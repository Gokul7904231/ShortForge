import { describe, it, expect } from "vitest";
import { buildGuessFlagRounds, resolveDeterministicFlagUrl } from "@/factoryos/core/overseer/guess-flag-helpers";
import { resolveCanonicalV2Template } from "@/factoryos/core/fabric/RenderFabric";
import { EnginePolicyProfiles } from "@/factoryos/core/verification/youtube/creative/EnginePolicyProfiles";

describe("Guess the Flag (guess_flag.interactive.v2) Engine Wiring", () => {
  it("buildGuessFlagRounds returns 5 unique ISO-2 countries with deterministic flagcdn URLs", () => {
    const rounds = buildGuessFlagRounds("European Flags Challenge", 5);
    expect(rounds).toHaveLength(5);
    const isoSet = new Set(rounds.map((r) => r.iso2));
    expect(isoSet.size).toBe(5);
    for (const r of rounds) {
      expect(r.iso2).toMatch(/^[A-Z]{2}$/);
      expect(r.flagUrl).toBe(`https://flagcdn.com/w640/${r.iso2.toLowerCase()}.png`);
      expect(r.clues).toHaveLength(3);
      for (const c of r.clues) {
        expect(c.toLowerCase()).not.toContain(r.countryName.toLowerCase());
      }
    }
  });

  it("resolveDeterministicFlagUrl rejects invalid ISO codes", () => {
    expect(() => resolveDeterministicFlagUrl("USA")).toThrow();
    expect(resolveDeterministicFlagUrl("JP")).toBe("https://flagcdn.com/w640/jp.png");
  });

  it("maps guess-flag to guess_flag.interactive.v2 and approves EnginePolicyProfiles", () => {
    const resolved = resolveCanonicalV2Template("guess-flag");
    expect(resolved?.templateId).toBe("guess_flag.interactive.v2");
    expect(resolved?.backend).toBe("html_chromium");
    const profile = EnginePolicyProfiles.getProfile("guess-flag");
    expect(profile.engine).toBe("Guess Flag");
  });
});
