/**
 * AgentRunInstrumentor — Non-blocking telemetry wrapper for agent & pipeline calls.
 *
 * Extracts real provider token usage whenever available and explicitly tags
 * usageSource as "PROVIDER_REPORTED" vs "ESTIMATED" (CLAIM <= EVIDENCE).
 */

import crypto from "crypto";
import type { AgentRunRecord } from "./AgentObservabilityContracts";
import { AgentTelemetryStore } from "./AgentTelemetryStore";
import { evaluateAgentRun } from "./AgentEvaluator";

export type UsageSource = "PROVIDER_REPORTED" | "ESTIMATED";

export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  costUsd?: number;
  usageSource: UsageSource;
}

export interface AgentCallContext {
  agentId: string;
  missionId?: string;
  jobId?: string;
  floorId?: string;
  taskId?: string;
  operation?: string;
  attempt?: number;
  maxAttempts?: number;
  traceId?: string;
  parentSpanId?: string;
  input?: unknown;
}

export function extractTokenUsage(result: unknown): TokenUsage | null {
  if (!result || typeof result !== "object") return null;
  const obj = result as Record<string, unknown>;

  // @google/genai usageMetadata
  const meta = obj.usageMetadata as Record<string, unknown> | undefined;
  if (meta && typeof meta === "object") {
    const input = Number(meta.promptTokenCount ?? meta.inputTokens);
    const output = Number(meta.candidatesTokenCount ?? meta.outputTokens);
    const cached = Number(meta.cachedContentTokenCount ?? meta.cachedTokens ?? 0);
    if (Number.isFinite(input) || Number.isFinite(output)) {
      return {
        inputTokens: Number.isFinite(input) ? input : undefined,
        outputTokens: Number.isFinite(output) ? output : undefined,
        cachedTokens: Number.isFinite(cached) ? cached : 0,
        usageSource: "PROVIDER_REPORTED",
      };
    }
  }

  // @ai-sdk/* or groq-sdk usage
  const usage = obj.usage as Record<string, unknown> | undefined;
  if (usage && typeof usage === "object") {
    const input = Number(usage.promptTokens ?? usage.prompt_tokens ?? usage.inputTokens);
    const output = Number(
      usage.completionTokens ?? usage.completion_tokens ?? usage.outputTokens,
    );
    const cached = Number(usage.cachedTokens ?? usage.cached_tokens ?? 0);
    if (Number.isFinite(input) || Number.isFinite(output)) {
      return {
        inputTokens: Number.isFinite(input) ? input : undefined,
        outputTokens: Number.isFinite(output) ? output : undefined,
        cachedTokens: Number.isFinite(cached) ? cached : 0,
        usageSource: "PROVIDER_REPORTED",
      };
    }
  }

  return null;
}

export async function withAgentTelemetry<T>(
  ctx: AgentCallContext,
  fn: () => Promise<T>,
): Promise<T> {
  const store = AgentTelemetryStore.getInstance();
  const runId = `run_${crypto.randomBytes(8).toString("hex")}`;
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();

  const baseRecord: AgentRunRecord = {
    id: runId,
    runId,
    agentId: ctx.agentId,
    missionId: ctx.missionId,
    jobId: ctx.jobId,
    floorId: ctx.floorId,
    taskId: ctx.taskId,
    operation: ctx.operation,
    status: "RUNNING",
    attempt: ctx.attempt ?? 1,
    maxAttempts: ctx.maxAttempts ?? 1,
    startedAt,
    input: ctx.input,
    evidence: ctx.traceId
      ? { traceId: ctx.traceId, parentSpanId: ctx.parentSpanId }
      : undefined,
  };

  try {
    store.recordRun(baseRecord);
  } catch {
    // Non-blocking: telemetry failure must never crash a render.
  }

  try {
    const result = await fn();
    const completedAt = new Date().toISOString();
    const latencyMs = Date.now() - startedAtMs;
    const usage = extractTokenUsage(result);
    const evidence: Record<string, unknown> = {
      ...(baseRecord.evidence ?? {}),
      ...(usage ? { tokenUsage: usage } : {}),
    };

    const doneRecord: AgentRunRecord = {
      ...baseRecord,
      status: "SUCCEEDED",
      completedAt,
      latencyMs,
      output: result,
      evidence,
    };

    try {
      const saved = store.recordRun(doneRecord);
      const evalReceipt = evaluateAgentRun(saved, result);
      store.recordEval(evalReceipt);
      store.recordRun({ ...saved, evalReceiptId: evalReceipt.receiptId });
    } catch {
      // Non-blocking.
    }

    return result;
  } catch (err) {
    const completedAt = new Date().toISOString();
    const latencyMs = Date.now() - startedAtMs;
    const e = err instanceof Error ? err : new Error(String(err));
    const rawCode = (e as { code?: unknown }).code;
    const errorCode =
      typeof rawCode === "string" && rawCode.trim().length > 0 ? rawCode : undefined;
    const failedRecord: AgentRunRecord = {
      ...baseRecord,
      status: "FAILED",
      completedAt,
      latencyMs,
      error: {
        name: e.name,
        message: e.message,
        ...(errorCode ? { errorCode } : {}),
      },
    };

    try {
      const saved = store.recordRun(failedRecord);
      const evalReceipt = evaluateAgentRun(saved, undefined);
      store.recordEval(evalReceipt);
      store.recordRun({ ...saved, evalReceiptId: evalReceipt.receiptId });
    } catch {
      // Non-blocking.
    }

    throw err;
  }
}
