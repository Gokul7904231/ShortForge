import { NextResponse } from "next/server";
import {
  KNOWN_AGENT_IDS,
  type AgentObservabilitySummary,
  type AgentObservabilityWindow,
} from "@/factoryos/core/observability/AgentObservabilityContracts";
import { AgentTelemetryStore } from "@/factoryos/core/observability/AgentTelemetryStore";
import { computeScorecard } from "@/factoryos/core/observability/AgentEvaluator";
import {
  getControlPlaneToken,
  getControlPlaneUrl,
} from "@/factoryos/core/fabric/ControlPlaneRenderBridge";
import {
  buildLangfuseTraceUrl,
  isLangfuseConfigured,
  resolveAgentTraceId,
} from "@/factoryos/core/observability/LangfuseExporter";
import {
  authErrorStatus,
  authorizeObservabilityAdmin,
  proxyObservabilityToOrchestrator,
} from "@/factoryos/core/observability/ObservabilityAdminGateway";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await authorizeObservabilityAdmin(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const url = new URL(req.url);
  const windowParam: AgentObservabilityWindow =
    url.searchParams.get("window") === "7d" ? "7d" : "24h";

  const proxied = await proxyObservabilityToOrchestrator(
    req,
    `${url.pathname}${url.search}`,
    {
      window: windowParam,
      generatedAt: new Date().toISOString(),
      dataSource: "memory",
      langfuseTraceUrl: null,
      kpis: {
        totalRuns: 0,
        succeededRuns: 0,
        failedRuns: 0,
        successRatePct: null,
        evalCount: 0,
        evalPassRatePct: null,
        avgLatencyMs: null,
        activeAgents: 0,
        missions: 0,
      },
      scorecards: [],
      recentRuns: [],
      recentEvals: [],
      xray: null,
    },
  );
  if (proxied) return proxied;

  const windowMs = windowParam === "7d" ? 7 * 86_400_000 : 86_400_000;
  const sinceMs = Date.now() - windowMs;

  const store = AgentTelemetryStore.getInstance();
  const runs = store.listRuns(sinceMs);
  const evals = store.listEvals(sinceMs);

  const agentIds = Array.from(
    new Set<string>([...KNOWN_AGENT_IDS, ...runs.map((r) => r.agentId)]),
  );
  const scorecards = agentIds.map((id) =>
    computeScorecard(id, windowParam, runs, evals),
  );

  const totalRuns = runs.length;
  const succeededRuns = runs.filter((r) => r.status === "SUCCEEDED").length;
  const failedRuns = runs.filter((r) => r.status === "FAILED").length;
  const evalCount = evals.length;
  const evalPassCount = evals.filter((e) => e.verdict === "PASS").length;
  const latencies = runs
    .map((r) => r.latencyMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

  let xray: unknown = null;
  const cpCandidates = Array.from(
    new Set(
      [getControlPlaneUrl(), "http://127.0.0.1:8090", "http://127.0.0.1:8088"].filter(Boolean),
    ),
  );
  const token = getControlPlaneToken();
  for (const cpUrl of cpCandidates) {
    try {
      const res = await fetch(`${cpUrl}/api/v1/xray`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: AbortSignal.timeout(2500),
      });
      if (res.ok) {
        xray = await res.json();
        break;
      }
    } catch {
      // try next candidate
    }
  }

  const summary: AgentObservabilitySummary & {
    xray: unknown;
    langfuseConfigured: boolean;
    langfuseTraceUrl: string | null;
  } = {
    window: windowParam,
    generatedAt: new Date().toISOString(),
    dataSource: store.getDataSource(),
    langfuseConfigured: isLangfuseConfigured(),
    langfuseTraceUrl: runs[0] ? buildLangfuseTraceUrl(resolveAgentTraceId(runs[0])) : null,
    kpis: {
      totalRuns,
      succeededRuns,
      failedRuns,
      successRatePct:
        totalRuns > 0 ? Math.round((succeededRuns / totalRuns) * 1000) / 10 : null,
      evalCount,
      evalPassRatePct:
        evalCount > 0 ? Math.round((evalPassCount / evalCount) * 1000) / 10 : null,
      avgLatencyMs:
        latencies.length > 0
          ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
          : null,
      activeAgents: scorecards.filter((s) => s.totalRuns > 0).length,
      missions: new Set(runs.map((r) => r.missionId).filter(Boolean)).size,
    },
    scorecards,
    recentRuns: runs.slice(0, 25),
    recentEvals: evals.slice(0, 25),
    xray,
  };

  return NextResponse.json(summary);
}
