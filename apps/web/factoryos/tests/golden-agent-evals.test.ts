import { describe, it, expect } from "vitest";
import { validateRenderManifestV1 } from "../core/fabric/RenderManifestV1";
import { buildFloor03QueryCandidates } from "../core/overseer/floor03-image-resolver";
import { evaluateAgentRun } from "../core/observability/AgentEvaluator";
import { runF07VisualContactSheetJudge } from "../core/verification/F07VisualContactSheetJudge";

describe("golden agent evals (offline CI gate)", () => {
  it("validates RenderManifestV1 and rejects unknown fields with MANIFEST_SCHEMA_REJECTED", () => {
    const valid = validateRenderManifestV1({
      schemaVersion: "1.0",
      jobId: "job-golden-1",
      scenes: [{ scene_id: "scene_1", duration_seconds: 3 }],
    });
    expect(valid.schemaVersion).toBe("1.0");

    expect(() =>
      validateRenderManifestV1({
        schemaVersion: "1.0",
        jobId: "job-golden-1",
        rogueField: true,
        scenes: [{ scene_id: "scene_1" }],
      }),
    ).toThrow(/MANIFEST_SCHEMA_REJECTED/);
  });

  it("floor03 strips non-photographic terms and keeps multi-word grounded queries", () => {
    const queries = buildFloor03QueryCandidates({
      promptText: "animated diagram two tectonic plates",
      topic: "earthquakes geology",
    });
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) {
      expect(q).not.toMatch(/\b(animated|diagram|schematic|infographic|chart|vector|illustration|clipart|cartoon)\b/i);
      expect(q.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(2);
    }
  });

  it("quiz-corrector-agent Tier A check passes 4 unique options and fails duplicate/out-of-range", () => {
    const base = {
      id: "r1",
      runId: "r1",
      agentId: "quiz-corrector-agent",
      status: "SUCCEEDED" as const,
      attempt: 1,
      maxAttempts: 1,
      startedAt: new Date().toISOString(),
    };
    expect(
      evaluateAgentRun(base, { options: ["A", "B", "C", "D"], correctIndex: 2 }).verdict,
    ).toBe("PASS");
    expect(
      evaluateAgentRun(base, { options: ["X", "X", "C", "D"], correctIndex: 9 }).verdict,
    ).toBe("FAIL");
  });

  it("F07-verifier Tier A check enforces av_drift_ms < 30ms and SHA-256 presence", () => {
    const base = {
      id: "r2",
      runId: "r2",
      agentId: "F07-verifier",
      status: "SUCCEEDED" as const,
      attempt: 1,
      maxAttempts: 1,
      startedAt: new Date().toISOString(),
    };
    expect(
      evaluateAgentRun(base, {
        av_drift_ms: 12,
        sha256: "a".repeat(64),
      }).verdict,
    ).toBe("PASS");
    expect(
      evaluateAgentRun(base, {
        av_drift_ms: 48,
        sha256: "short",
      }).verdict,
    ).toBe("FAIL");
  });

  it("F07VisualContactSheetJudge returns SKIPPED_UNCONFIGURED when no VLM key is set", async () => {
    const prevG = process.env.GEMINI_API_KEY;
    const prevK = process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    try {
      const res = await runF07VisualContactSheetJudge({
        videoPath: "/nonexistent.mp4",
        durationSeconds: 10,
        topic: "black holes",
      });
      expect(res.visualJudgeStatus).toBe("SKIPPED_UNCONFIGURED");
    } finally {
      if (prevG) process.env.GEMINI_API_KEY = prevG;
      if (prevK) process.env.GOOGLE_API_KEY = prevK;
    }
  });
});
