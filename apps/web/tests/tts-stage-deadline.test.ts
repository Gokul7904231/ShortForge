import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONTENT_BUDGET_MS,
  stageTtsTimeoutSeconds,
} from "@/lib/tts-stage-deadline";

describe("mission runner TTS stage deadline", () => {
  it("scales with script length", () => {
    const short = stageTtsTimeoutSeconds("one two three");
    const long = stageTtsTimeoutSeconds(Array(300).fill("word").join(" "));
    expect(long).toBeGreaterThan(short);
  });

  it("is floored for empty scripts", () => {
    expect(stageTtsTimeoutSeconds("")).toBe(5);
  });

  it("never exceeds the content-phase cap", () => {
    const huge = Array(100_000).fill("w").join(" ");
    expect(stageTtsTimeoutSeconds(huge)).toBeLessThanOrEqual(DEFAULT_CONTENT_BUDGET_MS / 1000);
    expect(stageTtsTimeoutSeconds(huge, 30_000)).toBeLessThanOrEqual(30);
  });

  it("matches the measured-ratio formula for a known script", () => {
    // 150 words -> 60s audio -> 2 + 0.85*60 = 53s
    const sixty = Array(150).fill("word").join(" ");
    expect(stageTtsTimeoutSeconds(sixty)).toBeCloseTo(53, 5);
  });
});