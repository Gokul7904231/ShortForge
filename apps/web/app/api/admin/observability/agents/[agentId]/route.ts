import { NextResponse } from "next/server";
import type { AgentSnapshot } from "@/factoryos/core/observability/AgentObservabilityContracts";
import { AgentTelemetryStore } from "@/factoryos/core/observability/AgentTelemetryStore";
import { computeScorecard } from "@/factoryos/core/observability/AgentEvaluator";
import {
  authorizeObservabilityAdmin,
  proxyObservabilityToOrchestrator,
} from "@/factoryos/core/observability/ObservabilityAdminGateway";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ agentId: string }> },
) {
  const auth = await authorizeObservabilityAdmin(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { agentId } = await context.params;
  const url = new URL(req.url);
  const rawLimit = Number(url.searchParams.get("limit") ?? 25);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, rawLimit), 100) : 25;

  const proxied = await proxyObservabilityToOrchestrator(
    req,
    `${url.pathname}${url.search}`,
    {
      agentId,
      window: "24h",
      generatedAt: new Date().toISOString(),
      dataSource: "memory",
      scorecard: computeScorecard(agentId, "24h", [], []),
      runs: [],
      evals: [],
    },
  );
  if (proxied) return proxied;

  const store = AgentTelemetryStore.getInstance();
  const runs = store.getRunsForAgent(agentId, limit);
  const evals = store.getEvalsForAgent(agentId, limit);

  const snapshot: AgentSnapshot = {
    agentId,
    window: "24h",
    generatedAt: new Date().toISOString(),
    dataSource: store.getDataSource(),
    scorecard: computeScorecard(agentId, "24h", runs, evals),
    runs,
    evals,
  };

  return NextResponse.json(snapshot);
}
