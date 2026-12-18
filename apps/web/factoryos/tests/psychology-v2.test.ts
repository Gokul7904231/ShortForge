import { describe, it, expect } from "vitest";
import {
  assertEducationalPsychologySafe,
  buildPsychologyScript,
  NEURAL_MATTE_FALLBACK_URL,
} from "@/factoryos/core/overseer/psychology-helpers";
import { resolveCanonicalV2Template } from "@/factoryos/core/fabric/RenderFabric";
import { EnginePolicyProfiles } from "@/factoryos/core/verification/youtube/creative/EnginePolicyProfiles";

describe("Psychology (psychology.editorial.v2) Engine Wiring & Policy Guard", () => {
  it("buildPsychologyScript returns 4 structured behavioral science beats with clean scenic queries", () => {
    const script = buildPsychologyScript("The Spotlight Effect in Daily Life");
    expect(script.conceptName).toBe("THE SPOTLIGHT EFFECT");
    expect(script.beats).toHaveLength(4);
    expect(script.beats.map((b) => b.role)).toEqual(["HOOK", "CONCEPT", "MECHANISM", "TAKEAWAY"]);
    for (const beat of script.beats) {
      expect(beat.scenicQuery.toLowerCase()).not.toMatch(/brain surgery|crying|pills|distress|portrait/);
      expect(beat.narration.length).toBeGreaterThan(20);
    }
    expect(NEURAL_MATTE_FALLBACK_URL).toBe("https://shortforge.gokul.software/neural-matte.svg");
  });

  it("assertEducationalPsychologySafe rejects clinical/therapist/self-harm triggers and allows cognitive bias topics", () => {
    expect(assertEducationalPsychologySafe("Sunk Cost Fallacy Explained").safe).toBe(true);
    expect(assertEducationalPsychologySafe("Why Your Brain Procrastinates").safe).toBe(true);

    expect(assertEducationalPsychologySafe("As your therapist, I diagnose you with depression").safe).toBe(false);
    expect(assertEducationalPsychologySafe("Stop taking your medication and try this instead").safe).toBe(false);
    expect(assertEducationalPsychologySafe("Self-harm and eating disorder recovery guide").safe).toBe(false);
    expect(() => buildPsychologyScript("As your therapist I prescribe a cure")).toThrow(/Educational Psychology Policy/);
  });

  it("maps psychology to psychology.editorial.v2 and approves EnginePolicyProfiles", () => {
    const resolved = resolveCanonicalV2Template("psychology");
    expect(resolved?.templateId).toBe("psychology.editorial.v2");
    expect(resolved?.backend).toBe("html_chromium");
    const aliasResolved = resolveCanonicalV2Template("why-you-do-this");
    expect(aliasResolved?.templateId).toBe("psychology.editorial.v2");
    const profile = EnginePolicyProfiles.getProfile("psychology");
    expect(profile.engine).toBe("Psychology");
  });
});
