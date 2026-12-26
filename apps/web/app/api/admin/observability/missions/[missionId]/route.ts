import { NextResponse } from "next/server";
import type { MissionTraceView } from "@/factoryos/core/observability/AgentObservabilityContracts";
import { AgentTelemetryStore } from "@/factoryos/core/observability/AgentTelemetryStore";
import {
  getControlPlaneToken,
  getControlPlaneUrl,
} from "@/factoryos/core/fabric/ControlPlaneRenderBridge";
import {
  buildLangfuseTraceUrl,
  isLangfuseConfigured,
} from "@/factoryos/core/observability/LangfuseExporter";
import {
  authorizeObservabilityAdmin,
  proxyObservabilityToOrchestrator,
} from "@/factoryos/core/observability/ObservabilityAdminGateway";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ missionId: string }> },
) {
  const auth = await authorizeObservabilityAdmin(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { missionId } = await context.params;
  const url = new URL(req.url);
  const proxied = await proxyObservabilityToOrchestrator(
    req,
    `${url.pathname}${url.search}`,
    {
      missionId,
      generatedAt: new Date().toISOString(),
      dataSource: "memory",
      langfuseConfigured: isLangfuseConfigured(),
      langfuseTraceUrl: null,
      totalRuns: 0,
      totalEvals: 0,
      failedRuns: 0,
      agents: [],
      durationMs: null,
      runs: [],
      evals: [],
      timeline: [],
      goTrace: null,
    },
  );
  if (proxied) return proxied;
  const store = AgentTelemetryStore.getInstance();
  const runs = store.getRunsForMission(missionId);
  const evals = store.getEvalsForMission(missionId);
  const evalByRun = new Map(evals.map((e) => [e.runId, e]));

  let goTrace: { jobId?: string; traceId?: string; spans?: unknown[] } | null = null;
  const cpUrl = getControlPlaneUrl();
  if (cpUrl) {
    try {
      const token = getControlPlaneToken();
      const res = await fetch(
        `${cpUrl}/api/v1/jobs/${encodeURIComponent(missionId)}/trace`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          signal: AbortSignal.timeout(4000),
        },
      );
      if (res.ok) {
        goTrace = (await res.json()) as {
          jobId?: string;
          traceId?: string;
          spans?: unknown[];
        };
      }
    } catch {
      goTrace = null;
    }
  }

  const timeline = runs.map((r) => ({
    runId: r.runId,
    agentId: r.agentId,
    status: r.status,
    attempt: r.attempt,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    latencyMs: r.latencyMs,
    evalVerdict: evalByRun.get(r.runId)?.verdict,
    error: r.error?.message,
  }));

  const starts = runs.map((r) => Date.parse(r.startedAt)).filter(Number.isFinite);
  const ends = runs
    .map((r) => (r.completedAt ? Date.parse(r.completedAt) : NaN))
    .filter(Number.isFinite);
  const durationMs =
    starts.length > 0 && ends.length > 0
      ? Math.max(0, Math.max(...ends) - Math.min(...starts))
      : null;

  const runWithTrace = runs.find(
    (r) => typeof r.evidence?.traceId === "string" && r.evidence.traceId !== "",
  );
  const runTraceId =
    typeof runWithTrace?.evidence?.traceId === "string"
      ? runWithTrace.evidence.traceId
      : undefined;
  const resolvedTraceId = runTraceId || goTrace?.traceId || missionId;
  const view: MissionTraceView & {
    goTrace: unknown;
    langfuseConfigured: boolean;
    langfuseTraceUrl: string | null;
  } = {
    missionId,
    generatedAt: new Date().toISOString(),
    dataSource: store.getDataSource(),
    langfuseConfigured: isLangfuseConfigured(),
    langfuseTraceUrl: buildLangfuseTraceUrl(resolvedTraceId),
    totalRuns: runs.length,
    totalEvals: evals.length,
    failedRuns: runs.filter((r) => r.status === "FAILED").length,
    agents: Array.from(new Set(runs.map((r) => r.agentId))),
    durationMs,
    runs,
    evals,
    timeline,
    goTrace,
  };

  return NextResponse.json(view);
}
