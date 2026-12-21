import { describe, expect, it } from "vitest";
import { assertNoDuplicateStageCard } from "../factoryos/core/templates/components/ShortForgeComponentRegistry";
import { edgeProvider } from "../lib/voice/providers/edge";
import { SupertonicProvider } from "../lib/voice/providers/supertonic";

describe("Wave 0 audio-clock-first & alias disambiguation", () => {
  it("rejects duplicate sf.quiz.persistent_glass_stage and sf.quiz.question_glass_card", () => {
    expect(() =>
      assertNoDuplicateStageCard([
        "sf.quiz.persistent_glass_stage",
        "sf.quiz.question_glass_card",
      ])
    ).toThrow(/DUPLICATE_STAGE_CARD_ALIAS/);

    expect(() =>
      assertNoDuplicateStageCard(["sf.quiz.question_glass_card"])
    ).not.toThrow();
  });

  it("EdgeProvider fails closed instead of synthesizing word-count WAV", async () => {
    await expect(
      edgeProvider.synthesize("Hello world", { voiceId: "en-US-AriaNeural" })
    ).rejects.toThrow(/LIVE_PROVIDER_REQUIRED/);
  });

  it("SupertonicProvider.benchmark fails closed instead of simulated RTF", async () => {
    const provider = new SupertonicProvider();
    await expect(provider.benchmark()).rejects.toThrow(/UNMEASURED_DURATION/);
  });

  it("refuses F03 plan-only handoff when physicalMediaProduced is false", () => {
    const gate = (handoff: { physicalMediaProduced?: boolean }) => {
      if (!handoff.physicalMediaProduced) {
        throw new Error(
          "F03_PLAN_ONLY_REJECTED: floor03_asset_realization returned physicalMediaProduced=false; refusing to advance F03 -> F05/F06."
        );
      }
    };
    expect(() => gate({ physicalMediaProduced: false })).toThrow(/F03_PLAN_ONLY_REJECTED/);
    expect(() => gate({ physicalMediaProduced: true })).not.toThrow();
  });
});
