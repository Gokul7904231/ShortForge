/**
 * LangfuseExporter — Zero-dependency, opt-in exporter forwarding redacted
 * ShortForge agent runs, Go worker spans, and Tier A eval receipts to
 * Langfuse's native REST API (`POST /api/public/ingestion` & `/api/public/scores`).
 *
 * Activates only when LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY are set.
 * Failures never block or crash a live render (3s timeout cap, fail-open).
 */

import type {
  AgentEvalReceipt,
  AgentRunRecord,
} from "./AgentObservabilityContracts";
import {
  redactTelemetryValue,
  summarizeTelemetryValue,
} from "./AgentObservabilityRedaction";

export interface LangfuseConfig {
  publicKey: string;
  secretKey: string;
  baseUrl: string;
  projectId: string | null;
}

export interface GoSpan {
  traceId?: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  nodeId?: string;
  shardId?: string;
  startedAt: string;
  durationMs: number;
  status: string;
  errorCode?: string;
  downloadMs?: number;
  encodeMs?: number;
  uploadMs?: number;
}

let warnedOnce = false;

function warnOnce(msg: string): void {
  if (warnedOnce) return;
  warnedOnce = true;
  console.warn(`[LangfuseExporter] ${msg}`);
}

export function getLangfuseConfig(): LangfuseConfig | null {
  const publicKey = (process.env.LANGFUSE_PUBLIC_KEY ?? "").trim();
  const secretKey = (process.env.LANGFUSE_SECRET_KEY ?? "").trim();
  if (!publicKey || !secretKey) return null;
  const baseUrl = (
    process.env.LANGFUSE_BASE_URL ||
    process.env.LANGFUSE_HOST ||
    "https://cloud.langfuse.com"
  )
    .trim()
    .replace(/\/+$/, "");
  const projectId = (process.env.LANGFUSE_PROJECT_ID ?? "").trim() || null;
  return { publicKey, secretKey, baseUrl, projectId };
}

export function isLangfuseConfigured(): boolean {
  return getLangfuseConfig() !== null;
}

export function buildLangfuseTraceUrl(traceId: string | null | undefined): string | null {
  const cfg = getLangfuseConfig();
  if (!cfg || !cfg.projectId || !traceId) return null;
  return `${cfg.baseUrl}/project/${encodeURIComponent(cfg.projectId)}/traces/${encodeURIComponent(traceId)}`;
}

function sendPost(config: LangfuseConfig, path: string, payload: unknown): void {
  const auth = Buffer.from(`${config.publicKey}:${config.secretKey}`).toString("base64");
  void fetch(`${config.baseUrl}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${auth}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(3000),
  }).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    warnOnce(`export failed (${path}): ${msg}`);
  });
}

export function exportAgentRunToLangfuse(run: AgentRunRecord): void {
  const config = getLangfuseConfig();
  if (!config) return;
  const safeInput =
    run.input !== undefined
      ? summarizeTelemetryValue(redactTelemetryValue(run.input))
      : undefined;
  const safeOutput =
    run.output !== undefined
      ? summarizeTelemetryValue(redactTelemetryValue(run.output))
      : undefined;

  const traceId = String(run.evidence?.traceId ?? run.missionId ?? run.runId);
  const usage = run.evidence?.tokenUsage as
    | { inputTokens?: number; outputTokens?: number; usageSource?: string; costUsd?: number }
    | undefined;

  sendPost(config, "/api/public/ingestion", {
    batch: [
      {
        id: `evt_trace_${run.runId}`,
        type: "trace-create",
        timestamp: run.startedAt,
        body: {
          id: traceId,
          name: "shortforge-mission",
          sessionId: run.missionId,
          metadata: {
            jobId: run.jobId,
            floorId: run.floorId,
            attempt: run.attempt,
            usageSource: usage?.usageSource,
          },
          tags: ["shortforge", run.agentId],
        },
      },
      {
        id: `evt_obs_${run.runId}`,
        type: usage ? "generation-create" : "span-create",
        timestamp: run.startedAt,
        body: {
          id: run.runId,
          traceId,
          name: run.agentId,
          startTime: run.startedAt,
          endTime: run.completedAt,
          input: safeInput,
          output: safeOutput,
          level: run.status === "FAILED" ? "ERROR" : "DEFAULT",
          statusMessage: run.error?.message,
          ...(usage
            ? {
                usage: {
                  input: usage.inputTokens,
                  output: usage.outputTokens,
                  unit: "TOKENS",
                },
                metadata: { usageSource: usage.usageSource },
              }
            : {}),
        },
      },
    ],
  });
}

export function exportEvalReceiptToLangfuse(evalReceipt: AgentEvalReceipt): void {
  const config = getLangfuseConfig();
  if (!config) return;

  sendPost(config, "/api/public/scores", {
    id: evalReceipt.receiptId,
    traceId: evalReceipt.missionId ?? evalReceipt.runId,
    observationId: evalReceipt.runId,
    name: `eval_${evalReceipt.agentId}`,
    value: evalReceipt.score / 100,
    comment:
      evalReceipt.failures.length > 0
        ? String(redactTelemetryValue(evalReceipt.failures.join("; ")))
        : evalReceipt.verdict,
  });
}

export function exportGoSpansToLangfuse(
  traceId: string,
  missionId: string,
  jobId: string,
  goSpans: GoSpan[],
): void {
  const config = getLangfuseConfig();
  if (!config || goSpans.length === 0) return;

  const batch = goSpans.map((sp) => {
    const startMs = Date.parse(sp.startedAt);
    const endTime = Number.isFinite(startMs)
      ? new Date(startMs + Math.max(0, sp.durationMs)).toISOString()
      : sp.startedAt;
    return {
      id: `evt_go_${sp.spanId}`,
      type: "span-create",
      timestamp: sp.startedAt,
      body: {
        id: sp.spanId,
        traceId: sp.traceId || traceId,
        parentObservationId: sp.parentSpanId || undefined,
        name: sp.name,
        startTime: sp.startedAt,
        endTime,
        level: sp.status === "FAILED" ? "ERROR" : "DEFAULT",
        statusMessage: sp.errorCode || undefined,
        metadata: {
          missionId,
          jobId,
          workerId: sp.nodeId,
          shardId: sp.shardId,
          downloadMs: sp.downloadMs,
          encodeMs: sp.encodeMs,
          uploadMs: sp.uploadMs,
        },
      },
    };
  });

  sendPost(config, "/api/public/ingestion", { batch });
}

// Backwards-compatible aliases
export const exportRunToLangfuse = exportAgentRunToLangfuse;
export const exportEvalToLangfuse = exportEvalReceiptToLangfuse;
