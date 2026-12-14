import { describe, expect, it } from "vitest";
import { buildJobPayload } from "@/lib/media-orchestrator";
import { stageTtsTimeoutSeconds } from "@/lib/tts-stage-deadline";

describe("HOP A: mission-computed TTS deadline reaches the worker job payload", () => {
  it("forwards ttsTimeoutSeconds into the job.json payload", () => {
    const script = Array(150).fill("word").join(" "); // ~60s estimated audio
    const computed = stageTtsTimeoutSeconds(script, "kokoro", 90_000); // ~53s
    const job: any = {
      id: "job-1",
      topic: "t",
      style: "s",
      script,
      scenes: [],
      status: "queued",
      createdAt: 0,
      ttsTimeoutSeconds: computed,
    };
    const payload = buildJobPayload(job);
    expect(payload.ttsTimeoutSeconds).toBe(computed);
    expect(payload.ttsTimeoutSeconds).toBeGreaterThan(5);
    expect(payload.ttsTimeoutSeconds).toBeLessThanOrEqual(90);
  });

  it("omits the field when the job has none (no accidental undefined/0)", () => {
    const job: any = {
      id: "job-2",
      topic: "t",
      style: "s",
      script: "x",
      scenes: [],
      status: "queued",
      createdAt: 0,
    };
    expect("ttsTimeoutSeconds" in buildJobPayload(job)).toBe(false);
  });
});