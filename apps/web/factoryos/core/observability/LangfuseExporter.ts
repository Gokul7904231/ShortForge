/**
 * LangfuseExporter — Zero-dependency, opt-in exporter forwarding redacted
 * ShortForge agent runs, Go worker spans, and Tier A eval receipts to
 * Langfuse's OTLP trace endpoint (`POST /api/public/otel/v1/traces`) and
 * Scores API (`POST /api/public/scores`).
 *
 * Langfuse Cloud removed the legacy `/api/public/ingestion` trace API on
 * 2026-11-16 (HTTP 410 LANGFUSE_V3_API_REMOVED), so traces and observations
 * are encoded as OTLP spans with `x-langfuse-ingestion-version: 4`.
 * Failures never block or crash a live render (3s timeout cap, fail-open).
 */

import crypto from "crypto";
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

const OTEL_TRACES_PATH = "/api/public/otel/v1/traces";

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

export function normalizeOtelTraceId(raw: string | null | undefined): string {
  const s = String(raw ?? "").trim().toLowerCase();
  if (/^[0-9a-f]{32}$/.test(s) && s !== "0".repeat(32)) return s;
  return crypto
    .createHash("sha256")
    .update(s || "shortforge-unknown")
    .digest("hex")
    .slice(0, 32);
}

export function normalizeOtelSpanId(raw: string | null | undefined): string {
  const s = String(raw ?? "").trim().toLowerCase();
  if (/^[0-9a-f]{16}$/.test(s) && s !== "0".repeat(16)) return s;
  return crypto
    .createHash("sha256")
    .update(s || "shortforge-unknown")
    .digest("hex")
    .slice(0, 16);
}

export function resolveAgentTraceId(
  run: Pick<AgentRunRecord, "evidence" | "missionId" | "jobId" | "runId">,
): string {
  const evidenceTrace = run.evidence?.traceId;
  const raw =
    typeof evidenceTrace === "string" && evidenceTrace.trim()
      ? evidenceTrace
      : run.missionId ?? run.jobId ?? run.runId;
  return normalizeOtelTraceId(raw);
}

export function isLangfuseConfigured(): boolean {
  return getLangfuseConfig() !== null;
}

export function buildLangfuseProjectUrl(): string | null {
  const cfg = getLangfuseConfig();
  if (!cfg || !cfg.projectId) return null;
  return `${cfg.baseUrl}/project/${encodeURIComponent(cfg.projectId)}`;
}

export function buildLangfuseTraceUrl(traceId: string | null | undefined): string | null {
  const cfg = getLangfuseConfig();
  if (!cfg || !cfg.projectId || !traceId) return null;
  return `${cfg.baseUrl}/project/${encodeURIComponent(cfg.projectId)}/traces/${encodeURIComponent(normalizeOtelTraceId(traceId))}`;
}

function langfuseHeaders(
  config: LangfuseConfig,
  ingestionV4 = false,
): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.secretKey}`,
  };
  if (config.projectId) headers["langfuse-project-id"] = config.projectId;
  if (ingestionV4) headers["x-langfuse-ingestion-version"] = "4";
  return headers;
}

function sendPost(
  config: LangfuseConfig,
  path: string,
  payload: unknown,
  headers: Record<string, string>,
): void {
  if (typeof fetch !== "function") return;
  void fetch(`${config.baseUrl}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(3000),
  })
    .then(async (res) => {
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        warnOnce(`export failed (${path}) HTTP ${res.status}: ${body.slice(0, 200)}`);
      }
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      warnOnce(`export failed (${path}): ${msg}`);
    });
}

interface OtelAttribute {
  key: string;
  value: Record<string, unknown>;
}

interface OtelSpanInput {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  startTime: string;
  endTime: string;
  status: string;
  errorCode?: string;
  attributes: OtelAttribute[];
}

function stringAttr(key: string, value: string | null | undefined): OtelAttribute | null {
  if (value === null || value === undefined || value === "") return null;
  return { key, value: { stringValue: value } };
}

