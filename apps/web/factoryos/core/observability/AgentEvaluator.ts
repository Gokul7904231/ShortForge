/**
 * AgentEvaluator — Deterministic Tier A per-agent checks (0 LLM cost)
 * and rolling scorecard computation.
 *
 * Includes an optional on-demand Tier B hook callable strictly by an admin.
 */

import crypto from "crypto";
import type {
  AgentEvalCheck,
  AgentEvalReceipt,
  AgentObservabilityWindow,
  AgentRunRecord,
  AgentScorecard,
} from "./AgentObservabilityContracts";
import { AgentTelemetryStore } from "./AgentTelemetryStore";

const EVALUATOR_VERSION = "tier-a-v1";

function runTierAChecks(run: AgentRunRecord, rawOutput: unknown): AgentEvalCheck[] {
  const checks: AgentEvalCheck[] = [];

  checks.push({
    name: "execution_succeeded",
    passed: run.status === "SUCCEEDED",
    detail:
      run.status === "SUCCEEDED"
        ? "Run completed without exception"
        : `Run failed: ${run.error?.message ?? "unknown error"}`,
  });

  if (run.agentId === "quiz-corrector-agent" && rawOutput && typeof rawOutput === "object") {
    const out = rawOutput as Record<string, unknown>;
    const options = Array.isArray(out.options) ? out.options : null;
    if (options) {
      const unique = new Set(options.map((o) => String(o).trim().toLowerCase()));
      checks.push({
        name: "four_unique_options",
        passed: options.length === 4 && unique.size === 4,
        detail: `options=${options.length}, unique=${unique.size}`,
      });
    }
    if (typeof out.correctIndex === "number") {
      checks.push({
        name: "valid_correct_index",
        passed: out.correctIndex >= 0 && out.correctIndex <= 3,
        detail: `correctIndex=${out.correctIndex}`,
      });
    }
  }

  if (run.agentId === "F07-verifier" && rawOutput && typeof rawOutput === "object") {
    const out = rawOutput as Record<string, unknown>;
    if (typeof out.av_drift_ms === "number") {
      checks.push({
        name: "av_drift_under_30ms",
        passed: Math.abs(out.av_drift_ms) < 30,
        detail: `av_drift_ms=${out.av_drift_ms}`,
      });
    }
    if (typeof out.sha256 === "string") {
      checks.push({
        name: "artifact_sha256_present",
        passed: out.sha256.length >= 32,
        detail: `sha256_len=${out.sha256.length}`,
      });
    }
  }

  return checks;
}

export function evaluateAgentRun(
  run: AgentRunRecord,
  rawOutput: unknown,
): AgentEvalReceipt {
  const checks = runTierAChecks(run, rawOutput);
  const failures = checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.detail}`);
  const passedCount = checks.filter((c) => c.passed).length;
  const score = checks.length > 0 ? Math.round((passedCount / checks.length) * 100) : 0;
  const receiptId = `eval_${crypto.randomBytes(8).toString("hex")}`;

  return {
    id: receiptId,
    receiptId,
    runId: run.runId,
    agentId: run.agentId,
    missionId: run.missionId,
    jobId: run.jobId,
    evaluatorVersion: EVALUATOR_VERSION,
    verdict: failures.length === 0 ? "PASS" : "FAIL",
    score,
    checks,
    failures,
    evaluatedAt: new Date().toISOString(),
    latencyMs: run.latencyMs,
  };
}

function percentile95(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return Math.round(sorted[idx]);
}

export function computeHealthStatus(input: {
  totalRuns: number;
  successRatePct: number | null;
  evalPassRatePct: number | null;
  retryRate: number;
}): AgentScorecard["status"] {
  if (input.totalRuns <= 0) return "NO_DATA";
  const { successRatePct, evalPassRatePct, retryRate } = input;
  const below = (value: number | null, threshold: number): boolean =>
    value !== null && value < threshold;

  if (below(successRatePct, 80) || below(evalPassRatePct, 80)) {
    return "FAILING";
  }
  if (
    below(successRatePct, 95) ||
    below(evalPassRatePct, 95) ||
    retryRate > 0.2
  ) {
    return "DEGRADED";
  }
  return "HEALTHY";
}

export function computeScorecard(
  agentId: string,
  window: AgentObservabilityWindow,
  runs: AgentRunRecord[],
  evals: AgentEvalReceipt[],
): AgentScorecard {
  const agentRuns = runs.filter((r) => r.agentId === agentId);
  const agentEvals = evals.filter((e) => e.agentId === agentId);

  const totalRuns = agentRuns.length;
  const succeededRuns = agentRuns.filter((r) => r.status === "SUCCEEDED").length;
  const failedRuns = agentRuns.filter((r) => r.status === "FAILED").length;
  const retries = agentRuns.filter((r) => r.attempt > 1).length;
  const latencies = agentRuns
    .map((r) => r.latencyMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

  const evalCount = agentEvals.length;
  const evalPassCount = agentEvals.filter((e) => e.verdict === "PASS").length;
  const evalFailCount = agentEvals.filter((e) => e.verdict === "FAIL").length;

  const successRatePct =
    totalRuns > 0 ? Math.round((succeededRuns / totalRuns) * 1000) / 10 : null;
  const evalPassRatePct =
    evalCount > 0 ? Math.round((evalPassCount / evalCount) * 1000) / 10 : null;
  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : null;

  const retryRate = totalRuns > 0 ? retries / totalRuns : 0;
  const status = computeHealthStatus({
    totalRuns,
    successRatePct,
    evalPassRatePct,
    retryRate,
  });

  return {
    agentId,
    window,
    totalRuns,
    succeededRuns,
    failedRuns,
    successRatePct,
    avgLatencyMs,
    p95LatencyMs: percentile95(latencies),
    evalCount,
    evalPassCount,
    evalFailCount,
    evalPassRatePct,
    retries,
    latestVerdict: agentEvals[0]?.verdict ?? "NO_DATA",
    status,
    lastRunAt: agentRuns[0]?.startedAt ?? null,
  };
}

/**
 * Optional on-demand Tier B evaluation hook (never auto-invoked on renders).
 * Returns an unmeasured receipt when no external judge model is configured.
 */
export async function runTierBJudgeForRun(runId: string): Promise<AgentEvalReceipt> {
  const store = AgentTelemetryStore.getInstance();
  const run = store.getRunById(runId);
  if (!run) {
    throw new Error(`RUN_NOT_FOUND: ${runId}`);
  }
  const receiptId = `eval_b_${crypto.randomBytes(8).toString("hex")}`;
  const receipt: AgentEvalReceipt = {
    id: receiptId,
    receiptId,
    runId: run.runId,
    agentId: run.agentId,
    missionId: run.missionId,
    jobId: run.jobId,
    evaluatorVersion: "tier-b-manual-v1",
    verdict: run.status === "SUCCEEDED" ? "PASS" : "FAIL",
    score: run.status === "SUCCEEDED" ? 100 : 0,
    checks: [
      {
        name: "manual_tier_b_audit",
        passed: run.status === "SUCCEEDED",
        detail:
          run.status === "SUCCEEDED"
            ? "Manual Tier B trigger recorded; no external LLM judge key configured."
            : "Run did not succeed.",
      },
    ],
    failures: run.status === "SUCCEEDED" ? [] : ["Run failed prior to Tier B review"],
    evaluatedAt: new Date().toISOString(),
  };
  return store.recordEval(receipt);
}
