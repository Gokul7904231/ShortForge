import { describe, it, expect, beforeEach } from "vitest";
import {
  assertSafeVisualCandidate,
  scoreImageCandidate,
} from "@/factoryos/core/overseer/v2-content-helpers";
import {
  verifyVisualImageSafety,
  clearVisualSafetyCacheForTesting,
} from "@/factoryos/core/verification/VisualSafetyGate";
import { buildGuessFlagRounds } from "@/factoryos/core/overseer/guess-flag-helpers";

describe("3-Layer 18+/NSFW, Swimwear & Brand-Safety Removal Rule", () => {
  beforeEach(() => {
    clearVisualSafetyCacheForTesting();
  });

  it("Layer 2: assertSafeVisualCandidate & scoreImageCandidate hard-reject swimwear, 18+/NSFW, and crowd metadata", () => {
    const swimwear = {
      url: "https://commons.wikimedia.org/wiki/File:Beach_bikini_2019.jpg",
      title: "Australia Day Bikini Party",
      description: "Woman in bikini on beach",
    };
    expect(assertSafeVisualCandidate(swimwear).safe).toBe(false);
    expect(scoreImageCandidate(swimwear, "Australia Day Bikini Party")).toBe(-Infinity);

    const nsfw = {
      url: "https://example.com/photo.jpg",
      title: "Glamour Nude Art",
      tags: ["nsfw", "18+"],
    };
    expect(assertSafeVisualCandidate(nsfw).safe).toBe(false);

    const crowd = {
      url: "https://example.com/fans.jpg",
      title: "Football supporters in stadium crowd",
    };
    expect(assertSafeVisualCandidate(crowd).safe).toBe(false);

    const safeLandscape = {
      url: "https://commons.wikimedia.org/wiki/File:Mount_Fuji_Sunrise.jpg",
      title: "Mount Fuji Japan landscape scenery",
      description: "Snow-capped Mount Fuji at sunrise",
    };
    expect(assertSafeVisualCandidate(safeLandscape).safe).toBe(true);
    expect(scoreImageCandidate(safeLandscape, "Mount Fuji Japan landscape")).toBeGreaterThan(0);
  });

  it("Layer 3: VisualSafetyGate rejects benign filename when vision classifier flags SWIMWEAR_BEACHWEAR or NSFW_18_PLUS", async () => {
    const verdict = await verifyVisualImageSafety("https://example.com/Australia_Day_2019.jpg", {
      topic: "Australia landscape",
      fetchBytesFn: async () => ({ buffer: Buffer.from("fake-image-bytes"), mimeType: "image/jpeg" }),
      classifierFn: async () =>
        JSON.stringify({
          safe: false,
          category: "SWIMWEAR_BEACHWEAR",
          reason: "Person wearing swimwear on beach",
        }),
    });
    expect(verdict.safe).toBe(false);
    expect(verdict.category).toBe("SWIMWEAR_BEACHWEAR");
  });

  it("Guess-the-Flag scenic queries never include 'flag'", () => {
    const rounds = buildGuessFlagRounds("World Flags Challenge", 5);
    expect(rounds).toHaveLength(5);
    for (const r of rounds) {
      expect(r.scenicQuery.toLowerCase()).not.toContain("flag");
      expect(r.scenicQuery.length).toBeGreaterThan(10);
    }
  });
});