function jsonAttr(key: string, value: unknown): OtelAttribute | null {
  if (value === undefined) return null;
  try {
    const text = JSON.stringify(value);
    return text === undefined ? null : { key, value: { stringValue: text } };
  } catch {
    return null;
  }
}

function stringArrayAttr(key: string, values: string[]): OtelAttribute {
  return {
    key,
    value: {
      arrayValue: {
        values: values.filter(Boolean).map((v) => ({ stringValue: v })),
      },
    },
  };
}

function compactAttrs(attrs: Array<OtelAttribute | null>): OtelAttribute[] {
  return attrs.filter((a): a is OtelAttribute => a !== null);
}

function unixNano(iso: string | undefined, fallbackMs: number): string {
  const ms = iso ? Date.parse(iso) : NaN;
  const safe = Number.isFinite(ms) ? ms : fallbackMs;
  return (BigInt(Math.max(0, Math.round(safe))) * BigInt(1_000_000)).toString();
}

function buildOtelSpan(input: OtelSpanInput): Record<string, unknown> {
  const failed = input.status === "FAILED";
  const span: Record<string, unknown> = {
    traceId: input.traceId,
    spanId: input.spanId,
    name: input.name,
    kind: 1,
    startTimeUnixNano: unixNano(input.startTime, Date.now()),
    endTimeUnixNano: unixNano(input.endTime, Date.now()),
    attributes: input.attributes,
    status: failed
      ? { code: 2, message: input.errorCode }
      : { code: 1 },
  };
  if (input.parentSpanId) span.parentSpanId = input.parentSpanId;
  return span;
}

function sendOtelSpans(
  config: LangfuseConfig,
  spans: Array<Record<string, unknown>>,
): void {
  if (spans.length === 0) return;
  sendPost(
    config,
    OTEL_TRACES_PATH,
    {
      resourceSpans: [
        {
          resource: {
            attributes: [
              { key: "service.name", value: { stringValue: "shortforge-controlplane" } },
            ],
          },
          scopeSpans: [
            {
              scope: { name: "shortforge-factoryos", version: "1.0.0" },
              spans,
            },
          ],
        },
      ],
    },
    langfuseHeaders(config, true),
  );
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

  const usage = run.evidence?.tokenUsage as
    | { inputTokens?: number; outputTokens?: number; usageSource?: string; costUsd?: number }
    | undefined;

  const failed = run.status === "FAILED";
  const startMs = Date.parse(run.startedAt);
  const fallbackStart = Number.isFinite(startMs) ? startMs : Date.now();
  const endMs = run.completedAt
    ? Date.parse(run.completedAt)
    : fallbackStart + (run.latencyMs ?? 0);

  const attributes = compactAttrs([
    stringAttr("langfuse.trace.name", "shortforge-mission"),
    stringAttr("langfuse.session.id", run.missionId ?? run.jobId),
    stringArrayAttr("langfuse.trace.tags", ["shortforge", run.agentId]),
    stringAttr("langfuse.observation.type", usage ? "generation" : "span"),
    stringAttr("langfuse.observation.level", failed ? "ERROR" : "DEFAULT"),
    stringAttr("langfuse.observation.status_message", failed ? run.error?.message : undefined),
    jsonAttr("langfuse.observation.input", safeInput),
    jsonAttr("langfuse.observation.output", safeOutput),
    usage
      ? jsonAttr("langfuse.observation.usage_details", {
          input: usage.inputTokens,
          output: usage.outputTokens,
          unit: "TOKENS",
        })
      : null,
    usage?.costUsd !== undefined
      ? jsonAttr("langfuse.observation.cost_details", { total: usage.costUsd })
      : null,
    stringAttr("langfuse.observation.metadata.jobId", run.jobId),
    stringAttr("langfuse.observation.metadata.floorId", run.floorId),
    stringAttr("langfuse.observation.metadata.attempt", String(run.attempt)),
    stringAttr("langfuse.observation.metadata.usageSource", usage?.usageSource),
  ]);

  const span = buildOtelSpan({
    traceId: resolveAgentTraceId(run),
    spanId: normalizeOtelSpanId(run.runId),
    name: run.agentId,
    startTime: Number.isFinite(startMs)
      ? run.startedAt
      : new Date(fallbackStart).toISOString(),
    endTime: Number.isFinite(endMs)
      ? new Date(endMs).toISOString()
      : new Date(fallbackStart).toISOString(),
    status: run.status,
    errorCode: failed ? (run.error?.errorCode ?? run.error?.message) : undefined,
    attributes,
  });
  sendOtelSpans(config, [span]);
}

