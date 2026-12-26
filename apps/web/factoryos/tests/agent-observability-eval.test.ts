import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { AgentTelemetryStore } from "../core/observability/AgentTelemetryStore";
import {
  extractTokenUsage,
  withAgentTelemetry,
} from "../core/observability/AgentRunInstrumentor";
import { computeScorecard } from "../core/observability/AgentEvaluator";
import { TELEMETRY_REDACTED } from "../core/observability/AgentObservabilityRedaction";
import {
  buildLangfuseTraceUrl,
  exportAgentRunToLangfuse,
  exportEvalReceiptToLangfuse,
  exportGoSpansToLangfuse,
} from "../core/observability/LangfuseExporter";

describe("agent observability & deterministic Tier A evals", () => {
  beforeEach(() => {
    AgentTelemetryStore.getInstance().clearForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.LANGFUSE_PUBLIC_KEY;
    delete process.env.LANGFUSE_SECRET_KEY;
    delete process.env.LANGFUSE_BASE_URL;
    delete process.env.LANGFUSE_PROJECT_ID;
  });

  it("redacts secrets from captured input/output before storing", async () => {
    await withAgentTelemetry(
      {
        agentId: "script-agent",
        missionId: "m-1",
        input: { apiKey: "sk-live-supersecret1234567890" },
      },
      async () => ({
        ok: true,
        token: "ghp_1234567890abcdefghij",
      }),
    );

    const runs = AgentTelemetryStore.getInstance().getRunsForMission("m-1");
    expect(runs).toHaveLength(1);
    const serialized = JSON.stringify(runs[0]);
    expect(serialized).not.toContain("supersecret1234567890");
    expect(serialized).not.toContain("ghp_1234567890abcdefghij");
    expect(serialized).toContain(TELEMETRY_REDACTED);
  });

  it("extracts real PROVIDER_REPORTED token usage from Gemini and OpenAI/Groq shapes", () => {
    const gemini = extractTokenUsage({
      usageMetadata: {
        promptTokenCount: 120,
        candidatesTokenCount: 45,
        cachedContentTokenCount: 10,
      },
    });
    expect(gemini).toEqual({
      inputTokens: 120,
      outputTokens: 45,
      cachedTokens: 10,
      usageSource: "PROVIDER_REPORTED",
    });

    const groq = extractTokenUsage({
      usage: { prompt_tokens: 80, completion_tokens: 30 },
    });
    expect(groq).toEqual({
      inputTokens: 80,
      outputTokens: 30,
      cachedTokens: 0,
      usageSource: "PROVIDER_REPORTED",
    });
  });

  it("runs deterministic Tier A checks and computes scorecard health", async () => {
    await withAgentTelemetry(
      { agentId: "quiz-corrector-agent", missionId: "m-2" },
      async () => ({
        options: ["A", "B", "C", "D"],
        correctIndex: 1,
      }),
    );

    await withAgentTelemetry(
      { agentId: "quiz-corrector-agent", missionId: "m-3" },
      async () => ({
        options: ["Dup", "Dup", "C", "D"],
        correctIndex: 5,
      }),
    );

    const store = AgentTelemetryStore.getInstance();
    const runs = store.getRunsForAgent("quiz-corrector-agent");
    const evals = store.getEvalsForAgent("quiz-corrector-agent");
    expect(evals).toHaveLength(2);
    expect(evals.some((e) => e.verdict === "PASS")).toBe(true);
    expect(evals.some((e) => e.verdict === "FAIL")).toBe(true);

    const sc = computeScorecard("quiz-corrector-agent", "24h", runs, evals);
    expect(sc.totalRuns).toBe(2);
    expect(sc.evalPassRatePct).toBe(50);
    expect(sc.status).toBe("FAILING");
  });

  it("exports redacted runs, Go spans, and Tier A scores to Langfuse REST API", async () => {
    process.env.LANGFUSE_PUBLIC_KEY = "pk-lf-test";
    process.env.LANGFUSE_SECRET_KEY = "sk-lf-test";
    process.env.LANGFUSE_BASE_URL = "https://cloud.langfuse.com";
    process.env.LANGFUSE_PROJECT_ID = "proj-123";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );

    expect(buildLangfuseTraceUrl("trace-abc")).toBe(
      "https://cloud.langfuse.com/project/proj-123/traces/trace-abc",
    );

    exportAgentRunToLangfuse({
      id: "run_1",
      runId: "run_1",
      agentId: "script-agent",
      missionId: "m-10",
      status: "SUCCEEDED",
      attempt: 1,
      maxAttempts: 1,
      startedAt: new Date().toISOString(),
      input: { secret: "sk-live-secret1234567890" },
      evidence: {
        traceId: "trace-abc",
        tokenUsage: { inputTokens: 100, outputTokens: 50, usageSource: "PROVIDER_REPORTED" },
      },
    });

    exportEvalReceiptToLangfuse({
      id: "eval_1",
      receiptId: "eval_1",
      runId: "run_1",
      agentId: "script-agent",
      missionId: "m-10",
      evaluatorVersion: "tier-a-v1",
      verdict: "PASS",
      score: 100,
      checks: [],
      failures: [],
      evaluatedAt: new Date().toISOString(),
    });

    exportGoSpansToLangfuse("trace-abc", "m-10", "job-10", [
      {
        spanId: "sp_1",
        name: "shard_upload",
        nodeId: "box2",
        shardId: "job-10-s00-1",
        startedAt: new Date().toISOString(),
        durationMs: 420,
        status: "SUCCEEDED",
        encodeMs: 300,
      },
    ]);

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const ingestionBody = String(fetchSpy.mock.calls[0]?.[1]?.body ?? "");
    expect(ingestionBody).not.toContain("secret1234567890");
    expect(ingestionBody).toContain(TELEMETRY_REDACTED);
    expect(String(fetchSpy.mock.calls[1]?.[0])).toBe(
      "https://cloud.langfuse.com/api/public/scores",
    );
  });

  it("returns null trace URL and skips network when Langfuse is unconfigured", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(buildLangfuseTraceUrl("trace-abc")).toBeNull();
    exportGoSpansToLangfuse("trace-abc", "m-1", "job-1", [
      {
        spanId: "sp_1",
        name: "concat",
        startedAt: new Date().toISOString(),
        durationMs: 100,
        status: "SUCCEEDED",
      },
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
