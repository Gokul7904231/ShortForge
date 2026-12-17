import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONTENT_BUDGET_MS,
  MEASURED_WALL_AUDIO_RATIO,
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

  it("applies the ms->s conversion: a 90000ms cap clamps at 90s, not 90000s", () => {
    const huge = Array(1_000_000).fill("w").join(" ");
    // Guardrail is not inert: the cap is 90 seconds.
    expect(stageTtsTimeoutSeconds(huge, "kokoro", 90_000)).toBe(90);
    expect(stageTtsTimeoutSeconds(huge, "kokoro", 30_000)).toBe(30);
    expect(stageTtsTimeoutSeconds(huge)).toBe(DEFAULT_CONTENT_BUDGET_MS / 1000);
  });

  it("selects the ratio by engine (measured values)", () => {
    const words150 = Array(150).fill("word").join(" "); // ~60s estimated audio
    // Piper: 2 + 0.10*60 = 8s ; Kokoro: 2 + 0.85*60 = 53s
    expect(stageTtsTimeoutSeconds(words150, "piper")).toBeCloseTo(8, 5);
    expect(stageTtsTimeoutSeconds(words150, "kokoro")).toBeCloseTo(53, 5);
    expect(stageTtsTimeoutSeconds(words150, "piper")).toBeLessThan(
      stageTtsTimeoutSeconds(words150, "kokoro"),
    );
  });

  it("uses the measured-ratio table, not a magic constant", () => {
    expect(MEASURED_WALL_AUDIO_RATIO.piper).toBe(0.1);
    expect(MEASURED_WALL_AUDIO_RATIO.kokoro).toBe(0.85);
  });
});