export function exportEvalReceiptToLangfuse(
  evalReceipt: AgentEvalReceipt,
  run?: AgentRunRecord,
): void {
  const config = getLangfuseConfig();
  if (!config) return;

  const traceId = run
    ? resolveAgentTraceId(run)
    : normalizeOtelTraceId(
        evalReceipt.missionId ?? evalReceipt.jobId ?? evalReceipt.runId,
      );
  const observationId = normalizeOtelSpanId(run?.runId ?? evalReceipt.runId);

  sendPost(
    config,
    "/api/public/scores",
    {
      id: evalReceipt.receiptId,
      traceId,
      observationId,
      name: `eval_${evalReceipt.agentId}`,
      value: evalReceipt.score / 100,
      dataType: "NUMERIC",
      comment:
        evalReceipt.failures.length > 0
          ? String(redactTelemetryValue(evalReceipt.failures.join("; ")))
          : evalReceipt.verdict,
    },
    langfuseHeaders(config),
  );
}

export function exportGoSpansToLangfuse(
  traceId: string,
  missionId: string,
  jobId: string,
  goSpans: GoSpan[],
): void {
  const config = getLangfuseConfig();
  if (!config || goSpans.length === 0) return;

  const resolvedTraceId = normalizeOtelTraceId(traceId || missionId || jobId);
  const now = Date.now();

  const spans = goSpans.map((sp) => {
    const startMs = Date.parse(sp.startedAt);
    const safeStart = Number.isFinite(startMs) ? startMs : now;
    const startIso = Number.isFinite(startMs)
      ? sp.startedAt
      : new Date(safeStart).toISOString();
    const endIso = new Date(safeStart + Math.max(0, sp.durationMs)).toISOString();

    const attributes = compactAttrs([
      stringAttr("langfuse.trace.name", "shortforge-render"),
      stringAttr("langfuse.session.id", missionId),
      stringArrayAttr("langfuse.trace.tags", ["shortforge", "go-worker"]),
      stringAttr("langfuse.observation.type", "span"),
      stringAttr("langfuse.observation.level", sp.status === "FAILED" ? "ERROR" : "DEFAULT"),
      stringAttr("langfuse.observation.status_message", sp.errorCode),
      stringAttr("langfuse.observation.metadata.missionId", missionId),
      stringAttr("langfuse.observation.metadata.jobId", jobId),
      stringAttr("langfuse.observation.metadata.workerId", sp.nodeId),
      stringAttr("langfuse.observation.metadata.shardId", sp.shardId),
      sp.downloadMs !== undefined
        ? stringAttr("langfuse.observation.metadata.downloadMs", String(sp.downloadMs))
        : null,
      sp.encodeMs !== undefined
        ? stringAttr("langfuse.observation.metadata.encodeMs", String(sp.encodeMs))
        : null,
      sp.uploadMs !== undefined
        ? stringAttr("langfuse.observation.metadata.uploadMs", String(sp.uploadMs))
        : null,
    ]);

    return buildOtelSpan({
      traceId: normalizeOtelTraceId(sp.traceId || resolvedTraceId),
      spanId: normalizeOtelSpanId(sp.spanId),
      parentSpanId: sp.parentSpanId ? normalizeOtelSpanId(sp.parentSpanId) : undefined,
      name: sp.name,
      startTime: startIso,
      endTime: endIso,
      status: sp.status,
      errorCode: sp.errorCode,
      attributes,
    });
  });

  sendOtelSpans(config, spans);
}

// Backwards-compatible aliases
export const exportRunToLangfuse = exportAgentRunToLangfuse;
export const exportEvalToLangfuse = exportEvalReceiptToLangfuse;
