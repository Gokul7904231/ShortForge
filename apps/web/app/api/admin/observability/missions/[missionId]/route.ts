import { NextResponse } from "next/server";
import { verifyAuthAndRole } from "@/lib/auth/auth";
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

export const dynamic = "force-dynamic";

function authErrorStatus(err: unknown): number {
  const msg = err instanceof Error ? err.message : "";
  if (msg.includes("Unauthorized") || msg.includes("missing") || msg.includes("token")) return 401;
  if (msg.includes("Forbidden") || msg.includes("Role") || msg.includes("ADMIN")) return 403;
  return 500;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ missionId: string }> },
) {
  try {
    await verifyAuthAndRole(req, "ADMIN");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unauthorized";
    return NextResponse.json({ error: msg }, { status: authErrorStatus(err) });
  }

  const { missionId } = await context.params;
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
